# Google Bridge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Google Apps Script project, kept in `apps-script/`, that copies the dashboard calendar into a Google Calendar (so the phone gives 07:00 alerts), starts the trading engine on time, and writes a read-only Gmail summary. The dashboard gains an Email tab, an Overview card and a Settings → Google card.

**Architecture:** The pure `.gs` files (`recur.gs`, `mirror.gs`, `email.gs`, `firestore.gs`, `timer.gs`) make no Google calls. Node tests load them with `vm` into one shared context, the same way Apps Script loads its files. `Code.gs` is thin wiring: triggers, `CalendarApp`, the Gmail advanced service, and `UrlFetchApp` calls to the Firestore REST API and GitHub. The dashboard reads `users/{uid}/email/summary` and `users/{uid}/google/status` but never writes them. It reads and writes `emailDismissed/*`.

**Tech Stack:** Apps Script (V8 runtime, no import/export, `.gs` files), plain ES modules in the dashboard, the repo's own harness (`js/tests/harness.js`), Node `vm` and the Firestore rules emulator.

**Spec:** `docs/superpowers/specs/2026-12-01-google-bridge-design.md`

## Global Constraints

- The Apps Script time zone is `Europe/London`. Every dashboard date is a London `"YYYY-MM-DD"` string and every time is `"HH:MM"`.
- All Apps Script files share one global scope. Each top-level name is declared in exactly one file. Pure files declare only functions and constants, and no top-level code may call into another file, because Apps Script's load order is not guaranteed.
- Pure `.gs` files never call `CalendarApp`, `Gmail`, `GmailApp`, `UrlFetchApp`, `ScriptApp`, `PropertiesService`, `Utilities`, `Session` or `Logger`.
- Firestore base URL: `https://firestore.googleapis.com/v1/projects/home-dashboard-cd09e/databases/(default)/documents`. Every request sends `Authorization: Bearer ` + `ScriptApp.getOAuthToken()` and `X-Goog-User-Project: home-dashboard-cd09e`.
- Owner uid `Ygr5LVDiYigHd8fNb04m7FeUmbm1` must equal `ownerUid()` in `firestore.rules`; a test checks this.
- The mirror covers today through today + 59 (60 days). Lesson days are never mirrored. The script touches only Google events whose description carries its tag.
- Email is read-only. The script never sends, deletes, archives or labels anything. Each stored item has exactly these fields: sender name and address, subject, a snippet of at most 160 characters, date, Gmail link, and ids. The message body is never stored.
- Trading dispatch: `POST https://api.github.com/repos/triddell590-wq/trading-engine/actions/workflows/engine.yml/dispatches` with body `{"ref":"main","inputs":{"kind":"auto"}}`. The token is read from the Script Property `GITHUB_TOKEN` only.
- Dashboard: writes go through `data()`, free text is placed with `textContent`, every new `js/` file is listed in `sw.js` FILES, and phone tap targets are at least 44 px.
- Exact copy:
  - `"Email isn't connected yet. See “Google” in SETUP.md."`
  - `"Nothing needs a reply"`, `"No important unread email"`, `"No dates spotted"`
  - `"N email(s) need(s) a reply"` (`"1 email needs a reply"` / `"3 emails need a reply"`) and `"1 date spotted"` / `"2 dates spotted"`
  - `"Hasn't run yet — see “Google” in SETUP.md"`
  - `"No GitHub token yet — the trading timer is off"`

## Review Focus

1. Firestore REST returns integers as strings (`{"integerValue":"1"}`). If they are not converted, `repeat.every` fails `Number.isInteger`, every repeating event disappears from the mirror, and nothing reports an error. Tested in Task 4 and Task 5.
2. Clock changes: a 09:00 event on 29 March 2027 must start at 08:00Z, and one on 1 December at 09:00Z. Code.gs builds every start through `Utilities.parseDate(..., "Europe/London", ...)`. Tested in Task 5.
3. Gmail snippets arrive HTML-escaped (`&#39;`, `&amp;`), and Tom would see the escapes literally. Tested in Task 3.
4. Moving an event's date in the dashboard must remove the old Google event and create the new one, with no orphaned 07:00 alert. Tested in Task 2.
5. Email item ids become Firestore document paths (`emailDismissed/{id}`). A malformed id must be dropped, not written. Tested in Task 7.

---

### Task 1: Shared repeat cases and `recur.gs`

**Files:**
- Create: `js/tests/fixtures/repeat-cases.js`, `js/tests/gs.js`, `apps-script/recur.gs`, `js/tests/apps-script-recur.test.js`
- Modify: `js/tests/calendar-occurrences.test.js` (the date cases move into the shared file), `js/tests/run-node.mjs` (import the new test)

