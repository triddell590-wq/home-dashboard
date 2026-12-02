// recur.gs: the dashboard's repeat rules, ported line for line to Apps Script. Pure: no Google calls.
// Ported from js/calendar/occurrences.js (dueDates, occurrences), js/calendar/parse.js (daysInMonth,
// nthWeekdayOf), js/lessons/sums.js (addDays, weekdayIndex), js/lessons/checks.js (isRealDate) and
// js/calendar/events.js (checkEvent, eventsFrom). js/tests/apps-script-recur.test.js guards it: it runs
// the dashboard's shared repeat cases and 400 generated events through both and demands equal answers.
// Every date is a London "YYYY-MM-DD" string; all arithmetic goes through Date.UTC so clock changes never
// move a day. Helpers that are not in the dashboard under the same name carry an rc prefix.

function rcPad(n, width) { return String(n).padStart(width || 2, "0"); }
function rcFmt(ms) {
  var d = new Date(ms);
  return rcPad(d.getUTCFullYear(), 4) + "-" + rcPad(d.getUTCMonth() + 1) + "-" + rcPad(d.getUTCDate());
}
function rcMs(day) {
  var p = day.split("-").map(Number);
  return Date.UTC(p[0], p[1] - 1, p[2]);
}
function rcAddDays(day, n) { return rcFmt(rcMs(day) + n * 86400000); }
// Monday is 0.
function rcWeekday(day) { return (new Date(rcMs(day)).getUTCDay() + 6) % 7; }
function rcDaysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function rcIso(y, m, d) { return rcPad(y, 4) + "-" + rcPad(m) + "-" + rcPad(d); }
function rcDayGap(a, b) { return Math.round((rcMs(b) - rcMs(a)) / 864e5); }

// The nth (1-based) weekday (Monday 0) of a month; nth -1 is the last. null when the month has no such one.
function rcNthWeekdayOf(y, m, weekday, nth) {
  var last = rcDaysInMonth(y, m);
  if (nth === -1) {
    for (var d = last; d > last - 7; d--) if (rcWeekday(rcIso(y, m, d)) === weekday) return rcIso(y, m, d);
    return null;
  }
  if (!(nth >= 1 && nth <= 5)) return null;
  var first = 1;
  while (rcWeekday(rcIso(y, m, first)) !== weekday) first++;
  var day = first + 7 * (nth - 1);
  return day <= last ? rcIso(y, m, day) : null;
}

// Every date the event falls on within [from, to] (and not past `until`), before skipped dates are removed.
function dueDates(ev, from, to) {
  var S = ev.date, end = ev.until && ev.until < to ? ev.until : to;
  if (!ev.repeat) return S >= from && S <= end ? [S] : [];
  var unit = ev.repeat.unit, n = ev.repeat.every, out = [];
  if (["day", "week", "month", "year"].indexOf(unit) < 0 || !Number.isInteger(n) || n < 1) return [];
  var nth = ev.repeat.nth;
  if (unit === "month" && ev.repeat.monthly === "weekday" && nth !== undefined && nth !== null && [1, 2, 3, 4, -1].indexOf(nth) < 0) return [];
  var sp = S.split("-").map(Number), sy = sp[0], sm = sp[1], sd = sp[2];
  if (unit === "day" || unit === "week") {
    var step = unit === "day" ? n : 7 * n;
    var k = Math.max(0, Math.ceil(rcDayGap(S, from) / step));
    for (var d = rcAddDays(S, k * step); d <= end; d = rcAddDays(S, ++k * step)) if (d >= from) out.push(d);
    return out;
  }
  var fp = from.split("-").map(Number), fy = fp[0], fm = fp[1];
  var stepMonths = unit === "year" ? 12 * n : n;
  var monthsFrom = (fy - sy) * 12 + (fm - sm);
  for (var j = Math.max(0, Math.floor(monthsFrom / stepMonths)); ; j++) {
    var t = sm - 1 + j * stepMonths, y = sy + Math.floor(t / 12), m = (t % 12) + 1;
    if (rcPad(y, 4) + "-" + rcPad(m) + "-01" > end) break;
    var day = unit === "month" && ev.repeat.monthly === "weekday"
      ? rcNthWeekdayOf(y, m, rcWeekday(S), nth == null ? Math.ceil(sd / 7) : nth)
      : rcPad(y, 4) + "-" + rcPad(m) + "-" + rcPad(Math.min(sd, rcDaysInMonth(y, m)));
    if (day && day <= end && day >= from && day >= S) out.push(day);
  }
  return out;
}

