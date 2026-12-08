import { describe, it, expect } from "vitest";
import fixtures from "../../../scripts/eval/notes-fixtures.json";
import { EMPTY_NOTES, hasNotes, noteItems } from "../../../src/shared/report.js";

const REQUIRED = ["keyword", "phrase", "typo", "lowercase-tech", "progress", "blockers", "none-blocker", "empty-sections", "homework", "padding-prone", "numbers", "many-items", "names", "bullets", "long-note"];

describe("eval note fixtures", () => {
  it("has about 15 sets with unique ids", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(15);
    expect(new Set(fixtures.map(f => f.id)).size).toBe(fixtures.length);
  });
  it("uses only the known note fields, as text, and never an empty set", () => {
    for (const f of fixtures) {
      expect(Object.keys(f.notes).every(k => k in EMPTY_NOTES), f.id).toBe(true);
      expect(Object.values(f.notes).every(v => typeof v === "string"), f.id).toBe(true);
      expect(hasNotes(f.notes), f.id).toBe(true);
    }
  });
  it("covers every case the plan lists", () => {
    const covered = new Set(fixtures.flatMap(f => f.covers));
    expect(REQUIRED.filter(tag => !covered.has(tag))).toEqual([]);
  });
  it("gives every set at least one item the AI has to write", () => {
    for (const f of fixtures) {
      const items = noteItems({ ...EMPTY_NOTES, ...f.notes });
      expect(Object.values(items).flat().length, f.id).toBeGreaterThan(0);
    }
  });
});
