/*
 * hr-daily-merge.js — field merge for Daily Manpower saves (2026-12-11).
 *
 * A Daily Manpower save used to send the whole sheet. A second screen that
 * still showed yesterday's boxes could write that old sheet back and wipe a
 * status another save had just stored. Saves now carry only the fields that
 * changed, each with the value this screen started from. The server applies
 * a field when the stored value is still that starting value (or already the
 * new one). When the stored value is something else, that field is left as
 * stored and reported as a conflict.
 *
 * Browser: window.hrDailyMerge. Node: module.exports.
 */
(function (root) {
  "use strict";

  var LOG_MAX = 60;
  var SKIP_KEY = { __proto__: 1, constructor: 1, prototype: 1 };

  function clone(v) {
    if (v == null) return v;
    return JSON.parse(JSON.stringify(v));
  }

  /* Blank stays blank. 0 is a real zero. Matches dailyDiff in index.html. */
  function sameVal(a, b) {
    var objA = a != null && typeof a === "object";
    var objB = b != null && typeof b === "object";
    if (objA || objB) return JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b);
    var x = a == null || a === "" ? "" : String(a);
    var y = b == null || b === "" ? "" : String(b);
    return x === y;
  }

  function show(v) {
    if (v == null || v === "") return "";
    if (typeof v === "object") {
      try { return JSON.stringify(v); } catch (e) { return ""; }
    }
    return String(v);
  }

  function rowOf(doc, id) {
    var rows = doc && doc.rows;
    if (!rows || typeof rows !== "object" || Array.isArray(rows)) return null;
    var row = rows[id];
    return row && typeof row === "object" && !Array.isArray(row) ? row : null;
  }

  function ensureRows(doc) {
    if (!doc.rows || typeof doc.rows !== "object" || Array.isArray(doc.rows)) doc.rows = {};
    return doc.rows;
  }

  function applyField(row, id, f, spec, conflicts, applied) {
    if (!f || SKIP_KEY[f] || !spec || typeof spec !== "object") return;
    var from = spec.from;
    var to = spec.to;
    var serverVal = Object.prototype.hasOwnProperty.call(row, f) ? row[f] : undefined;
    if (sameVal(serverVal, from) || sameVal(serverVal, to)) {
      if (!sameVal(serverVal, to)) {
        if (to == null) delete row[f];
        else row[f] = to;
        applied.push({ id: id, f: f, from: show(from), to: show(to) });
      }
      return;
    }
    conflicts.push({
      id: id,
      f: f,
      server: serverVal == null ? "" : serverVal,
      yours: to == null ? "" : to,
      base: from == null ? "" : from,
    });
  }

  function sameRow(a, b) {
    var keys = {};
    Object.keys(a || {}).forEach(function (k) { keys[k] = 1; });
    Object.keys(b || {}).forEach(function (k) { keys[k] = 1; });
    var same = true;
    Object.keys(keys).forEach(function (k) {
      if (SKIP_KEY[k]) return;
      if (!sameVal(a ? a[k] : undefined, b ? b[k] : undefined)) same = false;
    });
    return same;
  }

  /**
   * patch.rows[empId][field] = { from, to }
   * patch.add[empId] = row
   * patch.drop[empId] = row as this screen had it
   * patch.top[key] = { from, to }
   * patch.logEntry = { at, by, why, n, ch }
   */
  function mergeDailyPatch(server, patch) {
    var doc = server && typeof server === "object" && !Array.isArray(server) ? clone(server) : {};
    var src = patch && typeof patch === "object" ? patch : {};
    if (!doc.id && src.id) doc.id = src.id;
    if (!doc.date && src.date) doc.date = src.date;
    ensureRows(doc);
    var conflicts = [];
    var applied = [];

    var drop = src.drop && typeof src.drop === "object" ? src.drop : {};
    Object.keys(drop).forEach(function (id) {
      if (SKIP_KEY[id]) return;
      var cur = rowOf(doc, id);
      if (!cur) return;
      var base = drop[id] && typeof drop[id] === "object" ? drop[id] : {};
      if (sameRow(cur, base)) {
        delete doc.rows[id];
        applied.push({ id: id, f: "row", from: "on the day", to: "taken off" });
      } else {
        conflicts.push({ id: id, f: "row", server: cur.s || "", yours: "", base: base.s || "" });
      }
    });

    var add = src.add && typeof src.add === "object" ? src.add : {};
    Object.keys(add).forEach(function (id) {
      if (SKIP_KEY[id]) return;
      var incoming = add[id] && typeof add[id] === "object" ? add[id] : {};
      if (!rowOf(doc, id)) {
        doc.rows[id] = clone(incoming) || {};
        applied.push({ id: id, f: "row", from: "", to: "added to the day" });
        return;
      }
      Object.keys(incoming).forEach(function (f) {
        applyField(doc.rows[id], id, f, { from: undefined, to: incoming[f] }, conflicts, applied);
      });
    });

    var rows = src.rows && typeof src.rows === "object" ? src.rows : {};
    Object.keys(rows).forEach(function (id) {
      if (SKIP_KEY[id]) return;
      var fields = rows[id];
      if (!fields || typeof fields !== "object") return;
      if (!rowOf(doc, id)) doc.rows[id] = {};
      Object.keys(fields).forEach(function (f) {
        applyField(doc.rows[id], id, f, fields[f], conflicts, applied);
      });
    });

    var top = src.top && typeof src.top === "object" ? src.top : {};
    Object.keys(top).forEach(function (k) {
      if (SKIP_KEY[k] || k === "rows" || k === "log") return;
      var spec = top[k];
      if (!spec || typeof spec !== "object") return;
      var serverVal = doc[k];
      if (sameVal(serverVal, spec.from) || sameVal(serverVal, spec.to)) {
        if (!sameVal(serverVal, spec.to)) doc[k] = clone(spec.to);
      } else {
        conflicts.push({ id: "", f: k, server: serverVal == null ? "" : serverVal, yours: spec.to == null ? "" : spec.to, base: spec.from == null ? "" : spec.from });
      }
    });

    return { doc: doc, conflicts: conflicts, applied: applied, logEntry: src.logEntry || null };
  }

  /* Log only fields that actually differ after the save. A conflicted status
     stays out of the change log, so the history cannot say Absent while the
     row is still Present. */
  function finalizeDailyLog(before, after, entry) {
    var doc = after && typeof after === "object" ? after : {};
    var prev = before && typeof before === "object" ? before : null;
    var src = entry && typeof entry === "object" ? entry : null;
    if (!src) return doc;
    var ch = [];
    if (!prev) {
      ch = Array.isArray(src.ch) ? src.ch.slice(0, 40) : [];
    } else {
      var aRows = prev.rows && typeof prev.rows === "object" ? prev.rows : {};
      var bRows = doc.rows && typeof doc.rows === "object" ? doc.rows : {};
      var ids = {};
      Object.keys(aRows).forEach(function (id) { ids[id] = 1; });
      Object.keys(bRows).forEach(function (id) { ids[id] = 1; });
      Object.keys(ids).forEach(function (id) {
        var a = aRows[id], b = bRows[id];
        if (!a && b) { ch.push({ id: id, f: "row", from: "", to: "added to the day" }); return; }
        if (a && !b) { ch.push({ id: id, f: "row", from: "on the day", to: "taken off" }); return; }
        if (!a || !b) return;
        var keys = {};
        Object.keys(a).forEach(function (k) { keys[k] = 1; });
        Object.keys(b).forEach(function (k) { keys[k] = 1; });
        Object.keys(keys).forEach(function (f) {
          if (SKIP_KEY[f] || f.charAt(0) === "_") return;
          if (sameVal(a[f], b[f])) return;
          ch.push({ id: id, f: f, from: show(a[f]), to: show(b[f]) });
        });
      });
    }
    var why = src.why == null ? "" : String(src.why);
    if (!ch.length && !why.trim()) {
      doc.log = prev && Array.isArray(prev.log) ? prev.log : (doc.log || []);
      if (prev && prev.editedOn) doc.editedOn = prev.editedOn;
      if (prev && prev.editedBy) doc.editedBy = prev.editedBy;
      return doc;
    }
    var logged = {
      at: src.at || "",
      by: src.by || "",
      why: why,
      n: ch.length,
      ch: ch.slice(0, 40),
      first: !prev,
    };
    var prior = prev && Array.isArray(prev.log) ? prev.log : [];
    doc.log = [logged].concat(prior).slice(0, LOG_MAX);
    doc.editedOn = logged.at;
    doc.editedBy = logged.by;
    return doc;
  }

  var api = {
    sameVal: sameVal,
    mergeDailyPatch: mergeDailyPatch,
    finalizeDailyLog: finalizeDailyLog,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrDailyMerge = api;
})(typeof globalThis !== "undefined" ? globalThis : typeof window !== "undefined" ? window : this);