**Interfaces:**
- Produces:
  - `REPEAT_CASES: {name, event, from, to, dates}[]`. `event` is the partial passed to the existing `ev()` helper, and `dates` is `occurrences([ev(event)], from, to).map(o => o.date)`.
  - `ODD_REPEATS: object[]`, the list of bad repeat rules that are currently inline.
  - `loadGs(names: string[], globals?: object) -> (expr: string) => any` in `js/tests/gs.js`. It runs `apps-script/<name>.gs` in order inside one `vm` context and returns `vm.runInContext(expr, ctx)`, so it reaches top-level `const` as well as functions.
  - In `recur.gs`:
    - `rcAddDays(day, n)`, `rcWeekday(day)` (Monday 0), `rcDaysInMonth(y, m)`, `rcNthWeekdayOf(y, m, weekday, nth)`
    - `dueDates(ev, from, to) -> string[]`
    - `occurrences(events, from, to) -> {eventId, date, time, title, kind, done}[]`
    - `cleanEvents(docs) -> Event[]`, which accepts exactly the documents that `eventsFrom` in `js/calendar/events.js` accepts.

- [ ] **Step 1: Move the date-list tests into `REPEAT_CASES`.** Move every date-list test in `calendar-occurrences.test.js` except the sorting test and the lesson tests: one-off, every N days, every 3 weeks, the October and March clock changes, the 31st, every 2 months, 29 February, nth and last weekday, the far range, until/skipped, the day/week jump, and monthly weekday with no nth. Move the odd-rule list into `ODD_REPEATS`. Replace the moved tests with `for (const c of REPEAT_CASES) test(\`repeat: ${c.name}\`, …)` and one loop over `ODD_REPEATS` using `dueDates`. Run `node js/tests/run-node.mjs`. Expected: the same pass count or higher, with no failures.
- [ ] **Step 2: Write the failing tests** in `apps-script-recur.test.js`:
  - `recur.gs: <case name>` for each `REPEAT_CASES` entry. Assert `occurrences([event], from, to).map(o => o.date)` equals `c.dates`.
  - `recur.gs: odd repeat rules return nothing`.
  - `recur.gs agrees with occurrences.js on 400 generated events`. Use a seeded LCG (seed 20261201). Units come from day/week/month/year, `every` from 1–5, monthly is `"date"` or `"weekday"` with nth in [1, 2, 3, 4, -1, undefined], start dates fall between 2024-01-01 and 2027-12-31, about a third get `until`, about a third get a skipped date, and time is null or `"HH:MM"`. Range 2026-11-01..2027-12-31. Assert the two `occurrences` outputs are equal as JSON.
  - `cleanEvents accepts what eventsFrom accepts`. Use 12 doc shapes: valid, missing title, 81-char title, kind `"lessons"`, date `"2026-02-30"`, time `"24:00"`, `repeat.every` `"2"`, `repeat.every` 53, monthly weekday with nth 5, until before date, null, and an array. Assert the kept ids are equal.
- [ ] **Step 3: Run** `node js/tests/run-node.mjs`. Expected: FAIL (`apps-script/recur.gs` missing).
- [ ] **Step 4: Implement `recur.gs`.** Make it a line-for-line port of `occurrences.js`, `nthWeekdayOf`/`daysInMonth` from `parse.js`, `addDays`/`weekdayIndex` from `lessons/sums.js`, and `checkEvent`/`eventsFrom` from `events.js`, with no import/export and `rc` prefixes on the helpers. Put a header comment saying the file is a port and naming the parity test that guards it.
- [ ] **Step 5: Run** `node js/tests/run-node.mjs`. Expected: all pass.
- [ ] **Step 6: Commit** with `feat: recur.gs, a tested port of the dashboard's repeat rules`.

### Task 2: `mirror.gs`, from desired events to a create/update/remove plan

**Files:** Create `apps-script/mirror.gs` and `js/tests/apps-script-mirror.test.js`. Modify `js/tests/run-node.mjs`.

**Interfaces:**
- Consumes: `occurrences`, `rcAddDays` (Task 1).
- Produces:
  - Constants: `MIRROR_DAYS = 60`, `ALERT_AT = "07:00"`, `EARLY_ALERT_MIN = 30`, `TIMED_MIN = 60`, `SHORT_MIN = 15`, `DEADLINE_WARN_MIN = 4320`, `MAX_CHANGES = 100`.
  - `mirrorTag(eventId, date) -> "[home-dashboard " + eventId + " " + date + "]"`
  - `tagOf(description) -> "eventId/date" | null`
  - `alertMinutes(time) -> number`
  - `desiredEvents(events, today) -> Desired[]`, where `Desired = {key, title, date, start, minutes, alerts: number[], description}`
  - `planMirror(desired, existing, maxChanges?) -> {create: Desired[], update: {id, want: Desired}[], remove: string[], pending: boolean}`, where `existing` items are `{id, title, date, start, minutes, alerts, description}`.

