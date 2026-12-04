// Fakes for the Apps Script globals Code.gs uses, so its tests never go online. makeFakes() returns the
// globals to hand to loadGs, plus `rec` (what the script did) and `state` (things a test can change).
//   firestoreDocs: {collection: [{name, fields}]}  raw Firestore REST documents
//   gmailThreads:  Gmail API thread JSON, returned by every query
//   props:         initial Script Properties
//   calendarEvents: [{id, title, start: Date, end: Date, description, reminders: [minutes]}]

// A raw Firestore REST document, as the API returns it: {name, fields}.
export const restDoc = (collection, id, fields) => ({
  name: `projects/home-dashboard-cd09e/databases/(default)/documents/users/Ygr5LVDiYigHd8fNb04m7FeUmbm1/${collection}/${id}`,
  fields,
});

const UID = "Ygr5LVDiYigHd8fNb04m7FeUmbm1";
const FS = "https://firestore.googleapis.com/v1/projects/home-dashboard-cd09e/databases/(default)/documents";
const GH = "https://api.github.com/";

function zoneParts(date, tz) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" }).formatToParts(date)) parts[p.type] = p.value;
  return parts;
}
const offsetMs = (tz, utcMs) => {
  const p = zoneParts(new Date(utcMs), tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(utcMs / 6e4) * 6e4;
};

const Utilities = {
  formatDate(date, tz, fmt) {
    const p = zoneParts(date, tz);
    if (fmt === "yyyy-MM-dd") return `${p.year}-${p.month}-${p.day}`;
    if (fmt === "HH:mm") return `${p.hour}:${p.minute}`;
    if (fmt === "u") return String(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1);
    throw new Error("fake formatDate: unsupported format " + fmt);
  },
  parseDate(text, tz, fmt) {
    if (fmt !== "yyyy-MM-dd HH:mm") throw new Error("fake parseDate: unsupported format " + fmt);
    const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(text);
    if (!m) throw new Error("fake parseDate: bad text " + text);
    const wall = Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5]);
    const first = wall - offsetMs(tz, wall);
    return new Date(wall - offsetMs(tz, first));
  },
};

const response = (code, body) => ({ getResponseCode: () => code, getContentText: () => (typeof body === "string" ? body : JSON.stringify(body)) });

// Any property not listed throws, so a test fails if Code.gs reaches for something it should not.
function strict(name, obj) {
  return new Proxy(obj, { get(t, k) { if (k in t) return t[k]; if (typeof k === "symbol") return undefined; throw new Error(`${name}.${String(k)} must not be used`); } });
}

function fakeEvent(cal, e) {
  const ev = {
    reminders: (e.reminders || []).slice(), deleted: false, e,
    getId: () => e.id, getTitle: () => e.title, getStartTime: () => e.start, getEndTime: () => e.end, getDescription: () => e.description || "",
    getPopupReminders: () => ev.reminders.slice(),
    setTitle(t) { e.title = t; return ev; }, setDescription(d) { e.description = d; return ev; },
    setTime(s, en) { e.start = s; e.end = en; return ev; },
    removeAllReminders() { ev.reminders = []; return ev; }, addPopupReminder(m) { ev.reminders.push(m); return ev; },
    deleteEvent() { ev.deleted = true; cal.events.splice(cal.events.indexOf(ev), 1); cal.rec.removed.push(e.id); },
  };
  return ev;
}

