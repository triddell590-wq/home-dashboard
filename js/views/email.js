// Email: the tab (needs a reply, important unread, dates spotted), the Overview card and the Settings → Google
// card. The Apps Script writes users/{uid}/email/summary and users/{uid}/google/status; this page only reads them
// (and writes emailDismissed/*). Every word that came from an email is placed with textContent, never as markup.
import { data } from "../core/data.js";
import { el, londonDay, toast } from "../core/dom.js";
import { issue } from "../core/issue.js";
import { go } from "../core/router.js";
import { EMAIL_PATH, DISMISSED, AMBER_DAYS, ITEM_ID, emailFrom, overviewModel, spotted, waitedDays } from "../email/summary.js";
import { GOOGLE_PATH, googleStatusLines } from "../email/status.js";
import { localTime } from "../trading/text.js";   // London wording, whatever the device clock

export const tab = { id: "email", label: "Email", icon: "email", order: 45, mount };

const NOT_CONNECTED = "Email isn't connected yet. See “Google” in SETUP.md.";
const WAITING = "Appears once the Google link is set up — see Settings";
const LOAD_FAILED = "Couldn't load your email. Check your connection and try again.";
const WAIT_MS = 10000;
const SECTIONS = [
  ["email_reply", "Needs a reply", "Nothing needs a reply"],
  ["email_unread", "Important unread", "No important unread email"],
  ["email_spotted", "Dates spotted", "No dates spotted"],
];

export const rowSender = (item) => item.fromName || item.fromAddress;
export function waitedText(iso, now = new Date()) {
  const n = waitedDays(iso, now);
  return n < 1 ? "waited today" : `waited ${n} ${n === 1 ? "day" : "days"}`;
}

/** Hides an item for good: emailDismissed/{id}. A malformed id is never written. Returns whether a write was issued. */
export function dismissItem(d, id, { now = new Date().toISOString(), added = false, onFail } = {}) {
  if (typeof id !== "string" || !ITEM_ID.test(id)) return false;
  issue(() => d.set(`${DISMISSED}/${id}`, added ? { at: now, added: true } : { at: now }), onFail);
  return true;
}

const idsOf = (docs) => new Set((Array.isArray(docs) ? docs : []).map((x) => x && x.id).filter((id) => typeof id === "string"));

/** Watches the summary and the dismissed ids together. onData({summary, dismissed}) runs on every change. */
function watchEmail(d, onData) {
  let summary, dismissed, stopped = false;
  const fire = () => { if (!stopped && summary !== undefined && dismissed !== undefined) onData({ summary, dismissed }); };
  const stops = [
    d.watch(EMAIL_PATH, (doc) => { summary = emailFrom(doc); fire(); }),
    d.watch(DISMISSED, (docs) => { dismissed = idsOf(docs); fire(); }),
  ];
  return () => { stopped = true; for (const s of stops) if (typeof s === "function") s(); };
}

// ------------------------------------------------------------------ tab

const itemRow = (item, now, extra) => el("a", { class: "email-row", href: item.link, target: "_blank", rel: "noopener" },
  el("span", { class: "email-from" }, rowSender(item)),
  el("span", { class: "email-subject" }, item.subject || "(no subject)"),
  extra);

