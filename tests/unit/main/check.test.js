import { describe, it, expect } from "vitest";
import { inventsFacts, coversItem, applyChecks, addedWords, addedWordsRate } from "../../../src/main/check.js";

describe("coversItem", () => {
  it("accepts a sentence that rewords its own item, despite tense and typos", () => {
    expect(coversItem("fixed duplicate result", "Fixed the duplicate results in the query.")).toBe(true);
    expect(coversItem("advcance study", "Continue advanced study of the next topics.")).toBe(true);
    expect(coversItem("cannot connect to database", "Unable to connect to the database from the application.")).toBe(true);
    expect(coversItem("completed execie 5", "Completed exercise 5, verifying its behavior.")).toBe(true);
  });
  it("rejects a sentence about something else", () => {
    expect(coversItem("criteria query", "Continued work on the office repository, focusing on data access methods.")).toBe(false);
  });
  it("accepts any sentence for a 'nothing to report' item", () => {
    for (const none of ["none", "nothing", "nil"]) expect(coversItem(none, "There are no blockers at this time.")).toBe(true);
  });
  it("cannot judge an item made only of filler words, so it accepts", () => {
    expect(coversItem("continue", "Continue work on the repository.")).toBe(true);
  });
});

describe("inventsFacts", () => {
  it("accepts a sentence that only rewords the item", () => {
    expect(inventsFacts("fixed duplicate result", "Fixed the duplicate query results in the repository.")).toBe(false);
  });
  it("rejects a number the item does not state, and accepts one it does", () => {
    expect(inventsFacts("fixed login bug", "Fixed the login bug within 3 hours.")).toBe(true);
    expect(inventsFacts("fixed 2 bugs", "Fixed 2 bugs in the login page.")).toBe(false);
  });
  it("rejects a name the item does not mention", () => {
    expect(inventsFacts("emailed boss", "Emailed Cruz about the issue.")).toBe(true);
    expect(inventsFacts("asked Cruz for review", "Asked Cruz to review the changes.")).toBe(false);
  });
  it("allows well-known technical terms and the item's own words in any case", () => {
    expect(inventsFacts("lesson in hibernate", "Studied the Hibernate lesson, covering how Java objects map to database tables using ORM.")).toBe(false);
    expect(inventsFacts("hql vs criteria", "Studied the difference between HQL and Criteria queries.")).toBe(false);
  });
  it("does not treat the first word or a lower-case word as a name", () => {
    expect(inventsFacts("wrote tests", "Wrote unit tests for the service methods.")).toBe(false);
  });
});

describe("addedWords", () => {
  it("finds nothing when the sentence only rewords its item", () => {
    expect(addedWords("fixed duplicate result", "Fixed the duplicate results.")).toEqual([]);
  });
  it("ignores tense and plural changes", () => {
    expect(addedWords("wrote unit tests", "Wrote the unit tests.")).toEqual([]);
    expect(addedWords("studying joins", "Studied joins.")).toEqual([]);
    expect(addedWords("criteria query", "Worked on the criteria queries.")).toEqual([]);
  });
  it("lists the words that are not in the item, in order", () => {
    expect(addedWords("worked on office repository", "Worked on the office repository to improve performance and ensure data integrity."))
      .toEqual(["improve", "performance", "ensure", "data", "integrity"]);
  });
  it("counts an added number", () => {
    expect(addedWords("fixed login bug", "Fixed the login bug within 3 hours.")).toEqual(["within", "3", "hours"]);
  });
  it("does not count technical terms, in any case", () => {
    expect(addedWords("lesson", "Studied the Hibernate lesson.")).toEqual([]);
    expect(addedWords("lesson in HIBERNATE", "Studied the Hibernate lesson.")).toEqual([]);
  });
  it("does not count a word that only shares a prefix with an item word", () => {
    expect(addedWords("fixed data", "Fixed the database.")).toEqual(["database"]);
  });
  it("keeps a placeholder from the item without counting it", () => {
    expect(addedWords("sent report to [NAME_1]", "Sent the report to [NAME_1].")).toEqual([]);
  });
});

describe("addedWordsRate", () => {
  it("reports the share of sentences with an added word and the mean per sentence", () => {
    const r = addedWordsRate([
      { item: "fixed bug", sentence: "Fixed the bug." },
      { item: "fixed bug", sentence: "Fixed the bug to improve performance." }
    ]);
    expect(r).toEqual({ sentences: 2, withAdded: 1, rate: 0.5, mean: 1 });
  });
  it("returns zeros for no sentences", () => {
    expect(addedWordsRate([])).toEqual({ sentences: 0, withAdded: 0, rate: 0, mean: 0 });
  });
});

const items = { tasks: ["fixed login", "wrote tests"], topics: [], weekly_plans: [], blockers: [] };
const builtIn = { tasks: ["Fixed login.", "Wrote tests."], topics: [], weekly_plans: [], blockers: [], date: "x" };
const reply = tasks => ({ tasks, topics: [], weekly_plans: [], blockers: [] });

describe("applyChecks", () => {
  it("keeps good sentences", () => {
    const r = applyChecks({ items, parsed: reply(["Fixed the login page.", "Wrote the unit tests."]), builtIn });
    expect(r).toEqual({ parsed: reply(["Fixed the login page.", "Wrote the unit tests."]), fallbacks: 0, total: 2 });
  });
  it("replaces only the sentence that fails", () => {
    const r = applyChecks({ items, parsed: reply(["Fixed login in 3 hours.", "Wrote the unit tests."]), builtIn });
    expect(r.parsed.tasks).toEqual(["Fixed login.", "Wrote the unit tests."]);
    expect(r.fallbacks).toBe(1);
  });
  it("uses the built-in rules for a whole section whose sentence count is wrong", () => {
    const r = applyChecks({ items, parsed: reply(["Only one."]), builtIn });
    expect(r.parsed.tasks).toEqual(["Fixed login.", "Wrote tests."]);
    expect(r.fallbacks).toBe(2);
  });
  it("replaces blank sentences", () => {
    const r = applyChecks({ items, parsed: reply(["Fixed the login page.", "   "]), builtIn });
    expect(r.parsed.tasks).toEqual(["Fixed the login page.", "Wrote tests."]);
  });
  it("aligns a partial reply by prefix and uses built-in rules for the rest", () => {
    const r = applyChecks({ items, parsed: reply(["Fixed the login page."]), builtIn, partial: true });
    expect(r.parsed.tasks).toEqual(["Fixed the login page.", "Wrote tests."]);
    expect(r.fallbacks).toBe(1);
  });
  it("does not trust a partial reply that has more sentences than items", () => {
    const r = applyChecks({ items, parsed: reply(["A.", "B.", "C."]), builtIn, partial: true });
    expect(r.parsed.tasks).toEqual(["Fixed login.", "Wrote tests."]);
  });
  it("replaces a sentence that is about a different item than its own", () => {
    const r = applyChecks({ items, parsed: reply(["Fixed the login page.", "Studied the Hibernate lesson on mapping."]), builtIn });
    expect(r.parsed.tasks).toEqual(["Fixed the login page.", "Wrote tests."]);
    expect(r.fallbacks).toBe(1);
  });
  it("returns empty sections as empty and counts only real items", () => {
    const r = applyChecks({ items, parsed: reply(["Fixed the login page.", "Wrote the unit tests."]), builtIn });
    expect(r.parsed.topics).toEqual([]);
    expect(r.total).toBe(2);
  });
});
