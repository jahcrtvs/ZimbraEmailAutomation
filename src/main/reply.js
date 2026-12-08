import notes from "./prompts/notes.json" with { type: "json" };

// The wording is in prompts/notes.json, one line per entry, so it can change without touching this code.
const fromLines = lines => lines.join("\n") + "\n";
export const PROMPT = fromLines(notes.cloud);
export const LOCAL_PROMPT = fromLines(notes.local);
export const KEEP_PLACEHOLDERS = fromLines([notes.keepPlaceholders]);

const labels = { work: "Today's Work", topics: "Topics / Lessons", progress: "Still Working On", blockers: "Blockers", tomorrow: "Tomorrow" };
export const notesText = n => Object.keys(labels).map(k => `${labels[k]}:\n${(n[k] || "").trim() || "(none)"}`).join("\n\n");

export const SECTION_KEYS = ["tasks", "topics", "weekly_plans", "blockers"];

// The examples as one earlier request and the answer the user wanted. A small model copies
// the length and structure of a previous answer far more reliably than it follows a rule.
const FIELD_OF = { tasks: "work", topics: "topics", weekly_plans: "tomorrow", blockers: "blockers" };
export function exampleExchange(examples) {
  if (!examples.length) return [];
  const notes = {}, reply = {};
  for (const k of SECTION_KEYS) {
    const of = examples.filter(e => e.section === k);
    notes[FIELD_OF[k]] = of.map(e => e.item).join("\n");
    reply[k] = of.map(e => ({ note: e.item, sentence: e.sentence }));
  }
  return [{ role: "user", content: "Notes:\n" + notesText(notes) }, { role: "assistant", content: JSON.stringify(reply) }];
}

export function parseReply(text, name = "Gemini", keys = SECTION_KEYS) {
  const cleaned = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let obj;
  try { obj = JSON.parse(cleaned); }
  catch {
    const a = cleaned.indexOf("{"), b = cleaned.lastIndexOf("}");
    try { obj = JSON.parse(a >= 0 && b > a ? cleaned.slice(a, b + 1) : ""); }
    catch { throw new Error(`${name} returned an unexpected response: not valid JSON`); }
  }
  const out = {};
  for (const k of keys) {
    // An entry may be a plain string or {note, sentence}; the note only anchors the model to its item.
    const v = (obj?.[k] ?? []);
    if (Array.isArray(v)) for (let i = 0; i < v.length; i++) if (v[i] && typeof v[i] === "object" && typeof v[i].sentence === "string") v[i] = v[i].sentence;
    if (!Array.isArray(v) || v.some(x => typeof x !== "string")) throw new Error(`${name} returned an unexpected response: "${k}" must be a list of text`);
    out[k] = v.map(x => x.trim()).filter(Boolean);
  }
  if (!Object.values(out).some(a => a.length)) throw new Error(`${name} returned an unexpected response: no items`);
  return out;
}
