// apps-script/email.gs: classifies Gmail API thread JSON (read-only). Fakes only; nothing goes online.
import { test, eq, ok } from "./harness.js";
import { loadGs } from "./gs.js";

const gs = loadGs(["email"]);
const j = (v) => JSON.parse(JSON.stringify(v));
const call = (name, ...args) => j(gs(name)(...args));
const nowMs = Date.parse("2026-12-01T10:00:00Z");
let n = 0;

function msg({ id, from = "Jo Bloggs <jo@example.com>", labels = ["INBOX", "CATEGORY_PERSONAL"], daysAgo = 1, subject = "Hello", snippet = "Hi there", headers = [] } = {}) {
  n++;
  return {
    id: id || "m" + n, threadId: "t" + n, labelIds: labels, snippet, internalDate: String(nowMs - daysAgo * 864e5),
    payload: { headers: [{ name: "From", value: from }, { name: "Subject", value: subject }, ...headers] },
  };
}
const thread = (...messages) => ({ id: messages[0].threadId, messages });
const needs = (t) => call("needsReply", t, nowMs);

test("email.gs: constants", () => eq(["EMAIL_DAYS", "EMAIL_MAX", "SNIPPET_MAX"].map((k) => gs(k)), [14, 20, 160]));

test("needs a reply: last message from someone else in Primary", () => eq(needs(thread(msg())), true));
test("the SENT label alone ends it: Tom's last message is a clean inbox message otherwise", () => {
  eq(needs(thread(msg(), msg({ labels: ["INBOX", "CATEGORY_PERSONAL", "SENT"] }))), false);
  eq(needs(thread(msg(), msg({ labels: ["INBOX", "CATEGORY_PERSONAL"] }))), true);
});

test("not when Tom sent last", () => eq(needs(thread(msg(), msg({ labels: ["SENT"], from: "Tom <tom@example.com>" }))), false));
test("a draft reply doesn't count as answered", () => eq(needs(thread(msg({ from: "Jo <jo@example.com>" }), msg({ labels: ["DRAFT"] }))), true));
test("not when archived", () => eq(needs(thread(msg({ labels: ["CATEGORY_PERSONAL"] }))), false));
test("not in Promotions, Social, Updates or Forums", () => {
  for (const c of ["CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL", "CATEGORY_UPDATES", "CATEGORY_FORUMS"]) eq([c, needs(thread(msg({ labels: ["INBOX", c] })))], [c, false]);
});
test("not older than 14 days", () => { eq(needs(thread(msg({ daysAgo: 15 }))), false); eq(needs(thread(msg({ daysAgo: 13 }))), true); });
test("not from no-reply senders", () => {
  for (const a of ["noreply@x.com", "no-reply@x.com", "donotreply@x.com", "notifications@x.com", "mailer-daemon@x.com"]) eq([a, needs(thread(msg({ from: `Shop <${a}>` })))], [a, false]);
});
test("not with List-Unsubscribe or Precedence: bulk", () => {
  eq(needs(thread(msg({ headers: [{ name: "List-Unsubscribe", value: "<mailto:x@y.com>" }] }))), false);
  eq(needs(thread(msg({ headers: [{ name: "Precedence", value: "bulk" }] }))), false);
});
test("trashed and spam messages are ignored when finding the last", () => {
  eq(needs(thread(msg(), msg({ labels: ["TRASH", "SENT"] }))), true);
});

test("important unread: newest first, at most 20", () => {
  const threads = Array.from({ length: 25 }, (_, i) => thread(msg({ id: "u" + i, daysAgo: i / 10 + 0.1, labels: ["INBOX", "IMPORTANT", "UNREAD"], subject: "S" + i })));
  const r = call("summariseEmail", threads, nowMs).importantUnread;
  eq(r.length, 20);
  eq(r.map((x) => x.id), threads.slice(0, 20).map((t) => t.messages[0].id));
});
test("important unread needs INBOX, IMPORTANT and an unread message", () => {
  const read = thread(msg({ labels: ["INBOX", "IMPORTANT"] }));
  const archived = thread(msg({ labels: ["IMPORTANT", "UNREAD"] }));
  const good = thread(msg({ labels: ["INBOX", "IMPORTANT", "UNREAD"] }));
  eq(call("summariseEmail", [read, archived, good], nowMs).importantUnread.length, 1);
});

