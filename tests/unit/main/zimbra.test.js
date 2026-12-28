import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "node:fs";
import { Readable } from "node:stream";
import { createZimbra, ZimbraError } from "../../../src/main/zimbra.js";
import { SELECTORS } from "../../../src/main/zimbra.selectors.js";

function fakeBrowser({ loggedIn = true, hasPage = false, htmlBody = false, toShows = null } = {}) {
  const log = [];
  const typed = () => log.filter(e => e[0] === "insert").map(e => e[1]).join(" ");
  const locator = sel => ({
    count: async () => (sel === SELECTORS.passwordField ? (loggedIn ? 0 : 1) : sel === SELECTORS.mailMarker ? (loggedIn ? 1 : 0) : sel === SELECTORS.body && htmlBody ? 0 : 1),
    click: async () => log.push(["click", sel]),
    fill: async v => log.push(["fill", sel, v]),
    focus: async () => log.push(["focus", sel]),
    evaluate: async () => (toShows ?? typed()),
    waitFor: async () => {},
    contentFrame: () => ({ locator: s => locator("frame:" + s) }),
    filter() { return this; },
    first() { return this; }
  });
  const page = {
    url: () => "https://z/mail",
    goto: async u => log.push(["goto", u]),
    bringToFront: async () => log.push(["front"]),
    waitForSelector: async () => {},
    isClosed: () => false,
    waitForTimeout: async () => {},
    keyboard: { insertText: async t => log.push(["insert", t]), press: async k => log.push(["press", k]) },
    locator, frameLocator: () => ({ locator })
  };
  const ctx = { pages: () => (hasPage ? [page] : []), newPage: async () => page };
  return { log, ctx };
}