export function makeFakes({ firestoreDocs = {}, gmailThreads = [], props = {}, calendarEvents = [], sentTo = [] } = {}) {
  const rec = { fetches: [], patches: [], created: [], updated: [], removed: [], gmail: [], triggers: [], github: [], calendarsCreated: [], sleeps: [], lockTries: [], lockReleased: 0 };
  const state = { locked: false, failGet: 0, failPatch: 0, github: [204], pageSize: 0, props: { ...props } };

  const cal = { events: [], rec, getId: () => "cal-1" };
  cal.events = calendarEvents.map((e) => fakeEvent(cal, { ...e }));
  Object.assign(cal, {
    getEvents: (from, to) => cal.events.filter((ev) => ev.e.start >= from && ev.e.start < to),
    getEventById: (id) => cal.events.find((ev) => ev.e.id === id) || null,
    createEvent(title, start, end, opts) {
      const id = "g" + (cal.events.length + rec.created.length + 1);
      const ev = fakeEvent(cal, { id, title, start, end, description: (opts && opts.description) || "" });
      cal.events.push(ev);
      rec.created.push(ev);
      return ev;
    },
  });
  let calendars = [];

  const UrlFetchApp = {
    fetch(url, opts = {}) {
      rec.fetches.push({ url, opts });
      if (opts.muteHttpExceptions !== true) throw new Error("fetch without muteHttpExceptions: " + url);
      if (url.startsWith(GH)) {
        rec.github.push({ url, opts });
        return response(state.github.length > 1 ? state.github.shift() : state.github[0], "");
      }
      if (!url.startsWith(FS)) throw new Error("unexpected fetch: " + url);
      const h = opts.headers || {};
      if (h.Authorization !== "Bearer fake-token" || h["X-Goog-User-Project"] !== "home-dashboard-cd09e") throw new Error("Firestore call without the right headers");
      const method = (opts.method || "get").toLowerCase();
      if (method === "patch") {
        if (state.failPatch) return response(state.failPatch, "denied");
        rec.patches.push({ url, body: JSON.parse(opts.payload) });
        return response(200, {});
      }
      if (state.failGet) return response(state.failGet, { error: { message: "Missing or insufficient permissions." } });
      const m = new RegExp("^" + FS.replace(/[()]/g, "\\$&") + "/users/" + UID + "/([^/?]+)(?:\\?(.*))?$").exec(url);
      if (!m) throw new Error("unexpected Firestore path: " + url);
      const docs = firestoreDocs[m[1]] || [];
      const q = new URLSearchParams(m[2] || "");
      if (!state.pageSize) return response(200, docs.length ? { documents: docs } : {});
      const from = Number(q.get("pageToken") || 0), to = from + state.pageSize;
      return response(200, { documents: docs.slice(from, to), ...(to < docs.length ? { nextPageToken: String(to) } : {}) });
    },
  };

  const triggerBuilder = (fn) => { const t = { fn, every: 0 }; const b = { timeBased: () => b, everyMinutes: (n) => { t.every = n; return b; }, create() { rec.triggers.push(t); return t; } }; return b; };
  const ScriptApp = {
    getOAuthToken: () => "fake-token",
    getProjectTriggers: () => rec.triggers.slice(),
    deleteTrigger: (t) => { rec.triggers.splice(rec.triggers.indexOf(t), 1); },
    newTrigger: triggerBuilder,
  };
  const CalendarApp = {
    getCalendarsByName: (name) => calendars.filter((c) => c.name === name),
    createCalendar(name, opts) { const c = Object.assign(cal, { name, opts }); calendars.push(c); rec.calendarsCreated.push({ name, opts }); return c; },
    getCalendarById: (id) => (id === "cal-1" ? cal : null),
  };
  const Gmail = strict("Gmail", {
    Users: strict("Gmail.Users", {
      Threads: strict("Gmail.Users.Threads", {
        list(user, opts) {
          rec.gmail.push(["list", user, opts]);
          const sent = /^in:sent to:(\S+)$/.exec(opts.q || "");
          if (sent) return { threads: sentTo.includes(sent[1]) ? [{ id: "sent-" + sent[1] }] : [] };
          return { threads: gmailThreads.map((t) => ({ id: t.id })) };
        },
        get(user, id, opts) { rec.gmail.push(["get", user, id, opts]); return gmailThreads.find((t) => t.id === id); },
      }),
    }),
  });
  const PropertiesService = { getScriptProperties: () => ({ getProperty: (k) => (k in state.props ? state.props[k] : null), setProperty: (k, v) => { state.props[k] = v; } }) };
  const Session = strict("Session", { getEffectiveUser: () => ({ getEmail: () => "tom@example.com" }) });
  const LockService = strict("LockService", {
    getScriptLock: () => ({
      tryLock(ms) { rec.lockTries.push(ms); return !state.locked; },
      releaseLock() { rec.lockReleased++; },
    }),
  });
  const Logger = { log: () => {} };

  return { globals: { UrlFetchApp, ScriptApp, CalendarApp, Gmail, PropertiesService, Session, LockService, Logger, Utilities: { ...Utilities, sleep: (ms) => { rec.sleeps.push(ms); } } }, rec, state, cal };
}
