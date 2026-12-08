import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import notes from "../../../src/main/prompts/notes.json";
import { PROMPT, LOCAL_PROMPT, KEEP_PLACEHOLDERS, SECTION_KEYS } from "../../../src/main/reply.js";
import { BUILT_IN_EXAMPLES } from "../../../src/main/examples.js";
import { addedWords } from "../../../src/main/check.js";

const sha = s => createHash("sha256").update(s).digest("hex");

// Fingerprints of the prompt text, to catch an accidental change. The placeholder line is as it was written in code
// before it moved into notes.json; the two prompts and the examples were reworded on purpose after the eval.
// Update these only when the wording is meant to change.
describe("prompt text", () => {
  it("has not changed by accident", () => {
    expect(sha(PROMPT)).toBe("f62d2caad6d525c74bb0676439d6423f23a0714647e8009c3c6edef1cbbaa455");
    expect(sha(LOCAL_PROMPT)).toBe("6dec93b989dd8036e69a07276d615034b7e32ca5fa883d2320523605eb10707c");
    expect(sha(KEEP_PLACEHOLDERS)).toBe("ab706764e980dc929e2dde4bdea0147db90da78d1169aea3ee07cdcf52152ce8");
    expect(sha(JSON.stringify(BUILT_IN_EXAMPLES))).toBe("4d05d2bdf75c5f4bbd2b3299f3a48ceeb4500f066393711cb6f18bd14d765655");
  });
});

// The model copies its examples, so an example that adds detail teaches it to add detail.
describe("built-in examples", () => {
  it("each adds at most two words beyond its own note", () => {
    for (const e of BUILT_IN_EXAMPLES) {
      expect(addedWords(e.item, e.sentence).length, `${e.item} -> ${e.sentence}`).toBeLessThanOrEqual(2);
    }
  });
});

// What the eval showed: a long word-count rule and a padded example in the prompt teach the model to pad.
describe("prompt wording", () => {
  const both = { cloud: PROMPT, local: LOCAL_PROMPT };

  it("does not ask for sentences of a dozen words or more", () => {
    for (const [name, text] of Object.entries(both)) expect(text, name).not.toMatch(/\b\d{2} to \d{2} words\b/);
  });
  it("asks for a sentence as short as the note", () => {
    for (const [name, text] of Object.entries(both)) {
      expect(text, name).toContain("Keep to the note's own words: a short note gets a short sentence of about 4 to 12 words.");
    }
  });
  it("tells the model not to add a purpose or reason", () => {
    expect(PROMPT).toContain('Never add a purpose, reason or detail the note does not give, such as "to ensure", "to improve", "correctly", "including" or "focusing on".');
    expect(LOCAL_PROMPT).toContain("Never add numbers, results, causes, purposes, people or tools the note does not mention.");
  });
  it("does not let the cloud model add what a note only implies", () => {
    expect(PROMPT).not.toMatch(/clearly imply/);
  });
  it("no longer contains the padded example sentence", () => {
    expect(PROMPT).not.toContain("covering how Java objects are mapped");
    expect(PROMPT).not.toContain("Use the context the keyword clearly implies");
  });
  it("states how blockers and plans are written", () => {
    expect(PROMPT).toContain("Blockers: state the problem in the present tense and do not add what is being done about it.");
    expect(PROMPT).toContain("Plans: the imperative with no timeframe");
    expect(LOCAL_PROMPT).toContain('Plans: an imperative such as "Continue ..." or "Complete ...", never "Plan to ...", with no timeframe.');
    expect(LOCAL_PROMPT).toContain("Blockers: state only the problem, in the present tense.");
  });
});

describe("notes.json", () => {
  it("holds each prompt as a list of lines and builds the prompt from them", () => {
    for (const key of ["cloud", "local"]) {
      expect(Array.isArray(notes[key]), key).toBe(true);
      expect(notes[key].every(l => typeof l === "string"), key).toBe(true);
    }
    expect(PROMPT).toBe(notes.cloud.join("\n") + "\n");
    expect(LOCAL_PROMPT).toBe(notes.local.join("\n") + "\n");
    expect(KEEP_PLACEHOLDERS).toBe(notes.keepPlaceholders + "\n");
  });
  it("holds the examples, each for a real section", () => {
    expect(BUILT_IN_EXAMPLES).toEqual(notes.examples);
    for (const e of notes.examples) {
      expect(SECTION_KEYS).toContain(e.section);
      expect(typeof e.item).toBe("string");
      expect(typeof e.sentence).toBe("string");
    }
  });
});
