import { test, eq, ok } from "./harness.js";
import { emailFrom, spotted, waitedDays, overviewModel, ITEM_ID } from "../email/summary.js";
import { googleStatusLines, GOOGLE_JOBS } from "../email/status.js";

const NOW = new Date("2026-12-01T10:00:00Z");
const TODAY = "2026-12-01";
const item = (over) => ({
  id: "18c2f0a9b7e1d3aa", threadId: "t1", fromName: "Sam", fromAddress: "sam@example.com", subject: "Hello",
  snippet: "Hi there", date: "2026-12-01T08:00:00.000Z", link: "https://mail.google.com/mail/u/0/#all/t1", ...over,
});
const doc = (over) => ({ updatedAt: "2026-12-01T09:00:00Z", needsReply: [], importantUnread: [], datesSpotted: [], ...over });

test("emailFrom drops ids that are not safe paths", () => {
  const ids = ["a/b", "..", "", "x".repeat(65), "18c2f0a9b7e1d3aa"];
  const out = emailFrom(doc({ needsReply: ids.map((id) => item({ id })) }));
  eq(out.needsReply.map((i) => i.id), ["18c2f0a9b7e1d3aa"]);
  ok(ITEM_ID.test("a_b-9") && !ITEM_ID.test("a b"));
  eq(emailFrom(null), null);
});

test("emailFrom drops other links and bad dates, and cuts long text and lists", () => {
  const out = emailFrom(doc({
    needsReply: [item({ link: "https://evil.example/x" }), item({ id: "b", date: "nonsense" }),
      item({ id: "c", subject: "s".repeat(300), snippet: "n".repeat(300) })],
    importantUnread: Array.from({ length: 30 }, (_, i) => item({ id: "m" + i })),
  }));
  eq(out.needsReply.length, 1);
  eq(out.needsReply[0].subject.length, 200);
  eq(out.needsReply[0].snippet.length, 160);
  eq(out.importantUnread.length, 20);
  eq(out.updatedAt, "2026-12-01T09:00:00Z");
});

test("spotted reads the subject with the email's own day", () => {
  const s = emailFrom(doc({ datesSpotted: [item({ subject: "Dentist tomorrow 2pm" })] }));
  const r = spotted(s, new Set(), TODAY);
  eq(r.length, 1);
  eq(r[0].fields.date, "2026-12-02");
  eq(r[0].fields.time, "14:00");
  ok(r[0].line.startsWith("Dentist — "), r[0].line);
});

test("spotted falls back to the snippet's first line", () => {
  const s = emailFrom(doc({ datesSpotted: [item({ subject: "Hello", snippet: "Lunch tomorrow at 1pm. Bring cash\nbye" })] }));
  const r = spotted(s, new Set(), TODAY);
  eq(r.length, 1);
  eq(r[0].fields.date, "2026-12-02");
  eq(r[0].text, "Lunch tomorrow at 1pm");
});

test("spotted drops past dates, undated items and dismissed ids", () => {
  const s = emailFrom(doc({ datesSpotted: [
    item({ id: "old", subject: "Dentist tomorrow", date: "2026-11-20T08:00:00Z" }),
    item({ id: "none", subject: "Hello", snippet: "nothing here" }),
    item({ id: "gone", subject: "Dentist tomorrow" }),
    item({ id: "keep", subject: "Dentist tomorrow" }),
  ] }));
  eq(spotted(s, new Set(["gone"]), TODAY).map((r) => r.item.id), ["keep"]);
});

test("waitedDays counts whole days", () => {
  eq(waitedDays("2026-11-27T10:00:00Z", NOW), 4);
  eq(waitedDays("2026-11-28T10:30:00Z", NOW), 2);
});

