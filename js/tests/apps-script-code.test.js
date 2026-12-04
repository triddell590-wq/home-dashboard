// apps-script/Code.gs: the wiring, run against fakes (js/tests/gs-fakes.js). Nothing goes online.
import fs from "node:fs";
import { test, eq, ok } from "./harness.js";
import { loadGs } from "./gs.js";
import { makeFakes, restDoc } from "./gs-fakes.js";

const ALL = ["recur", "mirror", "email", "firestore", "timer", "Code"];
const root = (p) => new URL("../../" + p, import.meta.url);
const j = (v) => JSON.parse(JSON.stringify(v));
const S = (s) => ({ stringValue: s });
const NOW = new Date("2026-12-01T10:00:00Z");

function load(opts) {
  const fk = makeFakes(opts);
  const gs = loadGs(ALL, fk.globals);
  return { ...fk, gs };
}
const dentist = restDoc("events", "e1", {
  title: S("Dentist"), kind: S("appointment"), date: S("2026-12-02"), time: S("14:00"),
  repeat: { mapValue: { fields: { unit: S("week"), every: { integerValue: "1" } } } },
});
const statusOf = (fk, job) => {
  const p = fk.rec.patches.filter((x) => x.url.endsWith("updateMask.fieldPaths=" + job)).pop();
  return p && j(gs0(p.body.fields[job]));
};
// Decodes a REST value with the real codec.
const gs0 = (v) => loadGs(["firestore"])("fromValue")(v);

test("Code.gs: all .gs files load together and no top-level name is declared twice", () => {
  loadGs(ALL, makeFakes().globals);
  const seen = {};
  for (const f of fs.readdirSync(root("apps-script/")).filter((n) => n.endsWith(".gs"))) {
    const text = fs.readFileSync(root("apps-script/" + f), "utf8");
    for (const m of text.matchAll(/^(?:function\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*))/gm)) {
      const name = m[1] || m[2];
      (seen[name] = seen[name] || []).push(f);
    }
  }
  eq(Object.entries(seen).filter(([, files]) => files.length > 1), []);
  ok(seen.londonDate && seen.mirrorAt && seen.dueSlot && seen.cleanEvents && seen.summariseEmail && seen.toFields, "names found");
});

test("Code.gs: londonDate handles both clock regimes", () => {
  const { gs } = load();
  eq(gs("londonDate")("2027-03-29", "09:00").toISOString(), "2027-03-29T08:00:00.000Z");
  eq(gs("londonDate")("2026-12-01", "09:00").toISOString(), "2026-12-01T09:00:00.000Z");
});

test("mirrorAt creates a missing event with its 07:00 alert and writes the status", () => {
  const fk = load({ firestoreDocs: { events: [dentist] }, props: { CALENDAR_ID: "cal-1" } });
  fk.gs("mirrorAt")(NOW);
  eq(fk.rec.created.length, 9);
  const first = fk.rec.created[0];
  eq([first.e.title, first.reminders, first.e.start.toISOString()], ["Dentist", [420], "2026-12-02T14:00:00.000Z"]);
  ok(first.e.description.includes("[home-dashboard e1 2026-12-02]"), "tagged");
  const s = statusOf(fk, "mirror");
  eq([s.ok, s.created, s.updated, s.removed, s.pending], [true, 9, 0, 0, false]);
  eq(typeof s.at, "string");
});

test("mirrorAt updates a changed event and removes a moved one, then a second run changes nothing", () => {
  const fk = load({ firestoreDocs: { events: [dentist] }, props: { CALENDAR_ID: "cal-1" } });
  fk.gs("mirrorAt")(NOW);
  fk.cal.events[0].e.title = "Old title";
  fk.cal.events[1].e.description = "Added by your Home Dashboard — change it there.\n[home-dashboard e1 2026-12-03]";
  fk.rec.created.length = 0;
  fk.gs("mirrorAt")(NOW);
  eq([fk.rec.created.length, fk.rec.removed.length], [1, 1]);
  eq(fk.cal.events.find((e) => e.e.id === fk.cal.events[0].e.id).e.title, "Dentist");
  fk.rec.created.length = 0; fk.rec.removed.length = 0;
  fk.gs("mirrorAt")(NOW);
  eq([fk.rec.created.length, fk.rec.removed.length], [0, 0]);
});

