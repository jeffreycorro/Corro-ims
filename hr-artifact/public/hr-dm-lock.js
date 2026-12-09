/*
 * hr-dm-lock.js — Daily Manpower times that came from the phone clock (2026-12-09f).
 *
 * Jeffrey, 9 Dec 2026: "in the daily manpower report, better to lock the
 * times already when the time in via phone was logged and put an edit with
 * reason if ever its clicked."
 *
 * Phone Time Clock Accept stamps each time it writes with the punch that gave
 * it: row.clk = { in: "tp_…", out: "tp_…" }. A stamped time stays as it is
 * unless the save carries an edit with a reason for that exact change:
 *   row.clkEdit = [ { f: "in", from: "7:52 AM", to: "8:00 AM", why, by, at } ]
 * The server applies preserveDailyClock to every Daily Manpower save
 * (netlify/functions/db.js and dm-edit.js), so a stray click, an old screen
 * or a whole-day save cannot change a phone time without a reason.
 *
 * Browser: window.hrDmLock. Node: module.exports.
 */
(function (root) {
  "use strict";

  var TP_RE = /^tp_[0-9a-f]{32}$/;
  var FIELDS = ["in", "out"];
  var MIN_WHY = 3;
  var MAX_EDITS = 20;

  function str(v) { return v == null ? "" : String(v); }

  /* Same reading as hr-timeclock.js clockMinutes. */
  function clockMinutes(raw) {
    var s = str(raw).trim().toLowerCase().replace(/\./g, "").replace(/\s+/g, " ");
    if (!s) return null;
    var m = s.match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm|nn)?$/);
    if (!m) return null;
    var h = Number(m[1]), min = m[2] == null ? 0 : Number(m[2]), ap = m[3] || "";
    if (ap === "nn") { h = 12; ap = "pm"; }
    if (ap === "am") { if (h === 12) h = 0; } else if (ap === "pm") { if (h < 12) h += 12; }
    if (h === 24 && min === 0) h = 0;
    if (h > 23 || min > 59 || h < 0) return null;
    return h * 60 + min;
  }
  function clockText(min) {
    var h = Math.floor(min / 60), m = min % 60;
    return (h % 12 === 0 ? 12 : h % 12) + ":" + String(m).padStart(2, "0") + " " + (h < 12 ? "AM" : "PM");
  }
  /* A time typed without AM/PM reads the way a work day runs, as at Accept
     (2026-12-09e): time out 1–11 → PM, time in 1–5 → PM. Returns "8:00 AM",
     "" for an empty box, or null when it is not a time. */
  function normTime(typed, f) {
    var t = str(typed).trim();
    if (!t) return "";
    var m = clockMinutes(t);
    if (m == null) return null;
    if (!/[ap]\.?\s*m|nn/i.test(t)) {
      var h = Math.floor(m / 60);
      if (f === "out" ? (h >= 1 && h <= 11) : (h >= 1 && h <= 5)) m += 12 * 60;
    }
    return clockText(m);
  }
  function sameTime(a, b) {
    var x = str(a).trim(), y = str(b).trim();
    if (!x && !y) return true;
    if (!x || !y) return false;
    var p = clockMinutes(x), q = clockMinutes(y);
    return p != null && p === q;
  }

  function stampOf(row, f) {
    var c = row && row.clk;
    var v = c && typeof c === "object" ? str(c[f]) : "";
    return TP_RE.test(v) ? v : "";
  }
  function locked(row, f) { return !!stampOf(row, f); }

  function editsOf(row) {
    return row && Array.isArray(row.clkEdit) ? row.clkEdit.filter(function (e) { return e && typeof e === "object"; }) : [];
  }
  function editKey(e) { return [str(e.f), str(e.at), str(e.from), str(e.to), str(e.why)].join("\u0001"); }
  function lastEdit(row, f) {
    var list = editsOf(row).filter(function (e) { return e.f === f; });
    return list.length ? list[list.length - 1] : null;
  }

  /* HR changes a stamped time with a reason. Returns { ok, row } or { ok:false, error }. */
  function applyEdit(row, f, typed, why, by, at) {
    if (FIELDS.indexOf(f) < 0) return { ok: false, error: "Only time in and time out are locked." };
    var reason = str(why).trim();
    if (reason.length < MIN_WHY) return { ok: false, error: "Give the reason for changing a phone time." };
    var to = normTime(typed, f);
    if (to == null) return { ok: false, error: (f === "in" ? "Time in" : "Time out") + ": type a time like 8:00 AM or 5:00 PM." };
    var base = row && typeof row === "object" ? row : {};
    var from = str(base[f]);
    if (sameTime(from, to)) return { ok: false, error: "That is the time it already has." };
    var next = Object.assign({}, base);
    next[f] = to;
    next.clkEdit = editsOf(base).concat([{ f: f, from: from, to: to, why: reason.slice(0, 300), by: str(by), at: str(at) }]).slice(-MAX_EDITS);
    return { ok: true, row: next, from: from, to: to };
  }

  /* Every Daily Manpower save. stored = the day as it is on the server,
     next = the day being written. A stamped time changes only with a new
     reasoned edit whose from/to match the change, or when a newer phone
     punch replaces the stamp (Accept: "Use the phone time"). The stamps and
     the edit history are carried over when a save leaves them out. */
  function preserveDailyClock(stored, next, opts) {
    var o = opts || {};
    var sRows = stored && stored.rows;
    var nRows = next && next.rows;
    if (!sRows || typeof sRows !== "object" || !nRows || typeof nRows !== "object") return next;
    var reverted = [];
    Object.keys(sRows).forEach(function (id) {
      var s = sRows[id];
      var n = nRows[id];
      if (!s || typeof s !== "object" || !n || typeof n !== "object") return;
      var sEdits = editsOf(s);
      var known = {};
      sEdits.forEach(function (e) { known[editKey(e)] = 1; });
      var fresh = editsOf(n).filter(function (e) { return !known[editKey(e)]; });
      var nClk = n.clk && typeof n.clk === "object" ? n.clk : {};
      var clk = {};
      var keep = sEdits.slice();
      FIELDS.forEach(function (f) {
        var st = stampOf(s, f);
        var nst = TP_RE.test(str(nClk[f])) ? str(nClk[f]) : "";
        if (!st) { if (nst) clk[f] = nst; return; }
        if (nst && nst !== st) { clk[f] = nst; return; }
        clk[f] = st;
        if (sameTime(s[f], n[f])) { n[f] = s[f] == null ? "" : s[f]; return; }
        var ok = fresh.filter(function (e) {
          return e.f === f && sameTime(e.from, s[f]) && sameTime(e.to, n[f]) && str(e.why).trim().length >= MIN_WHY;
        });
        if (ok.length) {
          var e = Object.assign({}, ok[ok.length - 1]);
          if (o.by) e.by = str(o.by);
          if (o.at) e.at = str(o.at);
          keep.push(e);
          return;
        }
        reverted.push({ id: id, f: f, kept: str(s[f]), tried: str(n[f]) });
        n[f] = s[f] == null ? "" : s[f];
      });
      if (Object.keys(clk).length) n.clk = clk; else delete n.clk;
      if (keep.length) n.clkEdit = keep.slice(-MAX_EDITS); else delete n.clkEdit;
    });
    if (o.report) o.report.reverted = reverted;
    return next;
  }

  /* HR's phone editor (2026-12-09f) bumps row.pv on every save. A save from
     a computer whose copy of that row is older (smaller pv) is out of date
     for that person: the phone's fields win, so a whole-day save from a
     screen opened before the phone edit cannot undo it. */
  var PHONE_FIELDS = ["s", "in", "out", "r", "rk", "ex", "day"];
  function preserveDailyPhoneEdits(stored, next, opts) {
    var o = opts || {};
    var sRows = stored && stored.rows;
    var nRows = next && next.rows;
    if (!sRows || typeof sRows !== "object" || !nRows || typeof nRows !== "object") return next;
    var kept = [];
    Object.keys(sRows).forEach(function (id) {
      var s = sRows[id];
      var n = nRows[id];
      var spv = s && typeof s === "object" ? Number(s.pv) || 0 : 0;
      if (!spv || !n || typeof n !== "object") return;
      if ((Number(n.pv) || 0) >= spv) return;
      PHONE_FIELDS.forEach(function (f) {
        if (Object.prototype.hasOwnProperty.call(s, f)) n[f] = s[f]; else delete n[f];
      });
      if (s.clk) n.clk = s.clk;
      if (s.clkEdit) n.clkEdit = s.clkEdit;
      n.pv = spv;
      kept.push(id);
    });
    if (o.report) o.report.phoneKept = kept;
    return next;
  }

  /* What Accept adds to a row: the punch behind each time it writes. */
  function stampRow(row, set, punchIds) {
    var next = Object.assign({}, row || {}, set || {});
    var clk = Object.assign({}, row && row.clk && typeof row.clk === "object" ? row.clk : {});
    Object.keys(set || {}).forEach(function (f) {
      var id = str(punchIds && punchIds[f]);
      if (FIELDS.indexOf(f) >= 0 && TP_RE.test(id)) clk[f] = id;
    });
    if (Object.keys(clk).length) next.clk = clk;
    return next;
  }

  /* Days accepted before 2026-12-09f carry no stamps. For each accepted
     punch whose time is still the one on the day, stamp it. Pure: the caller
     saves, and only on Jeffrey's word. */
  function backfillStamps(rec, punches) {
    var rows = rec && rec.rows;
    var made = [];
    if (!rows) return made;
    (punches || []).forEach(function (p) {
      if (!p || p.status !== "Accepted" || !TP_RE.test(str(p.id))) return;
      var a = p.applied || {};
      if (str(a.date) !== str(rec.date) || !rows[a.empId]) return;
      var set = a.set || {};
      var f = p.kind === "out" ? "out" : "in";
      if (!set[f] || stampOf(rows[a.empId], f)) return;
      if (!sameTime(rows[a.empId][f], set[f])) return;
      var clk = Object.assign({}, rows[a.empId].clk || {});
      clk[f] = p.id;
      rows[a.empId] = Object.assign({}, rows[a.empId], { clk: clk });
      made.push({ empId: a.empId, f: f, time: rows[a.empId][f], punch: p.id });
    });
    return made;
  }

  var api = {
    TP_RE: TP_RE,
    MIN_WHY: MIN_WHY,
    clockMinutes: clockMinutes,
    normTime: normTime,
    sameTime: sameTime,
    stampOf: stampOf,
    locked: locked,
    editsOf: editsOf,
    lastEdit: lastEdit,
    applyEdit: applyEdit,
    preserveDailyClock: preserveDailyClock,
    preserveDailyPhoneEdits: preserveDailyPhoneEdits,
    stampRow: stampRow,
    backfillStamps: backfillStamps,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrDmLock = api;
})(typeof globalThis !== "undefined" ? globalThis : typeof window !== "undefined" ? window : this);
