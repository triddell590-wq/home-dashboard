// Repeat-rule cases shared by calendar-occurrences.test.js (the dashboard) and apps-script-recur.test.js
// (the Apps Script port). `event` is the partial passed to the ev() helper; `dates` is the expected list.
const W = { unit: "week", every: 1, monthly: null };
const D1 = { unit: "day", every: 1, monthly: null };

export const REPEAT_CASES = [
  { name: "a one-off is listed inside the range", event: { date: "2026-11-24" }, from: "2026-11-23", to: "2026-11-30", dates: ["2026-11-24"] },
  { name: "a one-off is not listed outside the range", event: { date: "2026-11-24" }, from: "2026-11-25", to: "2026-11-30", dates: [] },
  { name: "every N days from part-way through", event: { date: "2026-11-01", repeat: { unit: "day", every: 2, monthly: null } }, from: "2026-11-23", to: "2026-11-27", dates: ["2026-11-23", "2026-11-25", "2026-11-27"] },
  { name: "every 3 weeks", event: { date: "2026-11-23", repeat: { unit: "week", every: 3, monthly: null } }, from: "2026-11-23", to: "2027-01-04", dates: ["2026-11-23", "2026-12-14", "2027-01-04"] },
  { name: "weekly across the October clock change", event: { date: "2026-10-20", time: "09:00", repeat: W }, from: "2026-10-20", to: "2026-11-03", dates: ["2026-10-20", "2026-10-27", "2026-11-03"] },
  { name: "daily across the March clock change", event: { date: "2027-03-26", repeat: D1 }, from: "2027-03-26", to: "2027-03-30", dates: ["2027-03-26", "2027-03-27", "2027-03-28", "2027-03-29", "2027-03-30"] },
  { name: "weekly across the March clock change", event: { date: "2027-03-22", repeat: W }, from: "2027-03-22", to: "2027-04-05", dates: ["2027-03-22", "2027-03-29", "2027-04-05"] },
  { name: "the 31st in shorter months", event: { date: "2027-01-31", repeat: { unit: "month", every: 1, monthly: "date" } }, from: "2027-01-01", to: "2027-05-31", dates: ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"] },
  { name: "every 2 months from the 31st", event: { date: "2026-12-31", repeat: { unit: "month", every: 2, monthly: "date" } }, from: "2026-12-01", to: "2027-04-30", dates: ["2026-12-31", "2027-02-28", "2027-04-30"] },
  { name: "29 February in other years", event: { date: "2024-02-29", repeat: { unit: "year", every: 1, monthly: null } }, from: "2025-01-01", to: "2028-12-31", dates: ["2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29"] },
  { name: "nth weekday of the month", event: { date: "2026-11-09", repeat: { unit: "month", every: 1, monthly: "weekday", nth: 2 } }, from: "2026-11-01", to: "2027-02-28", dates: ["2026-11-09", "2026-12-14", "2027-01-11", "2027-02-08"] },
  { name: "last weekday of the month", event: { date: "2026-11-27", repeat: { unit: "month", every: 1, monthly: "weekday", nth: -1 } }, from: "2026-11-01", to: "2027-02-28", dates: ["2026-11-27", "2026-12-25", "2027-01-29", "2027-02-26"] },
  { name: "a far range jumps straight there (every 3 months)", event: { date: "2020-01-15", repeat: { unit: "month", every: 3, monthly: "date" } }, from: "2026-11-01", to: "2027-03-31", dates: ["2027-01-15"] },
  { name: "a far range jumps straight there (daily)", event: { date: "2020-01-01", repeat: D1 }, from: "2026-11-23", to: "2026-11-24", dates: ["2026-11-23", "2026-11-24"] },
  { name: "until before the range gives nothing", event: { date: "2026-11-23", repeat: W, until: "2026-11-01" }, from: "2026-11-01", to: "2026-12-31", dates: [] },
  { name: "until ends the repeat", event: { date: "2026-11-24", repeat: W, until: "2026-12-08" }, from: "2026-11-01", to: "2026-12-31", dates: ["2026-11-24", "2026-12-01", "2026-12-08"] },
  { name: "a skipped date is dropped", event: { date: "2026-11-24", repeat: W, until: "2026-12-08", skipped: ["2026-12-01"] }, from: "2026-11-01", to: "2026-12-31", dates: ["2026-11-24", "2026-12-08"] },
  { name: "the day jump never starts before the range", event: { date: "2026-11-01", repeat: { unit: "day", every: 2, monthly: null } }, from: "2026-11-24", to: "2026-11-28", dates: ["2026-11-25", "2026-11-27"] },
  { name: "the week jump never starts before the range", event: { date: "2026-11-01", repeat: { unit: "week", every: 2, monthly: null } }, from: "2026-11-24", to: "2026-12-31", dates: ["2026-11-29", "2026-12-13", "2026-12-27"] },
  { name: "monthly weekday with no nth uses the start week", event: { date: "2026-11-09", repeat: { unit: "month", every: 1, monthly: "weekday" } }, from: "2026-11-01", to: "2027-01-31", dates: ["2026-11-09", "2026-12-14", "2027-01-11"] },
];

export const ODD_REPEATS = [
  { unit: "day", every: 0 }, { unit: "week", every: 0 }, { unit: "month", every: 0, monthly: "date" }, { unit: "year", every: 0 },
  { unit: "day", every: -1 }, { unit: "week", every: -2 }, { unit: "month", every: -1, monthly: "date" },
  { unit: "day", every: 1.5 }, { unit: "week", every: 0.5 }, { unit: "month", every: 1.5, monthly: "date" }, { unit: "year", every: 2.5 },
  { unit: "day", every: "2" }, { unit: "day", every: NaN }, { unit: "day", every: Infinity }, { unit: "day" },
  { unit: "fortnight", every: 1 }, { unit: "", every: 1 }, { unit: null, every: 1 }, {}, { every: 1 },
  { unit: "month", every: 1, monthly: "weekday", nth: 0 }, { unit: "month", every: 1, monthly: "weekday", nth: 9 },
  { unit: "month", every: 1, monthly: "weekday", nth: 2.5 }, { unit: "month", every: 1, monthly: "weekday", nth: "2" },
  { unit: "month", every: 1, monthly: "weekday", nth: 5 }, { unit: "month", every: 1, monthly: "weekday", nth: -2 },
];
