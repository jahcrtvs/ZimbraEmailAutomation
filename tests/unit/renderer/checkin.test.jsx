// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, act, cleanup } from "@testing-library/react";
import { App } from "../../../src/renderer/src/App.jsx";
import { useApp } from "../../../src/renderer/src/useApp.js";
import { DEFAULTS } from "../../../src/main/store.js";
import { toISODate, fromISODate, fmt } from "../../../src/shared/time.js";

const noop = () => () => {};
const ago = n => { const d = new Date(); d.setDate(d.getDate() - n); return toISODate(d); };
const today = ago(0), monday = ago(7);
const blocks = [{ type: "section", title: "TASK TODAY", items: ["Done."] }];

// A fake main process that keeps what is saved, so opening the app again acts like a restart.
let disk, open, generate, missed, errors;
beforeEach(() => {
  disk = DEFAULTS();
  disk.settings.app.onboarded = true;
  generate = vi.fn(async () => ({ status: "ok", source: "local", note: null, blocks }));
  missed = {
    check: vi.fn(async () => ({ checked: true, dates: [monday], dismissed: [] })),
    dismiss: vi.fn(async d => (disk.missed = { dates: disk.missed.dates, dismissed: [...disk.missed.dismissed, d] }))
  };
  errors = vi.fn(async () => []);
  window.api = {
    store: { load: async () => ({ ...structuredClone(disk), hasKey: { gemini: false, groq: false } }), save: async (name, data) => { disk[name] = structuredClone(data); return true; } },
    schedule: { onChanged: noop, upsert: async item => (disk.schedule = [...disk.schedule.filter(i => i.id !== item.id), structuredClone(item)]) },
    zimbra: { onStep: noop, check: async () => "connected", prepare: async () => true },
    onGenerateProgress: noop,
    notifications: { onChanged: noop, addError: errors, markAllRead: async () => [] },
    checkin: { onOpen: cb => { open = cb; return () => {}; }, ready: () => {} },
    missed,
    generate: (...x) => generate(...x)
  };
});
afterEach(() => { cleanup(); delete window.api; });

const start = async () => { render(<App />); await screen.findByRole("button", { name: /New Digest/ }); };
const restart = async () => { cleanup(); await start(); };
const ask = (date = today, auto = false) => act(() => open({ date, auto }));
const dialog = () => screen.queryByRole("dialog");
const box = () => dialog().querySelector("textarea");
const type = v => fireEvent.change(box(), { target: { value: v } });
const click = name => fireEvent.click(screen.getByRole("button", { name }));
const question = text => expect(screen.getByRole("textbox", { name: new RegExp(text.replace("?", "\\?")) })).toBe(box());
const half = (date, work = "half written") => { disk.draft = { notes: { ...disk.draft.notes, work }, date, report: null }; };
const pagehide = () => act(async () => { window.dispatchEvent(new Event("pagehide")); });
const sent = (date, notes) => ({ id: date, date, time: "5:00 PM", recipient: "a@b.co", status: "sent", blocks, notes });

describe("check-in questions", () => {
  it("asks five questions in order, with Back and Skip, then writes the report", async () => {
    await start();
    await ask(today, true);
    question("What did you work on today?");
    expect(screen.getByRole("button", { name: /Next/ }).disabled).toBe(true);
    type("fixed login bug"); click(/Next/);
    question("Did you learn or study anything?");
    click(/Back/);
    expect(box().value).toBe("fixed login bug");
    click(/Next/); click(/Skip/);
    question("What is still unfinished?");
    type("report filters"); click(/Next/);
    question("Is anything blocking you?");
    click(/Skip/);
    question("What will you work on next?");
    type("finish filters");
    await act(async () => click(/Write my report/));
    expect(generate.mock.calls[0][0]).toMatchObject({ date: today, notes: { work: "fixed login bug", topics: "", progress: "report filters", blockers: "", tomorrow: "finish filters" } });
    expect(dialog()).toBeNull();
    expect(screen.getByText("Done.")).toBeTruthy();
  });
  it("words the questions for an earlier day, shows the last plan and has no day off", async () => {
    disk.history = [sent(ago(9), { tomorrow: "write the tests" }), sent(ago(10), { tomorrow: "older plan" })];
    await start();
    await ask(monday);
    question("What did you work on that day?");
    expect(screen.getByText("write the tests")).toBeTruthy();
    expect(screen.queryByText("older plan")).toBeNull();
    expect(screen.queryByRole("button", { name: "I'm off today" })).toBeNull();
  });
  it("keeps the notes and offers Try Again when the report cannot be written", async () => {
    generate = vi.fn(async () => { throw new Error("model stopped"); });
    await start();
    await ask();
    type("work");
    for (let i = 0; i < 4; i++) click(/Next|Skip/);
    await act(async () => click(/Write my report/));
    expect(screen.getByRole("button", { name: "Try Again" })).toBeTruthy();
    expect(screen.getByDisplayValue("work")).toBeTruthy();
  });
});

