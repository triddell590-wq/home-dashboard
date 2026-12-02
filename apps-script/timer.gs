// timer.gs: which trading-engine slot is due, and the GitHub dispatch request. Pure: no Google calls.
// The slots are the engine's cron-job.org times, in New York time. Code.gs makes the request.

var TIMER_SLOTS = { weekday: ["06:10", "07:10", "08:10", "17:30", "19:00", "21:00"], weekend: ["08:00"] };
var TIMER_LATE_MIN = 60;   // a slot is still due this many minutes after its time
var TIMER_NO_TOKEN = "No GitHub token yet — the trading timer is off";
var TIMER_URL = "https://api.github.com/repos/triddell590-wq/trading-engine/actions/workflows/engine.yml/dispatches";

function tmMin(t) { var p = t.split(":"); return Number(p[0]) * 60 + Number(p[1]); }

// ny: {day: "YYYY-MM-DD", weekday: Mon 0 .. Sun 6, time: "HH:MM"} in New York. Returns "YYYY-MM-DD HH:MM"
// for the slot that is due and not yet dispatched (lastKey is the last dispatched key), else null.
// An extra dispatch is harmless: the engine's own gate answers "Nothing is due".
function dueSlot(ny, lastKey) {
  var slots = ny.weekday >= 5 ? TIMER_SLOTS.weekend : TIMER_SLOTS.weekday;
  var now = tmMin(ny.time), pick = null;
  slots.forEach(function (s) { var m = tmMin(s); if (m <= now && now - m < TIMER_LATE_MIN) pick = s; });
  if (!pick) return null;
  var key = ny.day + " " + pick;
  return lastKey && key <= lastKey ? null : key;
}

function dispatchRequest(token) {
  return {
    url: TIMER_URL,
    options: {
      method: "post",
      headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
      contentType: "application/json",
      payload: JSON.stringify({ ref: "main", inputs: { kind: "auto" } }),
      muteHttpExceptions: true,
    },
  };
}
