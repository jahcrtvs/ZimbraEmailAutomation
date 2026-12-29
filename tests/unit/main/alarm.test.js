import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createStore } from "../../../src/main/store.js";
import { createNotifications } from "../../../src/main/notifications.js";
import { createAlarm } from "../../../src/main/alarm.js";

let store, clock, popups, alarm;
const turnOn = (time = "4:30 PM") => store.update("settings", s => ({ ...s, alarm: { enabled: true, time } }));
beforeEach(() => {
  store = createStore(fs.mkdtempSync(path.join(os.tmpdir(), "dd-alarm-")));
  // Wednesday
  clock = new Date(2026, 9, 28, 16, 31);
  popups = [];
  const notifications = createNotifications({ store, now: () => clock, popup: (t, b) => popups.push([t, b]) });
  alarm = createAlarm({ store, notifications, now: () => clock });
});

describe("alarm", () => {
  it("is off by default", () => {
    expect(store.read("settings").alarm.enabled).toBe(false);
    alarm.tick();
    expect(popups).toEqual([]);
  });
  it("goes off once at the set time and is listed as an alarm", () => {
    turnOn();
    clock = new Date(2026, 9, 28, 16, 29);
    alarm.tick();
    expect(popups).toEqual([]);
    clock = new Date(2026, 9, 28, 16, 30);
    alarm.tick(); alarm.tick();
    expect(popups).toHaveLength(1);
    expect(store.read("notifications")).toMatchObject([{ kind: "alarm", read: false, key: "alarm:2026-10-28" }]);
  });
  it("goes off again the next weekday", () => {
    turnOn();
    alarm.tick();
    clock = new Date(2026, 9, 29, 16, 31);
    alarm.tick();
    expect(popups).toHaveLength(2);
  });
  it("stays quiet on weekends", () => {
    turnOn();
    clock = new Date(2026, 9, 31, 16, 31);
    alarm.tick();
    expect(popups).toEqual([]);
  });
  it("stays quiet once today's digest is sent or scheduled", () => {
    turnOn();
    store.write("history", [{ id: "h", date: "2026-10-28", status: "sent" }]);
    alarm.tick();
    store.write("history", []);
    store.write("schedule", [{ id: "s", date: "2026-10-28", time: "5:00 PM", status: "scheduled" }]);
    alarm.tick();
    expect(popups).toEqual([]);
  });
  it("uses the time from Settings", () => {
    turnOn("5:00 PM");
    alarm.tick();
    expect(popups).toEqual([]);
  });
  it("reminds again every hour until 8:30 PM while the digest is missing", () => {
    turnOn();
    for (let m = 16 * 60; m < 24 * 60; m++) { clock = new Date(2026, 9, 28, 0, m); alarm.tick(); }
    expect(popups).toHaveLength(5);
    const at = store.read("notifications").map(n => n.key).reverse();
    expect(at).toEqual(["alarm:2026-10-28", "alarm:2026-10-28:1", "alarm:2026-10-28:2", "alarm:2026-10-28:3", "alarm:2026-10-28:4"]);
  });
  it("stops reminding once the digest is sent", () => {
    turnOn();
    alarm.tick();
    store.write("history", [{ id: "h", date: "2026-10-28", status: "sent" }]);
    clock = new Date(2026, 9, 28, 18, 0);
    alarm.tick();
    expect(popups).toHaveLength(1);
  });
  it("goes off once when set later than 8:30 PM", () => {
    turnOn("9:15 PM");
    for (let m = 21 * 60; m < 24 * 60; m++) { clock = new Date(2026, 9, 28, 0, m); alarm.tick(); }
    expect(popups).toHaveLength(1);
  });
  it("stays quiet after 8:30 PM once reminded, even after a gap or a restart", () => {
    turnOn();
    clock = new Date(2026, 9, 28, 17, 0);
    alarm.tick();
    const opened = [];
    const notifications = createNotifications({ store, now: () => clock, popup: (t, b) => popups.push([t, b]) });
    const restarted = createAlarm({ store, notifications, now: () => clock, onAlarm: d => opened.push(d) });
    clock = new Date(2026, 9, 28, 23, 0);
    alarm.tick(); restarted.tick();
    expect(popups).toHaveLength(1);
    expect(opened).toEqual([]);
  });
  it("stays quiet after a gap when the notifications were cleared", () => {
    turnOn();
    alarm.tick();
    store.write("notifications", []);
    clock = new Date(2026, 9, 28, 23, 0);
    alarm.tick();
    expect(popups).toHaveLength(1);
  });
  it("still gives the 8:30 PM reminder when the timer is a little late", () => {
    turnOn();
    alarm.tick();
    clock = new Date(2026, 9, 28, 20, 30, 30);
    alarm.tick();
    expect(popups).toHaveLength(2);
  });
  it("does not go off again right after the notifications are cleared", () => {
    turnOn();
    alarm.tick();
    store.write("notifications", []);
    alarm.tick();
    expect(popups).toHaveLength(1);
  });
  it("still goes off when another day's digest is scheduled for today", () => {
    turnOn();
    store.write("schedule", [{ id: "s", date: "2026-10-28", digestDate: "2026-10-26", time: "5:00 PM", status: "scheduled" }]);
    alarm.tick();
    expect(popups).toHaveLength(1);
  });
  it("stays quiet when today's digest is scheduled for tomorrow", () => {
    turnOn();
    store.write("schedule", [{ id: "s", date: "2026-10-29", digestDate: "2026-10-28", time: "9:00 AM", status: "scheduled" }]);
    alarm.tick();
    expect(popups).toEqual([]);
  });
  it("stays quiet on a day marked off", () => {
    turnOn();
    store.write("missed", { dates: [], dismissed: ["2026-10-28"] });
    alarm.tick();
    expect(popups).toEqual([]);
  });
  it("tells the app to open the check-in for that day", () => {
    turnOn();
    const opened = [];
    const notifications = createNotifications({ store, now: () => clock });
    createAlarm({ store, notifications, now: () => clock, onAlarm: d => opened.push(d) }).tick();
    expect(opened).toEqual(["2026-10-28"]);
  });
});