describe("zimbra", () => {
  it("exposes exactly checkSession, prepareMessage, openPage, readReminders", () => {
    const z = createZimbra({ getContext: async () => fakeBrowser().ctx });
    expect(Object.keys(z).sort()).toEqual(["checkSession", "openPage", "prepareMessage", "readReminders"]);
  });
  it("has no send selector and exactly one click in its source", () => {
    expect(Object.entries(SELECTORS).some(([k, v]) => /send/i.test(k) || /send/i.test(String(v)))).toBe(false);
    const src = fs.readFileSync("src/main/zimbra.js", "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    expect([...src.matchAll(/\.click\(/g)].length).toBe(1);
  });
  it("prepares a message: steps 1,2,3, fills To/Subject/Body, never touches a send control", async () => {
    const { ctx, log } = fakeBrowser();
    const z = createZimbra({ getContext: async () => ctx });
    const steps = [];
    await z.prepareMessage({ url: "https://z", to: "a@b.co", subject: "Subj", body: "Body" }, n => steps.push(n));
    expect(steps).toEqual([1, 2, 3]);
    expect(log).toEqual(expect.arrayContaining([["focus", SELECTORS.to], ["insert", "a@b.co"], ["press", ";"], ["fill", SELECTORS.subject, "Subj"], ["fill", SELECTORS.body, "Body"]]));
    expect(log.some(e => /send/i.test(JSON.stringify(e)))).toBe(false);
  });
  it("inserts each of several recipients, each committed with ';'", async () => {
    const { ctx, log } = fakeBrowser();
    const z = createZimbra({ getContext: async () => ctx });
    await z.prepareMessage({ url: "https://z", to: "a@x.com, b@y.org", subject: "s", body: "b" }, () => {});
    expect(log.filter(e => e[0] === "insert" || e[0] === "press")).toEqual([["insert", "a@x.com"], ["press", ";"], ["insert", "b@y.org"], ["press", ";"]]);
  });
  it("throws COMPOSE naming the recipient Zimbra mangled", async () => {
    const { ctx } = fakeBrowser({ toShows: "sam@exampl.com" });
    const z = createZimbra({ getContext: async () => ctx });
    await expect(z.prepareMessage({ url: "https://z", to: "sam@example.com", subject: "s", body: "b" }, () => {}))
      .rejects.toMatchObject({ code: "COMPOSE", message: expect.stringContaining("sam@example.com") });
  });
  it("fills the TinyMCE iframe body when there is no visible plain-text body", async () => {
    const { ctx, log } = fakeBrowser({ htmlBody: true });
    const z = createZimbra({ getContext: async () => ctx });
    await z.prepareMessage({ url: "https://z", to: "a@b.co", subject: "s", body: "Body" }, () => {});
    expect(log).toContainEqual(["fill", "frame:" + SELECTORS.bodyInFrame, "Body"]);
    expect(log.some(e => e[0] === "fill" && e[1] === SELECTORS.body)).toBe(false);
  });
  it("throws COMPOSE when the compose fields cannot be filled", async () => {
    const { ctx } = fakeBrowser();
    const b = { pages: () => [], newPage: async () => { const p = await ctx.newPage(); return { ...p, locator: s => ({ ...p.locator(s), fill: async () => { throw new Error("timeout"); } }) }; } };
    const z = createZimbra({ getContext: async () => b });
    await expect(z.prepareMessage({ url: "https://z", to: "a", subject: "s", body: "b" }, () => {})).rejects.toMatchObject({ code: "COMPOSE" });
  });
  it("throws LOGIN when the login form is showing, before touching compose", async () => {
    const { ctx, log } = fakeBrowser({ loggedIn: false });
    const z = createZimbra({ getContext: async () => ctx });
    await expect(z.prepareMessage({ url: "https://z", to: "a@b.co", subject: "s", body: "b" }, () => {})).rejects.toMatchObject({ code: "LOGIN" });
    expect(log.some(e => e[0] === "fill")).toBe(false);
  });
  it("checkSession reports login / connected / unreachable", async () => {
    expect(await createZimbra({ getContext: async () => fakeBrowser({ loggedIn: false }).ctx }).checkSession("https://z")).toBe("login");
    expect(await createZimbra({ getContext: async () => fakeBrowser().ctx }).checkSession("https://z")).toBe("connected");
    await expect(createZimbra({ getContext: async () => { throw new Error("ECONNREFUSED"); } }).checkSession("https://z")).rejects.toMatchObject({ code: "UNREACHABLE" });
  });
  it("propagates Chrome launch errors (no Chrome)", async () => {
    const z = createZimbra({ getContext: async () => { throw new ZimbraError("NO_CHROME", "x"); } });
    await expect(z.checkSession("https://z")).rejects.toMatchObject({ code: "NO_CHROME" });
  });
  it("opens Zimbra in the blank tab of a freshly started Chrome", async () => {
    const { ctx, log } = fakeBrowser();
    let opened = 0;
    const blank = { url: () => "about:blank", goto: async u => log.push(["blank-goto", u]), bringToFront: async () => {} };
    const z = createZimbra({ getContext: async () => ({ pages: () => [blank], newPage: async () => { opened++; return ctx.newPage(); } }) });
    await z.openPage("https://z");
    expect(log).toContainEqual(["blank-goto", "https://z"]);
    expect(opened).toBe(0);
  });
  describe("readReminders", () => {
    afterEach(() => vi.unstubAllGlobals());
    const open = (page, isOpen = true) => createZimbra({ getContext: async () => ({ pages: () => [page], newPage: async () => { throw new Error("opened a tab"); } }), isOpen: () => isOpen });
    const mailPage = (extra = {}) => ({ ...fakeBrowser({ hasPage: true }).ctx.pages()[0], ...extra });
    const reply = m => ({ ok: true, status: 200, json: { Body: { SearchResponse: { m } } } });

    it("returns the text of each mail found and does not bring the window to the front", async () => {
      let request, fronted = false;
      const page = mailPage({ bringToFront: async () => { fronted = true; }, evaluate: async (_fn, r) => { request = r; return reply([{ d: 5, mp: [{ ct: "multipart/alternative", mp: [{ ct: "text/html", content: "<b>hello</b>" }] }] }]); } });
      expect(await open(page).readReminders({ url: "https://z", auto: true })).toEqual([{ at: 5, text: "<b>hello</b>" }]);
      expect(fronted).toBe(false);
      expect(request.query).toContain("not submitted your daily digest");
      // Leaves mail unread: Zimbra marks it read only when asked to.
      expect(request).not.toHaveProperty("read");
    });
    it("never opens Chrome or a tab for an automatic check", async () => {
      expect(await open(mailPage(), false).readReminders({ url: "https://z", auto: true })).toBeNull();
      expect(await open(mailPage({ url: () => "https://other" })).readReminders({ url: "https://z", auto: true })).toBeNull();
    });
    it("only uses a tab on the configured origin, not one whose address merely starts the same", async () => {
      for (const other of ["https://z.evil.example/mail", "https://zz/mail"]) {
        const page = mailPage({ url: () => other, evaluate: async () => reply([]) });
        expect(await open(page).readReminders({ url: "https://z", auto: true })).toBeNull();
        await expect(open(page).readReminders({ url: "https://z" })).rejects.toThrow("opened a tab");
      }
    });
    it("leaves old mail out of the search itself, so it cannot fill up the limit", async () => {
      // Stands in for Zimbra: after:-Nd keeps mail from local midnight N-1 days back.
      const ages = Array.from({ length: 101 }, (_, i) => 40 + i);
      const page = mailPage({ evaluate: async (_fn, { query, limit }) => {
        const days = Number(query.match(/after:-(\d+)d/)?.[1] ?? Infinity);
        const found = [1, ...ages].filter(a => a < days).map(a => ({ d: Date.now() - a * 864e5, mp: [{ content: "x" }] }));
        return { ok: true, status: 200, json: { Body: { SearchResponse: { m: found.slice(0, limit), more: found.length > limit } } } };
      } });
      expect(await open(page).readReminders({ url: "https://z" })).toHaveLength(1);
    });
    it("returns no mails when Zimbra finds none", async () => {
      expect(await open(mailPage({ evaluate: async () => reply(undefined) })).readReminders({ url: "https://z" })).toEqual([]);
    });
    it("reports a refused search instead of saying there is no mail", async () => {
      const page = mailPage({ evaluate: async () => ({ ok: false, status: 500, json: { Body: { Fault: { Reason: { Text: "bad query" } } } } }) });
      await expect(open(page).readReminders({ url: "https://z" })).rejects.toMatchObject({ code: "SEARCH", message: expect.stringContaining("bad query") });
      await expect(open(mailPage({ evaluate: async () => ({ ok: true, status: 200, json: null }) })).readReminders({ url: "https://z" })).rejects.toMatchObject({ code: "SEARCH" });
    });
    it("asks for a login when signed out", async () => {
      const page = fakeBrowser({ hasPage: true, loggedIn: false }).ctx.pages()[0];
      await expect(open(page).readReminders({ url: "https://z" })).rejects.toMatchObject({ code: "LOGIN" });
    });
    it("sends the page's current token as a header with the search", async () => {
      const fetch = vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify(reply([]).json) }));
      vi.stubGlobal("fetch", fetch);
      vi.stubGlobal("location", new URL("https://z/mail"));
      vi.stubGlobal("window", { csrfToken: "tok-1" });
      await open(mailPage({ evaluate: async (fn, arg) => fn(arg) })).readReminders({ url: "https://z" });
      const [path, init] = fetch.mock.calls[0];
      expect(path).toBe("/service/soap/SearchRequest");
      expect(init).toMatchObject({ method: "POST", credentials: "same-origin" });
      expect(init.headers).toEqual({ "Content-Type": "application/json", "X-Zimbra-Csrf-Token": "tok-1" });
      expect(JSON.parse(init.body)).toEqual({
        Header: { context: { _jsns: "urn:zimbra", format: { type: "js" }, csrfToken: "tok-1" } },
        Body: { SearchRequest: { _jsns: "urn:zimbraMail", types: "message", sortBy: "dateDesc", fetch: "all", html: 1, limit: 100, query: '"not submitted your daily digest" not in:sent after:-31d' } }
      });
    });
    it("keeps to the one tab it found during an automatic check", async () => {
      let looks = 0, opened = 0;
      const page = mailPage({ evaluate: async () => reply([]) });
      const z = createZimbra({ getContext: async () => ({ pages: () => (looks++ ? [] : [page]), newPage: async () => { opened++; return page; } }) });
      expect(await z.readReminders({ url: "https://z", auto: true })).toEqual([]);
      expect(opened).toBe(0);
    });
    it.each(["sign-in check", "search"])("returns null when the tab closes during the %s of an automatic check", async when => {
      let closed = false;
      const gone = async () => { closed = true; throw new Error("Target page, context or browser has been closed"); };
      const page = mailPage({ isClosed: () => closed, evaluate: gone });
      if (when === "sign-in check") page.locator = () => ({ count: gone });
      expect(await open(page).readReminders({ url: "https://z", auto: true })).toBeNull();
    });
    const body = content => [{ ct: "text/plain", body: true, content }];
    it.each([
      ["has no body", { m: [{ d: 5 }] }],
      ["has an empty body", { m: [{ d: 5, mp: body("  ") }] }],
      ["has a body of markup only", { m: [{ d: 5, mp: body("<div><br>&nbsp;</div>") }] }],
      ["has a truncated body", { m: [{ d: 5, mp: [{ ct: "multipart/alternative", mp: [{ ct: "text/html", truncated: true, content: "half" }] }] }] }],
      ["has no timestamp", { m: [{ mp: body("x") }] }],
      ["has a timestamp that is not a number", { m: [{ d: "soon", mp: body("x") }] }],
      ["has an infinite timestamp", { m: [{ d: "Infinity", mp: body("x") }] }],
      ["has a timestamp out of range", { m: [{ d: "1e20", mp: body("x") }] }],
      ["has a body that is only a style block", { m: [{ d: 5, mp: body("<style>p { color: red }</style>") }] }],
      ["is not the last: more remain", { more: true, m: [{ d: 5, mp: body("x") }] }]
    ])("reports a search error when a matching mail %s", async (_name, response) => {
      const page = mailPage({ evaluate: async () => ({ ok: true, status: 200, json: { Body: { SearchResponse: response } } }) });
      await expect(open(page).readReminders({ url: "https://z" })).rejects.toMatchObject({ code: "SEARCH", message: expect.stringMatching(/reminder/i) });
    });
    it.each(["service.AUTH_EXPIRED", "service.AUTH_REQUIRED", "account.AUTH_FAILED"])("asks for a login when Zimbra answers %s", async Code => {
      const Fault = { Reason: { Text: "auth" }, Detail: { Error: { Code } } };
      const page = mailPage({ evaluate: async () => ({ ok: false, status: 500, json: { Body: { Fault } } }) });
      await expect(open(page).readReminders({ url: "https://z" })).rejects.toMatchObject({ code: "LOGIN" });
    });
    it("asks for a login on a plain HTTP 401", async () => {
      const page = mailPage({ evaluate: async () => ({ ok: false, status: 401, json: null }) });
      await expect(open(page).readReminders({ url: "https://z" })).rejects.toMatchObject({ code: "LOGIN" });
    });
    it("asks for a login when the reply is the sign-in page instead of JSON", async () => {
      vi.stubGlobal("fetch", async () => new Response('<form><input type="password" name="password"></form>', { status: 200 }));
      vi.stubGlobal("location", new URL("https://z/mail"));
      vi.stubGlobal("window", {});
      await expect(open(mailPage({ evaluate: async (fn, arg) => fn(arg) })).readReminders({ url: "https://z" })).rejects.toMatchObject({ code: "LOGIN" });
    });
    it("asks for a login when the tab is on the sign-in form after a reply that is not JSON", async () => {
      let expired = false;
      const page = mailPage({ evaluate: async () => { expired = true; return { ok: true, status: 200, json: null }; } });
      const locator = page.locator;
      page.locator = sel => ({ ...locator(sel), count: async () => (expired ? (sel === SELECTORS.passwordField ? 1 : 0) : locator(sel).count()) });
      await expect(open(page).readReminders({ url: "https://z" })).rejects.toMatchObject({ code: "LOGIN" });
    });
    it.each([true, false])("never sends the search once the tab has moved to another address (auto: %s)", async auto => {
      const fetch = vi.fn();
      let url = "https://z/mail";
      const page = mailPage({ url: () => url, waitForSelector: async () => { url = "https://other.example/mail"; vi.stubGlobal("location", new URL(url)); }, evaluate: async (fn, arg) => fn(arg) });
      vi.stubGlobal("fetch", fetch);
      vi.stubGlobal("window", {});
      const result = open(page).readReminders({ url: "https://z", auto });
      if (auto) expect(await result).toBeNull();
      else await expect(result).rejects.toMatchObject({ code: "SEARCH" });
      expect(fetch).not.toHaveBeenCalled();
    });
    it("fills no message once the tab has moved to another address", async () => {
      const { ctx, log } = fakeBrowser();
      let url = "https://z/mail";
      const page = { ...(await ctx.newPage()), url: () => url, waitForSelector: async () => { url = "https://other.example/mail"; } };
      const z = createZimbra({ getContext: async () => ({ pages: () => [page] }) });
      await expect(z.prepareMessage({ url: "https://z", to: "a@b.co", subject: "s", body: "b" })).rejects.toMatchObject({ code: "COMPOSE" });
      expect(log.some(e => e[0] === "fill" || e[0] === "click")).toBe(false);
    });
    // A tab whose address can change under the app, with the in-page search run against it.
    function movingTab(log = []) {
      const tab = { address: "https://z/mail", fetch: vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify(reply([]).json) })) };
      tab.move = to => { tab.address = to; vi.stubGlobal("location", new URL(to)); };
      const base = fakeBrowser().ctx;
      tab.ready = base.newPage().then(p => {
        tab.page = { ...p, url: () => tab.address, evaluate: async (fn, arg) => (fn.name === "searchInPage" ? fn(arg) : "a@b.co") };
      });
      tab.move(tab.address);
      vi.stubGlobal("fetch", tab.fetch);
      vi.stubGlobal("window", {});
      return tab;
    }
    const message = { url: "https://z", to: "a@b.co", subject: "s", body: "b" };
    it.each([true, false])("never sends the search when the tab moves while it is being picked (auto: %s)", async auto => {
      const tab = movingTab();
      await tab.ready;
      const locator = tab.page.locator;
      tab.page.locator = sel => ({ ...locator(sel), count: async () => { tab.move("https://other.example/mail"); return locator(sel).count(); } });
      const result = many([tab.page]).readReminders({ url: "https://z", auto });
      if (auto) expect(await result).toBeNull();
      else await expect(result).rejects.toMatchObject({ code: "SEARCH" });
      expect(tab.fetch).not.toHaveBeenCalled();
    });
    it("neither searches nor fills when the tab moves while being brought to the front", async () => {
      const tab = movingTab();
      await tab.ready;
      tab.page.bringToFront = async () => tab.move("https://other.example/mail");
      await expect(many([tab.page]).readReminders({ url: "https://z" })).rejects.toThrow();
      expect(tab.fetch).not.toHaveBeenCalled();
      tab.move("https://z/mail");
      let filled = false;
      const locator = tab.page.locator;
      tab.page.locator = sel => ({ ...locator(sel), fill: async () => { filled = true; }, click: async () => { filled = true; } });
      await expect(many([tab.page]).prepareMessage(message)).rejects.toMatchObject({ code: "COMPOSE" });
      expect(filled).toBe(false);
    });
    it("follows a redirect while first opening the address, but no move after it", async () => {
      const tab = movingTab();
      await tab.ready;
      tab.page.goto = async () => tab.move("https://mail.z.example/mail");
      const fresh = () => createZimbra({ getContext: async () => ({ pages: () => [], newPage: async () => tab.page }) });
      expect(await fresh().readReminders({ url: "https://z" })).toEqual([]);
      await fresh().prepareMessage(message);
      tab.fetch.mockClear();
      tab.page.bringToFront = async () => tab.move("https://other.example/mail");
      await expect(fresh().readReminders({ url: "https://z" })).rejects.toMatchObject({ code: "SEARCH" });
      expect(tab.fetch).not.toHaveBeenCalled();
    });
    // A tab of the same server that is neither the mail nor its sign-in form.
    const plainTab = address => mailPage({ url: () => address, locator: () => ({ count: async () => 0 }), bringToFront: async () => {} });
    const many = pages => createZimbra({ getContext: async () => ({ pages: () => pages, newPage: async () => { throw new Error("opened a tab"); } }) });
    it.each([
      ["https://z/zimbra", "https://z/zimbra/"],
      ["https://z/zimbra/#1", "https://z/zimbra/#2"],
      ["https://z/zimbra/#1", "https://z/zimbra/"]
    ])("prefers the signed-in tab at %s over an earlier signed-in tab elsewhere (%s)", async (address, open) => {
      let used;
      const tab = at => mailPage({ url: () => at, evaluate: async () => { used = at; return reply([]); } });
      await many([tab("https://z/other/"), tab(open)]).readReminders({ url: address });
      expect(used).toBe(open);
    });
    it.each(["https://z/#2", "https://z/"])("reuses a still-loading tab at %s for an address with another fragment", async at => {
      await expect(many([plainTab(at)]).openPage("https://z/#1")).resolves.toBeUndefined();
    });
    it.each(["https://z", "https://z/zimbra"])("uses the signed-in tab, not an earlier help tab (%s)", async address => {
      const mail = mailPage({ url: () => "https://z/zimbra/", evaluate: async () => reply([]) });
      const z = many([plainTab("https://z/help"), mail]);
      expect(await z.checkSession(address)).toBe("connected");
      expect(await z.readReminders({ url: address, auto: true })).toEqual([]);
    });
    it("uses the signed-in tab over an earlier sign-in tab", async () => {
      const signIn = fakeBrowser({ hasPage: true, loggedIn: false }).ctx.pages()[0];
      expect(await many([signIn, mailPage()]).checkSession("https://z")).toBe("connected");
    });
    it("leaves a help tab alone when the address names the mail path", async () => {
      const z = many([plainTab("https://z/help")]);
      expect(await z.readReminders({ url: "https://z/zimbra", auto: true })).toBeNull();
      await expect(z.checkSession("https://z/zimbra")).rejects.toThrow("opened a tab");
    });
    it.each([
      ['<div data-type=password></div>', "SEARCH"],
      ['<input data-type="password" type="text">', "SEARCH"],
      ['<input type = "password">', "LOGIN"],
      ["<input name=p\ntype='password'/>", "LOGIN"]
    ])("reads %s in a 503 reply as %s", async (html, code) => {
      vi.stubGlobal("fetch", async () => new Response(html, { status: 503 }));
      vi.stubGlobal("window", {});
      vi.stubGlobal("location", new URL("https://z/mail"));
      await expect(open(mailPage({ evaluate: async (fn, arg) => fn(arg) })).readReminders({ url: "https://z" })).rejects.toMatchObject({ code });
    });
  });

  // The test command, run with a stand-in browser. findChrome is stubbed too, so no real Chrome can start.
  describe("probe-reminders", () => {
    const argv = process.argv, stdin = Object.getOwnPropertyDescriptor(process, "stdin"), exitCode = process.exitCode;
    afterEach(() => {
      process.argv = argv;
      process.exitCode = exitCode;
      Object.defineProperty(process, "stdin", stdin);
      vi.doUnmock("playwright-core");
      vi.doUnmock("../../../src/main/chrome.js");
      vi.restoreAllMocks();
      vi.resetModules();
    });
    async function probe(goto, { exe = "no-chrome", args = ["https://mail.secret.example", "no-profile"] } = {}) {
      const close = vi.fn(async () => {});
      const launch = vi.fn(async () => ({ pages: () => [{ goto }], close }));
      vi.doMock("playwright-core", () => ({ chromium: { launchPersistentContext: launch } }));
      vi.doMock("../../../src/main/chrome.js", () => ({ findChrome: () => exe }));
      process.argv = ["node", "probe", ...args];
      vi.spyOn(process, "exit").mockImplementation(() => { throw new Error("exit"); });
      Object.defineProperty(process, "stdin", { configurable: true, value: Readable.from([]) });
      vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      await import("../../../scripts/probe-reminders.mjs").catch(e => { if (!String(e.message).includes("exit")) throw e; });
      return { close, launch, printed: error.mock.calls.flat().join(" "), code: process.exitCode };
    }

    it("closes Chrome and fails when input ends before Enter", async () => {
      const { close, printed, code } = await probe(async () => {});
      expect(close).toHaveBeenCalled();
      expect(printed).toMatch(/^Failed:/);
      expect(code).toBe(1);
    }, 3000);
    it("prints a usage line with no URL when the address is missing", async () => {
      const { launch, printed } = await probe(async () => {}, { args: [] });
      expect(printed).toMatch(/^Usage:/);
      expect(printed).not.toMatch(/:\/\/|company|example/);
      expect(launch).not.toHaveBeenCalled();
    });
    it("stops with a fixed message when Chrome is not found, rather than using another browser", async () => {
      const { launch, printed, code } = await probe(async () => {}, { exe: null });
      expect(launch).not.toHaveBeenCalled();
      expect(printed).toBe("Failed: NO_CHROME - Google Chrome was not found on this computer.");
      expect(code).toBe(1);
    }, 3000);
    it("prints a fixed summary without the URL or server details", async () => {
      const { close, printed } = await probe(async () => { throw new Error("net::ERR at https://mail.secret.example"); });
      expect(close).toHaveBeenCalled();
      expect(printed).not.toMatch(/secret|net::/);
      expect(printed).toMatch(/^Failed:/);
    });
  });
});
