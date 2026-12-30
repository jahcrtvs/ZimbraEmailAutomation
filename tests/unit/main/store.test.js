import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createStore, DEFAULTS } from "../../../src/main/store.js";

let dir, store;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "dd-store-")); store = createStore(dir); });

describe("store", () => {
  it("returns defaults when files are missing", () => {
    expect(store.read("history")).toEqual([]);
    expect(store.read("settings").email.defaultRecipient).toBe("manager@company.com");
    expect(store.read("template").body).toContain("TASK TODAY");
  });
  it("ships with no one's name in the profile", () => {
    expect(DEFAULTS().settings.profile).toEqual({ name: "", role: "" });
  });
  it("writes and reads back, leaving no temp file", () => {
    store.write("history", [{ id: "a" }]);
    expect(store.read("history")).toEqual([{ id: "a" }]);
    expect(fs.readdirSync(dir).filter(f => f.endsWith(".tmp"))).toEqual([]);
  });
  it("update applies a function atomically", () => {
    store.write("schedule", [{ id: "1", status: "scheduled" }]);
    const out = store.update("schedule", items => items.map(i => ({ ...i, status: "prepared" })));
    expect(out[0].status).toBe("prepared");
    expect(store.read("schedule")[0].status).toBe("prepared");
  });
  it("keeps each prepared day and the day marked off", () => {
    const prepared = [{ date: "2026-10-26", notes: { work: "a" } }, { date: "2026-10-27", notes: { work: "b" } }], off = prepared[1];
    store.write("draft", { notes: { work: "b" }, prepared, off });
    expect(store.read("draft")).toMatchObject({ prepared, off });
  });
  it("survives a corrupt file: defaults returned, bad file kept", () => {
    fs.writeFileSync(path.join(dir, "draft.json"), '{"notes": {"work": "abc"');
    expect(store.read("draft").notes.work).toBe("");
    expect(fs.existsSync(path.join(dir, "draft.json.bad"))).toBe(true);
  });
  it("rejects wrong-shape data (array expected)", () => {
    fs.writeFileSync(path.join(dir, "history.json"), '{"oops":true}');
    expect(store.read("history")).toEqual([]);
  });
  it("fills missing settings keys from defaults", () => {
    fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ profile: { name: "Ann" } }));
    const s = store.read("settings");
    expect(s.profile).toEqual({ name: "Ann", role: "" });
    expect(s.email.defaultSubject).toBe("Daily Digest - {date}");
  });
  it("keeps the draft date, and gives older drafts an empty one", () => {
    store.write("draft", { notes: { work: "a" }, date: "2026-10-27" });
    expect(store.read("draft").date).toBe("2026-10-27");
    store.write("draft", { notes: { work: "a" } });
    expect(store.read("draft").date).toBe("");
  });
  it("refuses unknown collections", () => {
    expect(() => store.read("nope")).toThrow(/unknown collection/);
    expect(() => store.write("nope", {})).toThrow(/unknown collection/);
  });
  it("readAll returns every collection", () => {
    expect(Object.keys(store.readAll()).sort()).toEqual(Object.keys(DEFAULTS()).sort());
  });
});
