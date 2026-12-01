// Plain-words status of the three Google Apps Script jobs, from users/{uid}/google/status. Pure.
import { localTime, relativeDay } from "../core/dom.js";

export const GOOGLE_PATH = "google/status";
// [job, label, minutes before a run counts as stale]
export const GOOGLE_JOBS = [["mirror", "Calendar alerts", 60], ["email", "Email summary", 120], ["timer", "Trading timer", 60]];
const NEVER = "Hasn't run yet — see “Google” in SETUP.md";
const NO_TOKEN = "No GitHub token yet — the trading timer is off";

export function googleStatusLines(doc, now) {
  const clock = new Date(now);
  return GOOGLE_JOBS.map(([job, label, staleMin]) => {
    const s = doc && typeof doc === "object" ? doc[job] : null;
    const when = s && typeof s.at === "string" ? new Date(s.at) : null;
    if (!s || typeof s !== "object" || !when || Number.isNaN(when.getTime())) return { job, label, text: NEVER, bad: true };
    const message = typeof s.message === "string" ? s.message : "";
    if (s.ok === false) {
      if (message === NO_TOKEN) return { job, label, text: NO_TOKEN, bad: true };
      return { job, label, text: message ? `Failed — ${message.slice(0, 120)}` : "Failed", bad: true };
    }
    const ran = `Ran ${relativeDay(s.at, clock)} at ${localTime(s.at)}`;
    if ((clock.getTime() - when.getTime()) / 60000 > staleMin) return { job, label, text: `${ran} — the script may have stopped`, bad: true };
    return { job, label, text: ran, bad: false };
  });
}
