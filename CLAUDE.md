# Home dashboard: notes for Claude

Tom's personal dashboard: calendar, email summary, guitar lessons, weather and trading. It is live at
https://triddell590-wq.github.io/home-dashboard/ and syncs between phone and Mac. Plain ES modules with no build
step, Firebase (Auth + Firestore), and a service worker.

## Layout
- `js/<area>/`: logic for calendar, email, lessons, trading and weather. `js/views/`: the tabs. `js/core/`: shared code.
- `apps-script/`: the Google Apps Script bridge. Tom pastes it into his script editor by hand; it does not deploy from here.
  It mirrors items to Google Calendar with 7am alerts, reads Gmail (read-only), and runs the trading timer.
- `.github/workflows/publish.yml` runs the tests, then publishes to Pages on every push to `main`.
- The trading engine is a separate private repo: `ml-trading-strategy` (on GitHub, `trading-engine`).

## Working here
- Tests: `node js/tests/run-node.mjs`. They must all pass before a commit.
- Page check: serve the folder with `python3 -m http.server`, then run `node tools/browser-check.mjs <url> .`.
- Small task, small process: make the change, run the tests, commit. Skip subagents and review rounds unless Tom asks.
- Bump nothing by hand: `js/version.js` is set by the publish workflow.

## Rules
- The repo is public: never commit Tom's data, email address or secrets.
- Tom signs in, pastes tokens and approves Google permissions himself. Never enter passwords or tokens.
- Email is read-only: never send, delete, label or archive mail.
- No real trades, only paper trading.
- Lessons and tax data stay readable only by Tom's account (`firestore.rules`).
- Ask before deleting Tom's files. Don't install Java on the Mac (CI has its own).
- Browser checks use the memory backend or throwaway data, never Tom's real items.