describe("check-in saving and keys", () => {
  it("saves typed answers at once when the page goes away, and continues them after a restart", async () => {
    await start();
    await ask();
    type("typed just now");
    await pagehide();
    expect(disk.draft).toMatchObject({ date: today, notes: { work: "typed just now" } });
    await restart();
    await ask();
    expect(box().value).toBe("typed just now");
  });
  it("Ctrl+Enter goes to the next question instead of generating, and Ctrl+N changes nothing", async () => {
    await start();
    await ask();
    type("work");
    await act(async () => { fireEvent.keyDown(box(), { key: "n", ctrlKey: true }); });
    expect(box().value).toBe("work");
    await act(async () => { fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true }); });
    expect(generate).not.toHaveBeenCalled();
    question("Did you learn or study anything?");
    await act(async () => { fireEvent.keyDown(document.body, { key: "Enter", ctrlKey: true }); });
    expect(generate).not.toHaveBeenCalled();
  });
});

describe("check-in and unfinished work", () => {
  it("does not open by itself over another day's notes", async () => {
    half(monday);
    await start();
    await ask(today, true);
    expect(dialog()).toBeNull();
  });
  it("does not open by itself over another dialog", async () => {
    await start();
    fireEvent.click(await screen.findByRole("button", { name: "Zimbra Connected" }));
    const before = dialog().textContent;
    await ask(today, true);
    expect(dialog().textContent).toBe(before);
  });
  it("reopens a half-answered check-in for the same day", async () => {
    half(today);
    await start();
    await ask(today, true);
    expect(box().value).toBe("half written");
  });
  it("replaces an empty window left from an earlier day", async () => {
    await start();
    await ask(monday);
    await ask(today, true);
    question("What did you work on today?");
  });
  it("asks before replacing another day, keeping it or clearing it", async () => {
    half(monday);
    await start();
    await ask();
    expect(screen.getByText(new RegExp("unfinished digest for " + fmt(fromISODate(monday))))).toBeTruthy();
    click("Keep it");
    expect(dialog()).toBeNull();
    expect(screen.getByDisplayValue("half written")).toBeTruthy();
    await ask();
    click("Replace it");
    expect(box().value).toBe("");
    question("What did you work on today?");
  });
  it("shows a report already written for that day instead of the questions", async () => {
    disk.draft = { notes: { ...disk.draft.notes, work: "w" }, date: today, report: { blocks } };
    await start();
    await ask();
    expect(dialog()).toBeNull();
    expect(screen.getByText("Done.")).toBeTruthy();
  });
});

