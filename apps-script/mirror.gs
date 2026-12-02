// mirror.gs: from the dashboard's events to a create/update/remove plan for Google Calendar. Pure: no
// Google calls. Needs recur.gs (occurrences, rcAddDays). Code.gs applies the plan with CalendarApp.
// Every date is a London "YYYY-MM-DD" and every time "HH:MM".

var MIRROR_DAYS = 60;        // today through today + 59
var ALERT_AT = "07:00";      // the daily alert time
var EARLY_ALERT_MIN = 30;    // alert this many minutes before an event that starts before 07:00
var TIMED_MIN = 60;          // length of a timed event
var SHORT_MIN = 15;          // length of an all-day item and of a deadline
var DEADLINE_WARN_MIN = 4320; // 3 days before the deadline's 07:00 (the base; clock changes adjust it)
var MAX_CHANGES = 100;       // most Google Calendar changes in one run

function mirrorTag(eventId, date) { return "[home-dashboard " + eventId + " " + date + "]"; }

// "eventId/date" from a description carrying our tag, else null.
function tagOf(description) {
  if (typeof description !== "string") return null;
  var m = /\[home-dashboard (\S+) (\d{4}-\d{2}-\d{2})\]/.exec(description);
  return m ? m[1] + "/" + m[2] : null;
}

// Is this London day on summer time? The UK changes at 01:00 UTC on the last Sunday of March and of October,
// so a whole day is one or the other at 07:00.
function mirrorLastSunday(year, month) {
  var last = new Date(Date.UTC(year, month + 1, 0));
  return Date.UTC(year, month, last.getUTCDate() - last.getUTCDay());
}
function mirrorIsBst(day) {
  var p = day.split("-"), t = Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  return t >= mirrorLastSunday(Number(p[0]), 2) && t < mirrorLastSunday(Number(p[0]), 9);
}
// Minutes from 07:00 London three days before the deadline to 07:00 London on its day.
function deadlineWarnMinutes(date) {
  return DEADLINE_WARN_MIN + ((mirrorIsBst(rcAddDays(date, -3)) ? 60 : 0) - (mirrorIsBst(date) ? 60 : 0));
}

function mirrorToMin(t) { var p = t.split(":"); return Number(p[0]) * 60 + Number(p[1]); }

// Minutes before the start for the popup: back to 07:00 that day, or 30 if the start is before 07:00.
// Clocks change at 01:00-02:00, so no 07:00-to-start gap ever crosses a change.
function alertMinutes(time) {
  if (time == null || time < ALERT_AT) return time == null ? 0 : EARLY_ALERT_MIN;
  return mirrorToMin(time) - mirrorToMin(ALERT_AT);
}

// [{key, title, date, start, minutes, alerts, description}] for today through today + 59, done ones dropped.
function desiredEvents(events, today) {
  var out = [];
  occurrences(events, today, rcAddDays(today, MIRROR_DAYS - 1)).forEach(function (o) {
    if (o.done) return;
    var deadline = o.kind === "deadline", timed = !deadline && o.time != null;
    out.push({
      key: o.eventId + "/" + o.date,
      title: deadline ? "Due: " + o.title : o.title,
      date: o.date,
      start: timed ? o.time : ALERT_AT,
      minutes: timed ? TIMED_MIN : SHORT_MIN,
      alerts: deadline ? [deadlineWarnMinutes(o.date), 0] : [timed ? alertMinutes(o.time) : 0],
      description: "Added by your Home Dashboard — change it there.\n" + mirrorTag(o.eventId, o.date),
    });
  });
  return out;
}

function mirrorSortedAlerts(a) { return (a || []).slice().sort(function (x, y) { return x - y; }).join(","); }
function sameEvent(g, d) {
  return g.title === d.title && g.date === d.date && g.start === d.start && g.minutes === d.minutes
    && g.description === d.description && mirrorSortedAlerts(g.alerts) === mirrorSortedAlerts(d.alerts);
}

// existing: [{id, title, date, start, minutes, alerts, description}] from Google Calendar.
function planMirror(desired, existing, maxChanges) {
  var limit = maxChanges == null ? MAX_CHANGES : maxChanges;
  var want = {}, seen = {}, create = [], update = [], remove = [];
  desired.forEach(function (d) { want[d.key] = d; });
  existing.forEach(function (g) {
    var key = tagOf(g.description);
    if (!key) return;                                          // not ours: never touched
    if (!want[key] || seen[key]) { remove.push(g.id); return; } // gone, moved, or a duplicate
    seen[key] = true;
    if (!sameEvent(g, want[key])) update.push({ id: g.id, want: want[key] });
  });
  desired.forEach(function (d) { if (!seen[d.key]) create.push(d); });
  // Removals first (they stop stale alerts), then updates, then creates; the rest wait for the next run.
  var total = remove.length + update.length + create.length;
  remove = remove.slice(0, limit);
  update = update.slice(0, Math.max(0, limit - remove.length));
  create = create.slice(0, Math.max(0, limit - remove.length - update.length));
  return { create: create, update: update, remove: remove, pending: total > limit };
}
