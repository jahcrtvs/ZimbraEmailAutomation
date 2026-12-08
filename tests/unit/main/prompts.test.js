import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import notes from "../../../src/main/prompts/notes.json";
import { PROMPT, LOCAL_PROMPT, KEEP_PLACEHOLDERS, SECTION_KEYS } from "../../../src/main/reply.js";
import { BUILT_IN_EXAMPLES } from "../../../src/main/examples.js";
import { addedWords } from "../../../src/main/check.js";

const sha = s => createHash("sha256").update(s).digest("hex");

// Fingerprints of the prompt text. The prompts and placeholder line are as they were written in code before they
// moved into notes.json; the examples were rewritten on purpose. Change these only when the wording is meant to change.
describe("prompt text", () => {
  it("has not changed by accident", () => {
    expect(sha(PROMPT)).toBe("2e23f9d8f459e1b686aa5bebc72fbace12a77b8aafdc6c089409e65acaad1f15");
    expect(sha(LOCAL_PROMPT)).toBe("7a50eefc0eda4b3e9d33c2fde6a0d941398a5f5547fcb4eedcfbcde2c22922f5");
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
