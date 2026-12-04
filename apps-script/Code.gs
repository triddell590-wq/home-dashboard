// Code.gs: the wiring. Triggers, Google Calendar, the Gmail advanced service (read-only) and the Firestore and
// GitHub calls. Every decision lives in the pure files (recur, mirror, email, firestore, timer).
// It never sends, deletes, labels or archives email, and it changes only Google Calendar events whose
// description carries this project's tag.

var GB_ZONE = "Europe/London";
var GB_CALENDAR = "Home Dashboard";
var GB_QUERIES = [
  "in:inbox category:primary newer_than:14d",
  "in:inbox is:important is:unread",
  "in:inbox newer_than:14d -category:promotions -category:social",
];
var GB_HEADERS = ["From", "Subject", "List-Unsubscribe", "Precedence"];

var GB_BUDGET_MS = 300000;   // a mirror run stops after 5 minutes; Apps Script's own limit is 6
var GB_PAUSE_MS = 200;       // between calendar writes, so Google's "too many changes" limit is not hit
var GB_LOCK_MS = 5000;       // how long a job waits for another to finish before skipping its run
var GB_FIRST_RUN = "Set up. The first run is within 15 minutes.";

function gbNow() { return Date.now(); }

// One-time: reuses or makes the calendar and makes the three timers. The timers do the first runs, so this
// never hits a time limit.
function setup() {
  var props = PropertiesService.getScriptProperties();
  var saved = props.getProperty("CALENDAR_ID");
  var cal = saved ? CalendarApp.getCalendarById(saved) : null;
  if (!cal) {
    var found = CalendarApp.getCalendarsByName(GB_CALENDAR);
    cal = found.length ? found[0] : CalendarApp.createCalendar(GB_CALENDAR, { timeZone: GB_ZONE });
  }
  props.setProperty("CALENDAR_ID", cal.getId());
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("runMirror").timeBased().everyMinutes(15).create();
  ScriptApp.newTrigger("runEmail").timeBased().everyMinutes(30).create();
  ScriptApp.newTrigger("runTimer").timeBased().everyMinutes(10).create();
  var now = new Date();
  ["mirror", "email", "timer"].forEach(function (job) { gbRun(job, now, function () { return { ok: true, message: GB_FIRST_RUN }; }); });
}

function runMirror() { mirrorAt(new Date()); }
function runEmail() { emailAt(new Date()); }
function runTimer() { timerAt(new Date()); }

// A London "YYYY-MM-DD" and "HH:MM" as a Date; Apps Script knows the clock changes.
function londonDate(day, hhmm) { return Utilities.parseDate(day + " " + hhmm, GB_ZONE, "yyyy-MM-dd HH:mm"); }

// ---- Firestore (REST, as the signed-in owner) ----

function fsRequest(method, url, body) {
  var opts = {
    method: method,
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken(), "X-Goog-User-Project": FS_PROJECT },
    muteHttpExceptions: true,
  };
  if (body) { opts.contentType = "application/json"; opts.payload = JSON.stringify(body); }
  var res = UrlFetchApp.fetch(url, opts);
  var code = res.getResponseCode();
  if (code >= 300) throw new Error("Firestore answered " + code + ": " + String(res.getContentText()).slice(0, 200));
  return JSON.parse(res.getContentText() || "{}");
}

// Every document in a collection as {id, ...fields}.
function fsList(path) {
  var out = [], token = "";
  do {
    var page = fsRequest("get", fsUrl(path) + "?pageSize=300" + (token ? "&pageToken=" + encodeURIComponent(token) : ""));
    (page.documents || []).forEach(function (d) { var o = fromFields(d.fields); o.id = docId(d.name); out.push(o); });
    token = page.nextPageToken || "";
  } while (token);
  return out;
}

function fsPatch(path, obj) { return fsRequest("patch", fsUrl(path), { fields: toFields(obj) }); }

// Writes only this job's field of users/{uid}/google/status.
function writeStatus(job, fields) {
  var body = { fields: {} };
  body.fields[job] = { mapValue: { fields: toFields(fields) } };
  return fsRequest("patch", statusUrl(job), body);
}

// Runs one job, turns a thrown error into a failed status, and always writes the status.
// One job at a time: under the script lock, or skipped with a note when another run still holds it.
function gbRun(job, now, work) {
  var lock = LockService.getScriptLock();
  var fields, held = lock.tryLock(GB_LOCK_MS);
  try {
    if (!held) fields = { ok: true, message: "Skipped: another run was still going" };
    else { try { fields = work(); } catch (e) { fields = { ok: false, message: String(e && e.message ? e.message : e).slice(0, 240) }; } }
    fields.at = now.toISOString();
    try { writeStatus(job, fields); } catch (e2) { Logger.log("Could not write the " + job + " status: " + e2); }
  } finally {
    if (held) lock.releaseLock();
  }
  return fields;
}

// ---- Mirror ----

function gbGoogleEvent(e) {
  var start = e.getStartTime();
  return {
    id: e.getId(), title: e.getTitle(),
    date: Utilities.formatDate(start, GB_ZONE, "yyyy-MM-dd"), start: Utilities.formatDate(start, GB_ZONE, "HH:mm"),
    minutes: Math.round((e.getEndTime().getTime() - start.getTime()) / 60000),
    alerts: e.getPopupReminders(), description: e.getDescription(),
  };
}

