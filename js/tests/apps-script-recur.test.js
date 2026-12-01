// apps-script/recur.gs must give exactly the dashboard's answers (js/calendar/occurrences.js, events.js).
import { test, eq } from "./harness.js";
import { loadGs } from "./gs.js";
import { occurrences as jsOccurrences } from "../calendar/occurrences.js";
import { eventsFrom } from "../calendar/events.js";
import { REPEAT_CASES, ODD_REPEATS } from "./fixtures/repeat-cases.js";

const ev = (over) => ({ id: "e1", title: "X", kind: "job", date: "2026-11-23", time: null, repeat: null, until: null, skipped: [], done: [], note: "", ...over });
const gs = loadGs(["recur"]);
const gsOcc = (events, from, to) => JSON.parse(JSON.stringify(gs("occurrences")(events, from, to)));

for (const c of REPEAT_CASES) test(`recur.gs: ${c.name}`, () => eq(gsOcc([ev(c.event)], c.from, c.to).map((o) => o.date), c.dates));

test("recur.gs: odd repeat rules return nothing", () => {
  for (const repeat of ODD_REPEATS) eq([JSON.stringify(repeat), gs("dueDates")(ev({ date: "2026-11-09", repeat }), "2026-11-01", "2027-02-28")], [JSON.stringify(repeat), []]);
});

test("recur.gs agrees with occurrences.js on 400 generated events", () => {
  let seed = 20261201;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const pick = (a) => a[Math.floor(next() * a.length)];
  const day = (n) => new Date(Date.UTC(2024, 0, 1) + n * 864e5).toISOString().slice(0, 10);
  const span = (Date.UTC(2027, 11, 31) - Date.UTC(2024, 0, 1)) / 864e5;
  const events = [];
  for (let i = 0; i < 400; i++) {
    const date = day(Math.floor(next() * (span + 1)));
    const unit = pick(["day", "week", "month", "year"]);
    const repeat = { unit, every: 1 + Math.floor(next() * 5), monthly: null };
    if (unit === "month") { repeat.monthly = pick(["date", "weekday"]); if (repeat.monthly === "weekday") { const nth = pick([1, 2, 3, 4, -1, undefined]); if (nth !== undefined) repeat.nth = nth; } }
    const e = ev({ id: `g${i}`, title: `T${i % 7}`, date, repeat, time: next() < 0.5 ? null : `${pick(["06", "09", "14"])}:${pick(["00", "30"])}` });
    if (next() < 0.34) e.until = day(Math.min(span, Math.floor(next() * (span + 400))));
    if (next() < 0.34) e.skipped = [day(Math.floor(next() * (span + 400)))];
    events.push(e);
  }
  const from = "2026-11-01", to = "2027-12-31";
  const want = jsOccurrences(events, from, to);
  eq(want.length > 500, true);
  eq(gsOcc(events, from, to), want);
});

test("cleanEvents accepts what eventsFrom accepts", () => {
  const base = { id: "x", title: "T", kind: "job", date: "2026-12-01", time: null, repeat: null, until: null, skipped: [], done: [] };
  const docs = [
    { ...base, id: "valid", repeat: { unit: "week", every: 2, monthly: null }, skipped: ["2026-12-15"] },
    { ...base, id: "notitle", title: undefined },
    { ...base, id: "long", title: "a".repeat(81) },
    { ...base, id: "lessons", kind: "lessons" },
    { ...base, id: "feb30", date: "2026-02-30" },
    { ...base, id: "t24", time: "24:00" },
    { ...base, id: "everystr", repeat: { unit: "day", every: "2", monthly: null } },
    { ...base, id: "every53", repeat: { unit: "day", every: 53, monthly: null } },
    { ...base, id: "nth5", repeat: { unit: "month", every: 1, monthly: "weekday", nth: 5 } },
    { ...base, id: "untilbefore", until: "2026-11-01" },
    null,
    [],
  ];
  const clean = (d) => JSON.parse(JSON.stringify(gs("cleanEvents")(d)));
  const ids = (list) => list.map((e) => e.id);
  eq(ids(clean(docs)), ids(eventsFrom(docs)));
  eq(ids(clean(docs)), ["valid"]);
  eq(clean(docs), eventsFrom(docs).map((e) => JSON.parse(JSON.stringify(e))));
  eq(clean(null), []);
  eq(clean([null]), []);
});
