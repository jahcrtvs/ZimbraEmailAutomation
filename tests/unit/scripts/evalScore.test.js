import { describe, it, expect } from "vitest";
import { sentencesOf, scoreRun, summarise, reviewKeys } from "../../../scripts/eval/score.mjs";
import { buildVars, render, DEFAULT_TEMPLATE, EMPTY_NOTES } from "../../../src/shared/report.js";
import { fromISODate } from "../../../src/shared/time.js";

const notes = { ...EMPTY_NOTES, work: "fixed login\nwrote tests", topics: "lesson in hibernate" };
const vars = buildVars(notes, { name: "T", role: "R" }, fromISODate("2026-12-08"), "long");
const blocksWith = patch => render(DEFAULT_TEMPLATE, { ...vars, ...patch });

describe("sentencesOf", () => {
  it("pairs each sentence with the note item it was written for", () => {
    const { pairs, mismatched } = sentencesOf(notes, blocksWith({}));
    expect(pairs.map(p => [p.section, p.index, p.item])).toEqual([
      ["tasks", 0, "fixed login"], ["tasks", 1, "wrote tests"], ["topics", 0, "lesson in hibernate"]
    ]);
    expect(mismatched).toEqual([]);
  });
  it("skips a section whose sentence count differs from its item count and says which", () => {
    const { pairs, mismatched } = sentencesOf(notes, blocksWith({ tasks: ["Only one."] }));
    expect(pairs.map(p => p.section)).toEqual(["topics"]);
    expect(mismatched).toEqual(["tasks"]);
  });
});

describe("scoreRun", () => {
  const ai = ["Fixed the login page to improve speed.", vars.tasks[1]];
  it("marks a sentence equal to the built-in one as a fallback, and lists what the others added", () => {
    const r = scoreRun({ notes, vars, result: { source: "local", blocks: blocksWith({ tasks: ai }) } });
    expect(r.pairs.map(p => p.fallback)).toEqual([false, true, true]);
    expect(r.pairs[0].added).toEqual(["page", "improve", "speed"]);
    expect(r.pairs[1].added).toEqual([]);
  });
  it("counts every sentence as a fallback when the reply did not come from an AI", () => {
    const r = scoreRun({ notes, vars, result: { source: "template", blocks: blocksWith({ tasks: ai }) } });
    expect(r.pairs.every(p => p.fallback)).toBe(true);
  });
});

describe("an item that says there is nothing", () => {
  const nothing = { ...EMPTY_NOTES, work: "fixed login", blockers: "none" };
  const nothingVars = buildVars(nothing, { name: "T", role: "R" }, fromISODate("2026-12-08"), "long");
  const run = word => scoreRun({
    notes: { ...nothing, blockers: word }, vars: { ...nothingVars, blockers: [word] },
    result: { source: "local", blocks: render(DEFAULT_TEMPLATE, { ...nothingVars, blockers: ["No blockers were encountered today."] }) }
  });
  it("is not scored, because any sentence for it adds words", () => {
    for (const word of ["none", "Nothing.", "nil", "N/A"]) {
      expect(run(word).pairs.find(p => p.section === "blockers"), word).toMatchObject({ fallback: false, unscored: true, added: [] });
    }
  });
  it("is left out of the added-words totals but still counts as an item", () => {
    const s = summarise([{ seconds: 1, scored: run("none") }]);
    expect(s).toMatchObject({ items: 2, aiSentences: 0, withAdded: 0, addedRate: 0 });
  });
  it("does not exempt a real blocker", () => {
    const real = scoreRun({ notes, vars, result: { source: "local", blocks: blocksWith({ tasks: ["Fixed the login page to improve speed.", vars.tasks[1]] }) } });
    expect(real.pairs[0].unscored).toBeUndefined();
  });
});

describe("summarise", () => {
  const withAi = scoreRun({ notes, vars, result: { source: "local", blocks: blocksWith({ tasks: ["Fixed the login page to improve speed.", vars.tasks[1]] }) } });
  const builtIn = scoreRun({ notes, vars, result: { source: "template", blocks: blocksWith({}) } });
  it("totals fallbacks, added words and time over all reports", () => {
    const s = summarise([{ seconds: 10, scored: withAi }, { seconds: 30, scored: builtIn }]);
    expect(s).toMatchObject({ reports: 2, items: 6, fallbacks: 5, aiSentences: 1, withAdded: 1, addedRate: 1, addedMean: 3, secondsMean: 20, secondsMax: 30, mismatched: 0 });
    expect(s.fallbackRate).toBeCloseTo(5 / 6);
  });
  it("counts items lost to a mismatched section", () => {
    const lost = scoreRun({ notes, vars, result: { source: "local", blocks: blocksWith({ tasks: ["Only one."] }) } });
    expect(summarise([{ seconds: 5, scored: lost }]).mismatched).toBe(1);
  });
  it("returns zeros for no reports", () => {
    expect(summarise([])).toMatchObject({ reports: 0, items: 0, fallbackRate: 0, addedRate: 0, secondsMean: 0, secondsMax: 0 });
  });
});

describe("reviewKeys", () => {
  const fixtures = [{ id: "a", notes: { work: "x\ny" } }, { id: "b", notes: { topics: "z" } }, { id: "c", notes: { work: "p\nq\nr" } }];
  it("picks items spread evenly over all of them, the same ones every time", () => {
    expect(reviewKeys(fixtures, 3)).toEqual([
      { id: "a", section: "tasks", index: 0, item: "x" },
      { id: "b", section: "topics", index: 0, item: "z" },
      { id: "c", section: "tasks", index: 1, item: "q" }
    ]);
  });
  it("returns every item when asked for more than there are", () => {
    expect(reviewKeys(fixtures, 50)).toHaveLength(6);
  });
});
