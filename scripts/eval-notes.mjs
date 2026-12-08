// Scores the daily-notes prompt on a fixed set of note sets. Not part of the test suite: it calls a real model.
// Usage: node scripts/eval-notes.mjs [--models a,b] [--runs 3] [--only id,id] [--review 10] [--label name]
//   Local models run through Ollama. Without --models the default model is used.
//   EVAL_HISTORY=<history.json> adds your own sent notes as a separate group. They are only sent to the local model.
//   EVAL_CLOUD=gemini|groq with EVAL_CLOUD_KEY=<key> runs the cloud path on the committed sets only.
// Columns: "rejected" is the share of items where the checks replaced the AI's sentence (or no AI answered);
// "= rule" is the share where the AI wrote the built-in sentence itself; the added-word columns count the AI's other sentences.
// Writes the sentences and a hand-review sheet to scripts/eval/out/, which git ignores.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createGenerator } from "../src/main/generate.js";
import { DEFAULT_LOCAL } from "../src/shared/ai.js";
import { DEFAULT_TEMPLATE, EMPTY_NOTES, buildVars } from "../src/shared/report.js";
import { fromISODate } from "../src/shared/time.js";
import { scoreRun, summarise, reviewKeys } from "./eval/score.mjs";

const { values: o } = parseArgs({
  options: { models: { type: "string" }, runs: { type: "string", default: "3" }, only: { type: "string" }, review: { type: "string", default: "10" }, label: { type: "string", default: "eval" } }
});
const nRuns = Math.max(1, parseInt(o.runs, 10) || 3);
const only = o.only ? new Set(o.only.split(",")) : null;
const cloud = process.env.EVAL_CLOUD;
if (cloud && !["gemini", "groq"].includes(cloud)) { console.error("EVAL_CLOUD must be gemini or groq."); process.exit(1); }
if (cloud && !process.env.EVAL_CLOUD_KEY) { console.error("EVAL_CLOUD needs EVAL_CLOUD_KEY."); process.exit(1); }

const fixtures = JSON.parse(fs.readFileSync(new URL("./eval/notes-fixtures.json", import.meta.url), "utf8")).filter(f => !only || only.has(f.id));
const own = !cloud && process.env.EVAL_HISTORY
  ? JSON.parse(fs.readFileSync(process.env.EVAL_HISTORY, "utf8")).filter(h => h?.status === "sent" && h.notes).slice(0, 10).map((h, i) => ({ id: "history-" + (i + 1), group: "history", notes: h.notes }))
  : [];
const sets = [...fixtures.map(f => ({ ...f, group: "fixtures" })), ...own];
if (!sets.length) { console.error("No note sets to run."); process.exit(1); }

const aiFor = (local, provider) => ({ local, fallback: { provider, auto: true }, geminiModel: "flash", privacyTerms: "" });
const targets = cloud
  ? [{ label: "cloud:" + cloud, mode: "cloud", ai: aiFor(DEFAULT_LOCAL, cloud) }]
  : (o.models ? o.models.split(",") : [DEFAULT_LOCAL.model]).map(model => ({ label: model, mode: "auto", local: true, ai: aiFor({ ...DEFAULT_LOCAL, model }, "none") }));

const g = createGenerator({ getKey: () => process.env.EVAL_CLOUD_KEY || null });
const profile = { name: "Test User", role: "Trainee" };
const date = new Date().toISOString().slice(0, 10);

const results = [];
for (const t of targets) {
  if (t.local) await g.warmUp(t.ai.local);
  const runs = [];
  let unavailable = null;
  console.error(`\n${t.label}: ${nRuns} run(s) of ${sets.length} sets`);
  for (let run = 1; run <= nRuns; run++) {
    for (const set of sets) {
      const notes = { ...EMPTY_NOTES, ...set.notes };
      const vars = buildVars(notes, profile, fromISODate(date), "long");
      const t0 = Date.now();
      // History is left out on purpose, so every run sees the same built-in examples.
      const result = await g.generate({ notes, template: DEFAULT_TEMPLATE, profile, date, dateFormat: "long", ai: t.ai, mode: t.mode, history: [] });
      const seconds = (Date.now() - t0) / 1000;
      if (result.status !== "ok") throw new Error(`${t.label}: unexpected status "${result.status}" for ${set.id}`);
      if (result.source === "template" && !unavailable) unavailable = result.note;
      runs.push({ id: set.id, group: set.group, run, seconds, scored: scoreRun({ notes, vars, result }) });
      process.stderr.write(".");
    }
  }
  console.error("");
  results.push({ ...t, runs, unavailable });
}

const pct = x => (x * 100).toFixed(0).padStart(3) + " %";
const row = (name, ...cols) => String(name).padEnd(26) + cols.map(c => String(c).padStart(10)).join("");
console.log(row("model / group", "reports", "items", "rejected", "= rule", "AI sent.", "w/ added", "added/sen", "s mean", "s max"));
for (const r of results) {
  for (const group of [...new Set(r.runs.map(x => x.group))]) {
    const s = summarise(r.runs.filter(x => x.group === group));
    console.log(row(`${r.label} / ${group}`, s.reports, s.items, pct(s.rejectedRate), pct(s.sameRate), s.aiSentences, pct(s.addedRate), s.addedMean.toFixed(2), s.secondsMean.toFixed(1), s.secondsMax.toFixed(1)));
    if (s.mismatched) console.log(`  ${s.mismatched} section(s) had a different number of sentences than notes; their items count as rejected.`);
  }
  if (r.unavailable) console.log(`  Not from the AI: ${r.unavailable}`);
}

const outDir = fileURLToPath(new URL("./eval/out/", import.meta.url));
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const base = path.join(outDir, `${o.label}-${stamp}`);
fs.writeFileSync(base + ".json", JSON.stringify({ date, runs: nRuns, results }, null, 2));

// The same items for every model and every prompt, so two reviews can be compared.
const keys = reviewKeys(fixtures, parseInt(o.review, 10) || 0);
const sheet = keys.map((k, n) => {
  const lines = results.map(r => {
    const p = r.runs.find(x => x.id === k.id && x.run === 1)?.scored.pairs.find(x => x.section === k.section && x.index === k.index);
    const mark = !p ? "(no sentence)" : p.fallback ? "(built-in rule text) " + p.sentence : p.sentence + (p.added.length ? `  [added: ${p.added.join(", ")}]` : "");
    return `- ${r.label}: ${mark}`;
  });
  return [`### ${n + 1}. ${k.id} / ${k.section}: "${k.item}"`, ...lines, "- Verdict (faithful / padded / wrong item):", ""].join("\n");
});
fs.writeFileSync(base + "-review.md", `# Hand review, run 1\n\n${sheet.join("\n")}`);
console.log(`\nSaved to scripts/eval/out/${o.label}-${stamp}.json and -review.md`);
