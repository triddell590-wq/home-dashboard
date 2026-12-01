# Google bridge: reliable alerts, trading timer and email (design)

Tom, 2026-12-01: "get the dashboard complete and have it functional … if you want to implement google calender
instead so i get notifications just assess the situation and decide what you think is best … a functional dashboard
that gets me a calender that self organises manages emails tracks my guitar lessons and has the trading strategy too
… productive and effective not … akward". Every choice below is Claude's call **(call)**.

## Why

- The 7am web-push reminder needs an on-time trigger. GitHub's schedule on home-dashboard actually ran every
  8–10 hours (27 Nov – 1 Dec), and cron-job.org couldn't be set up (its bot check blocks the app's browser; Tom
  couldn't finish the job form). The trading engine has the same problem with New York times.
- Tom also wants the dashboard to help with email, which nothing does yet.

## Approach (call)

A **Google Apps Script** project in Tom's own Google account (free, built in, reliable time-driven triggers,
no extra accounts). Tom's Google account owns the Firebase project, so the script reads and writes Firestore
through the REST API with its own OAuth token — no keys or passwords stored anywhere. It does three jobs:

1. **Calendar mirror → native phone alerts.** Every 15 minutes it reads `users/{owner}/events` and keeps a
   Google Calendar called **Home Dashboard** in step (create, update, delete), for the next 60 days. The iPhone
   already shows Google Calendar alerts (Google Calendar app, or the iOS Calendar with the Google account added).
   - Timed appointments and jobs: an event at its time, with one popup alert at **07:00 that day** (minutes
     before = start − 07:00; if the event starts before 07:00, an alert 30 minutes before instead).
   - All-day appointments and jobs: a 15-minute event at 07:00 titled as typed, popup at start.
   - Deadlines: a 15-minute event at 07:00 on the due day titled "Due: <title>", popups at start **and 3 days
     before**. Ticked-off ("done") occurrences are removed.
   - Repeats are expanded with the same rules as the dashboard (ported, with the dashboard's tests), skipped
     dates left out. Lesson days are **not** mirrored (routine; Tom asked for no needless notifications).
   - Each Google event carries the dashboard event id and date in its description tag, so edits are matched,
     and only events the script created are ever touched.
   - Once the mirror has run successfully, the web-push morning digest is switched off (the workflow's schedule
     removed, the Settings → Reminders card points to Google Calendar), so Tom never gets two alerts.
2. **Trading timer.** Time-driven triggers start `engine.yml` in `triddell590-wq/trading-engine` at the New
   York times the engine design names (morning, evening, weekly), via GitHub's dispatch API. This needs a GitHub
   token with "Actions: Read and write" on trading-engine, stored by Tom in the script's Script Properties (his
   one paste). Without it, this job does nothing and says so in the dashboard.
3. **Email summary.** Every 30 minutes it reads Gmail (read-only) and writes `users/{owner}/email/summary`:
   - **Needs a reply:** Primary-inbox threads from the last 14 days whose last message is from someone else
     and that Tom hasn't answered (max 20).
   - **Important unread:** unread threads Gmail marks important (max 20).
   - **Dates spotted:** messages from the last 14 days whose subject or first line looks like an appointment
     or deadline (the dashboard's own parser decides; see below).
   - Stored per item: sender name and address, subject, a 160-character snippet, date, Gmail thread link. Never
     the body. Owner-only, like everything else.
   - The script never deletes, archives, labels or sends email. **(call)** — "manages" starts as "keeps on top
     of"; changing email can come later with Tom's say-so.

## Dashboard changes

- **Email tab** (envelope icon, under More on phones): Needs a reply, Important unread, and Dates spotted. Each
  item opens the email in Gmail. A spotted date shows the dashboard parser's reading ("Dentist — Tue 9 Dec
  2pm") with **Add to calendar** (one tap, then the usual preview) and **Dismiss** (stored, so it doesn't come
  back).
- **Overview card:** "3 emails need a reply" and "1 date spotted", amber when something has waited over 3 days.
- **Settings → Google:** when the script last ran each job, and plain wording if it hasn't (with the
  steps in SETUP.md).
- Firestore rules: `email` and `google` collections read-only from the page (written by the script), like
  trading; `emailDismissed` read/write.

## Script layout and tests

- `apps-script/` in home-dashboard: `Code.gs` (triggers and Google calls) and pure files (`recur.gs`,
  `mirror.gs`, `email.gs`) that hold no Google calls. The pure files are also loaded by Node tests (`vm`) so the
  repeat rules are checked against the same cases as the dashboard's, and the mirror's create/update/delete
  plan is tested with fake calendars. `appsscript.json` lists exactly these scopes: Calendar, Gmail read-only,
  Firestore (datastore), external requests, and user email.
- Status documents `users/{owner}/google/status` hold each job's last run and outcome.
- Setup (Claude, in the browser while Tom is signed in to Google): create the project at script.google.com,
  paste the files, run `setup()` once. **Tom's one step:** approve the permissions screen. Optional later: paste
  the GitHub token for the trading timer.

## Out of scope

Sending, deleting or filing email; two-way editing from Google Calendar back into the dashboard; reminders at
other times.
