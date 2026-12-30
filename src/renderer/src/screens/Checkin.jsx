import React from "react";
import { Modal, Button, Textarea } from "../ds";
import { fmt, fmtShort, fromISODate, toISODate } from "@shared/time.js";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// One question per note field. past is the wording for an earlier day.
const QUESTIONS = [
  { key: "work", ask: "What did you work on today?", past: "What did you work on that day?", hint: "fixed login bug\ntested the reports page" },
  { key: "topics", ask: "Did you learn or study anything?", hint: "criteria api projections" },
  { key: "progress", ask: "What is still unfinished?", hint: "report filters" },
  { key: "blockers", ask: "Is anything blocking you?", past: "Was anything blocking you?", hint: "waiting for database access" },
  { key: "tomorrow", ask: "What will you work on next?", past: "What did you plan to work on next?", hint: "finish report filters" }
];
// What the last digest before this day planned, as a memory aid.
function lastPlan(history, iso) {
  const before = history.filter(h => toISODate(h.date) < iso).sort((x, y) => y.date - x.date)[0];
  return (before?.notes?.tomorrow || "").trim();
}

export function CheckinModal({ s, a }) {
  const { date, step, replace, done, auto } = s.modal;
  const box = React.useRef(null);
  // Runs after the dialog's own focus handling, which would pick the close button.
  // auto: the reminder opened the window, so the keyboard stays where the user is typing.
  React.useEffect(() => { if (!auto) box.current?.focus(); }, [step, replace, done, auto]);
  if (done) return <Modal title="This day already has a digest" onClose={a.closeModal} width={460}
    footer={<><Button variant="ghost" onClick={a.closeModal}>Cancel</Button><Button variant="primary" onClick={() => a.openCheckin({ date, again: true })}>Write another</Button></>}>
    <p style={{ margin: 0, color: "var(--fg-2)", textWrap: "pretty" }}>A digest for {fmt(fromISODate(date))} was already prepared, scheduled or sent. Another one could become a second email.</p>
  </Modal>;
  if (replace) return <Modal title="You have an unfinished digest" onClose={a.closeModal} width={460}
    footer={<><Button variant="ghost" onClick={a.closeModal}>Keep it</Button><Button variant="primary" onClick={() => a.startCheckin(date)}>Replace it</Button></>}>
    <p style={{ margin: 0, color: "var(--fg-2)", textWrap: "pretty" }}>The unfinished digest for {fmt(s.date)} is removed if you start the one for {fmt(fromISODate(date))}.</p>
  </Modal>;

  const q = QUESTIONS[step], last = step === QUESTIONS.length - 1;
  const today = toISODate(new Date()), past = date < today, day = fromISODate(date);
  const value = s.notes[q.key], empty = !value.trim(), blocked = step === 0 && empty;
  const plan = step === 0 ? lastPlan(s.history, date) : "";
  const go = n => a.setModal({ ...s.modal, step: n, auto: false });
  const next = () => { if (blocked) return; if (last) a.finishCheckin(); else go(step + 1); };
  return <Modal title={`${past ? "Missed digest" : "Daily check-in"} · ${DAYS[day.getDay()]}, ${fmtShort(day)}`} description={`Question ${step + 1} of ${QUESTIONS.length}`} onClose={a.closeModal} width={500} takeFocus={!auto}
    footer={<>
      {date === today && <Button variant="ghost" onClick={() => a.dayOff(date)} style={{ marginRight: "auto" }}>I'm off today</Button>}
      {step > 0 && <Button variant="ghost" onClick={() => go(step - 1)}>Back</Button>}
      <Button variant="primary" disabled={blocked} kbd="Ctrl+↵" onClick={next}>{last ? "Write my report" : empty && step > 0 ? "Skip" : "Next"}</Button>
    </>}>
    <div onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (!e.repeat) next(); } }}>
      <Textarea key={q.key} label={(past && q.past) || q.ask} hint={step > 0 ? "Optional" : undefined} helper="Rough words are fine. One thing per line." rows={4} textareaRef={box} value={value} onChange={v => a.setNotes({ ...s.notes, [q.key]: v })} placeholder={q.hint} />
      {plan && <div style={{ marginTop: 14, font: "var(--text-helper)", color: "var(--fg-3)" }}>Your last digest said you would work on:
        <div style={{ marginTop: 4, color: "var(--fg-2)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{plan}</div></div>}
    </div>
  </Modal>;
}
