// apps-script/mirror.gs: from the dashboard's events to a create/update/remove plan for Google Calendar.
import { test, eq } from "./harness.js";
import { loadGs } from "./gs.js";

const gs = loadGs(["recur", "mirror"]);
const j = (v) => JSON.parse(JSON.stringify(v));
const call = (name, ...args) => j(gs(name)(...args));
const ev = (over) => ({ id: "e1", title: "X", kind: "job", date: "2026-12-02", time: null, repeat: null, until: null, skipped: [], done: [], ...over });
const TODAY = "2026-12-01";
const desired = (events) => call("desiredEvents", events, TODAY);

test("mirror.gs: constants", () => {
  eq(["MIRROR_DAYS", "ALERT_AT", "EARLY_ALERT_MIN", "TIMED_MIN", "SHORT_MIN", "DEADLINE_WARN_MIN", "MAX_CHANGES"].map((n) => gs(n)), [60, "07:00", 30, 60, 15, 4320, 100]);
});

test("alertMinutes: minutes from 07:00, or 30 before an early start", () => {
  eq(["14:00", "07:00", "06:30", "00:15", "23:59", null].map((t) => call("alertMinutes", t)), [420, 0, 30, 30, 1019, 0]);
});

test("a deadline's 3-day alert is 07:00 London three days before, across clock changes", () => {
  const warn = (date) => call("desiredEvents", [ev({ title: "Car tax", kind: "deadline", date })], date)[0].alerts[0];
  eq(warn("2026-12-10"), 4320);   // winter to winter
  eq(warn("2027-03-30"), 4260);   // 27 Mar 07:00 GMT to 30 Mar 07:00 BST: an hour shorter
  eq(warn("2026-10-27"), 4380);   // 24 Oct 07:00 BST to 27 Oct 07:00 GMT: an hour longer
  eq(warn("2027-03-27"), 4320);   // the change happens that night, after the Saturday 07:00
  eq(warn("2027-03-28"), 4260);
});

test("desiredEvents: a timed appointment alerts at 07:00 that day", () => {
  const [d] = desired([ev({ id: "a", title: "Dentist", kind: "appointment", time: "14:00" })]);
  eq([d.title, d.start, d.minutes, d.alerts], ["Dentist", "14:00", 60, [420]]);
});
test("desiredEvents: an all-day job is 15 minutes at 07:00", () => {
  const [d] = desired([ev({ title: "Bins" })]);
  eq([d.title, d.start, d.minutes, d.alerts], ["Bins", "07:00", 15, [0]]);
});
test("desiredEvents: a deadline is 'Due:' at 07:00 with an early warning, whatever its time", () => {
  const [d] = desired([ev({ title: "Car tax", kind: "deadline" })]);
  eq([d.title, d.start, d.minutes, d.alerts], ["Due: Car tax", "07:00", 15, [4320, 0]]);
  const [t] = desired([ev({ title: "Car tax", kind: "deadline", time: "17:00" })]);
  eq([t.title, t.start, t.minutes, t.alerts], ["Due: Car tax", "07:00", 15, [4320, 0]]);
});
test("desiredEvents: done and skipped occurrences are left out", () => {
  eq(desired([ev({ kind: "deadline", done: ["2026-12-02"] })]), []);
  eq(desired([ev({ kind: "job", done: ["2026-12-02"] })]), []);
  eq(desired([ev({ kind: "appointment", time: "10:00", done: ["2026-12-02"] })]), []);
  eq(desired([ev({ repeat: { unit: "day", every: 1, monthly: null }, skipped: ["2026-12-02"], date: "2026-12-02", until: "2026-12-03" })]).map((d) => d.date), ["2026-12-03"]);
});
test("desiredEvents: a weekly event from today gives 9 occurrences in 60 days", () => {
  eq(desired([ev({ date: "2026-12-01", repeat: { unit: "week", every: 1, monthly: null } })]).length, 9);
});
test("desiredEvents: today through today+59 only", () => {
  eq(desired([ev({ id: "in", date: "2027-01-29" })]).map((d) => d.date), ["2027-01-29"]);
  eq(desired([ev({ id: "out", date: "2027-01-30" })]), []);
  eq(desired([ev({ id: "past", date: "2026-11-30" })]), []);
  eq(desired([ev({ id: "today", date: "2026-12-01" })]).map((d) => d.date), ["2026-12-01"]);
});
test("desiredEvents: description carries the tag and key is id/date", () => {
  const [d] = desired([ev({ id: "abc" })]);
  eq(d.key, "abc/2026-12-02");
  eq(d.description.includes(call("mirrorTag", "abc", "2026-12-02")), true);
  eq(call("mirrorTag", "abc", "2026-12-02"), "[home-dashboard abc 2026-12-02]");
  eq(d.description.startsWith("Added by your Home Dashboard — change it there.\n"), true);
});

