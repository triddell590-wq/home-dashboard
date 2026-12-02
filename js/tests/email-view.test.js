import { test, eq, ok } from "./harness.js";
import { tab, registerEmail, waitedText, dismissItem, rowSender, mountGoogleCard } from "../views/email.js";
import { useData, startData } from "../core/data.js";
import { addPrefill } from "../views/calendar.js";

const read = async (path) => {
  const url = new URL(path, import.meta.url);
  return typeof document === "undefined" ? await (await import("node:fs/promises")).readFile(url, "utf8") : await (await fetch(url)).text();
};

test("the Email tab sits after Weather and registers its card and Google settings card", () => {
  eq([tab.id, tab.label, tab.icon, tab.order], ["email", "Email", "email", 45]);
  const cards = [], settings = [];
  registerEmail({ registerCard: (c) => cards.push(c), registerSettingsCard: (c) => settings.push(c) });
  eq(cards.map((c) => [c.id, c.order, c.size, c.title]), [["email", 25, "small", "Email"]]);
  eq(typeof cards[0].watch, "function");
  eq(settings.map((c) => [c.id, c.order]), [["google", 45]]);
});

test("waitedText counts whole days", () => {
  const now = new Date("2026-12-01T10:00:00Z");
  eq(waitedText("2026-12-01T08:00:00Z", now), "waited today");
  eq(waitedText("2026-11-30T08:00:00Z", now), "waited 1 day");
  eq(waitedText("2026-11-26T08:00:00Z", now), "waited 5 days");
});

test("rowSender shows the name, or the address when there is none", () => {
  eq(rowSender({ fromName: "Sam", fromAddress: "s@x.com" }), "Sam");
  eq(rowSender({ fromName: "", fromAddress: "s@x.com" }), "s@x.com");
});

test("dismissItem writes emailDismissed/id, with added only for Add to calendar, and drops malformed ids", () => {
  const writes = [];
  const d = { set: (p, v) => { writes.push([p, v]); return Promise.resolve(); } };
  eq(dismissItem(d, "abc_1", { now: "T", added: true }), true);
  eq(dismissItem(d, "abc_2", { now: "T" }), true);
  eq(dismissItem(d, "a/b", { now: "T" }), false);
  eq(dismissItem(d, "..", { now: "T" }), false);
  eq(writes, [["emailDismissed/abc_1", { at: "T", added: true }], ["emailDismissed/abc_2", { at: "T" }]]);
});

test("addPrefill accepts a string of 1 to 200 characters only", () => {
  eq(addPrefill({ add: "Dentist tomorrow 2pm" }), "Dentist tomorrow 2pm");
  eq(addPrefill({ add: "" }), null);
  eq(addPrefill({ add: "x".repeat(201) }), null);
  eq(addPrefill({ add: "x".repeat(200) }), "x".repeat(200));
  eq(addPrefill({ add: 5 }), null);
  eq(addPrefill(undefined), null);
});

test("email.js places text only with textContent and uses London wording", async () => {
  const src = await read("../views/email.js");
  ok(!/innerHTML/.test(src) && !/html\s*:/.test(src));
  ok(!/from "..\/core\/dom.js"[^;]*\b(relativeDay|localTime)\b/.test(src.replace(/\n/g, " ")), "uses dom.js clock helpers");
});

test("the Google card survives a watch callback that fires at once after the card is gone", () => {
  const saved = { Node: globalThis.Node, document: globalThis.document, setInterval: globalThis.setInterval };
  class N { constructor() { this.style = {}; } append() {} setAttribute() {} addEventListener() {} replaceChildren() {} }
  if (typeof document === "undefined") {
    globalThis.Node = N;
    globalThis.document = { createElement: () => new N(), createTextNode: () => new N() };
    globalThis.setInterval = () => 0;
  }
  let stops = 0;
  useData({ watch: (path, cb) => { cb(null); return () => { stops++; }; } });
  try {
    startData("u");
    mountGoogleCard(new N(), () => false);
    eq(stops, 1);
  } finally {
    useData(null);
    Object.assign(globalThis, saved);
    if (saved.document === undefined) { delete globalThis.document; delete globalThis.Node; }
  }
});