test("mirrorAt leaves untagged calendar events alone", () => {
  const mine = { id: "own1", title: "Not ours", description: "Tom's own", start: new Date("2026-12-03T09:00:00Z"), end: new Date("2026-12-03T10:00:00Z"), reminders: [10] };
  const fk = load({ firestoreDocs: { events: [dentist] }, props: { CALENDAR_ID: "cal-1" }, calendarEvents: [mine] });
  fk.gs("mirrorAt")(NOW);
  eq(fk.rec.removed, []);
  const still = fk.cal.events.find((e) => e.e.id === "own1");
  eq([still.e.title, still.reminders, still.deleted], ["Not ours", [10], false]);
});

test("mirrorAt records a failure in the status when Firestore answers 403", () => {
  const fk = load({ props: { CALENDAR_ID: "cal-1" } });
  fk.state.failGet = 403;
  fk.gs("mirrorAt")(NOW);
  const s = statusOf(fk, "mirror");
  eq(s.ok, false);
  ok(s.message.includes("403") && s.message.length < 260, "message names the code and is short: " + s.message);
  eq(fk.rec.created.length, 0);
});

test("fsList follows pages", () => {
  const docs = [1, 2, 3].map((n) => restDoc("events", "x" + n, { title: S("T" + n) }));
  const { gs, state } = load({ firestoreDocs: { events: docs } });
  state.pageSize = 2;
  eq(j(gs("fsList")("events")).map((d) => d.id), ["x1", "x2", "x3"]);
});

const thread = (id, labels, subject = "Hi") => ({
  id, messages: [{ id: "m" + id, threadId: id, labelIds: labels, snippet: "Tom&#39;s note", internalDate: String(NOW.getTime() - 864e5), payload: { headers: [{ name: "From", value: "Jo <jo@example.com>" }, { name: "Subject", value: subject }] } }],
});

test("emailAt writes email/summary and touches only Threads.list and Threads.get", () => {
  const fk = load({ gmailThreads: [thread("t1", ["INBOX", "CATEGORY_PERSONAL"]), thread("t2", ["INBOX", "IMPORTANT", "UNREAD"], "Dentist Tue 9 Dec 2pm")], sentTo: ["jo@example.com"] });
  fk.gs("emailAt")(NOW);
  const lists = fk.rec.gmail.filter((c) => c[0] === "list" && !/^in:sent/.test(c[2].q));
  eq(lists.map((c) => c[2].q), ["in:inbox category:primary newer_than:14d", "in:inbox is:important is:unread", "in:inbox newer_than:14d -category:promotions -category:social"]);
  eq(lists.every((c) => c[1] === "me" && c[2].maxResults === 50), true);
  const gets = fk.rec.gmail.filter((c) => c[0] === "get");
  eq(gets.map((c) => c[2]).sort(), ["t1", "t2"]);   // duplicates removed
  eq(gets[0][3], { format: "metadata", metadataHeaders: ["From", "Subject", "List-Unsubscribe", "Precedence"] });
  const doc = fk.rec.patches.find((p) => p.url.endsWith("/users/Ygr5LVDiYigHd8fNb04m7FeUmbm1/email/summary"));
  const summary = j(gs0({ mapValue: { fields: doc.body.fields } }));
  eq(summary.needsReply.map((x) => x.id), ["mt1", "mt2"]);
  eq(summary.needsReply[0].snippet, "Tom's note");
  eq(summary.importantUnread.map((x) => x.id), ["mt2"]);
  eq(typeof summary.updatedAt, "string");
  const s = statusOf(fk, "email");
  eq([s.ok, s.needsReply, s.importantUnread, s.datesSpotted], [true, 2, 1, 1]);
});

test("timerAt without a token writes the no-token status and never calls GitHub", () => {
  const fk = load();
  fk.gs("timerAt")(new Date("2026-12-01T11:12:00Z"));
  eq(fk.rec.github, []);
  const s = statusOf(fk, "timer");
  eq([s.ok, s.message], [false, "No GitHub token yet — the trading timer is off"]);
});