test("overviewModel counts replies and dates", () => {
  const rep = (n) => Array.from({ length: n }, (_, i) => item({ id: "r" + i }));
  const dated = (n) => Array.from({ length: n }, (_, i) => item({ id: "d" + i, subject: "Dentist tomorrow" }));
  eq(overviewModel(emailFrom(doc({ needsReply: rep(3), datesSpotted: dated(1) })), new Set(), NOW).lines,
    ["3 emails need a reply", "1 date spotted"]);
  eq(overviewModel(emailFrom(doc({ needsReply: rep(1) })), new Set(), NOW).lines, ["1 email needs a reply"]);
  eq(overviewModel(emailFrom(doc({ datesSpotted: dated(2) })), new Set(), NOW).lines, ["2 dates spotted"]);
});

test("overviewModel goes amber after three days of waiting", () => {
  const at = (date) => overviewModel(emailFrom(doc({ needsReply: [item({ date })] })), new Set(), NOW).amber;
  eq(at("2026-11-27T09:00:00Z"), true);
  eq(at("2026-11-28T10:00:00Z"), false);
});

test("overviewModel empty states", () => {
  const m = overviewModel(emailFrom(doc()), new Set(), NOW);
  eq(m.empty, "Nothing needs a reply");
  eq(m.lines, []);
  eq(m.amber, false);
  eq(overviewModel(null, new Set(), NOW).empty, "Email isn't connected yet. See “Google” in SETUP.md.");
});

const at = (mins) => new Date(NOW.getTime() - mins * 60000).toISOString();
const line = (lines, job) => lines.find((l) => l.job === job);

test("googleStatusLines with no document", () => {
  const lines = googleStatusLines(null, NOW);
  eq(lines.map((l) => l.job), GOOGLE_JOBS.map((j) => j[0]));
  for (const l of lines) { eq(l.text, "Hasn't run yet — see “Google” in SETUP.md"); eq(l.bad, true); }
});

test("googleStatusLines: a recent ok run, a stale run, a failure, no token", () => {
  const fresh = googleStatusLines({ mirror: { ok: true, at: at(10) } }, NOW);
  ok(line(fresh, "mirror").text.startsWith("Ran today"), line(fresh, "mirror").text);
  eq(line(fresh, "mirror").bad, false);
  eq(line(fresh, "mirror").label, "Calendar alerts");
  eq(line(fresh, "email").bad, true);
  const stale = line(googleStatusLines({ mirror: { ok: true, at: at(120) } }, NOW), "mirror");
  ok(stale.text.endsWith("— the script may have stopped"), stale.text);
  eq(stale.bad, true);
  const msg = "m".repeat(200);
  const failed = line(googleStatusLines({ email: { ok: false, message: msg, at: at(5) } }, NOW), "email");
  ok(failed.text.startsWith("Failed"), failed.text);
  ok(failed.text.includes("m".repeat(120)) && !failed.text.includes("m".repeat(121)), failed.text);
  eq(failed.bad, true);
  const noTok = "No GitHub token yet — the trading timer is off";
  const t = line(googleStatusLines({ timer: { ok: false, message: noTok, at: at(5) } }, NOW), "timer");
  eq(t.text, "Not set up yet (optional) — see SETUP.md");
  eq(t.bad, false);
  const other = line(googleStatusLines({ timer: { ok: false, message: "GitHub said 401", at: at(5) } }, NOW), "timer");
  eq(other.text, "Failed — GitHub said 401");
  eq(other.bad, true);
  eq(line(googleStatusLines({ timer: { ok: false, at: at(5) } }, NOW), "timer").text, "Failed");
});

test("googleStatusLines words times by London, whatever the device zone", () => {
  const summer = new Date("2026-07-01T08:30:00Z");
  const l = line(googleStatusLines({ mirror: { ok: true, at: "2026-07-01T08:05:00Z" } }, summer), "mirror");
  eq(l.text, "Ran today at 09:05");
  const late = new Date("2026-07-01T23:10:00Z");       // 00:10 on 2 July in London
  const y = line(googleStatusLines({ mirror: { ok: true, at: "2026-07-01T23:05:00Z" } }, late), "mirror");
  eq(y.text, "Ran today at 00:05");
});