- [ ] **Step 1: Write the failing tests**
  - `alertMinutes`: `"14:00"` → 420, `"07:00"` → 0, `"06:30"` → 30, `"00:15"` → 30, `"23:59"` → 1019, `null` → 0.
  - `desiredEvents`, with today `2026-12-01`:
    - A timed appointment `Dentist` on 12-02 at 14:00 gives `{title:"Dentist", start:"14:00", minutes:60, alerts:[420]}`.
    - An all-day job `Bins` gives `{start:"07:00", minutes:15, alerts:[0]}`.
    - A deadline `Car tax` gives `{title:"Due: Car tax", start:"07:00", minutes:15, alerts:[4320, 0]}`. With time `"17:00"` it still starts at `"07:00"`.
    - A done occurrence (any kind) and a skipped date are left out.
    - A weekly event from 2026-12-01 gives 9 occurrences.
    - An event on today+59 (2027-01-29) is included and one on today+60 is not. One on 11-30 is not.
    - Each `description` contains `mirrorTag(id, date)`, and `key` is `id + "/" + date`.
  - `tagOf`: returns null for null, `""`, `"[home-dashboard x]"` and untagged text, and returns the key for a tagged description with other text around it.
  - `planMirror`:
    - With nothing existing, everything is created.
    - With identical input, nothing changes.
    - A changed title or a changed alert gives an update.
    - **Moving an event's date** (desired 12-03, existing 12-02 with the same id) gives a remove of the old event and a create of the new one.
    - An untagged event is never in any list.
    - With a duplicate tag, the second event is removed.
    - Cap 3 with 2 removes, 2 updates and 2 creates gives remove 2, update 1, create 0, `pending: true`.
- [ ] **Step 2: Run** `node js/tests/run-node.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** `desiredEvents` takes `occurrences(events, today, rcAddDays(today, MIRROR_DAYS - 1))` and drops `done`. The description is `"Added by your Home Dashboard — change it there.\n" + tag`. `alertMinutes` uses `toMin(t) = h*60 + m`, gives `toMin(time) - toMin(ALERT_AT)` when `time >= ALERT_AT`, and otherwise `EARLY_ALERT_MIN`. Because clocks change at 01:00–02:00, no 07:00→event gap ever crosses a change. The diff:

```js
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
```
  `sameEvent` compares title, date, start, minutes, description, and the alerts sorted numerically.
- [ ] **Step 4: Run** `node js/tests/run-node.mjs`. Expected: all pass.
- [ ] **Step 5: Commit** with `feat: mirror.gs plans the Google Calendar copy`.

### Task 3: `email.gs`, the Gmail classifier

**Files:** Create `apps-script/email.gs` and `js/tests/apps-script-email.test.js`. Modify `js/tests/run-node.mjs`.

**Interfaces:**
- Input: Gmail API thread JSON, as returned by `Gmail.Users.Threads.get("me", id, {format:"metadata", metadataHeaders:["From","Subject","List-Unsubscribe","Precedence"]})`. Shape: `{id, messages:[{id, threadId, labelIds, snippet, internalDate: "<ms>", payload:{headers:[{name, value}]}}]}`, with messages oldest first.
- Produces:
  - Constants: `EMAIL_DAYS = 14`, `EMAIL_MAX = 20`, `SNIPPET_MAX = 160`.
  - `parseFrom(value) -> {name, address}`
  - `decodeEntities(s)`
  - `isBulk(msg) -> boolean`
  - `needsReply(thread, nowMs) -> boolean`
  - `emailItem(msg) -> {id, threadId, fromName, fromAddress, subject, snippet, date, link}`. `date` is ISO and `link` is `"https://mail.google.com/mail/u/0/#all/" + threadId`.
  - `summariseEmail(threads, nowMs) -> {needsReply: Item[], importantUnread: Item[], datesSpotted: Item[]}`

- [ ] **Step 1: Write the failing tests.** A helper `msg({id, from, labels, daysAgo, subject, snippet, headers})` builds the fakes, and `nowMs` is 2026-12-01T10:00Z.
  - `needs a reply: last message from someone else in Primary` → true.
  - `not when Tom sent last` (label `SENT`) → false.
  - `a draft reply doesn't count as answered`: the last message has `DRAFT`, the one before is from Jo → true.
  - `not when archived` (no `INBOX`) → false. `not in Promotions, Social, Updates or Forums` → false. `not older than 14 days` (15 days) → false.
  - `not from no-reply senders`: `noreply@x.com`, `no-reply@`, `donotreply@`, `notifications@`, `mailer-daemon@` → false. `not with List-Unsubscribe or Precedence: bulk` → false.
  - `important unread: newest first, at most 20`: from 25 threads, 20 are returned, the newest first.
  - `dates spotted: subject "Dentist Tue 9 Dec 2pm" is kept; "Thanks!" is not; bulk senders never`.
  - `snippet is decoded and cut to 160`: `"Tom&#39;s &amp; more"` → `"Tom's & more"`, and a 300-character snippet becomes 160.
  - `parseFrom`: `"\"Jo Bloggs\" <jo@x.com>"` → `{name:"Jo Bloggs", address:"jo@x.com"}`. `"jo@x.com"` → `{name:"", address:"jo@x.com"}`.
  - `an item holds no body`: its keys are exactly `date, fromAddress, fromName, id, link, snippet, subject, threadId`.
  - `a thread found by two searches is listed once`.