test("timerAt at 06:12 New York dispatches once across two ticks", () => {
  const fk = load({ props: { GITHUB_TOKEN: "tok" } });
  fk.gs("timerAt")(new Date("2026-12-01T11:12:00Z"));
  fk.gs("timerAt")(new Date("2026-12-01T11:22:00Z"));
  eq(fk.rec.github.length, 1);
  eq([fk.rec.github[0].opts.headers.Authorization, fk.rec.github[0].opts.payload], ["Bearer tok", '{"ref":"main","inputs":{"kind":"auto"}}']);
  eq(fk.state.props.TIMER_LAST, "2026-12-01 06:10");
  const s = statusOf(fk, "timer");
  eq([s.ok, s.lastDispatch], [true, "2026-12-01 06:10"]);
});

test("timerAt on a weekend uses the weekend slot", () => {
  const fk = load({ props: { GITHUB_TOKEN: "tok" } });
  fk.gs("timerAt")(new Date("2026-12-05T13:05:00Z"));   // Sat 08:05 New York
  eq(fk.state.props.TIMER_LAST, "2026-12-05 08:00");
});

test("a 500 from GitHub is retried on the next tick", () => {
  const fk = load({ props: { GITHUB_TOKEN: "tok" } });
  fk.state.github = [500, 204];
  fk.gs("timerAt")(new Date("2026-12-01T11:12:00Z"));
  eq(fk.state.props.TIMER_LAST, undefined);
  const bad = statusOf(fk, "timer");
  eq([bad.ok, bad.message], [false, "GitHub answered 500"]);
  fk.gs("timerAt")(new Date("2026-12-01T11:22:00Z"));
  eq(fk.rec.github.length, 2);
  eq(fk.state.props.TIMER_LAST, "2026-12-01 06:10");
});

test("setup: makes the calendar and the triggers, writes a first-run status, and runs nothing itself", () => {
  const fk = load({ firestoreDocs: { events: [dentist] }, gmailThreads: [] });
  fk.rec.triggers.push({ fn: "old", every: 1 });
  fk.gs("setup")();
  eq(fk.rec.calendarsCreated, [{ name: "Home Dashboard", opts: { timeZone: "Europe/London" } }]);
  eq(fk.state.props.CALENDAR_ID, "cal-1");
  eq(fk.rec.triggers.map((t) => [t.fn, t.every]), [["runMirror", 15], ["runEmail", 30], ["runTimer", 10]]);
  eq([fk.rec.created.length, fk.rec.gmail.length, fk.rec.github.length], [0, 0, 0]);
  for (const k of ["mirror", "email", "timer"]) {
    const s = statusOf(fk, k);
    eq([s.ok, s.message], [true, "Set up. The first run is within 15 minutes."]);
  }
  fk.gs("setup")();
  eq(fk.rec.calendarsCreated.length, 1);
});

test("setup: reuses the saved calendar when it still exists, and creates one only when it does not", () => {
  const kept = load({ props: { CALENDAR_ID: "cal-1" } });
  kept.gs("setup")();
  eq([kept.rec.calendarsCreated.length, kept.state.props.CALENDAR_ID], [0, "cal-1"]);
  const gone = load({ props: { CALENDAR_ID: "deleted-cal" } });
  gone.gs("setup")();
  eq([gone.rec.calendarsCreated.length, gone.state.props.CALENDAR_ID], [1, "cal-1"]);
});

test("mirror: pauses between calendar writes", () => {
  const fk = load({ firestoreDocs: { events: [dentist] }, props: { CALENDAR_ID: "cal-1" } });
  fk.gs("mirrorAt")(NOW);
  eq(fk.rec.created.length, 9);
  eq(fk.rec.sleeps, Array(8).fill(200));
});

test("mirror: stops cleanly when the time budget is used up and leaves the rest for the next run", () => {
  const fk = load({ firestoreDocs: { events: [dentist] }, props: { CALENDAR_ID: "cal-1" } });
  fk.gs("var clock = 0; gbNow = function () { clock += 100000; return clock; }; GB_BUDGET_MS = 250000;");
  fk.gs("mirrorAt")(NOW);
  ok(fk.rec.created.length > 0 && fk.rec.created.length < 9, "stopped part way: " + fk.rec.created.length);
  const s = statusOf(fk, "mirror");
  eq([s.ok, s.pending, s.created], [true, true, fk.rec.created.length]);
  ok(s.message.includes("more to do"), s.message);
  fk.gs("clock = 0; GB_BUDGET_MS = 1e9;");
  fk.gs("mirrorAt")(NOW);
  eq(fk.rec.created.length, 9);
});