function mount(container) {
  container.append(el("h1", { class: "page-title" }, "Email"));
  const note = el("p", { class: "sub email-note", role: "status" }, "Loading…");
  const bodies = {};
  const cards = SECTIONS.map(([id, title]) => {
    bodies[id] = el("div", { class: "email-list" });
    return el("section", { class: "card wide static", "data-card": id }, el("div", { class: "label" }, el("span", {}, title)), bodies[id]);
  });
  const foot = el("p", { class: "sub email-foot" });
  container.append(note, el("div", { class: "grid" }, cards), foot);

  let alive = true;
  let shown = null;                        // fingerprint of what is drawn
  let received = false;
  const d = data();

  const fill = (id, rows, empty) => bodies[id].replaceChildren(...(rows.length ? rows : [el("p", { class: "sub" }, empty)]));

  const draw = ({ summary, dismissed }) => {
    const now = new Date();
    const print = JSON.stringify([summary, [...dismissed].sort(), londonDay(now), waitedDays(now.toISOString(), now)]);
    if (print === shown) return;           // nothing changed: leave the page (and an open keyboard) alone
    shown = print;
    if (!summary) {
      note.textContent = NOT_CONNECTED;
      for (const [id] of SECTIONS) fill(id, [], WAITING);
      foot.textContent = "";
      return;
    }
    note.textContent = "";
    const mark = (item) => el("span", { class: waitedDays(item.date, now) > AMBER_DAYS ? "email-wait lz-warn" : "email-wait" }, waitedText(item.date, now));
    fill("email_reply", summary.needsReply.map((i) => itemRow(i, now, mark(i))), SECTIONS[0][2]);
    fill("email_unread", summary.importantUnread.map((i) => itemRow(i, now, mark(i))), SECTIONS[1][2]);
    fill("email_spotted", spotted(summary, dismissed, londonDay(now)).map(({ item, line, text }) => el("div", { class: "email-row email-spot" },
      el("span", { class: "email-line" }, line),
      el("span", { class: "email-from" }, `${rowSender(item)} · ${item.subject || "(no subject)"}`),
      el("span", { class: "email-actions" },
        el("button", { class: "btn primary", type: "button", onclick: () => { dismissItem(d, item.id, { added: true, onFail: toast }); go("calendar", null, { add: text }); } }, "Add to calendar"),
        el("button", { class: "btn ghost", type: "button", onclick: () => dismissItem(d, item.id, { onFail: toast }) }, "Dismiss")))), SECTIONS[2][2]);
    foot.textContent = summary.updatedAt ? `Updated ${localTime(summary.updatedAt)}` : "";
  };

  const timer = setTimeout(() => { if (alive && !received) note.textContent = LOAD_FAILED; }, WAIT_MS);
  const stop = watchEmail(d, (state) => { if (!alive) return; received = true; draw(state); });
  return () => { alive = false; clearTimeout(timer); stop(); };
}

// ------------------------------------------------------------------ Overview card

function renderCard(model, body) {
  const card = body.parentElement;
  if (card) card.classList.toggle("amber", !!model.amber);
  const lines = model.lines.length ? model.lines.map((t) => el("p", { class: "email-card-line" }, t)) : [el("p", { class: "sub" }, model.empty || "Nothing needs a reply")];
  body.replaceChildren(el("div", { class: "email-card-body", role: "link", tabindex: "0", onclick: () => go("email"),
    onkeydown: (e) => { if (e.key === "Enter") go("email"); } }, el("div", { class: "label" }, el("span", {}, "Email")), ...lines));
}

export function registerEmail({ registerCard, registerSettingsCard }) {
  let latest = null;     // the newest {summary, dismissed} the card's watch has seen
  let shown = null;
  const build = ({ summary, dismissed }) => ({ ...overviewModel(summary, dismissed, new Date()), connected: !!summary });
  registerCard({ id: "email", order: 25, size: "small", title: "Email", className: "email-card",
    async load() {
      if (latest) return build(latest);
      const d = data();
      const [doc, docs] = await Promise.all([d.get(EMAIL_PATH), d.list(DISMISSED)]);
      return build({ summary: emailFrom(doc), dismissed: idsOf(docs) });
    },
    empty: (m) => (m.connected ? null : NOT_CONNECTED),
    render: renderCard,
    watch(refresh) {
      const stop = watchEmail(data(), (next) => {
        latest = next;
        const print = JSON.stringify([next.summary, [...next.dismissed].sort()]);
        if (print !== shown) { shown = print; refresh(); }
      });
      return () => { stop(); latest = null; shown = null; };
    } });
  registerSettingsCard({ id: "google", order: 45, mount: mountGoogleCard });
}

// ------------------------------------------------------------------ Settings → Google

export function mountGoogleCard(grid, isAlive = () => true) {
  const list = el("ul", { class: "google-jobs" }, el("li", { class: "sub" }, "Loading…"));
  grid.append(el("section", { class: "card half static", "data-card": "google" }, el("div", { class: "label" }, "Google"), list));
  let doc, shown = null;
  const draw = () => {
    if (doc === undefined) return;
    const lines = googleStatusLines(doc, new Date());
    const print = JSON.stringify(lines);
    if (print === shown) return;
    shown = print;
    list.replaceChildren(...lines.map((l) => el("li", { class: "google-job" },
      el("span", { class: "google-label" }, l.label), el("span", { class: l.bad ? "google-text lz-warn" : "google-text" }, l.text))));
  };
  let stop = null, gone = false;
  const release = () => { gone = true; if (typeof stop === "function") { const s = stop; stop = null; s(); } };
  stop = data().watch(GOOGLE_PATH, (next) => {
    if (!isAlive()) { release(); return; }
    doc = next;
    draw();
  });
  if (gone) release();   // the callback ran at once, before watch returned
  const tick = setInterval(() => { if (!isAlive()) { clearInterval(tick); release(); } else draw(); }, 60000);
}
