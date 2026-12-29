import { dueAt, toISODate } from "../shared/time.js";
import { digestDay } from "../shared/missed.js";

const HOUR = 36e5, LAST = "8:30 PM";

// On weekdays, at the time set in Settings, reminds the user to write today's digest, then again every hour
// until 8:30 PM while it is missing. Off unless turned on.
export function createAlarm({ store, notifications, now = () => new Date(), intervalMs = 30000, onAlarm = () => {} }) {
  let timer = null, last = null;
  function tick() {
    const { enabled, time } = store.read("settings").alarm;
    if (!enabled) return;
    const t = now(), today = toISODate(t);
    const due = dueAt(today, time);
    if (!due || due > t || t.getDay() === 0 || t.getDay() === 6) return;
    // Nothing to remind about on a day marked off, or once today's digest is sent or on its way.
    if (store.read("missed").dismissed.includes(today)) return;
    if (store.read("history").some(h => h.date === today)) return;
    if (store.read("schedule").some(i => digestDay(i) === today && ["scheduled", "prepared"].includes(i.status))) return;
    // The first reminder always goes off, even when set later than the last hour.
    const repeat = Math.max(0, Math.floor((Math.min(t, dueAt(today, LAST)) - due) / HOUR));
    const key = "alarm:" + today + (repeat ? ":" + repeat : "");
    // Kept here too, so clearing the list does not set the same alarm off again.
    if (key === last) return;
    const list = store.read("notifications");
    // Past the last hour (plus a late timer) only a first reminder may go off, not another after sleep or a restart.
    const started = k => k?.startsWith("alarm:" + today);
    if (t - dueAt(today, LAST) > 60000 && (started(last) || list.some(n => started(n.key)))) return;
    const said = list.some(n => n.key === key);
    last = key;
    if (said) return;
    try {
      notifications.add({ kind: "alarm", key, title: repeat ? "Your Daily Digest is still missing" : "Time for your Daily Digest", body: "Write today's notes and prepare the report in Zimbra." }, { show: true });
    } finally { onAlarm(today); }
  }
  // Runs from a timer: a failed read or save must not stop the next try.
  const safeTick = () => { try { tick(); } catch { /* try again next tick */ } };
  return {
    start() { timer = setInterval(safeTick, intervalMs); safeTick(); },
    stop() { clearInterval(timer); },
    tick
  };
}