describe("check-in and a report being written", () => {
  const writeReport = async date => {
    await ask(date);
    type("work");
    for (let i = 0; i < 4; i++) click(/Next|Skip/);
    await act(async () => click(/Write my report/));
  };
  it("drops the old report when another day replaces it", async () => {
    let done;
    generate = vi.fn(() => new Promise(r => { done = r; }));
    await start();
    await writeReport(monday);
    await ask();
    click("Replace it");
    await act(async () => done({ status: "ok", source: "local", note: null, blocks }));
    question("What did you work on today?");
    expect(screen.queryByText("Done.")).toBeNull();
  });
  it("leaves the cloud question on screen until it is answered", async () => {
    generate = vi.fn(async () => ({ status: "needs-consent", provider: "groq", failure: { message: "no local AI" }, preview: { text: "work", chars: 4 } }));
    await start();
    await writeReport(monday);
    await ask();
    expect(screen.getByText(/Send your notes to Groq/)).toBeTruthy();
  });
  it("does not leave another page when the report for today is already written", async () => {
    await start();
    await writeReport(today);
    click(/Templates/);
    await ask(today, true);
    expect(screen.queryByText("Done.")).toBeNull();
    await ask();
    expect(screen.getByText("Done.")).toBeTruthy();
  });
});

describe("finished notes do not block today", () => {
  const notes = () => ({ ...disk.draft.notes, work: "half written" });
  const opensEmpty = async () => {
    await start();
    await ask(today, true);
    expect(box().value).toBe("");
    question("What did you work on today?");
  };
  it("after they were sent", async () => {
    half(monday);
    disk.history = [sent(monday, notes())];
    await opensEmpty();
  });
  it("when an old day's digest is scheduled for today", async () => {
    half(monday);
    disk.schedule = [{ id: "s", date: today, digestDate: monday, time: "11:59 PM", recipient: "a@b.co", subject: "S", status: "scheduled", blocks, createdAt: "x", notes: notes() }];
    await opensEmpty();
  });
  it("after the day was marked off", async () => {
    half(monday);
    disk.missed = { dates: [], dismissed: [monday] };
    disk.draft.off = { date: monday, notes: notes() };
    await opensEmpty();
  });
  it("but notes changed after that day was sent still do", async () => {
    half(monday, "something new");
    disk.history = [sent(monday, notes())];
    await start();
    await ask(today, true);
    expect(dialog()).toBeNull();
  });
});

describe("day off", () => {
  it("is recorded and closes the window, and keeps the typed text for the same day", async () => {
    await start();
    await ask();
    type("half a thought");
    await act(async () => click("I'm off today"));
    expect(missed.dismiss).toHaveBeenCalledWith(today);
    expect(dialog()).toBeNull();
    await ask();
    expect(box().value).toBe("half a thought");
  });
  it("stays open with an error when it cannot be saved", async () => {
    missed.dismiss = vi.fn(async () => { throw new Error("disk full"); });
    await start();
    await ask();
    await act(async () => click("I'm off today"));
    expect(dialog()).not.toBeNull();
    expect(screen.getByText(/disk full/)).toBeTruthy();
    expect(errors).toHaveBeenCalledWith("Could not mark the day off", "disk full");
  });
});

describe("missed day search", () => {
  // The Check now button is card 2D's, so the action is called straight from the app.
  let app;
  const startHook = async () => {
    const Harness = () => { app = useApp(); return null; };
    render(<Harness />);
    await waitFor(() => expect(app.ready).toBe(true));
  };
  it("stores what was found and clears the busy flag", async () => {
    let done;
    missed.check = vi.fn(() => new Promise(r => { done = r; }));
    await startHook();
    act(() => { app.a.checkMissed(); });
    expect(app.s.checkingMissed).toBe(true);
    await act(async () => done({ checked: true, dates: [monday], dismissed: [] }));
    expect(app.s.checkingMissed).toBe(false);
    expect(app.s.missed).toEqual({ dates: [monday], dismissed: [] });
    expect(missed.check).toHaveBeenCalledWith({ auto: false });
  });
  it("shows and records a signed-out or refused search", async () => {
    missed.check = async () => { throw { code: "LOGIN", message: "Zimbra login required." }; };
    await startHook();
    await act(() => app.a.checkMissed());
    expect(app.s.checkingMissed).toBe(false);
    expect(app.s.toast.message).toMatch(/Zimbra login required/);
    expect(errors).toHaveBeenCalledWith("Could not check for missed days", "Zimbra login required.");
  });
});