- [ ] **Step 2: Run** `node js/tests/run-node.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** The "needs a reply" rule:

```js
function needsReply(thread, nowMs) {
  var msgs = (thread.messages || []).filter(function (m) { return !has(m, "DRAFT") && !has(m, "TRASH") && !has(m, "SPAM"); });
  var last = msgs[msgs.length - 1];
  if (!last || has(last, "SENT")) return false;                       // Tom wrote last: answered
  if (!has(last, "INBOX")) return false;                              // archived: dealt with
  if (OTHER_TABS.some(function (l) { return has(last, l); })) return false;   // Primary only
  if (nowMs - Number(last.internalDate) > EMAIL_DAYS * 864e5) return false;
  return !isBulk(last);
}
```
  `OTHER_TABS = ["CATEGORY_SOCIAL","CATEGORY_PROMOTIONS","CATEGORY_UPDATES","CATEGORY_FORUMS"]`. `isBulk` is true when a `List-Unsubscribe` header is present, when `Precedence` is bulk, list or junk, or when the from address matches `/^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|bounce)[^@]*@/i`.
  - Important unread: the last message has `INBOX` and `IMPORTANT`, and some message has `UNREAD`. The item is the newest unread message.
  - Dates spotted: any non-`SENT`, non-bulk message from the last 14 days whose subject or snippet matches `DATE_HINT_RE` = `/\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(day|nesday|rsday|urday)?\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b|\b(today|tomorrow)\b|\b\d{1,2}(st|nd|rd|th)\b|\b\d{1,2}[\/.]\d{1,2}\b|\b\d{1,2}(:\d{2}|\.\d{2})?\s?(am|pm)\b|\b(appointment|booking|booked|deadline|due)\b/i`. The regex only picks candidates; the dashboard's parser decides (Task 7).
  - Every list is sorted newest first and cut to `EMAIL_MAX`.
- [ ] **Step 4: Run** `node js/tests/run-node.mjs`. Expected: all pass.
- [ ] **Step 5: Commit** with `feat: email.gs classifies Gmail threads (read-only)`.

### Task 4: `firestore.gs` (value codec) and `timer.gs` (trading slots)

**Files:** Create `apps-script/firestore.gs`, `apps-script/timer.gs`, `js/tests/apps-script-firestore.test.js` and `js/tests/apps-script-timer.test.js`. Modify `js/tests/run-node.mjs`.

**Interfaces:**
- `firestore.gs`:
  - `FS_PROJECT = "home-dashboard-cd09e"`, `FS_BASE` (from Global Constraints), `OWNER_UID = "Ygr5LVDiYigHd8fNb04m7FeUmbm1"`
  - `fsUrl(path) -> FS_BASE + "/users/" + OWNER_UID + "/" + path`
  - `fromValue(v)`, `fromFields(fields) -> object`, `toValue(x)`, `toFields(obj) -> object`
  - `docId(name) -> string`
  - `statusUrl(job) -> fsUrl("google/status") + "?updateMask.fieldPaths=" + job`
- `timer.gs`:
  - `TIMER_SLOTS = {weekday: ["06:10","07:10","08:10","17:30","19:00","21:00"], weekend: ["08:00"]}`. These are the engine's cron-job.org New York times.
  - `TIMER_LATE_MIN = 60`, `TIMER_NO_TOKEN = "No GitHub token yet — the trading timer is off"`
  - `dueSlot(ny: {day, weekday /* Mon 0 */, time}, lastKey: string|null) -> "YYYY-MM-DD HH:MM" | null`
  - `dispatchRequest(token) -> {url, options}`

- [ ] **Step 1: Write the failing tests.**
  - Firestore:
    - `integers come back as numbers`: `fromFields({repeat:{mapValue:{fields:{every:{integerValue:"1"}}}}}).repeat.every === 1` and `Number.isInteger` holds.
    - `null, booleans, doubles, timestamps, nested arrays and maps`. An empty `arrayValue: {}` gives `[]` and an empty `mapValue: {}` gives `{}`.
    - `toFields round-trips an email summary`: `fromFields(toFields(x))` deep-equals `x`, and 3 → `integerValue "3"`, 2.5 → `doubleValue`, undefined keys are left out.
    - `OWNER_UID matches firestore.rules`, using `ownerUidFromRules` from `tests/rules/owner.mjs`.
    - `statusUrl("mirror")` ends with `/users/Ygr5LVDiYigHd8fNb04m7FeUmbm1/google/status?updateMask.fieldPaths=mirror`.
    - `docId` of `".../events/abc"` is `"abc"`.
  - Timer:
    - Tue 2026-12-01 (weekday 1): 06:15 with no last → `"2026-12-01 06:10"`; 06:15 with last `"2026-12-01 06:10"` → null; 07:10 → `"2026-12-01 07:10"`; 09:20 → null (08:10 is 70 minutes past); 05:00 → null; 17:35 → `"… 17:30"`; 21:59 → `"… 21:00"`.
    - Sat 2026-12-05 (weekday 5): 08:05 → `"2026-12-05 08:00"`; 06:10 → null.
    - Last `"2026-11-30 21:00"` at Tue 06:12 → `"2026-12-01 06:10"`.
    - `dispatchRequest("t")`: the URL is the engine dispatch URL; method `post`; headers `Authorization: "Bearer t"`, `Accept: "application/vnd.github+json"`, `X-GitHub-Api-Version: "2022-11-28"`; `contentType: "application/json"`; payload `'{"ref":"main","inputs":{"kind":"auto"}}'`; `muteHttpExceptions: true`.
- [ ] **Step 2: Run** `node js/tests/run-node.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** `dueSlot`:

