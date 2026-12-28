import { MAIL_DAYS, parseMissedDates, pendingMissed } from "../shared/missed.js";
import { toISODate, fromISODate, fmtShort } from "../shared/time.js";

const KEEP_DAYS = 60;

// Finds the days Zimbra's reminder mails say are missing. Only the dates are kept, never the mail.
export function createMissed({ store, notifications, readReminders, now = () => new Date() }) {
  const pending = missed => pendingMissed({ missed, sent: store.read("history").map(h => h.date), schedule: store.read("schedule") });

  let offs = 0;
  store.onWrite((name, data) => { if (name === "settings" && !data.missed.enabled) offs++; });

  // auto: only look when Zimbra is already open.
  async function check({ auto = false } = {}) {
    if (!store.read("settings").missed.enabled) return { checked: false, ...store.read("missed") };
    const offsAtStart = offs;
    const mails = await readReminders({ auto });
    // The switch may have been turned off, even briefly, while the mail was being read.
    if (!mails || offs !== offsAtStart) return { checked: false, ...store.read("missed") };
    const t = now(), today = toISODate(t);
    const daysAgo = n => new Date(t.getFullYear(), t.getMonth(), t.getDate() - n);
    // Whole calendar days, as the search counts them.
    const found = mails.filter(m => m.at >= daysAgo(MAIL_DAYS)).flatMap(m => parseMissedDates(m.text, today));
    const oldest = toISODate(daysAgo(KEEP_DAYS));
    let before;
    const missed = store.update("missed", old => {
      before = new Set(old.dates);
      const dates = [...new Set([...old.dates, ...found])].filter(d => d >= oldest).sort();
      // A day can be hidden before any mail lists it, so hidden days are not tied to dates.
      return { dates, dismissed: old.dismissed.filter(d => d >= oldest) };
    });
    const fresh = pending(missed).filter(d => !before.has(d));
    if (fresh.length) {
      const one = fresh.length === 1;
      notifications.add({
        kind: "reminder", key: "missed:" + fresh.join(","), title: `You missed ${fresh.length} daily digest${one ? "" : "s"}`,
        body: `${fresh.map(d => fmtShort(fromISODate(d))).join(", ")}. Open Daily Digest to fill ${one ? "it" : "them"} in.`
      }, { show: true });
    }
    return { checked: true, ...missed };
  }
  function dismiss(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new Error("Invalid date.");
    return store.update("missed", m => ({ ...m, dismissed: [...new Set([...m.dismissed, date])] }));
  }
  return { check, dismiss };
}