it("Write digest in Notifications opens the questions for that day", async () => {
  disk.notifications = [{ id: "1", kind: "alarm", title: "Time for your Daily Digest", body: "", at: fromISODate(monday).toISOString(), read: false }];
  await start();
  click(/Notifications/);
  click("Write digest");
  question("What did you work on that day?");
});

const writeReportFor = async date => {
  await ask(date);
  type("work");
  for (let i = 0; i < 4; i++) click(/Next|Skip/);
  await act(async () => click(/Write my report/));
};
const item = (status, digestDate, notes) => ({ id: "i", date: today, digestDate, time: "11:59 PM", recipient: "a@b.co", subject: "S", status, blocks, createdAt: "x", notes });
const emptyNotes = work => ({ ...DEFAULTS().draft.notes, work });
const replacePrompt = () => screen.queryByText("You have an unfinished digest");

describe("the hourly reminder and what the user is doing", () => {
  it("does not open over Templates, so an unsaved edit survives", async () => {
    await start();
    click(/Templates/);
    fireEvent.change(document.querySelector("textarea"), { target: { value: "my unsaved format" } });
    await ask(today, true);
    expect(dialog()).toBeNull();
    expect(document.querySelector("textarea").value).toBe("my unsaved format");
  });
  it("does not open over Settings, so an unsaved edit survives", async () => {
    await start();
    click(/Settings/);
    fireEvent.change(screen.getByDisplayValue(disk.settings.email.defaultSubject), { target: { value: "my unsaved subject" } });
    await ask(today, true);
    expect(dialog()).toBeNull();
    expect(screen.getByDisplayValue("my unsaved subject")).toBeTruthy();
  });
  it("opens over another page without leaving it", async () => {
    await start();
    click(/History/);
    const before = document.querySelector("main").textContent;
    await ask(today, true);
    expect(dialog()).not.toBeNull();
    expect(document.querySelector("main").textContent).toBe(before);
  });
  it("leaves the keyboard in the field being typed in", async () => {
    await start();
    const field = screen.getByRole("textbox", { name: /Topics/ });
    act(() => field.focus());
    await ask(today, true);
    expect(dialog()).not.toBeNull();
    expect(document.activeElement).toBe(field);
  });
  it("moves to the answer box once the user presses Next", async () => {
    await start();
    await ask(today, true);
    type("work"); click(/Next/);
    expect(document.activeElement).toBe(box());
  });
  it("focuses the answer box when the user opens the window", async () => {
    await start();
    await ask(today, true);
    await ask();
    expect(document.activeElement).toBe(box());
  });
});

describe("notes that changed after they went into a digest", () => {
  const scheduleToday = async date => {
    disk.settings.general.defaultSendTime = "11:59 PM";
    await start();
    await writeReportFor(date);
    click(/Schedule Send/);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Schedule" })));
  };
  it("keeps the notes a digest was scheduled from, and replaces them silently", async () => {
    await scheduleToday(monday);
    expect(disk.schedule[0].notes.work).toBe("work");
    await pagehide();
    await restart();
    await ask(today, true);
    expect(box().value).toBe("");
  });
  it("are not erased when the scheduled digest has other words", async () => {
    half(monday, "new words");
    disk.schedule = [item("scheduled", monday, emptyNotes("old words"))];
    await start();
    await ask(today, true);
    expect(dialog()).toBeNull();
    expect(screen.getByDisplayValue("new words")).toBeTruthy();
    await ask();
    click("Keep it");
    expect(screen.getByDisplayValue("new words")).toBeTruthy();
  });
  it("are not erased when a prepared item has other words", async () => {
    half(monday, "new words");
    disk.schedule = [item("prepared", monday, emptyNotes("old words"))];
    await start();
    await ask();
    expect(replacePrompt()).not.toBeNull();
  });
  it("count as finished when the prepared item has the same words", async () => {
    half(monday, "same");
    disk.schedule = [item("prepared", monday, emptyNotes("same"))];
    await start();
    await ask(today, true);
    expect(box().value).toBe("");
  });
});

