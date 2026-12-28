import { extname } from "node:path";
import { readDeck } from "./slides.js";
import { SLIDE_ROLES } from "../shared/slides.js";

const AI_PROVIDERS = ["gemini", "groq"];
const MODES = ["auto", "cloud", "template"];
const SAVEABLE =["history", "template", "settings", "draft"];

const wrap = fn => async (_e, ...args) => {
  try { return { ok: true, value: await fn(...args) }; }
  catch (e) { return { ok: false, error: { code: e.code || "ERROR", message: String(e.message || e) } }; }
};
const httpUrl = u => { let p; try { p = new URL(u); } catch { throw new Error("Invalid URL."); } if (!/^https?:$/.test(p.protocol)) throw new Error("Only http(s) URLs are allowed."); return u; };

export function registerIpc({ ipcMain, store, secrets, generator, scheduler, zimbra, send, update, shell, notifications, missed, pickSlides = async () => null, log = () => {}, onSettingsSaved = () => {} }) {
  const h = (ch, fn) => ipcMain.handle(ch, wrap(fn));
  const checkProvider = p => { if (!AI_PROVIDERS.includes(p)) throw new Error("Unknown provider."); return p; };
  // The renderer never supplies AI settings: what gets sent, and where, is decided from the stored settings.
  const ai = () => store.read("settings").ai;
  h("store:load", () => ({ ...store.readAll(), hasKey: { gemini: secrets.hasKey("gemini"), groq: secrets.hasKey("groq") } }));
  h("store:save", (name, data) => {
    if (!SAVEABLE.includes(name)) throw new Error("Cannot save " + name);
    store.write(name, data);
    // Settings such as start with Windows take effect now, not on the next launch.
    if (name === "settings") onSettingsSaved(store.read("settings"));
    return true;
  });
  h("schedule:upsert", item => scheduler.upsert(item));
  h("schedule:setStatus", (id, status) => scheduler.setStatus(id, status));
  h("ai:generate", ({ notes, template, profile, date, dateFormat, mode = "auto" }) => {
    if (!MODES.includes(mode)) throw new Error("Unknown mode.");
    // History is read here, never taken from the renderer, for the same reason as the AI settings.
    return generator.generate({ notes, template, profile, date, dateFormat, mode, ai: ai(), history: store.read("history"), onProgress: p => send("ai:progress", p) });
  });
  // The picked deck stays here between the two calls, so the page never sends a path or the slide text.
  let picked = null;
  h("slides:pick", async () => {
    const file = await pickSlides();
    if (!file) return null;
    picked = null;
    picked = { deck: await readDeck(file.data, extname(file.name)), fileName: file.name };
    return { fileName: file.name, slides: picked.deck.slides.length };
  });
  h("slides:sort", async ({ role, mode = "auto" } = {}) => {
    if (!SLIDE_ROLES.includes(role)) throw new Error("Unknown role.");
    if (!MODES.includes(mode)) throw new Error("Unknown mode.");
    if (!picked) throw Object.assign(new Error("Choose a presentation first."), { code: "NO_FILE" });
    const { profile, ai: settings } = store.read("settings");
    const r = await generator.sortSlides({ deck: picked.deck, role, fileName: picked.fileName, profile, ai: settings, mode });
    // Kept after needs-consent, so the answer does not need the file again.
    if (r.status === "ok") picked = null;
    return r;
  });
  h("ai:status", () => generator.localStatus(ai().local));
  h("ai:test", p => generator.testConnection(checkProvider(p), ai().geminiModel));
  h("ai:setKey", (key, p = "gemini") => { secrets.setKey(key, checkProvider(p)); return true; });
  // Page errors go to the same crash log. The page sends only text, and it is cut short.
  h("log:error", ({ where, message, stack } = {}) => { log("page " + String(where || "").slice(0, 40), String(stack || message).slice(0, 4000)); return true; });
  h("update:check", async () => {
    const u = await update.check();
    // Once per version, so the check every few hours does not repeat it.
    if (u.state !== "ok") {
      try { notifications.add({ kind: "update", key: "update:" + u.latest, title: "Daily Digest " + u.latest + " is available", body: u.state === "required" ? "This version is no longer supported. Download the update to keep using Daily Digest." : "Download it from the Daily Digest website." }); }
      catch (e) { log("notify", e); }
    }
    return u;
  });
  // The page may only add errors it already showed, and the text is cut short.
  h("notifications:addError", ({ title, body } = {}) => notifications.add({ kind: "error", title: String(title || "Something went wrong").slice(0, 120), body: String(body || "").slice(0, 500) }));
  h("notifications:markAllRead", () => notifications.markAllRead());
  h("notifications:clear", () => notifications.clear());
  h("missed:check", ({ auto } = {}) => missed.check({ auto: !!auto }));
  h("missed:dismiss", date => missed.dismiss(date));
  // The address comes from the checker, never from the renderer.
  h("update:download", async () => { await shell.openExternal(update.downloadUrl); return true; });
  // The Zimbra address is the saved one, never one the renderer sends.
  const zimbraUrl = () => httpUrl(store.read("settings").zimbra.url);
  h("zimbra:check", () => zimbra.checkSession(zimbraUrl()));
  h("zimbra:open", async () => { await zimbra.openPage(zimbraUrl()); return true; });
  h("zimbra:prepare", async ({ to, subject, body }) => {
    await zimbra.prepareMessage({ url: zimbraUrl(), to, subject, body }, n => send("prepare:step", n));
    return true;
  });
}
