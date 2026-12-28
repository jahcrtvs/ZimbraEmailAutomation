import { ZimbraError } from "./zimbra.errors.js";
import { SELECTORS } from "./zimbra.selectors.js";
import { parseEmails } from "../shared/time.js";
import { REMINDER_PHRASE, MAIL_DAYS, plain } from "../shared/missed.js";
export { ZimbraError };

// Runs inside the signed-in Zimbra page. A plain search: Zimbra marks mail read only when a request asks it to.
async function searchInPage({ origin, query, limit }) {
  // Checked here, in the same step as the request, so the tab cannot navigate in between.
  if (location.origin !== origin) return { moved: true };
  const token = window.csrfToken;
  const r = await fetch("/service/soap/SearchRequest", {
    method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", ...(token ? { "X-Zimbra-Csrf-Token": token } : {}) },
    body: JSON.stringify({
      Header: { context: { _jsns: "urn:zimbra", format: { type: "js" }, ...(token ? { csrfToken: token } : {}) } },
      Body: { SearchRequest: { _jsns: "urn:zimbraMail", types: "message", sortBy: "dateDesc", fetch: "all", html: 1, limit, query } }
    })
  });
  const body = await r.text().catch(() => "");
  let json = null;
  try { json = JSON.parse(body); } catch { /* not a SOAP reply */ }
  // An expired session can answer with the sign-in page.
  return { ok: r.ok, status: r.status, json, signIn: !json && /<input\b[^>]*\stype\s*=\s*["']?password(?![\w-])/i.test(body) };
}
// A mail is a tree of parts; only parts with text have content.
const partText = p => [p?.content, ...(p?.mp || []).map(partText)].filter(x => typeof x === "string").join("\n");
const truncated = p => Boolean(p.truncated) || (p.mp || []).some(truncated);
const originOf = page => new URL(page.url()).origin;

// Prepare-only: opens a New Message and fills To/Subject/Body. There is deliberately no code
// here that locates or activates the control that transmits a message.
export function createZimbra({ getContext, isOpen = () => true, selectors = SELECTORS }) {
  const has = (page, sel) => page.locator(sel).count().then(n => n > 0, () => false);
  // The server has other pages too (help, for one), so the signed-in mail tab comes first, then a tab under the
  // configured address, then a sign-in form. Among equals, a tab under the configured address wins.
  async function findTab(ctx, url) {
    // Zimbra changes the fragment as you move around, so it does not identify the tab.
    const base = url.split("#")[0], under = p => p.url().startsWith(base);
    const tabs = ctx.pages().filter(p => originOf(p) === new URL(url).origin).sort((a, b) => under(b) - under(a));
    const signIn = [];
    for (const p of tabs) {
      if (await has(p, selectors.passwordField)) signIn.push(p);
      else if (await has(p, selectors.mailMarker)) return p;
    }
    return tabs.find(under) || signIn[0];
  }
  async function getPage(url) {
    let ctx;
    try { ctx = await getContext(); }
    catch (e) { throw e instanceof ZimbraError ? e : new ZimbraError("UNREACHABLE", "Unable to connect to Chrome: " + String(e.message || e)); }
    // The origin to trust is fixed here, so a tab that moves later is refused rather than followed.
    let page = await findTab(ctx, url), origin = new URL(url).origin;
    if (!page) {
      // A freshly started Chrome has one blank tab: use it rather than leave it lying around.
      page = ctx.pages().find(p => p.url() === "about:blank") || (await ctx.newPage());
      await page.goto(url, { waitUntil: "domcontentloaded" });
      // The configured address may redirect to another origin while it first loads.
      origin = originOf(page);
    }
    await page.bringToFront();
    return { page, origin };
  }
  async function loggedIn(page) {
    await page.waitForSelector(`${selectors.mailMarker}, ${selectors.passwordField}`, { timeout: 20000 }).catch(() => {});
    if ((await page.locator(selectors.passwordField).count()) > 0) return false;
    return (await page.locator(selectors.mailMarker).count()) > 0;
  }
  async function findReminders({ page, origin }) {
    if (!(await loggedIn(page))) throw new ZimbraError("LOGIN", "Zimbra login required.");
    let r;
    try { r = await page.evaluate(searchInPage, { origin, query: `"${REMINDER_PHRASE}" not in:sent after:-${MAIL_DAYS + 1}d`, limit: 100 }); }
    catch (e) { throw new ZimbraError("SEARCH", "Could not search Zimbra: " + String(e.message || e).split("\n")[0]); }
    if (r.moved) throw new ZimbraError("SEARCH", "Could not search Zimbra: the tab moved to another address.");
    const found = r.json?.Body?.SearchResponse, fault = r.json?.Body?.Fault;
    const signedOut = r.status === 401 || /\.AUTH_/.test(fault?.Detail?.Error?.Code) ||
      (!found && (r.signIn || (await page.locator(selectors.passwordField).count()) > 0));
    if (signedOut) throw new ZimbraError("LOGIN", "Zimbra login required.");
    if (!r.ok || !found) throw new ZimbraError("SEARCH", "Could not search Zimbra: " + (fault?.Reason?.Text || "unexpected reply (" + r.status + ")"));
    if (found.more) throw new ZimbraError("SEARCH", "Too many reminder emails match to read them all, so some missed days could be left out.");
    return (found.m || []).map(m => {
      const at = Number(m.d), text = (m.mp || []).map(partText).join("\n");
      if (!(new Date(at).getTime() > 0) || truncated(m) || !plain(text).replace(/<[^>]*>/g, "").trim())
        throw new ZimbraError("SEARCH", "Could not read a reminder email: its date or text is missing or cut off.");
      return { at, text };
    });
  }
  return {
    async checkSession(url) { return (await loggedIn((await getPage(url)).page)) ? "connected" : "login"; },
    async openPage(url) { await getPage(url); },
    // The reminder mails about missing digests, as [{ at, text }]. An automatic check returns null when Zimbra
    // is not already open, so it never opens a window while the user is busy with something else.
    async readReminders({ url, auto = false }) {
      if (!auto) return findReminders(await getPage(url));
      const page = isOpen() && (await findTab(await getContext(), url));
      if (!page) return null;
      const origin = new URL(url).origin;
      try { return await findReminders({ page, origin }); }
      catch (e) { if (page.isClosed() || originOf(page) !== origin) return null; throw e; }
    },
    async prepareMessage({ url, to, subject, body }, onStep = () => {}) {
      const { page, origin } = await getPage(url);
      onStep(1);
      if (!(await loggedIn(page))) throw new ZimbraError("LOGIN", "Zimbra login required.");
      if (originOf(page) !== origin) throw new ZimbraError("COMPOSE", "Could not fill the Zimbra message: the tab moved to another address.");
      onStep(2);
      // Earlier compose tabs stay in the DOM hidden, so only visible matches count.
      const vis = sel => page.locator(sel).filter({ visible: true }).first();
      try {
        await page.locator(selectors.newMessage).first().click();
        // The To field runs autocomplete/bubble handlers: a bulk fill() gets clobbered and per-key
        // typing drops keystrokes while autocomplete is busy. Insert each address in one input
        // event, then press ";" so Zimbra commits it as a bubble.
        const toField = vis(selectors.to);
        const addrs = parseEmails(to);
        for (const addr of addrs) {
          await toField.focus();
          await page.keyboard.insertText(addr);
          await page.keyboard.press(";");
          await page.waitForTimeout(300);
        }
        // Read the To row back (bubble text and attributes) so a mangled address is never left silently.
        const seen = (await toField.evaluate(el => {
          const row = el.closest("tr") || el.parentElement?.parentElement || el;
          return [row.innerText, ...[...row.querySelectorAll("*")].flatMap(n => [...n.attributes].map(a => a.value))].join(" ");
        })).toLowerCase();
        const missing = addrs.filter(a => !seen.includes(a.toLowerCase()));
        if (missing.length) throw new Error("recipient not entered correctly: " + missing.join(", ") + ". Check the To field in Zimbra.");
        await vis(selectors.subject).fill(subject);
        await vis(`${selectors.body}, ${selectors.bodyFrame}`).waitFor();
        if (await vis(selectors.body).count()) await vis(selectors.body).fill(body);
        else await vis(selectors.bodyFrame).contentFrame().locator(selectors.bodyInFrame).first().fill(body);
      } catch (e) { throw new ZimbraError("COMPOSE", "Could not fill the Zimbra message: " + String(e.message || e).replace(/\x1b\[[0-9;]*m/g, "")); }
      onStep(3);
    }
  };
}