describe("Send Now, prepared but not marked sent", () => {
  const prepare = async date => {
    await start();
    await writeReportFor(date);
    click("Send Now");
    await act(async () => click(/Prepare in Zimbra/));
    click("Close");
  };
  it("lets the next day's window open in the same session", async () => {
    await prepare(monday);
    await ask(today, true);
    expect(box().value).toBe("");
  });
  it("lets the next day's window open after a restart", async () => {
    await prepare(monday);
    await pagehide();
    await restart();
    await ask(today, true);
    expect(box().value).toBe("");
  });
  it("does not ask again about today after a restart", async () => {
    await prepare(today);
    await pagehide();
    await restart();
    await ask(today, true);
    expect(dialog()).toBeNull();
  });
});

describe("Write digest for a day that already has one", () => {
  it.each([
    ["sent", () => { disk.history = [sent(monday, emptyNotes("w"))]; }],
    ["scheduled", () => { disk.schedule = [item("scheduled", monday, emptyNotes("w"))]; }]
  ])("warns first when it was %s, and can still write another", async (_, seed) => {
    seed();
    await start();
    await ask(monday);
    expect(screen.getByText(/was already/)).toBeTruthy();
    expect(dialog().querySelector("textarea")).toBeNull();
    click("Write another");
    question("What did you work on that day?");
  });
  it("closes on Cancel and changes nothing", async () => {
    disk.history = [sent(monday, emptyNotes("w"))];
    half(today, "today's words");
    await start();
    await ask(monday);
    click("Cancel");
    expect(dialog()).toBeNull();
    expect(screen.getByDisplayValue("today's words")).toBeTruthy();
  });
});

it("does not replace the slides window while the slides are being sorted", async () => {
  let done;
  window.api.slides = { pick: async () => ({ fileName: "a.pptx", slides: 1 }), sort: () => new Promise(r => { done = r; }) };
  await start();
  click("Import slides");
  await act(async () => click(/Choose file/));
  await act(async () => click("Add to notes"));
  await ask();
  expect(screen.getByRole("button", { name: /Add to notes/ })).toBeTruthy();
  await act(async () => done({ status: "ok", source: "local", draft: { topics: ["from slides"] } }));
  expect(screen.getByDisplayValue("from slides")).toBeTruthy();
});

