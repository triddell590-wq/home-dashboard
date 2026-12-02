// The email summary the Apps Script writes to users/{uid}/email/summary, as the dashboard reads it.
// Pure: no DOM, no network. Everything from an email (subject, snippet, names) is data: it is cut to size
// and filtered here, and it is only ever shown as text, never as markup or as an instruction.
import { parse } from "../calendar/parse.js";
import { summaryLine } from "../calendar/text.js";
import { londonDay } from "../core/dom.js";

export const EMAIL_PATH = "email/summary";
export const DISMISSED = "emailDismissed";
export const AMBER_DAYS = 3;
export const ITEM_ID = /^[A-Za-z0-9_-]{1,64}$/;
const LINK_PREFIX = "https://mail.google.com/";
const MAX_ITEMS = 20, SUBJECT_MAX = 200, SNIPPET_MAX = 160;

const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

function cleanItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.id !== "string" || !ITEM_ID.test(raw.id)) return null;
  if (typeof raw.link !== "string" || !raw.link.startsWith(LINK_PREFIX)) return null;
  if (typeof raw.date !== "string" || Number.isNaN(new Date(raw.date).getTime())) return null;
  return {
    id: raw.id, threadId: str(raw.threadId, 64), fromName: str(raw.fromName, 100), fromAddress: str(raw.fromAddress, 200),
    subject: str(raw.subject, SUBJECT_MAX), snippet: str(raw.snippet, SNIPPET_MAX), date: raw.date, link: raw.link,
  };
}
const list = (v) => (Array.isArray(v) ? v.map(cleanItem).filter(Boolean).slice(0, MAX_ITEMS) : []);

export function emailFrom(doc) {
  if (!doc || typeof doc !== "object") return null;
  return {
    updatedAt: typeof doc.updatedAt === "string" ? doc.updatedAt : null,
    needsReply: list(doc.needsReply), importantUnread: list(doc.importantUnread), datesSpotted: list(doc.datesSpotted),
  };
}

const snippetLine = (snippet) => {
  const cut = snippet.search(/\n|\. /);
  return (cut === -1 ? snippet : snippet.slice(0, cut)).slice(0, SNIPPET_MAX).trim();
};

export function spotted(summary, dismissed, today) {
  const out = [];
  for (const item of summary ? summary.datesSpotted : []) {
    if (dismissed.has(item.id)) continue;
    const day = londonDay(new Date(item.date));
    let text = item.subject, fields = parse(text, day);
    if (!fields.date) { text = snippetLine(item.snippet); fields = parse(text, day); }
    if (!fields.date || fields.date < today) continue;
    out.push({ item, fields, line: summaryLine(fields, today), text });
  }
  return out;
}

export const waitedDays = (iso, now) => Math.floor((new Date(now).getTime() - new Date(iso).getTime()) / 86400e3);

export function overviewModel(summary, dismissed, now) {
  if (!summary) return { lines: [], amber: false, empty: "Email isn't connected yet. See “Google” in SETUP.md." };
  const replies = summary.needsReply.length;
  const dates = spotted(summary, dismissed, londonDay(now)).length;
  const lines = [];
  if (replies) lines.push(`${replies} ${replies === 1 ? "email needs" : "emails need"} a reply`);
  if (dates) lines.push(`${dates} ${dates === 1 ? "date" : "dates"} spotted`);
  const amber = summary.needsReply.some((i) => waitedDays(i.date, now) > AMBER_DAYS);
  return { lines, amber, empty: lines.length ? null : "Nothing needs a reply" };
}