```js
function dueSlot(ny, lastKey) {
  var slots = ny.weekday >= 5 ? TIMER_SLOTS.weekend : TIMER_SLOTS.weekday;
  var now = tmMin(ny.time), pick = null;
  slots.forEach(function (s) { var m = tmMin(s); if (m <= now && now - m < TIMER_LATE_MIN) pick = s; });
  if (!pick) return null;
  var key = ny.day + " " + pick;
  return lastKey && key <= lastKey ? null : key;
}
```
  An extra dispatch is harmless, because the engine's own gate answers "Nothing is due".
- [ ] **Step 4: Run** `node js/tests/run-node.mjs`. Expected: all pass.
- [ ] **Step 5: Commit** with `feat: firestore.gs codec and timer.gs trading slots`.

### Task 5: `Code.gs`, `appsscript.json`, SETUP "Google" and publishing

**Files:**
- Create: `apps-script/Code.gs`, `apps-script/appsscript.json`, `js/tests/gs-fakes.js`, `js/tests/apps-script-code.test.js`
- Modify: `js/tests/run-node.mjs`, `SETUP.md` (a new `## Google` section at the end), `README.md` (Tests: one line on the apps-script tests), `.github/workflows/publish.yml` (add `--exclude=apps-script` to the rsync)

**Interfaces:**
- Consumes everything from Tasks 1–4.
- `Code.gs` provides:
  - `setup()`: gets or creates the calendar named `Home Dashboard` (time zone Europe/London) and stores its id in the Script Property `CALENDAR_ID`. It deletes this project's triggers, creates `runMirror` every 15 minutes, `runEmail` every 30 and `runTimer` every 10, then runs each once.
  - `runMirror()`, `runEmail()`, `runTimer()` are trigger entry points. Each one only calls `mirrorAt(new Date())`, `emailAt(new Date())` or `timerAt(new Date())`.
  - `mirrorAt(now)`, `emailAt(now)`, `timerAt(now)`: each runs in try/catch and always writes its status through `writeStatus(job, fields)`. `fields` is `{at, ok, message}` plus counts: mirror `{created, updated, removed, pending}`; email `{needsReply, importantUnread, datesSpotted}`; timer `{lastDispatch}`.
  - `londonDate(day, hhmm) -> Date`, via `Utilities.parseDate(day + " " + hhmm, "Europe/London", "yyyy-MM-dd HH:mm")`.
  - `fsList(path)`, `fsPatch(path, obj)`, `writeStatus(job, fields)`. These call `UrlFetchApp.fetch` with the headers from Global Constraints and `muteHttpExceptions: true`, and throw when the code is 300 or above, quoting the first 200 characters of the response.
- `mirrorAt` steps:
  1. Today is `Utilities.formatDate(now, "Europe/London", "yyyy-MM-dd")`.
  2. Read events: `fsList("events")` → `fromFields` + `id` → `cleanEvents`.
  3. Read existing Google events with `cal.getEvents(londonDate(today,"00:00"), londonDate(rcAddDays(today, 60),"00:00"))`, mapped to `{id: getId(), title, date, start, minutes, alerts: getPopupReminders(), description}`.
  4. Apply `planMirror`. Create: `createEvent(title, start, end, {description})`, `removeAllReminders()`, then `addPopupReminder(m)` for each alert. Update: the same setters on `getEventById(id)`. Remove: `deleteEvent()`.
- `emailAt`: list threads with the advanced service `Gmail.Users.Threads.list("me", {q, maxResults: 50})` for these queries:
  - `in:inbox category:primary newer_than:14d`
  - `in:inbox is:important is:unread`
  - `in:inbox newer_than:14d -category:promotions -category:social`

  Remove duplicate ids, then call `Gmail.Users.Threads.get` with the metadata options from Task 3, then `summariseEmail`. Write `fsPatch("email/summary", {updatedAt, ...summary})`.
