// email.gs: classifies Gmail API thread JSON into the dashboard's email summary. Pure and read-only: no
// Google calls. Input is what Gmail.Users.Threads.get("me", id, {format: "metadata", metadataHeaders:
// ["From","Subject","List-Unsubscribe","Precedence"]}) returns, messages oldest first. Only metadata and
// the snippet are used; an item never holds a message body.

var EMAIL_DAYS = 14;
var EMAIL_MAX = 20;
var SNIPPET_MAX = 160;
var OTHER_TABS = ["CATEGORY_SOCIAL", "CATEGORY_PROMOTIONS", "CATEGORY_UPDATES", "CATEGORY_FORUMS"];
var BULK_SENDER_RE = /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|bounce)[^@]*@/i;
// Only picks candidates; the dashboard's own parser decides what is a real date.
var DATE_HINT_RE = /\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(day|nesday|rsday|urday)?\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b|\b(today|tomorrow)\b|\b\d{1,2}(st|nd|rd|th)\b|\b\d{1,2}[\/.]\d{1,2}\b|\b\d{1,2}(:\d{2}|\.\d{2})?\s?(am|pm)\b|\b(appointment|booking|booked|deadline|due)\b/i;
// Marketing wording: a "date" in a sale or webinar email is not something for Tom's calendar.
var PROMO_RE = /\b(sale|sales|offer|offers|deal|deals|discount|discounts|voucher|coupon|black friday|cyber monday|last call|limited time|webinar|newsletter|unsubscribe|free trial|subscribe|save up to)\b|\d+\s?% off/i;

function emHas(m, label) { return (m.labelIds || []).indexOf(label) >= 0; }
function emHeader(m, name) {
  var hs = (m.payload && m.payload.headers) || [];
  for (var i = 0; i < hs.length; i++) if (String(hs[i].name).toLowerCase() === name.toLowerCase()) return String(hs[i].value);
  return "";
}

// "\"Jo Bloggs\" <jo@x.com>" -> {name: "Jo Bloggs", address: "jo@x.com"}; "jo@x.com" -> {name: "", address}.
function parseFrom(value) {
  var s = String(value == null ? "" : value).trim();
  var m = /^(.*)<([^<>]*)>\s*$/.exec(s);
  if (!m) return { name: "", address: s };
  return { name: m[1].trim().replace(/^"(.*)"$/, "$1").trim(), address: m[2].trim() };
}

// Gmail snippets arrive HTML-escaped.
function decodeEntities(s) {
  return String(s == null ? "" : s)
    .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(Number(d)); })
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function isBulk(msg) {
  if (emHeader(msg, "List-Unsubscribe")) return true;
  if (/^(bulk|list|junk)$/i.test(emHeader(msg, "Precedence").trim())) return true;
  return BULK_SENDER_RE.test(parseFrom(emHeader(msg, "From")).address);
}

function emLive(thread) {
  return (thread.messages || []).filter(function (m) { return !emHas(m, "DRAFT") && !emHas(m, "TRASH") && !emHas(m, "SPAM"); });
}

function needsReply(thread, nowMs) {
  var msgs = emLive(thread);
  var last = msgs[msgs.length - 1];
  if (!last || emHas(last, "SENT")) return false;                    // Tom wrote last: answered
  if (!emHas(last, "INBOX")) return false;                           // archived: dealt with
  if (OTHER_TABS.some(function (l) { return emHas(last, l); })) return false;   // Primary only
  if (nowMs - Number(last.internalDate) > EMAIL_DAYS * 864e5) return false;
  return !isBulk(last);
}

// The link opens the right inbox when several Google accounts are signed in; no account, no authuser.
function emailLink(account, threadId) {
  return "https://mail.google.com/mail/" + (account ? "?authuser=" + encodeURIComponent(account) : "") + "#all/" + threadId;
}

// null when the message has no usable date: the caller skips that one message.
function emailItem(msg, account) {
  var when = new Date(Number(msg.internalDate));
  if (isNaN(when.getTime())) return null;
  var from = parseFrom(emHeader(msg, "From"));
  return {
    id: msg.id, threadId: msg.threadId, fromName: from.name, fromAddress: from.address,
    subject: emHeader(msg, "Subject"), snippet: decodeEntities(msg.snippet).slice(0, SNIPPET_MAX),
    date: when.toISOString(),
    link: emailLink(account, msg.threadId),
  };
}

function emNewestFirst(items) {
  return items.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; }).slice(0, EMAIL_MAX);
}

// The sender addresses (lower case, once each) of threads that would need a reply. Code.gs checks which of
// them Tom has ever written to, and passes that list back as summariseEmail's `known`.
function replyCandidates(threads, nowMs) {
  var out = [];
  (threads || []).forEach(function (t) {
    if (!t || !needsReply(t, nowMs)) return;
    var msgs = emLive(t), a = parseFrom(emHeader(msgs[msgs.length - 1], "From")).address.toLowerCase();
    if (a && out.indexOf(a) < 0) out.push(a);
  });
  return out;
}

// known: optional list of addresses Tom has written to; when given, only those senders "need a reply", so
// shops and services that write from a normal address drop out.
function summariseEmail(threads, nowMs, account, known) {
  var seen = {}, reply = [], unread = [], dates = [];
  var knownSet = null;
  if (Array.isArray(known)) { knownSet = {}; known.forEach(function (a) { knownSet[String(a).toLowerCase()] = true; }); }
  function fromKnown(m) { return !knownSet || !!knownSet[parseFrom(emHeader(m, "From")).address.toLowerCase()]; }
  (threads || []).forEach(function (t) {
    if (!t || seen[t.id]) return;
    seen[t.id] = true;
    var msgs = emLive(t), last = msgs[msgs.length - 1];
    if (!last) return;
    var item;
    if (needsReply(t, nowMs) && fromKnown(last) && (item = emailItem(last, account))) reply.push(item);
    if (emHas(last, "INBOX") && emHas(last, "IMPORTANT")) {
      var fresh = msgs.filter(function (m) { return emHas(m, "UNREAD"); });
      if (fresh.length && (item = emailItem(fresh[fresh.length - 1], account))) unread.push(item);
    }
    var hinted = msgs.filter(function (m) {
      return !emHas(m, "SENT") && !isBulk(m) && nowMs - Number(m.internalDate) <= EMAIL_DAYS * 864e5
        && DATE_HINT_RE.test(emHeader(m, "Subject") + " " + decodeEntities(m.snippet))
        && !PROMO_RE.test(emHeader(m, "Subject") + " " + decodeEntities(m.snippet));
    });
    if (hinted.length && (item = emailItem(hinted[hinted.length - 1], account))) dates.push(item);
  });
  return { needsReply: emNewestFirst(reply), importantUnread: emNewestFirst(unread), datesSpotted: emNewestFirst(dates) };
}
