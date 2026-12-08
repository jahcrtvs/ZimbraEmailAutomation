import { describe, it, expect } from "vitest";
import { PROMPT, LOCAL_PROMPT, exampleExchange, parseReply } from "../../../src/main/reply.js";

describe("parseReply with {note, sentence} entries", () => {
  it("takes the sentence of each entry and still accepts plain strings", () => {
    const text = JSON.stringify({ tasks: [{ note: "fixed login", sentence: "Fixed the login page." }, "Wrote tests."], topics: [], weekly_plans: [], blockers: [] });
    expect(parseReply(text, "The local model").tasks).toEqual(["Fixed the login page.", "Wrote tests."]);
  });
  it("rejects an entry without a text sentence", () => {
    const text = JSON.stringify({ tasks: [{ note: "x" }], topics: [], weekly_plans: [], blockers: [] });
    expect(() => parseReply(text, "The local model")).toThrow(/must be a list of text/);
  });
});

describe("local prompt", () => {
  it("is much shorter than the cloud prompt and asks for one sentence per note", () => {
    expect(LOCAL_PROMPT.length).toBeLessThan(PROMPT.length * 0.8);
    expect(LOCAL_PROMPT).toContain("exactly one sentence");
    expect(LOCAL_PROMPT).toContain('{"tasks":[],"topics":[],"weekly_plans":[],"blockers":[]}');
  });
  it("does not contain the notes marker, so the fixed text stays cacheable", () => {
    expect(LOCAL_PROMPT).not.toContain("Notes:");
  });
  it("still asks the cloud model for the same JSON shape", () => {
    expect(PROMPT).toContain("Return ONLY JSON with exactly these keys, each an array of strings:");
    expect(PROMPT).toContain('{"tasks":[],"topics":[],"weekly_plans":[],"blockers":[]}');
  });
});

describe("exampleExchange", () => {
  it("is empty when there are no examples", () => {
    expect(exampleExchange([])).toEqual([]);
  });
  it("shows the examples as a past request and the answer the user wanted", () => {
    const ex = [
      { section: "tasks", item: "fixed login", sentence: "Fixed the login page." },
      { section: "weekly_plans", item: "review lesson", sentence: "Review today's lesson." },
      { section: "tasks", item: "wrote tests", sentence: "Wrote the unit tests." }
    ];
    const [user, assistant, ...rest] = exampleExchange(ex);
    expect(rest).toEqual([]);
    expect(user.role).toBe("user");
    expect(user.content.startsWith("Notes:\n")).toBe(true);
    expect(user.content).toContain("Today's Work:\nfixed login\nwrote tests");
    expect(user.content).toContain("Tomorrow:\nreview lesson");
    expect(user.content).toContain("Blockers:\n(none)");
    expect(assistant.role).toBe("assistant");
    expect(JSON.parse(assistant.content)).toEqual({
      tasks: [{ note: "fixed login", sentence: "Fixed the login page." }, { note: "wrote tests", sentence: "Wrote the unit tests." }],
      topics: [], weekly_plans: [{ note: "review lesson", sentence: "Review today's lesson." }], blockers: []
    });
  });
});
