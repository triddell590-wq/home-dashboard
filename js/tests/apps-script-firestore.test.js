// apps-script/firestore.gs: Firestore REST value codec and URLs. Fakes only; nothing goes online.
import fs from "node:fs";
import { test, eq, ok } from "./harness.js";
import { loadGs } from "./gs.js";
import { ownerUidFromRules } from "../../tests/rules/owner.mjs";

const gs = loadGs(["firestore"]);
const j = (v) => JSON.parse(JSON.stringify(v));
const call = (name, ...args) => j(gs(name)(...args));

test("firestore.gs: integers come back as numbers", () => {
  const out = call("fromFields", { repeat: { mapValue: { fields: { every: { integerValue: "1" } } } } });
  eq(out.repeat.every, 1);
  ok(Number.isInteger(out.repeat.every), "every is an integer");
});

test("firestore.gs: null, booleans, doubles, timestamps, nested arrays and maps", () => {
  const out = call("fromFields", {
    a: { nullValue: null }, b: { booleanValue: true }, c: { doubleValue: 2.5 }, d: { stringValue: "hi" },
    e: { timestampValue: "2026-12-01T07:00:00Z" },
    f: { arrayValue: { values: [{ integerValue: "2" }, { arrayValue: { values: [{ stringValue: "x" }] } }, { mapValue: { fields: { k: { booleanValue: false } } } }] } },
  });
  eq(out, { a: null, b: true, c: 2.5, d: "hi", e: "2026-12-01T07:00:00Z", f: [2, ["x"], { k: false }] });
});

test("firestore.gs: an empty arrayValue is [] and an empty mapValue is {}", () => {
  eq(call("fromValue", { arrayValue: {} }), []);
  eq(call("fromValue", { mapValue: {} }), {});
  eq(call("fromFields", undefined), {});
});

test("firestore.gs: toFields round-trips an email summary", () => {
  const x = { updatedAt: "2026-12-01T10:00:00.000Z", needsReply: [{ id: "m1", subject: "Hi", snippet: "", n: 3, f: 2.5, ok: true, none: null }], importantUnread: [], datesSpotted: [] };
  eq(call("fromFields", call("toFields", x)), x);
});

test("firestore.gs: toValue types, and undefined keys are left out", () => {
  eq(call("toValue", 3), { integerValue: "3" });
  eq(call("toValue", 2.5), { doubleValue: 2.5 });
  eq(call("toValue", "s"), { stringValue: "s" });
  eq(call("toValue", true), { booleanValue: true });
  eq(call("toValue", null), { nullValue: null });
  eq(call("toValue", []), { arrayValue: {} });
  eq(call("toFields", { a: 1, b: undefined }), { a: { integerValue: "1" } });
});

test("firestore.gs: OWNER_UID matches firestore.rules", () => {
  eq(gs("OWNER_UID"), ownerUidFromRules(fs.readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8")));
});

test("firestore.gs: URLs", () => {
  eq(gs("FS_PROJECT"), "home-dashboard-cd09e");
  eq(gs("FS_BASE"), "https://firestore.googleapis.com/v1/projects/home-dashboard-cd09e/databases/(default)/documents");
  ok(call("statusUrl", "mirror").endsWith("/users/Ygr5LVDiYigHd8fNb04m7FeUmbm1/google/status?updateMask.fieldPaths=mirror"), "statusUrl");
  eq(call("fsUrl", "events"), gs("FS_BASE") + "/users/Ygr5LVDiYigHd8fNb04m7FeUmbm1/events");
});

test("firestore.gs: docId is the last path segment", () => {
  eq(call("docId", "projects/p/databases/(default)/documents/users/u/events/abc"), "abc");
});
