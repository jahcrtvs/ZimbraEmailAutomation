// Usage: node scripts/probe-reminders.mjs https://mail.company.local [chrome-profile folder]
// Quit Daily Digest first: this opens Chrome with the app's profile (default %APPDATA%\Daily Digest\chrome-profile).
// Sign in if needed, press Enter here, and it runs the app's own reminder search once. It prints only counts and
// dates, never mail text, subjects or addresses, and saves nothing.
import { chromium } from "playwright-core";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { findChrome } from "../src/main/chrome.js";
import { createZimbra, ZimbraError } from "../src/main/zimbra.js";
import { createMissed } from "../src/main/missed.js";
import { parseMissedDates } from "../src/shared/missed.js";
import { toISODate } from "../src/shared/time.js";
const url = process.argv[2];
if (!url) { console.error("Usage: node scripts/probe-reminders.mjs <zimbra-address> [chrome-profile folder]"); process.exit(1); }
const profile = process.argv[3] || join(process.env.APPDATA, "Daily Digest", "chrome-profile");
let ctx, rl;
try {
  const executablePath = findChrome();
  // Without a path Playwright would open the app's profile in its own Chromium.
  if (!executablePath) throw new ZimbraError("NO_CHROME", "Google Chrome was not found on this computer.");
  ctx = await chromium.launchPersistentContext(profile, { executablePath, headless: false, viewport: null });
  await (ctx.pages()[0] || (await ctx.newPage())).goto(url);
  rl = createInterface({ input: process.stdin, output: process.stdout });
  // A question left open when input ends never settles by itself.
  const ended = new AbortController();
  rl.once("close", () => ended.abort());
  await rl.question("Sign in if needed, then press Enter here.", { signal: ended.signal });
  const mails = await createZimbra({ getContext: async () => ctx }).readReminders({ url });
  const today = toISODate(new Date());
  console.log("Emails found:", mails.length);
  for (const m of mails) console.log(toISODate(new Date(m.at)), "->", parseMissedDates(m.text, today).join(", ") || "no days read");
  // The app's own age limits, on a store that lives only in memory.
  let saved = { dates: [], dismissed: [] };
  const store = {
    onWrite() {},
    read: name => ({ missed: saved, settings: { missed: { enabled: true } }, history: [], schedule: [] })[name],
    update: (_name, fn) => (saved = fn(saved))
  };
  const { dates } = await createMissed({ store, notifications: { add() {} }, readReminders: async () => mails }).check();
  console.log("Missed days the app would keep:", dates.join(", ") || "none");
} catch (e) {
  // Error messages can carry the address, server details or mail text.
  console.error(e.code === "NO_CHROME" ? "Failed: NO_CHROME - Google Chrome was not found on this computer."
    : `Failed: ${e instanceof ZimbraError ? e.code : "UNEXPECTED"} - the reminder search did not finish.`);
  process.exitCode = 1;
} finally {
  rl?.close();
  await ctx?.close().catch(() => {});
}