// Behaviour that already worked and had no test.
describe("check-in guards and small details", () => {
  it("does not open by itself during the tour", async () => {
    disk.settings.app.onboarded = false;
    await start();
    const before = dialog().textContent;
    await ask(today, true);
    expect(dialog().textContent).toBe(before);
  });
  it("keeps the current question when the reminder fires again for the same day", async () => {
    await start();
    await ask(today, true);
    type("work"); click(/Next/);
    await ask(today, true);
    question("Did you learn or study anything?");
  });
  it.each(["sent", "scheduled"])("does not open by itself when today's digest is %s", async status => {
    if (status === "sent") disk.history = [sent(today, emptyNotes("w"))];
    else disk.schedule = [item("scheduled", today, emptyNotes("w"))];
    await start();
    await ask(today, true);
    expect(dialog()).toBeNull();
  });
  it("does not open by itself after today's digest is marked sent in this session", async () => {
    await start();
    await writeReportFor(today);
    click("Send Now");
    await act(async () => click(/Prepare in Zimbra/));
    click("Close");
    await act(async () => click("I've Sent It"));
    await ask(today, true);
    expect(dialog()).toBeNull();
  });
  it("leaves a report being edited alone", async () => {
    await start();
    await writeReportFor(today);
    click("Edit");
    await ask();
    expect(dialog()).toBeNull();
    expect(screen.getByRole("button", { name: /Save Changes/ })).toBeTruthy();
  });
  it("leaves a report being written alone", async () => {
    generate = vi.fn(() => new Promise(() => {}));
    await start();
    await writeReportFor(today);
    await ask();
    expect(dialog()).toBeNull();
    expect(screen.getByText("Generating report…")).toBeTruthy();
  });
  it("blocks Ctrl+S and Ctrl+Shift+S while the window is open", async () => {
    await start();
    await ask();
    expect(fireEvent.keyDown(box(), { key: "s", ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(box(), { key: "S", ctrlKey: true, shiftKey: true })).toBe(false);
  });
  it("moves on with Cmd+Enter", async () => {
    await start();
    await ask();
    type("work");
    fireEvent.keyDown(box(), { key: "Enter", metaKey: true });
    question("Did you learn or study anything?");
  });
  it("keeps a report on screen when the page goes away", async () => {
    await start();
    await writeReportFor(today);
    await act(async () => click("Save as Draft"));
    await pagehide();
    expect(disk.draft.report.blocks).toEqual(blocks);
  });
  it("stops listening when the app is closed", async () => {
    const off = vi.fn();
    window.api.checkin.onOpen = () => off;
    await start();
    cleanup();
    expect(off).toHaveBeenCalled();
  });
  it("titles an earlier day Missed digest", async () => {
    await start();
    await ask(monday);
    expect(dialog().textContent).toContain("Missed digest");
  });
  it("shows the last plan on the first question only, never the same day's own", async () => {
    disk.history = [sent(monday, { tomorrow: "same day plan" }), sent(ago(9), { tomorrow: "write the tests" })];
    disk.schedule = [];
    await start();
    await ask(monday);
    click("Write another");
    expect(screen.getByText("write the tests")).toBeTruthy();
    expect(screen.queryByText("same day plan")).toBeNull();
    type("work"); click(/Next/);
    expect(screen.queryByText("write the tests")).toBeNull();
  });
});

// The app as it was on an earlier day. Only the date is faked, so waiting still works.
const onDay = iso => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(fromISODate(iso)); };

describe("work the reminder must not erase", () => {
  afterEach(() => { vi.useRealTimers(); });
  // Yesterday's digest is sent, and its report is still on screen.
  const sentWithReport = () => {
    half(ago(1), "w");
    disk.draft.report = { blocks };
    disk.history = [sent(ago(1), emptyNotes("w"))];
  };
  const editBox = () => document.querySelector("main textarea");

  it("leaves an unsaved edit of an earlier day's sent report", async () => {
    sentWithReport();
    await start();
    click("Edit");
    fireEvent.change(editBox(), { target: { value: "typed by hand" } });
    await ask(today, true);
    expect(dialog()).toBeNull();
    expect(editBox().value).toBe("typed by hand");
  });
  it("asks before the user's own click replaces that edit", async () => {
    sentWithReport();
    await start();
    click("Edit");
    await ask(today);
    expect(replacePrompt()).not.toBeNull();
  });
  it("leaves an earlier day's report while it is being written", async () => {
    half(ago(1), "w");
    disk.history = [sent(ago(1), emptyNotes("w"))];
    generate = vi.fn(() => new Promise(() => {}));
    await start();
    await act(async () => click(/Generate Digest/));
    await ask(today, true);
    expect(dialog()).toBeNull();
    expect(screen.getByText("Generating report…")).toBeTruthy();
  });
  it("leaves a report edited by hand after its notes went into a digest", async () => {
    sentWithReport();
    await start();
    click("Edit");
    fireEvent.change(editBox(), { target: { value: "typed by hand" } });
    click(/Save Changes/);
    await ask(today, true);
    expect(dialog()).toBeNull();
    expect(screen.getByText("typed by hand")).toBeTruthy();
  });
  it("leaves a report saved as a draft after its notes went into a digest", async () => {
    sentWithReport();
    await start();
    await ask(today, true);
    expect(dialog()).toBeNull();
    expect(screen.getByText("Done.")).toBeTruthy();
  });
  it.each([["kept in this session", async () => {}], ["kept after a restart", async () => { await pagehide(); await restart(); }]])("leaves notes written after the day was marked off, %s", async (_, then) => {
    onDay(monday);
    await start();
    await ask(monday);
    await act(async () => click("I'm off today"));
    fireEvent.change(screen.getByRole("textbox", { name: /Today's Work/ }), { target: { value: "worked anyway" } });
    await then();
    vi.useRealTimers();
    await ask(today, true);
    expect(dialog()).toBeNull();
    expect(screen.getByDisplayValue("worked anyway")).toBeTruthy();
  });
  it("replaces notes left as they were when the day was marked off, also after a restart", async () => {
    onDay(monday);
    await start();
    await ask(monday);
    type("half a thought");
    await act(async () => click("I'm off today"));
    await pagehide();
    await restart();
    vi.useRealTimers();
    await ask(today, true);
    expect(box().value).toBe("");
  });
  it("leaves notes whose scheduled email was missed and then cancelled", async () => {
    let changed;
    window.api.schedule.onChanged = cb => { changed = cb; return () => {}; };
    window.api.schedule.setStatus = async (id, status) => (disk.schedule = disk.schedule.map(i => i.id === id ? { ...i, status } : i));
    disk.settings.general.defaultSendTime = "11:59 PM";
    await start();
    await writeReportFor(monday);
    click(/Schedule Send/);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Schedule" })));
    await act(async () => changed(disk.schedule.map(i => ({ ...i, status: "missed" }))));
    await act(async () => click("Cancel"));
    await ask(today, true);
    expect(dialog()).toBeNull();
    await pagehide();
    expect(disk.draft.notes.work).toBe("work");
  });
  it.each([["in this session", async () => {}], ["after a restart", async () => { await pagehide(); await restart(); }]])("still knows today was prepared once an earlier day is prepared too, %s", async (_, then) => {
    const sendNow = async () => { click("Send Now"); await act(async () => click(/Prepare in Zimbra/)); click("Close"); };
    await start();
    await writeReportFor(today);
    await sendNow();
    await writeReportFor(monday);
    await sendNow();
    await then();
    await ask(today, true);
    expect(dialog()).toBeNull();
  });
  it("does not move on while Ctrl+Enter is held down", async () => {
    await start();
    await ask();
    type("work");
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true });
    expect(fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true, repeat: true })).toBe(false);
    question("Did you learn or study anything?");
  });
});