// [{ eventId, date, time, title, kind, done }], inclusive range, skipped dates dropped.
function occurrences(events, from, to) {
  var out = [];
  events.forEach(function (ev) {
    var skipped = Array.isArray(ev.skipped) ? ev.skipped : [], done = Array.isArray(ev.done) ? ev.done : [];
    dueDates(ev, from, to).forEach(function (date) {
      if (skipped.indexOf(date) >= 0) return;
      out.push({ eventId: ev.id, date: date, time: ev.time == null ? null : ev.time, title: ev.title, kind: ev.kind, done: done.indexOf(date) >= 0 });
    });
  });
  return out.sort(function (a, b) {
    return a.date < b.date ? -1 : a.date > b.date ? 1
      : a.time === b.time ? rcCompare(a.title, b.title)
        : a.time === null ? -1 : b.time === null ? 1 : a.time < b.time ? -1 : 1;
  });
}
// String#localeCompare of the dashboard; the sort must agree with it, so use it here too.
function rcCompare(a, b) { return a.localeCompare(b); }

// ---- event documents (js/calendar/events.js) ---------------------------------------------------
function rcIsInt(v) { return typeof v === "number" && Number.isInteger(v); }
function rcIsRealDate(text) {
  if (typeof text !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  var y = Number(text.slice(0, 4)), m = Number(text.slice(5, 7)), d = Number(text.slice(8, 10));
  if (y < 1) return false;
  var probe = new Date(Date.UTC(2000, m - 1, d));
  probe.setUTCFullYear(y);
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}
function rcStr(v) { return typeof v === "string" ? v : ""; }

function rcRepeatOk(r) {
  if (!r || typeof r !== "object" || ["day", "week", "month", "year"].indexOf(r.unit) < 0 || !rcIsInt(r.every) || r.every < 1 || r.every > 52) return false;
  var monthly = r.monthly == null ? null : r.monthly;
  if (r.unit !== "month") return monthly === null && r.nth === undefined;
  if (monthly === "date") return r.nth === undefined;
  return monthly === "weekday" && rcIsInt(r.nth) && (r.nth === -1 || (r.nth >= 1 && r.nth <= 4));
}

// null when the document is a valid event, otherwise a non-empty reason.
function rcCheckEvent(f) {
  if (!f || typeof f !== "object") return "title";
  if (typeof f.title !== "string" || f.title.trim().length < 1 || f.title.trim().length > 80) return "title";
  if (["appointment", "job", "deadline"].indexOf(f.kind) < 0) return "kind";
  if (!rcIsRealDate(f.date)) return "date";
  if (f.time != null && !(typeof f.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(f.time))) return "time";
  if (f.repeat != null && !rcRepeatOk(f.repeat)) return "repeat";
  if (f.until != null && !(rcIsRealDate(f.until) && f.until >= f.date)) return "until";
  return null;
}

function rcCleanRepeat(r) {
  if (r == null) return null;
  var out = { unit: r.unit, every: r.every, monthly: r.unit === "month" ? (r.monthly == null ? null : r.monthly) : null };
  if (r.monthly === "weekday") out.nth = r.nth;
  return out;
}
function rcDates(v) {
  if (!Array.isArray(v)) return [];
  var seen = {};
  v.forEach(function (x) { if (rcIsRealDate(x)) seen[x] = true; });
  return Object.keys(seen).sort();
}

// Skips any document that is not a valid event, exactly as eventsFrom does.
function cleanEvents(docs) {
  var out = [];
  (Array.isArray(docs) ? docs : []).forEach(function (doc) {
    if (!doc || typeof doc !== "object" || rcCheckEvent(doc)) return;
    out.push({
      id: doc.id, title: doc.title.trim(), kind: doc.kind, date: doc.date, time: doc.time == null ? null : doc.time,
      repeat: rcCleanRepeat(doc.repeat), until: doc.until == null ? null : doc.until, skipped: rcDates(doc.skipped), done: rcDates(doc.done),
      note: rcStr(doc.note), createdAt: rcStr(doc.createdAt), updatedAt: rcStr(doc.updatedAt),
    });
  });
  return out;
}
