"use strict";

/**
 * Append-only Daily Manpower edit log.
 * The in-document log keeps 60 lines and used to stamp a name typed on the
 * device. These rows are the record: server time, the login email, and the
 * operator. The device name is not read.
 */

const supabase = require("./supabase");

const SOURCES = ["manual", "time-clock accept", "site report", "bot"];
const FIELDS = ["s", "r", "site", "in", "out", "ot", "day", "hol", "rk", "ex"];
const TABLE = "/rest/v1/hr_daily_edit_log";

function str(v) {
  return v == null ? "" : String(v);
}

function sourceOf(why) {
  const w = str(why);
  if (/phone time clock|time-clock/i.test(w)) return "time-clock accept";
  if (/site report/i.test(w)) return "site report";
  if (/\bbot\b/i.test(w)) return "bot";
  return "manual";
}

function show(v) {
  if (v == null || v === "") return "";
  if (typeof v === "object") return "";
  return String(v);
}

function diffRows(before, after) {
  const A = (before && before.rows) || {};
  const B = (after && after.rows) || {};
  const ids = {};
  Object.keys(A).forEach(function (id) { ids[id] = 1; });
  Object.keys(B).forEach(function (id) { ids[id] = 1; });
  const out = [];
  Object.keys(ids).forEach(function (id) {
    const a = A[id];
    const b = B[id];
    if (!a && b) {
      out.push({ id: id, f: "row", from: "", to: "added to the day" });
      return;
    }
    if (a && !b) {
      out.push({ id: id, f: "row", from: "on the day", to: "taken off" });
      return;
    }
    if (!a || !b) return;
    FIELDS.forEach(function (f) {
      const x = show(a[f]);
      const y = show(b[f]);
      if (x !== y) out.push({ id: id, f: f, from: x, to: y });
    });
  });
  return out;
}

function newestEntry(before, after) {
  const a = after && Array.isArray(after.log) ? after.log[0] : null;
  if (!a) return null;
  const b = before && Array.isArray(before.log) ? before.log[0] : null;
  if (b && a.at === b.at && a.why === b.why && a.n === b.n) return null;
  return a;
}

function rowFrom(change, meta) {
  return {
    work_date: meta.workDate,
    login_email: str(meta.email).slice(0, 160),
    operator_emp_id: str(meta.empId).slice(0, 48),
    operator_name: str(meta.name).slice(0, 160),
    emp_id: str(change.id || change.empId).slice(0, 48),
    field: str(change.f || change.field).slice(0, 40),
    from_value: str(change.from).slice(0, 500),
    to_value: str(change.to).slice(0, 500),
    reason: str(meta.reason).slice(0, 500),
    source: SOURCES.indexOf(meta.source) >= 0 ? meta.source : "manual",
  };
}

/**
 * Every field that actually changed, plus a save line when the only record
 * is a reason. No slice. `at` is left off so the database clock is the time.
 */
function plan(before, after, actor, explicitSource) {
  const changes = diffRows(before, after);
  const entry = newestEntry(before, after);
  const why = entry ? str(entry.why) : "";
  const source = explicitSource && SOURCES.indexOf(explicitSource) >= 0
    ? explicitSource
    : sourceOf(why);
  const meta = {
    workDate: str((after && after.date) || (before && before.date)).slice(0, 10),
    email: actor && actor.email,
    empId: actor && actor.shared ? actor.empId : "",
    name: actor && actor.name,
    reason: why,
    source: source,
  };
  let changesOut = changes;
  if (!changesOut.length && entry && why.trim()) {
    changesOut = [{ id: "", f: "save", from: "", to: "" }];
  }
  return {
    entry: entry,
    rows: changesOut.map(function (c) { return rowFrom(c, meta); }).filter(function (r) {
      return /^\d{4}-\d{2}-\d{2}$/.test(r.work_date);
    }),
  };
}

function rowsFor(meta, changes) {
  const list = Array.isArray(changes) ? changes : [];
  return list.map(function (c) { return rowFrom(c, meta); });
}

/** The new in-document line, if there is one, names the operator. Not the device. */
function stampDoc(doc, before, actor) {
  if (!doc || !actor || !actor.name) return doc;
  const entry = newestEntry(before, doc);
  if (!entry || !Array.isArray(doc.log) || !doc.log.length) return doc;
  doc.log[0].by = String(actor.name).slice(0, 80);
  doc.log[0].loginEmail = str(actor.email).slice(0, 160);
  doc.log[0].operatorEmpId = actor.shared ? str(actor.empId).slice(0, 48) : "";
  doc.editedBy = doc.log[0].by;
  return doc;
}

async function insertRows(rows, rest) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return { inserted: 0 };
  const call = rest || supabase.rest.bind(supabase);
  const chunk = 200;
  let inserted = 0;
  for (let i = 0; i < list.length; i += chunk) {
    const body = list.slice(i, i + chunk);
    await call({
      method: "POST",
      path: TABLE,
      prefer: "return=minimal",
      body: body,
    });
    inserted += body.length;
  }
  return { inserted: inserted };
}

async function listPage({ date, offset, limit }, rest) {
  const day = str(date).slice(0, 10);
  const start = Math.max(0, Number(offset) || 0);
  const size = Math.min(100, Math.max(1, Number(limit) || 40));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return { rows: [], offset: start, limit: size, hasMore: false };
  }
  const call = rest || supabase.rest.bind(supabase);
  const rows = await call({
    method: "GET",
    path: TABLE,
    query: "select=id,at,work_date,login_email,operator_emp_id,operator_name,emp_id,field,from_value,to_value,reason,source"
      + "&work_date=eq." + encodeURIComponent(day)
      + "&order=id.desc"
      + "&limit=" + (size + 1)
      + "&offset=" + start,
  });
  const list = Array.isArray(rows) ? rows : [];
  const hasMore = list.length > size;
  return { rows: hasMore ? list.slice(0, size) : list, offset: start, limit: size, hasMore: hasMore };
}

module.exports = {
  FIELDS,
  SOURCES,
  TABLE,
  diffRows,
  insertRows,
  listPage,
  newestEntry,
  plan,
  rowsFor,
  sourceOf,
  stampDoc,
};