// Behaviour that already worked and had no test.
describe("reminder details", () => {
  afterEach(() => { vi.useRealTimers(); });
  it("keeps the page and the focus when it starts a new day", async () => {
    half(monday, "w");
    disk.history = [sent(monday, emptyNotes("w"))];
    await start();
    click(/History/);
    const button = screen.getByRole("button", { name: /History/ });
    act(() => button.focus());
    const before = document.querySelector("main").textContent;
    await ask(today, true);
    expect(box().value).toBe("");
    expect(document.querySelector("main").textContent).toBe(before);
    expect(document.activeElement).toBe(button);
  });
  it("does not open over a required update", async () => {
    window.api.update = { check: async () => ({ state: "required", latest: "9.0.0", version: "1.0.0" }) };
    await start();
    await screen.findByRole("alertdialog");
    await ask(today, true);
    expect(dialog()).toBeNull();
  });
  it("saves what was prepared without waiting for the app to close", async () => {
    await start();
    await writeReportFor(today);
    click("Send Now");
    await act(async () => click(/Prepare in Zimbra/));
    await waitFor(() => expect(disk.draft.prepared).toMatchObject([{ date: today, notes: { work: "work" } }]), { timeout: 2000 });
  });
  const hook = async () => {
    let app;
    const Harness = () => { app = useApp(); return null; };
    render(<Harness />);
    await waitFor(() => expect(app.ready).toBe(true));
    return () => app;
  };
  it("adds a day marked off to the missed state", async () => {
    const app = await hook();
    await act(() => app().a.dayOff(today));
    expect(app().s.missed.dismissed).toEqual([today]);
  });
  it("moves today on when the same day is opened after midnight", async () => {
    onDay(monday);
    const app = await hook();
    vi.useRealTimers();
    act(() => app().a.openCheckin({ date: monday }));
    expect(toISODate(app().s.today)).toBe(today);
  });
});