test("tagOf: null unless a full tag is present", () => {
  eq([null, "", "[home-dashboard x]", "just some text"].map((s) => call("tagOf", s)), [null, null, null, null]);
  eq(call("tagOf", "hello\n[home-dashboard abc 2026-12-02]\nbye"), "abc/2026-12-02");
});

const plan = (want, have, cap) => call("planMirror", want, have, cap);
const D = (id, over) => ({ key: id + "/2026-12-02", title: "T", date: "2026-12-02", start: "07:00", minutes: 15, alerts: [0], description: "d\n[home-dashboard " + id + " 2026-12-02]", ...over });
const G = (id, over) => ({ id: "g-" + id, title: "T", date: "2026-12-02", start: "07:00", minutes: 15, alerts: [0], description: "d\n[home-dashboard " + id + " 2026-12-02]", ...over });

test("planMirror: nothing existing creates everything", () => {
  const p = plan([D("a"), D("b")], []);
  eq([p.create.length, p.update, p.remove, p.pending], [2, [], [], false]);
});
test("planMirror: identical input changes nothing, whatever the alert order", () => {
  eq(plan([D("a", { alerts: [4320, 0] })], [G("a", { alerts: [0, 4320] })]), { create: [], update: [], remove: [], pending: false });
});
test("planMirror: a changed title or alert updates", () => {
  eq(plan([D("a", { title: "New" })], [G("a")]).update.map((u) => [u.id, u.want.title]), [["g-a", "New"]]);
  eq(plan([D("a", { alerts: [420] })], [G("a")]).update.map((u) => u.id), ["g-a"]);
});
test("planMirror: moving an event's date removes the old and creates the new", () => {
  const want = D("a", { key: "a/2026-12-03", date: "2026-12-03", description: "d\n[home-dashboard a 2026-12-03]" });
  const p = plan([want], [G("a")]);
  eq([p.remove, p.create.map((c) => c.key), p.update], [["g-a"], ["a/2026-12-03"], []]);
});
test("planMirror: an untagged event is never touched", () => {
  eq(plan([], [G("a", { description: "my own event" }), G("b", { description: "" }), G("c", { description: null })]), { create: [], update: [], remove: [], pending: false });
});
test("planMirror: a duplicate tag removes the second", () => {
  const p = plan([D("a")], [G("a", { id: "first" }), G("a", { id: "second" })]);
  eq([p.remove, p.create, p.update], [["second"], [], []]);
});
test("planMirror: a tagged event no longer wanted is removed", () => {
  eq(plan([], [G("a")]).remove, ["g-a"]);
});
test("planMirror: the cap does removals first, then updates, then creates", () => {
  const have = [G("r1"), G("r2"), G("u1", { title: "old" }), G("u2", { title: "old" })];
  const want = [D("u1"), D("u2"), D("n1"), D("n2")];
  const p = plan(want, have, 3);
  eq([p.remove.length, p.update.length, p.create.length, p.pending], [2, 1, 0, true]);
});
test("planMirror: default cap is 100 and pending stays false at exactly the cap", () => {
  const many = Array.from({ length: 100 }, (_, i) => D("n" + i));
  eq([plan(many, []).create.length, plan(many, []).pending], [100, false]);
  const more = many.concat([D("x")]);
  eq([plan(more, []).create.length, plan(more, []).pending], [100, true]);
});
