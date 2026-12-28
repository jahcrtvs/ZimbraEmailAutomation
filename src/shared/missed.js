import { toISODate } from "./time.js";

// The sentence every "you missed a digest" reminder mail contains.
export const REMINDER_PHRASE = "not submitted your daily digest";

// Emails older than this many calendar days are ignored.
export const MAIL_DAYS = 30;

const MON = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const DATE = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/gi;
// What may stand beside the dates on a line of the list: weekdays, bullets, numbering, brackets and joining words.
const FILLER = /\([^)]*\)|\b(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?|and|for|on)\b|\b\d{1,2}[.)]|[^a-z0-9]+/gi;
// Tags that end a line. Any other tag sits inside the text, sometimes in the middle of a word.
const BLOCK = /^(address|article|aside|blockquote|body|br|caption|center|dd|div|dl|dt|figure|footer|h[1-6]|head|header|hr|html|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|title|tr|ul)$/i;
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", comma: "," };
const decode = (entity, name) => {
  if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? entity;
  const code = Number("0" + name.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
};
export const plain = s => String(s || "")
  .replace(/<!--[\s\S]*?-->|<(style|script)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
  .replace(/<\/?([a-z][^\s/>]*)[^>]*>/gi, (tag, name) => BLOCK.test(name) ? "\n" : "")
  // After the tags, so that an encoded "<" stays text.
  .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, decode)
  .replace(/\s*\n\s*/g, "\n").replace(/[^\S\n]+/g, " ");

// The list is the dates on the sentence's own line and the lines of dates that follow. Whatever comes before it
// is skipped; the first other line after it ends it, so footer dates are not read.
function listedLines(text) {
  const [sentence, ...lines] = text.split("\n");
  const list = [sentence];
  let started = sentence.search(DATE) >= 0;
  for (const line of lines) {
    const only = !line.replace(DATE, "").replace(FILLER, "");
    if (only) { list.push(line); started ||= line.search(DATE) >= 0; }
    else if (started) break;
  }
  return list.join("\n");
}

// The days a reminder mail lists as missing (plain text or HTML), oldest first. Dates elsewhere in the mail are ignored.
export function parseMissedDates(mail, todayISO) {
  const found = new Set();
  const phrase = new RegExp(REMINDER_PHRASE.replaceAll(" ", "\\s+"), "i");
  for (const part of plain(mail).split(phrase).slice(1)) {
    const list = listedLines(part.split(/please\s+submit/i)[0]);
    for (const [, mon, day, year] of list.matchAll(DATE)) {
      const m = MON.indexOf(mon.toLowerCase());
      const d = new Date(+year, m, +day);
      // A day such as Feb 31 rolls over into the next month.
      if (d.getMonth() === m && toISODate(d) <= todayISO) found.add(toISODate(d));
    }
  }
  return [...found].sort();
}

// A scheduled digest may be for an earlier day than the one it is sent on.
export const digestDay = item => item.digestDate || item.date;

// The missed days that still need a digest. sent holds the days in History.
export function pendingMissed({ missed, sent, schedule }) {
  const done = new Set([...missed.dismissed, ...sent, ...schedule.filter(i => i.status === "scheduled").map(digestDay)]);
  return missed.dates.filter(d => !done.has(d));
}