- `timerAt`: no `GITHUB_TOKEN` → status `{ok:false, message: TIMER_NO_TOKEN}` and nothing is fetched. Otherwise build `ny` from `Utilities.formatDate(now, "America/New_York", …)` (`"yyyy-MM-dd"`, `"HH:mm"`, and `"u"` minus 1 for the weekday) and call `dueSlot(ny, props.TIMER_LAST)`. For a slot, fetch `dispatchRequest(token)`. A 204 stores `TIMER_LAST` and gives ok. Any other code gives ok false with a message of the form `"GitHub answered <code>"` and leaves `TIMER_LAST` unchanged, so the next tick retries within the hour.
- `appsscript.json`:
  - `{"timeZone":"Europe/London","runtimeVersion":"V8","exceptionLogging":"STACKDRIVER"}`
  - `dependencies.enabledAdvancedServices: [{"userSymbol":"Gmail","serviceId":"gmail","version":"v1"}]`
  - `oauthScopes`, exactly:
    - `https://www.googleapis.com/auth/calendar`
    - `https://www.googleapis.com/auth/gmail.readonly`
    - `https://www.googleapis.com/auth/datastore`
    - `https://www.googleapis.com/auth/script.external_request`
    - `https://www.googleapis.com/auth/userinfo.email`
    - `https://www.googleapis.com/auth/script.scriptapp` (needed to create triggers)

- [ ] **Step 1: Write the fakes and the failing tests.** `gs-fakes.js` exports `makeFakes({firestoreDocs, gmailThreads, props, calendarEvents})`. It returns globals for `loadGs`: `UrlFetchApp` records calls and answers Firestore list/patch and GitHub; `ScriptApp`, `CalendarApp`, `Gmail` (only `Users.Threads.list/get`; any other property access throws), `PropertiesService`, `Session` and `Logger`; and `Utilities.formatDate`/`parseDate`, built with `Intl.DateTimeFormat` for the named zone. Tests:
  - `all .gs files load together and no top-level name is declared twice`: load all six files, then run a regex scan for `function NAME` and `const|let|var NAME` across `apps-script/*.gs`.
  - `londonDate handles both clock regimes`: `"2027-03-29","09:00"` → `2027-03-29T08:00:00.000Z`, and `"2026-12-01","09:00"` → `2026-12-01T09:00:00.000Z`.
  - `mirrorAt creates a missing event with its 07:00 alert and writes the status`: one Firestore event (Dentist, 2026-12-02, 14:00, `repeat` `{unit:"week", every:{integerValue:"1"}}`), at now 2026-12-01T10:00Z. Assert 9 creates, the first with reminders `[420]`; the status PATCH URL ends with `updateMask.fieldPaths=mirror` and its body has `ok` true and `created` 9.
  - `mirrorAt leaves untagged calendar events alone`.
  - `mirrorAt records a failure in the status when Firestore answers 403`.
  - `emailAt writes email/summary and touches only Threads.list and Threads.get`.
  - `timerAt without a token writes the no-token status and never calls GitHub`.
  - `timerAt at 06:12 New York dispatches once across two ticks`, and `a 500 from GitHub is retried on the next tick`.
- [ ] **Step 2: Run** `node js/tests/run-node.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `Code.gs` and `appsscript.json` as specified above. Keep Code.gs to wiring only: every decision it needs is already in Tasks 1–4.
- [ ] **Step 4: Run** `node js/tests/run-node.mjs`. Expected: all pass.
- [ ] **Step 5: Write the SETUP.md `## Google` section** (short, in plain words):
  - **What it does:** the three jobs, in one line each.
  - **What you approve and why:** Calendar, to keep the "Home Dashboard" calendar. Gmail read-only, to list emails; it can't send, delete or file anything. Your Firebase database, to read your calendar and save the summaries. External requests, to talk to Firebase and GitHub. Your email address, which Google asks for along with the others. Triggers, so it can run on a timer.
  - **Setup:** Claude makes the project at script.google.com, pastes the files in `apps-script/` and runs `setup()`. You approve the permission screen. Google calls it unverified because it is your own script: choose **Advanced → Go to Home Dashboard (unsafe) → Allow**.
  - **On your iPhone:** install Google Calendar (most reliable), or add the Google account under Settings → Calendar → Accounts. Make sure "Home Dashboard" is shown and notifications are on.
  - **Optional, the trading timer:** a fine-grained GitHub token with **Actions: Read and write** on `trading-engine` only. The existing "cron-job.org reminders" token works. In the script: **Project Settings → Script Properties → Add script property**, name `GITHUB_TOKEN`, paste the token, **Save**. Once Settings → Google shows the timer running, the cron-job.org engine jobs can be deleted.
  - **Checking it:** Settings → Google in the dashboard.
- [ ] **Step 6: Add `--exclude=apps-script` to the rsync** in `publish.yml`, and add the README Tests line: "Apps Script files: `npm test` loads `apps-script/*.gs` in Node and checks them against the dashboard's own repeat rules."
- [ ] **Step 7: Commit** with `feat: Apps Script wiring, scopes and the SETUP Google section`.

### Task 6: Firestore rules: `email` and `google` read-only, `emailDismissed` read/write

**Files:** Modify `firestore.rules` and `tests/rules/rules.test.mjs`.

- [ ] **Step 1: Write the failing tests.** In `before`, seed `users/${OWNER}/email/summary` and `users/${OWNER}/google/status`. Tests:
  - `owner can read email/summary and google/status`
  - `owner cannot write email/summary`
  - `owner cannot write or delete google/status`
  - `owner can write, read and delete emailDismissed/m1`
  - `another user cannot read email/summary`
