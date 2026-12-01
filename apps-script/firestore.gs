// firestore.gs: the Firestore REST value codec and document URLs. Pure: no Google calls. Code.gs makes the
// requests. The REST API sends integers as strings ({"integerValue":"1"}); fromValue turns them back into
// numbers, because the dashboard's repeat rules need real integers.

var FS_PROJECT = "home-dashboard-cd09e";
var FS_BASE = "https://firestore.googleapis.com/v1/projects/home-dashboard-cd09e/databases/(default)/documents";
var OWNER_UID = "Ygr5LVDiYigHd8fNb04m7FeUmbm1";   // must equal ownerUid() in firestore.rules (a test checks)

function fsUrl(path) { return FS_BASE + "/users/" + OWNER_UID + "/" + path; }
function statusUrl(job) { return fsUrl("google/status") + "?updateMask.fieldPaths=" + job; }

// "projects/.../events/abc" -> "abc"
function docId(name) { return String(name).split("/").pop(); }

function fromValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return ((v.arrayValue && v.arrayValue.values) || []).map(fromValue);
  if ("mapValue" in v) return fromFields((v.mapValue && v.mapValue.fields) || {});
  return null;
}

function fromFields(fields) {
  var out = {};
  Object.keys(fields || {}).forEach(function (k) { out[k] = fromValue(fields[k]); });
  return out;
}

function toValue(x) {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === "boolean") return { booleanValue: x };
  if (typeof x === "number") return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (typeof x === "string") return { stringValue: x };
  if (Array.isArray(x)) return { arrayValue: x.length ? { values: x.map(toValue) } : {} };
  return { mapValue: Object.keys(x).length ? { fields: toFields(x) } : {} };
}

// Keys whose value is undefined are left out.
function toFields(obj) {
  var out = {};
  Object.keys(obj || {}).forEach(function (k) { if (obj[k] !== undefined) out[k] = toValue(obj[k]); });
  return out;
}
