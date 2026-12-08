import { noteItems, EMPTY_NOTES } from "../../src/shared/report.js";
import { addedWords, addedWordsRate } from "../../src/main/check.js";

// Section titles of the default template, in order, and the key each is filled from.
const SECTIONS = [["TASK TODAY", "tasks"], ["PLANS FOR THE WEEK", "weekly_plans"], ["TOPICS", "topics"], ["BLOCKERS", "blockers"]];
const AI_SOURCES = new Set(["local", "gemini", "groq"]);
// There is nothing in a "none" item to reword, so any sentence for it adds words. It is left out of the added-words score.
const NOTHING = /^\s*(none|nothing|nil|n\/a)\W*$/i;
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);

// How many sentences the checks replaced with the built-in one. The reply's note says so, which is the only place it
// shows: a rejected sentence and one the AI wrote word for word like the built-in one look the same in the report.
export function rejectedCount({ source, note, items }) {
  if (!AI_SOURCES.has(source)) return items;
  return Number(note?.match(/^(\d+) of \d+ sentences/)?.[1] ?? 0);
}

// Lines each rendered sentence up with the note item it was written for.
// A section with a different number of sentences than items cannot be lined up: it is skipped and reported.
export function sentencesOf(notes, blocks) {
  const items = noteItems({ ...EMPTY_NOTES, ...notes });
  const pairs = [], mismatched = [];
  for (const [title, key] of SECTIONS) {
    if (!items[key].length) continue;
    const block = blocks.find(b => b.type === "section" && b.title === title);
    if (!block || block.items.length !== items[key].length) { mismatched.push(key); continue; }
    block.items.forEach((sentence, index) => pairs.push({ section: key, index, item: items[key][index], sentence }));
  }
  return { pairs, mismatched };
}

// vars: the built-in sentences for the same notes. A sentence equal to its built-in one is a fallback.
export function scoreRun({ notes, vars, result }) {
  const { pairs, mismatched } = sentencesOf(notes, result.blocks);
  const items = noteItems({ ...EMPTY_NOTES, ...notes });
  const fromAi = AI_SOURCES.has(result.source);
  const total = sum(Object.values(items), l => l.length);
  const scored = pairs.map(p => {
    const fallback = !fromAi || p.sentence === vars[p.section]?.[p.index];
    const unscored = !fallback && NOTHING.test(p.item);
    return { ...p, fallback, ...(unscored && { unscored }), added: fallback || unscored ? [] : addedWords(p.item, p.sentence) };
  });
  const rejected = rejectedCount({ source: result.source, note: result.note, items: total });
  return {
    source: result.source,
    note: result.note ?? null,
    items: total,
    lost: sum(mismatched, k => items[k].length),
    mismatched,
    rejected,
    // Built-in text the AI wrote itself: it agrees with the rule, so the checks had nothing to replace.
    same: Math.max(0, scored.filter(p => p.fallback).length - rejected),
    pairs: scored
  };
}

// runs: [{ seconds, scored }]. Added words are counted on the AI's own sentences only.
export function summarise(runs) {
  const pairs = runs.flatMap(r => r.scored.pairs);
  const ai = addedWordsRate(pairs.filter(p => !p.fallback && !p.unscored).map(p => ({ item: p.item, sentence: p.sentence })));
  const items = sum(runs, r => r.scored.items), lost = sum(runs, r => r.scored.lost);
  const fallbacks = pairs.filter(p => p.fallback).length;
  const rejected = sum(runs, r => r.scored.rejected), same = sum(runs, r => r.scored.same);
  const seconds = runs.map(r => r.seconds);
  return {
    reports: runs.length, items, fallbacks, lost,
    fallbackRate: items ? (fallbacks + lost) / items : 0,
    rejected, same,
    rejectedRate: items ? (rejected + lost) / items : 0,
    sameRate: items ? same / items : 0,
    mismatched: sum(runs, r => r.scored.mismatched.length),
    aiSentences: ai.sentences, withAdded: ai.withAdded, addedRate: ai.rate, addedMean: ai.mean,
    secondsMean: seconds.length ? sum(seconds, s => s) / seconds.length : 0,
    secondsMax: Math.max(0, ...seconds)
  };
}

// The same items every time, spread over all of them, so the hand review compares like with like.
export function reviewKeys(fixtures, n) {
  const all = fixtures.flatMap(f => {
    const items = noteItems({ ...EMPTY_NOTES, ...f.notes });
    return SECTIONS.flatMap(([, key]) => items[key].map((item, index) => ({ id: f.id, section: key, index, item })));
  });
  return n >= all.length ? all : Array.from({ length: n }, (_, i) => all[Math.floor(i * all.length / n)]);
}