- [ ] **Step 2: Run** `npm run test:rules`. It needs Java; without it the run passes with "Java not found", and CI runs it. Expected (with Java): FAIL on the write tests.
- [ ] **Step 3: Implement.** The read-only list becomes `['trading', 'tradingTickers', 'tradingPicks', 'email', 'google']`. Update the comment to say the Apps Script writes `email` and `google` through the REST API as the owner's Google account, with IAM rights that ignore these rules.
- [ ] **Step 4: Run** `npm run test:rules` and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with `feat: rules keep email and google read-only for the page`.

### Task 7: Dashboard pure modules: the email model and the Google status wording

**Files:** Create `js/email/summary.js`, `js/email/status.js` and `js/tests/email-summary.test.js`. Modify `js/tests/run-node.mjs` and `tests.html` (import the test).

**Interfaces:**
- Consumes: `parse(text, today)` from `js/calendar/parse.js`, `summaryLine` from `js/calendar/text.js`, and `londonDay`, `localTime`, `relativeDay` from `js/core/dom.js`.
- `summary.js` provides:
  - `EMAIL_PATH = "email/summary"`, `DISMISSED = "emailDismissed"`, `AMBER_DAYS = 3`, `ITEM_ID = /^[A-Za-z0-9_-]{1,64}$/`
  - `emailFrom(doc) -> {updatedAt, needsReply, importantUnread, datesSpotted} | null`. It drops items whose id fails `ITEM_ID`, whose link does not start with `https://mail.google.com/`, or whose date is invalid. It cuts subject to 200 and snippet to 160, and each list to 20.
  - `spotted(summary, dismissed: Set<string>, today) -> {item, fields, line, text}[]`. `text` is the subject; if `parse(subject, londonDay(new Date(item.date)))` finds no date, it tries the snippet's first line (up to the first newline or ". ", at most 160 characters). An item is kept only when `fields.date >= today` and it is not dismissed. `line` is `summaryLine(fields, today)`.
  - `waitedDays(iso, now) -> number` (whole days)
  - `overviewModel(summary, dismissed, now) -> {lines: string[], amber: boolean, empty: string|null}`
- `status.js` provides:
  - `GOOGLE_PATH = "google/status"`
  - `GOOGLE_JOBS = [["mirror","Calendar alerts",60],["email","Email summary",120],["timer","Trading timer",60]]`, as [job, label, stale minutes]
  - `googleStatusLines(doc, now) -> {job, label, text, bad}[]`

- [ ] **Step 1: Write the failing tests** (now 2026-12-01T10:00Z, today `"2026-12-01"`):
  - `emailFrom drops ids that are not safe paths`: `"a/b"`, `".."`, `""`, and 65 characters are dropped; `"18c2f0a9b7e1d3aa"` is kept. Links to other sites are dropped. `null` → null.
  - `spotted reads the subject with the email's own day`: subject `"Dentist tomorrow 2pm"` dated 2026-12-01 → `fields.date === "2026-12-02"`, `fields.time === "14:00"`, and `line.startsWith("Dentist — ")`.
  - `spotted falls back to the snippet's first line`, `drops past dates`, and `drops dismissed ids`.
  - `overviewModel`:
    - 3 replies and 1 spotted gives `["3 emails need a reply", "1 date spotted"]`; 1 reply gives `"1 email needs a reply"`; 2 spotted gives `"2 dates spotted"`.
    - `amber` is true when a reply has waited 4 days and false at 3.
    - Nothing pending gives `empty: "Nothing needs a reply"`.
    - A null summary gives `empty: "Email isn't connected yet. See “Google” in SETUP.md."`.
  - `googleStatusLines`:
    - No document: every job reads `"Hasn't run yet — see “Google” in SETUP.md"` and is bad.
    - An ok mirror 10 minutes ago: the text starts with `"Ran today"` and is not bad.
    - A mirror 2 hours old: the text ends with `"— the script may have stopped"` and is bad.
    - `ok: false` with a message: the text starts with `"Failed"`, includes the message cut to 120 characters, and is bad.
    - A timer with `TIMER_NO_TOKEN`: that exact text, and bad.