test("dates spotted: subject 'Dentist Tue 9 Dec 2pm' is kept; 'Thanks!' is not; bulk senders never", () => {
  const dentist = thread(msg({ id: "d", subject: "Dentist Tue 9 Dec 2pm", snippet: "See you then" }));
  const thanks = thread(msg({ id: "t", subject: "Thanks!", snippet: "Cheers" }));
  const bulk = thread(msg({ id: "b", subject: "Sale ends Friday", headers: [{ name: "List-Unsubscribe", value: "<x>" }] }));
  eq(call("summariseEmail", [dentist, thanks, bulk], nowMs).datesSpotted.map((x) => x.id), ["d"]);
});
test("needs a reply: with a list of people Tom has written to, only those count (case ignored)", () => {
  const shop = thread(msg({ id: "shop", from: "TradingView <promo@tradingview.com>", subject: "Cyber Monday" }));
  const friend = thread(msg({ id: "friend", from: "Jo <Jo@Example.com>" }));
  eq(call("summariseEmail", [shop, friend], nowMs, "", ["jo@example.com"]).needsReply.map((x) => x.id), ["friend"]);
  eq(call("summariseEmail", [shop, friend], nowMs, "").needsReply.length, 2);   // no list: everyone, as before
  eq(call("replyCandidates", [shop, friend], nowMs), ["promo@tradingview.com", "jo@example.com"]);
});
test("dates spotted: sales and offers never count, even from a normal sender", () => {
  for (const s of ["Cyber Monday: last call for the year's best offer", "Black Friday deals end Sunday", "20% off until Friday", "Join our webinar on Tuesday", "Limited time: sale ends Mon 7 Dec"]) {
    eq([s, call("summariseEmail", [thread(msg({ subject: s }))], nowMs).datesSpotted.length], [s, 0]);
  }
  eq(call("summariseEmail", [thread(msg({ subject: "Dentist appointment Tue 9 Dec 2pm" }))], nowMs).datesSpotted.length, 1);
});
test("dates spotted: skips sent mail and mail older than 14 days", () => {
  const sent = thread(msg({ labels: ["SENT"], subject: "Meet Tuesday" }));
  const old = thread(msg({ daysAgo: 20, subject: "Meet Tuesday" }));
  eq(call("summariseEmail", [sent, old], nowMs).datesSpotted, []);
});

test("snippet is decoded and cut to 160", () => {
  eq(call("decodeEntities", "Tom&#39;s &amp; more &lt;b&gt; &quot;q&quot; &#x27;"), "Tom's & more <b> \"q\" '");
  const item = call("emailItem", msg({ snippet: "Tom&#39;s &amp; more" }));
  eq(item.snippet, "Tom's & more");
  eq(call("emailItem", msg({ snippet: "x".repeat(300) })).snippet.length, 160);
});

test("parseFrom", () => {
  eq(call("parseFrom", "\"Jo Bloggs\" <jo@x.com>"), { name: "Jo Bloggs", address: "jo@x.com" });
  eq(call("parseFrom", "jo@x.com"), { name: "", address: "jo@x.com" });
  eq(call("parseFrom", "Jo <jo@x.com>"), { name: "Jo", address: "jo@x.com" });
});

test("an item holds no body", () => {
  const m = msg({ subject: "Hi" });
  m.payload.body = { data: "SECRET" };
  const item = call("emailItem", m, "tom@example.com");
  eq(Object.keys(item).sort(), ["date", "fromAddress", "fromName", "id", "link", "snippet", "subject", "threadId"]);
  eq(item.link, "https://mail.google.com/mail/?authuser=tom%40example.com#all/" + m.threadId);
  eq(item.date, new Date(Number(m.internalDate)).toISOString());
});

test("without an account the link is a plain #all link, never /u/0", () => {
  const m = msg();
  eq(call("emailItem", m).link, "https://mail.google.com/mail/#all/" + m.threadId);
});

test("a message with a bad internalDate is skipped; the rest of the run carries on", () => {
  const bad = msg({ labels: ["INBOX", "IMPORTANT", "UNREAD"], subject: "Meet Tuesday" });
  bad.internalDate = "soon";
  const good = thread(msg({ subject: "Hello" }));
  const r = call("summariseEmail", [thread(bad), good], nowMs, "tom@example.com");
  eq([r.needsReply.length, r.importantUnread.length, r.datesSpotted.length], [1, 0, 0]);
  ok(r.needsReply[0].link.includes("authuser=tom%40example.com"), "account passed through");
});

test("a thread found by two searches is listed once", () => {
  const t = thread(msg({ labels: ["INBOX", "IMPORTANT", "UNREAD"], subject: "Meet Tuesday" }));
  const r = call("summariseEmail", [t, t], nowMs);
  eq([r.needsReply.length, r.importantUnread.length, r.datesSpotted.length], [1, 1, 1]);
});