function gbSetAlerts(ev, alerts) {
  ev.removeAllReminders();
  alerts.forEach(function (m) { ev.addPopupReminder(m); });
}

function gbTimes(d) {
  var start = londonDate(d.date, d.start);
  return { start: start, end: new Date(start.getTime() + d.minutes * 60000) };
}

function mirrorAt(now) {
  return gbRun("mirror", now, function () {
    var today = Utilities.formatDate(now, GB_ZONE, "yyyy-MM-dd");
    var id = PropertiesService.getScriptProperties().getProperty("CALENDAR_ID");
    var cal = id ? CalendarApp.getCalendarById(id) : null;
    if (!cal) throw new Error("Run setup() first: there is no Home Dashboard calendar yet");
    var events = cleanEvents(fsList("events"));
    var existing = cal.getEvents(londonDate(today, "00:00"), londonDate(rcAddDays(today, MIRROR_DAYS), "00:00")).map(gbGoogleEvent);
    var plan = planMirror(desiredEvents(events, today), existing);
    var t0 = gbNow(), writes = 0, cut = false, n = { created: 0, updated: 0, removed: 0 };
    // True when there is time for one more calendar write; pauses between writes and stops short of the limit.
    function room() {
      if (cut) return false;
      if (gbNow() - t0 > GB_BUDGET_MS) { cut = true; return false; }
      if (writes++) Utilities.sleep(GB_PAUSE_MS);
      return true;
    }
    plan.remove.forEach(function (eid) {
      if (!room()) return;
      var ev = cal.getEventById(eid);
      if (ev && tagOf(ev.getDescription())) { ev.deleteEvent(); n.removed++; }     // ours only
    });
    plan.update.forEach(function (u) {
      if (!room()) return;
      var ev = cal.getEventById(u.id), t = gbTimes(u.want);
      if (!ev || !tagOf(ev.getDescription())) return;
      ev.setTitle(u.want.title);
      ev.setTime(t.start, t.end);
      ev.setDescription(u.want.description);
      gbSetAlerts(ev, u.want.alerts);
      n.updated++;
    });
    plan.create.forEach(function (d) {
      if (!room()) return;
      var t = gbTimes(d);
      var ev = cal.createEvent(d.title, t.start, t.end, { description: d.description });
      gbSetAlerts(ev, d.alerts);
      n.created++;
    });
    var pending = plan.pending || cut;
    return {
      ok: true, created: n.created, updated: n.updated, removed: n.removed, pending: pending,
      message: n.created + " added, " + n.updated + " changed, " + n.removed + " removed" + (pending ? " (more to do)" : ""),
    };
  });
}

// ---- Email (read-only: list and get only) ----

function emailAt(now) {
  return gbRun("email", now, function () {
    var ids = [], seen = {};
    GB_QUERIES.forEach(function (q) {
      var res = Gmail.Users.Threads.list("me", { q: q, maxResults: 50 });
      (res.threads || []).forEach(function (t) { if (!seen[t.id]) { seen[t.id] = true; ids.push(t.id); } });
    });
    var threads = ids.map(function (tid) { return Gmail.Users.Threads.get("me", tid, { format: "metadata", metadataHeaders: GB_HEADERS }); });
    // Only people Tom has written to before "need a reply": one sent-mail search per possible sender.
    var known = replyCandidates(threads, now.getTime()).filter(function (addr) {
      var res = Gmail.Users.Threads.list("me", { q: "in:sent to:" + addr, maxResults: 1 });
      return (res.threads || []).length > 0;
    });
    var summary = summariseEmail(threads, now.getTime(), Session.getEffectiveUser().getEmail(), known);
    var doc = { updatedAt: now.toISOString() };
    Object.keys(summary).forEach(function (k) { doc[k] = summary[k]; });
    fsPatch("email/summary", doc);
    return {
      ok: true, needsReply: summary.needsReply.length, importantUnread: summary.importantUnread.length, datesSpotted: summary.datesSpotted.length,
      message: "Read " + threads.length + " conversations",
    };
  });
}

// ---- Trading timer ----

function timerAt(now) {
  return gbRun("timer", now, function () {
    var props = PropertiesService.getScriptProperties();
    var token = props.getProperty("GITHUB_TOKEN");
    if (!token) return { ok: false, message: TIMER_NO_TOKEN };
    var ny = {
      day: Utilities.formatDate(now, "America/New_York", "yyyy-MM-dd"),
      time: Utilities.formatDate(now, "America/New_York", "HH:mm"),
      weekday: Number(Utilities.formatDate(now, "America/New_York", "u")) - 1,
    };
    var last = props.getProperty("TIMER_LAST");
    var key = dueSlot(ny, last);
    if (!key) return { ok: true, message: "Nothing due", lastDispatch: last || null };
    var req = dispatchRequest(token);
    var code = UrlFetchApp.fetch(req.url, req.options).getResponseCode();
    if (code !== 204) return { ok: false, message: "GitHub answered " + code, lastDispatch: last || null };
    props.setProperty("TIMER_LAST", key);
    return { ok: true, message: "Started the engine for " + key, lastDispatch: key };
  });
}