- [ ] **Step 2: Run** `node js/tests/run-node.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the two modules with the signatures above.
- [ ] **Step 4: Run** `node js/tests/run-node.mjs`. Expected: all pass.
- [ ] **Step 5: Commit** with `feat: email summary model and Google status wording`.

### Task 8: Email tab, Overview card, Settings → Google card, Add to calendar

**Files:**
- Create: `js/views/email.js`
- Modify: `js/main.js` (import, `registerTab`, `registerEmail`, `ICONS.email`), `js/views/calendar.js` (`mount(container, { query } = {})` prefills Add from `query.add`), `sw.js` (FILES: `./js/email/summary.js`, `./js/email/status.js`, `./js/views/email.js`), `css/views.css`, `tools/browser-check.mjs`, `js/tests/views.test.js` (add `email.js` to the never-`innerHTML` list)

**Interfaces:**
- Consumes: Task 7.
- `email.js` provides:
  - `tab = {id: "email", label: "Email", icon: "email", order: 45, mount}`. Order 45 puts it after Weather, so on phones it sits under More.
  - `registerEmail({registerCard, registerSettingsCard})`: card `{id: "email", order: 25, size: "small", title: "Email"}` with `watch`; settings card `{id: "google", order: 45, mount: mountGoogleCard}`.
  - `mountGoogleCard(grid, isAlive)`
- `ICONS.email = '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'`

- [ ] **Step 1: Build the Email tab.** It has an `h1` "Email" and three `card wide static` sections: `data-card="email_reply"` "Needs a reply", `email_unread` "Important unread", and `email_spotted` "Dates spotted". It watches `EMAIL_PATH` and the `DISMISSED` collection through `data().watch`.
  - Each reply or unread row is a link (`href = item.link`, `target="_blank"`, `rel="noopener"`, at least 44 px high) showing the sender (name, or the address when there is no name), the subject, and "waited N days" (warn colour when more than `AMBER_DAYS`).
  - Each spotted row shows `line`, the sender and subject, and two buttons:
    - **Add to calendar**: `data().set(\`emailDismissed/${id}\`, {at, added: true})`, then `go("calendar", null, {add: text})`.
    - **Dismiss**: `data().set(…, {at})`.
  - Empty and not-connected states use the exact copy. The footer reads "Updated " + `localTime(updatedAt)`.
  - All text goes in with `textContent`.
- [ ] **Step 2: Build the Overview card and the Google card.** The Overview card renders `overviewModel` lines and adds class `amber` to the card when `amber` is true (CSS mirrors `.card.weather-card.level-amber`, using `--warn`). The Google card ("Google") lists `googleStatusLines` as label + text, with `.lz-warn` on bad lines, watching `GOOGLE_PATH`.
- [ ] **Step 3: Calendar `?add=`.** When `typeof query.add === "string"` and its length is 1–200 characters, set `box.value = query.add` and call `showPreview()`.
- [ ] **Step 4: Extend the browser check.**
  - In `seed()`, set `email/summary`. Today's ISO dates use `new Date()`. The summary holds two `needsReply` items, one dated 5 days ago with an 80-character `W` subject; one `importantUnread`; and one `datesSpotted` with subject `"Dentist tomorrow 2pm"` dated now. Also set `google/status` with an ok `mirror` at now.
  - Add `"email"` to `pages`.
  - Add `ready.email`: `h1 === "Email"`, the text includes "Needs a reply", and `!!document.querySelector('[data-card="email_spotted"] button')`.
  - Append `&& !!document.querySelector('[data-card="google"]')` to `ready.settings`.
  - After the email page checks, click the first "Add to calendar" and wait for `location.hash.startsWith("#/calendar") && document.querySelector(".cal-box").value === "Dentist tomorrow 2pm"`.
- [ ] **Step 5: Run** `node js/tests/run-node.mjs`, then serve the folder and run `node tools/browser-check.mjs http://127.0.0.1:8790 /tmp/shots`. Expected: all pass, the browser check exits 0, and there are 2 more screenshot pairs.
- [ ] **Step 6: Commit** with `feat: Email tab, Overview email card and Settings Google card`.

### Task 9 (gated): Switch off the web-push morning digest

**Gate:** start only after the controller confirms two things: `users/{owner}/google/status.mirror.ok` is true, and at least one Home Dashboard event shows on Tom's phone calendar.

**Files:** Modify `.github/workflows/notify.yml`, `js/views/calendar.js` (Reminders card), `tools/browser-check.mjs` (`ready.settings`), `js/tests/notify-tool.test.js`, `js/tests/calendar-push.test.js` or `views.test.js` (the copy constant), `README.md`, and `SETUP.md` (step 11).

- [ ] **Step 1: Write the failing tests.**
  - `notify.yml runs only by hand`: the YAML text has no `schedule:` and still has `workflow_dispatch:`.
  - `REMINDERS_MOVED` exported from `js/views/calendar.js` equals `"Morning alerts now come from Google Calendar: the Home Dashboard calendar alerts you at 7am on days with something on."`
- [ ] **Step 2: Run** `node js/tests/run-node.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Remove the `schedule:` block from `notify.yml` and change its header comment to say it runs by hand only and that the 07:00 alerts now come from Google Calendar (`apps-script/`). Keep `tools/notify.mjs` unchanged; Met Office warnings still refresh through `warnings.yml`.
  - In the Reminders card, replace the sub line with `REMINDERS_MOVED` and never show the "Turn on reminders on this device" button. Keep the device list with its Remove buttons, so old devices can be cleared.
  - Point `ready.settings` in the browser check at `REMINDERS_MOVED`.
  - README: update the Morning reminders line. SETUP step 11: add a one-line note that it is replaced by the Google section and that the cron-job.org notify job can be deleted.
- [ ] **Step 4: Run** `node js/tests/run-node.mjs` and the browser check. Expected: all pass.
- [ ] **Step 5: Commit** with `chore: morning alerts move to Google Calendar; web-push digest runs by hand only`.