test("jobs take the script lock, release it, and skip with a note when it is busy", () => {
  const fk = load({ firestoreDocs: { events: [dentist] }, props: { CALENDAR_ID: "cal-1" }, gmailThreads: [] });
  fk.gs("emailAt")(NOW);
  eq([fk.rec.lockTries.length, fk.rec.lockReleased], [1, 1]);
  ok(fk.rec.lockTries[0] >= 1000 && fk.rec.lockTries[0] <= 10000, "waits a few seconds");
  fk.state.locked = true;
  const before = fk.rec.gmail.length;
  fk.gs("emailAt")(NOW);
  eq(fk.rec.gmail.length, before);
  fk.gs("mirrorAt")(NOW);
  eq(fk.rec.created.length, 0);
  const s = statusOf(fk, "mirror");
  eq([s.ok, s.message], [true, "Skipped: another run was still going"]);
  fk.gs("timerAt")(NOW);
  eq(fk.rec.github.length, 0);
  eq(fk.rec.lockReleased, 1);   // a skipped run holds nothing to release
});

test("a failing job still releases the lock", () => {
  const fk = load({ props: { CALENDAR_ID: "cal-1" } });
  fk.state.failGet = 403;
  fk.gs("mirrorAt")(NOW);
  eq([fk.rec.lockTries.length, fk.rec.lockReleased], [1, 1]);
});

test("email links name the running account, read at run time", () => {
  const t = { id: "t1", messages: [{ id: "m1", threadId: "t1", labelIds: ["INBOX", "CATEGORY_PERSONAL"], snippet: "Hi", internalDate: String(NOW.getTime() - 3600e3), payload: { headers: [{ name: "From", value: "Jo <jo@example.com>" }, { name: "Subject", value: "Hello" }] } }] };
  const fk = load({ gmailThreads: [t], props: { CALENDAR_ID: "cal-1" }, sentTo: ["jo@example.com"] });
  fk.gs("emailAt")(NOW);
  const p = fk.rec.patches.filter((x) => x.url.includes("email/summary")).pop();
  const link = p.body.fields.needsReply.arrayValue.values[0].mapValue.fields.link.stringValue;
  eq(link, "https://mail.google.com/mail/?authuser=tom%40example.com#all/t1");
});

test("emailAt: a sender Tom has never written to doesn't need a reply (checked with one sent-mail search each)", () => {
  const fk = load({ gmailThreads: [thread("t1", ["INBOX", "CATEGORY_PERSONAL"])], sentTo: [] });
  fk.gs("emailAt")(NOW);
  const sentQs = fk.rec.gmail.filter((c) => c[0] === "list" && /^in:sent/.test(c[2].q));
  eq(sentQs.map((c) => [c[2].q, c[2].maxResults]), [["in:sent to:jo@example.com", 1]]);
  const doc = fk.rec.patches.find((p) => p.url.endsWith("/email/summary"));
  eq(j(gs0({ mapValue: { fields: doc.body.fields } })).needsReply, []);
});

test("appsscript.json lists exactly the planned scopes, Gmail v1 and Europe/London", () => {
  const m = JSON.parse(fs.readFileSync(root("apps-script/appsscript.json"), "utf8"));
  eq(m.timeZone, "Europe/London");
  eq([m.runtimeVersion, m.exceptionLogging], ["V8", "STACKDRIVER"]);
  eq(m.dependencies.enabledAdvancedServices, [{ userSymbol: "Gmail", serviceId: "gmail", version: "v1" }]);
  eq(m.oauthScopes, [
    "https://www.googleapis.com/auth/calendar", "https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/datastore",
    "https://www.googleapis.com/auth/script.external_request", "https://www.googleapis.com/auth/userinfo.email", "https://www.googleapis.com/auth/script.scriptapp",
  ]);
});

test("Code.gs never sends, deletes, labels or archives email, and apps-script stays off the site", () => {
  const code = fs.readFileSync(root("apps-script/Code.gs"), "utf8");
  eq(/GmailApp|sendEmail|Messages\.(send|modify|trash|delete)|Threads\.(modify|trash|delete)|addLabel|moveTo|\.send\(/.test(code), false);
  ok(fs.readFileSync(root(".github/workflows/publish.yml"), "utf8").includes("--exclude=apps-script"), "publish.yml excludes apps-script");
  ok(!fs.readFileSync(root("sw.js"), "utf8").includes("apps-script"), "sw.js FILES has no apps-script");
});
