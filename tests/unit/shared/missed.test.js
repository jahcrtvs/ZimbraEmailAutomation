import { describe, it, expect } from "vitest";
import { parseMissedDates, pendingMissed } from "../../../src/shared/missed.js";

const today = "2026-12-27";
const mail = `Hi Mark, This is a friendly reminder that you have not submitted your daily digest for the following date(s):
Dec 24, 2026 (Thu)
Dec 23, 2026 (Wed)
Dec 22, 2026 (Tue)
Please submit your daily digest as soon as possible.`;

describe("parseMissedDates", () => {
  it("reads the listed dates, oldest first", () => {
    expect(parseMissedDates(mail, today)).toEqual(["2026-12-22", "2026-12-23", "2026-12-24"]);
  });
  it("reads an HTML mail with tags inside the sentence and the dates", () => {
    const html = "<p>you have <b>not submitted your&nbsp;daily\n digest</b> for:</p><ul><li><b>Dec 24, <span>2026</span></b> (Thu)</li><li>December 3, 2026</li></ul>";
    expect(parseMissedDates(html, today)).toEqual(["2026-12-03", "2026-12-24"]);
  });
  it("ignores mails without the sentence and dates outside the list", () => {
    expect(parseMissedDates("Meeting on Dec 24, 2026", today)).toEqual([]);
    expect(parseMissedDates("Sent: Dec 26, 2026\n" + mail + "\nOn Dec 25, 2026 Joyce wrote:", today)).toEqual(["2026-12-22", "2026-12-23", "2026-12-24"]);
  });
  it("ignores impossible, future and repeated dates", () => {
    expect(parseMissedDates("not submitted your daily digest: Feb 31, 2026, Dec 28, 2026, Dec 1, 2026, Dec 1, 2026", today)).toEqual(["2026-12-01"]);
  });
  const intro = "you have not submitted your daily digest for: ";
  it("reads a date split by an inline tag", () => {
    expect(parseMissedDates(intro + "<span>Dec 24</span>, 2026", today)).toEqual(["2026-12-24"]);
  });
  it("decodes entities inside a date", () => {
    expect(parseMissedDates(intro + "Dec 24&#44;&nbsp;2026, Dec&#x20;23&comma; 2026", today)).toEqual(["2026-12-23", "2026-12-24"]);
  });
  it("finds the sentence when a tag splits a word", () => {
    expect(parseMissedDates("you have not sub<span>mitted</span> your daily digest for: Dec 24, 2026", today)).toEqual(["2026-12-24"]);
  });
  it("skips style, script and comment content", () => {
    const html = "<p>" + intro + "</p><style>/* please submit */</style><script>// please submit\n</script><!-- please submit --><p>Dec 24, 2026</p>";
    expect(parseMissedDates(html, today)).toEqual(["2026-12-24"]);
  });
  it("keeps blocks and lines apart, and still stops at the real please submit line", () => {
    const html = "<div>" + intro + "</div><div>Dec 23, 2026</div><div>Dec 24, 2026<br>Dec 22, 2026</div><p>Please <b>sub</b>mit today. Dec 1, 2026</p>";
    expect(parseMissedDates(html, today)).toEqual(["2026-12-22", "2026-12-23", "2026-12-24"]);
  });
  it("reads the whole list however long it is", () => {
    expect(parseMissedDates(intro + "(reminder) ".repeat(200) + "Dec 24, 2026 Please submit", today)).toEqual(["2026-12-24"]);
  });
  it.each([
    "Regards, HR\nOffice closed Dec 25, 2026",
    "Sent: Dec 25, 2026",
    "Thank you.\nDec 25, 2026",
    "Do not reply. " + "x ".repeat(500) + "\nLast updated Dec 25, 2026"
  ])("stops where the list ends without a please submit line: %s", footer => {
    expect(parseMissedDates(intro + "\nDec 24, 2026 (Thu)\n- Dec 23, 2026, Wednesday\n" + footer, today)).toEqual(["2026-12-23", "2026-12-24"]);
  });
  it("reads no footer date when nothing is listed", () => {
    expect(parseMissedDates(intro + "\nRegards, HR\nLast updated Dec 25, 2026", today)).toEqual([]);
  });
  it("reads a long list after a lead-in, with numbering, quoting and table cells", () => {
    const list = Array.from({ length: 20 }, (_, i) => `> ${i + 1}. Dec ${i + 1}, 2026 (Tue)`).join("\n");
    expect(parseMissedDates("you have not submitted your daily digest\nfor the following:\nDate\nDay\n" + list, today)).toHaveLength(20);
    expect(parseMissedDates("<p>" + intro + "</p><table><tr><td>Dec 23, 2026</td><td>Wed</td></tr><tr><td>Dec 24, 2026</td><td>Thu</td></tr></table>", today)).toHaveLength(2);
  });
  it("copes with nothing", () => { expect(parseMissedDates(undefined, today)).toEqual([]); });
});

describe("pendingMissed", () => {
  it("leaves out sent, scheduled and dismissed days, but not a cancelled one", () => {
    expect(pendingMissed({
      missed: { dates: ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"], dismissed: ["2026-12-24"] },
      sent: ["2026-12-22"],
      schedule: [{ status: "scheduled", digestDate: "2026-12-21" }, { status: "cancelled", digestDate: "2026-12-23" }]
    })).toEqual(["2026-12-23"]);
  });
});
