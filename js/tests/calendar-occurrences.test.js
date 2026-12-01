// Occurrences and lesson days. Every case uses fixed dates; nothing reads the clock.
import { test, eq } from "./harness.js";
import { occurrences, dueDates, lessonItems } from "../calendar/occurrences.js";
import { REPEAT_CASES, ODD_REPEATS } from "./fixtures/repeat-cases.js";

const ev = (over) => ({ id: "e1", title: "X", kind: "job", date: "2026-11-23", time: null, repeat: null, until: null, skipped: [], done: [], note: "", ...over });

for (const c of REPEAT_CASES) test(`repeat: ${c.name}`, () => eq(occurrences([ev(c.event)], c.from, c.to).map((o) => o.date), c.dates));
test("weekly across the October clock change keeps the day and time", () => {
  eq(occurrences([ev({ date: "2026-10-20", time: "09:00", repeat: { unit: "week", every: 1, monthly: null } })], "2026-10-20", "2026-11-03").map((o) => [o.date, o.time]),
    [["2026-10-20", "09:00"], ["2026-10-27", "09:00"], ["2026-11-03", "09:00"]]);
});
test("a done date is flagged", () => eq(occurrences([ev({ kind: "deadline", date: "2026-11-28", done: ["2026-11-28"] })], "2026-11-23", "2026-11-30")[0].done, true));
test("odd repeat rules return nothing and never loop for ever", () => {
  for (const repeat of ODD_REPEATS) eq([JSON.stringify(repeat), dueDates(ev({ date: "2026-11-09", repeat }), "2026-11-01", "2027-02-28")], [JSON.stringify(repeat), []]);
});
test("sorted by date, then all-day first, then title", () => {
  const list = occurrences([ev({ id: "a", title: "Dentist", date: "2026-11-24", time: "14:00" }), ev({ id: "b", title: "Bins", date: "2026-11-24" }),
    ev({ id: "c", title: "Abbey", date: "2026-11-24", time: "14:00" }), ev({ id: "d", title: "Zoo", date: "2026-11-23" })], "2026-11-23", "2026-11-30");
  eq(list.map((o) => o.eventId), ["d", "b", "c", "a"]);
});
test("lesson days: recorded past days, timetable from today on", () => {
  const records = { days: { "2026-11-20": { lessons: 6, note: "" }, "2026-11-21": { lessons: 0, note: "" }, "2026-11-23": { lessons: 1, note: "" } },
    settings: { timetable: [6, 0, 0, 4, 0, 0, 0], trackingSince: "2026-11-01" } };
  eq(lessonItems(records, "2026-11-20", "2026-11-30", "2026-11-23").map((i) => [i.date, i.title]),
    [["2026-11-20", "6 lessons"], ["2026-11-23", "1 lesson"], ["2026-11-26", "Lessons — usually 4"], ["2026-11-30", "Lessons — usually 6"]]);
  eq(lessonItems({ days: {}, settings: null }, "2026-11-23", "2026-11-30", "2026-11-23"), []);
});
test("lesson days: not before trackingSince, and the link", () => {
  const records = { days: {}, settings: { timetable: [6, 0, 0, 0, 0, 0, 0], trackingSince: "2026-11-30" } };
  eq(lessonItems(records, "2026-11-23", "2026-11-30", "2026-11-23").map((i) => i.date), ["2026-11-30"]);
  const one = lessonItems(records, "2026-11-30", "2026-11-30", "2026-11-23")[0];
  eq([one.kind, one.time, one.link], ["lessons", null, "#/lessons"]);
});
test("a recorded lesson row after today is ignored", () => {
  const records = { days: { "2026-11-25": { lessons: 3, note: "" }, "2026-11-26": { lessons: 2, note: "" } }, settings: { timetable: [0, 0, 0, 4, 0, 0, 0], trackingSince: "2026-11-01" } };
  eq(lessonItems(records, "2026-11-23", "2026-11-27", "2026-11-23").map((i) => [i.date, i.title]), []);
});
