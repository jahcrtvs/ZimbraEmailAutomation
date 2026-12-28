import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createStore } from "../../../src/main/store.js";
import { createNotifications } from "../../../src/main/notifications.js";
import { createMissed } from "../../../src/main/missed.js";

const now = new Date(2026, 11, 27, 9, 0);
const body = d => "you have not submitted your daily digest for: " + d + " Please submit";
let store, popups, mails, asked, missed;
beforeEach(() => {
  store = createStore(fs.mkdtempSync(path.join(os.tmpdir(), "dd-missed-")));
  popups = []; asked = [];
  mails = [{ at: now.getTime() - 864e5, text: body("Dec 24, 2026 Dec 23, 2026") }];
  const notifications = createNotifications({ store, now: () => now, popup: (t, b) => popups.push([t, b]) });
  missed = createMissed({ store, notifications, now: () => now, readReminders: async o => { asked.push(o); return mails; } });
});
afterEach(() => vi.unstubAllEnvs());
const turnOn = () => store.update("settings", s => ({ ...s, missed: { enabled: true } }));

describe("missed days", () => {
  it("is off by default and then never reads mail", async () => {
    await missed.check({ auto: true });
    expect(asked).toEqual([]);
  });
  it("saves the dates and tells the user once", async () => {
    turnOn();
    await missed.check({ auto: true }); await missed.check({ auto: true });
    expect(store.read("missed").dates).toEqual(["2026-12-23", "2026-12-24"]);
    expect(popups).toEqual([["You missed 2 daily digests", "Dec 23, Dec 24. Open Daily Digest to fill them in."]]);
    expect(asked[0]).toEqual({ auto: true });
  });
  it("only tells about days that still need a digest", async () => {
    turnOn();
    store.write("history", [{ id: "h", date: "2026-12-23" }]);
    await missed.check({});
    expect(popups[0]).toEqual(["You missed 1 daily digest", "Dec 24. Open Daily Digest to fill it in."]);
  });
  it("ignores reminder mails older than 30 days", async () => {
    turnOn();
    mails[0].at = now.getTime() - 31 * 864e5;
    expect((await missed.check({})).dates).toEqual([]);
  });
  it("keeps earlier dates when a mail is gone or Zimbra is not open, and drops them after 60 days", async () => {
    turnOn();
    store.write("missed", { dates: ["2026-10-01", "2026-12-10"], dismissed: ["2026-10-01"] });
    mails = null;
    expect(await missed.check({ auto: true })).toMatchObject({ checked: false, dates: ["2026-10-01", "2026-12-10"] });
    mails = [];
    expect(await missed.check({})).toEqual({ checked: true, dates: ["2026-12-10"], dismissed: [] });
  });
  it("keeps a dismissed day dismissed after the next check", async () => {
    turnOn();
    await missed.check({});
    expect(missed.dismiss("2026-12-24").dismissed).toEqual(["2026-12-24"]);
    expect((await missed.check({})).dismissed).toEqual(["2026-12-24"]);
    expect(() => missed.dismiss("../x")).toThrow();
  });
  it("keeps a day hidden before any mail lists it, and never announces it", async () => {
    turnOn();
    const listing = mails;
    mails = [];
    missed.dismiss("2026-12-24");
    expect((await missed.check({})).dismissed).toEqual(["2026-12-24"]);
    mails = listing;
    expect((await missed.check({})).dismissed).toEqual(["2026-12-24"]);
    expect(popups).toEqual([["You missed 1 daily digest", "Dec 23. Open Daily Digest to fill it in."]]);
  });
  it("keeps a day dismissed while the mail was being read", async () => {
    turnOn();
    await missed.check({});
    mails = new Proxy(mails, {});
    const p = missed.check({});
    missed.dismiss("2026-12-23");
    expect((await p).dismissed).toEqual(["2026-12-23"]);
  });
  it("saves and announces nothing when switched off during the search", async () => {
    turnOn();
    const p = missed.check({});
    store.update("settings", s => ({ ...s, missed: { enabled: false } }));
    expect(await p).toEqual({ checked: false, dates: [], dismissed: [] });
    expect(store.read("missed").dates).toEqual([]);
    expect(popups).toEqual([]);
  });
  it("drops the old result when switched off and on again during the search", async () => {
    turnOn();
    const p = missed.check({});
    store.update("settings", s => ({ ...s, missed: { enabled: false } }));
    turnOn();
    expect(await p).toEqual({ checked: false, dates: [], dismissed: [] });
    expect(store.read("missed").dates).toEqual([]);
    expect(popups).toEqual([]);
  });
  it("does not announce a day hidden during the search", async () => {
    turnOn();
    const p = missed.check({});
    missed.dismiss("2026-12-24");
    await p;
    expect(popups).toEqual([["You missed 1 daily digest", "Dec 23. Open Daily Digest to fill it in."]]);
  });
  it("keeps mail from midnight 30 calendar days back, as the search does, and nothing earlier", async () => {
    turnOn();
    mails[0].at = new Date(2026, 10, 27, 0, 0).getTime();
    expect((await missed.check({})).dates).toEqual(["2026-12-23", "2026-12-24"]);
    store.write("missed", { dates: [], dismissed: [] });
    mails[0].at -= 1;
    expect((await missed.check({})).dates).toEqual([]);
  });
  it("treats settings saved without the switch as switched off", async () => {
    turnOn();
    const p = missed.check({});
    expect(() => store.write("settings", { general: { defaultSendTime: "5:00 PM" } })).not.toThrow();
    turnOn();
    expect((await p).checked).toBe(false);
  });
  it("counts the 60 days by calendar across a clock change", async () => {
    vi.stubEnv("TZ", "America/New_York");
    const late = createMissed({ store, notifications: { add() {} }, readReminders: async () => [], now: () => new Date(2026, 11, 27, 23, 30) });
    turnOn();
    store.write("missed", { dates: ["2026-10-27", "2026-10-28"], dismissed: ["2026-10-28"] });
    expect(await late.check({})).toMatchObject({ dates: ["2026-10-28"], dismissed: ["2026-10-28"] });
  });
});
