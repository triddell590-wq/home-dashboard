// apps-script/timer.gs: which trading-engine slot is due, and the GitHub dispatch request.
import { test, eq } from "./harness.js";
import { loadGs } from "./gs.js";

const gs = loadGs(["timer"]);
const j = (v) => JSON.parse(JSON.stringify(v));
const call = (name, ...args) => j(gs(name)(...args));
const TUE = (time) => ({ day: "2026-12-01", weekday: 1, time });
const SAT = (time) => ({ day: "2026-12-05", weekday: 5, time });
const due = (ny, last = null) => call("dueSlot", ny, last);

test("timer.gs: constants", () => {
  eq(gs("TIMER_SLOTS"), { weekday: ["06:10", "07:10", "08:10", "17:30", "19:00", "21:00"], weekend: ["08:00"] });
  eq([gs("TIMER_LATE_MIN"), gs("TIMER_NO_TOKEN")], [60, "No GitHub token yet — the trading timer is off"]);
});

test("dueSlot: weekday slots", () => {
  eq(due(TUE("06:15")), "2026-12-01 06:10");
  eq(due(TUE("06:15"), "2026-12-01 06:10"), null);
  eq(due(TUE("07:10")), "2026-12-01 07:10");
  eq(due(TUE("09:20")), null);
  eq(due(TUE("05:00")), null);
  eq(due(TUE("17:35")), "2026-12-01 17:30");
  eq(due(TUE("21:59")), "2026-12-01 21:00");
});

test("dueSlot: weekend has one slot", () => {
  eq(due(SAT("08:05")), "2026-12-05 08:00");
  eq(due(SAT("06:10")), null);
});

test("dueSlot: an earlier day's last key does not block today", () => {
  eq(due(TUE("06:12"), "2026-11-30 21:00"), "2026-12-01 06:10");
});

test("dispatchRequest: the engine workflow, kind auto", () => {
  const r = call("dispatchRequest", "t");
  eq(r.url, "https://api.github.com/repos/triddell590-wq/trading-engine/actions/workflows/engine.yml/dispatches");
  eq(r.options, {
    method: "post",
    headers: { Authorization: "Bearer t", Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    contentType: "application/json",
    payload: '{"ref":"main","inputs":{"kind":"auto"}}',
    muteHttpExceptions: true,
  });
});
