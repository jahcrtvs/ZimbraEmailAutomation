# Local AI benchmark

Machine: Intel i5-1135G7, 4 cores, 15.7 GB RAM, CPU only. Model: qwen2.5:3b-instruct, already loaded in memory for every run. Run with `node scripts/try-local.mjs` (set `TRY_HISTORY` to your `history.json` to use your own sent reports as examples).

## Results

| Run | Items | Total time | First sentence | Items using built-in rule |
|---|---|---|---|---|
| Before (run 1) | 9 | 13.1 s | n/a | n/a |
| Before (run 2) | 9 | 15.9 s | n/a | n/a |
| After, built-in examples only | 9 | 40.9 s | 12.1 s | 0 |
| After, own history as examples | 9 | 34.2 s | 10.4 s | 0 |
| After, own history, 13 items | 13 | 38.1 s | 7.5 s | 0 |
| After, own history, 13 items (again) | 13 | 41.3 s | 3.5 s | 0 |

Success criteria: a typical report in under 60 s (met, 34-41 s), and at most 1 in 10 items using the built-in rule (met, 0 of 9 and 0 of 13).

## What the numbers do not say

- The new version is **slower in total** than the old one (about 35-40 s against 13-16 s). The old version was fast because it did not do what was asked: it merged several items into one sentence, so there were fewer sentences than items and the report lost items. The new version writes one full sentence per item, and it writes the note before each sentence so the sentence stays on the right item. That is more text to produce on a CPU.
- The first sentence appears on screen after about 3-12 s, so the report fills in while it is generated.
- Times vary by several seconds from run to run on this machine.

## Findings that shaped the design

- Examples written into the system prompt were followed weakly: topics often came back as bare phrases (for example "Criteria API projections") and the output changed from run to run. The same examples shown as an earlier chat turn gave a full sentence for every item.
- Forcing the number of sentences with the reply schema is not enough. Without anchoring, 1-3 of 9 sentences per run were about a different item than their own (a dropped item shifted the rest, or an example sentence was copied into the wrong item). Having the model copy the note before each sentence brought that to 0 of 27 in a scratch test.
- The checks cannot catch every added detail. In the 13-item run a few sentences add generic reasons ("to improve performance", "to ensure data integrity") that the notes did not state. The checks catch invented numbers and names and sentences about the wrong item, not general filler. Read the report before sending it.

## Notes prompt evaluation

Run with `node scripts/eval-notes.mjs --models qwen2.5:3b-instruct --runs 3 --label name`. It sends 16 fixed note sets (68 items, `scripts/eval/notes-fixtures.json`) through the real `generate`, `--runs` times each, and writes every sentence and a hand-review sheet to `scripts/eval/out/`, which git ignores. `--only id,id` limits the sets and `--review N` sets the size of the review sheet. `EVAL_HISTORY=<history.json>` adds your own sent notes as a separate group that only the local model sees. `EVAL_CLOUD=gemini|groq` with `EVAL_CLOUD_KEY` runs the cloud path on the fixed sets only. Past reports are not used as examples, so runs can be compared.

Columns:

- **rejected**: items where the checks replaced the AI's sentence with the built-in one, or where no AI answered. Read from the note on the reply.
- **= rule**: items where the AI wrote the built-in sentence itself. Not a failure.
- **w/ added** and **added/sentence**: the share of AI sentences with at least one word that is not in their note, and the average number of such words. A word does not count if it is in the note in any tense or plural, is a technical term or a connector, or is a lead verb the prompt asks for ("Studied", "Fixed"). Items that say none, nothing, nil or n/a are not scored. Spelling corrections and number words ("2" to "two") do count as added, so the real figure is a little lower. A changed lead verb ("Continue by adding" for "add") is not seen.
- **s mean** and **s max**: seconds per report.

Targets: under 60 s per report, at most 10% of items rejected, and added words per sentence at least 50% below the first run (3.62), so 1.81 or less. The earlier benchmark counted any sentence equal to the built-in one against the 10% limit. The limit now applies to rejected items only.

### Model comparison

Current prompt before the changes below, 3 runs of the 16 sets.

| Model | Reports | Rejected | Added/sentence | Seconds per report | `many-items` set |
|---|---|---|---|---|---|
| qwen2.5:3b-instruct | 48 | 15.2% | 3.62 | 9.6 mean, 27.5 max | 26 s |
| gemma3:4b | 47 | 2.0% | 5.25 | 27.7 mean, 77.4 max | 65 s |
| qwen3.5:4b | 48 | 10.3% | 5.28 | 37.5 mean, 247 max | 74 s |

- One gemma report is left out: the computer went to sleep during it and it recorded over 8 hours.
- qwen3.5:4b thinks before it answers. As the app sent the request, it used the whole token limit on thinking and returned an empty reply. With `reasoning_effort: "none"` it works, and the app sends that for models whose name starts with `qwen3`. Two reports fell back completely, one of them after two timeouts (247 s), and it rejected most sentences in the `still-working-on` and `mixed-tense` sets.
- Both 4B models added about 45% more words than qwen2.5 and are about 3 times slower. The default stays qwen2.5:3b-instruct.

### Prompt changes

qwen2.5:3b-instruct, 3 runs of the 16 sets.

| Run | Rejected | = rule | w/ added | Added/sentence | Seconds per report |
|---|---|---|---|---|---|
| Before | 15.2% | 0% | 93.5% | 3.62 | 9.6 mean, 27.5 max |
| Examples rewritten | 0.0% | 4.4% | 20.8% | 0.23 | 13.7 mean, 42.1 max |
| And new prompt wording | 0.0% | 8.8% | 14.8% | 0.16 | 13.8 mean, 44.0 max |

- **The examples drove the padding.** Every model copied the built-in example sentences with their added detail, for example "covering how Java objects are mapped to database tables using ORM" for the note "hibernte lesson". Rewriting the 8 examples so each only restates its note cut the added words per sentence from 3.62 to 0.23 and the rejected share to 0.
- **The length rule asked for more words than a short note has.** "12 to 20 words" is now "a short note gets a short sentence of about 4 to 12 words", with a rule against adding a purpose, reason or detail. The new wording also removed "Plan to ..." from plans (6 sentences in the examples-only run, none after). The cloud prompt got the same rules. It was not run, since there was no key, and is only covered by text tests.
- **Sentences are now close to the built-in rule text.** 8.8% are identical, and they average about 5 words for a note of about 4. What the AI still adds is spelling fixes ("fixd duplcate reslt" becomes "Fixed the duplicate result."), capitalisation of technical names, and phrasing of longer notes.
- **Time per report went up** from 9.6 s to 13.8 s although the sentences are shorter. This is not explained. Times differ from run to run on this machine.
- **The cloud path now runs the same sentence checks as the local one,** and Groq uses a strict JSON schema. Neither was run against a real key.
