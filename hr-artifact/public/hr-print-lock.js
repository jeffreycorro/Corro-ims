/*
 * hr-print-lock.js — Daily Manpower locks at the first print (2026-12-11d).
 *
 * Jeffrey, 11 Dec 2026: Cassie prints the day's attendance, and after that
 * first print the day is locked. She can still edit, but only with a reason,
 * so the change can be checked.
 *
 * The lock is printLock on the daily document (docs collection "daily",
 * id d<YYYYMMDD>). printed_at is a full Asia/Manila timestamp. rows is the
 * sheet at that print. It is never rewritten.
 *
 * A later save of a row is refused unless the reason is long enough. The
 * change is appended to printLock.edits with the value at first print, the
 * value just before this edit, the new value, who, when, and the reason.
 * OT fields and *Touched overrides are not part of this comparison and are
 * not written here.
 *
 * Browser: window.hrPrintLock. Node: module.exports.
 */
(function (root) {
  "use strict";

  var MIN_WHY = 8;
  var EDIT_CAP = 400;
  /* Fields HR types on the attendance sheet. OT and override audit stay out. */
  var ROW_FIELDS = ["s", "r", "rk", "ex", "site", "in", "out", "day", "hol"];
  var TOP_KEYS = ["extra", "omit", "callback"];
  var SKIP = { __proto__: 1, constructor: 1, prototype: 1 };

  function str(v) {
    return v == null ? "" : String(v);
  }

  function clone(v) {
    if (v == null) return v;
    return JSON.parse(JSON.stringify(v));
  }

  function show(v) {
    if (v == null || v === "") return "";
    if (typeof v === "object") {
      try { return JSON.stringify(v); } catch (e) { return ""; }
    }
    return String(v);
  }

  function sameVal(a, b) {
    var objA = a != null && typeof a === "object";
    var objB = b != null && typeof b === "object";
    if (objA || objB) return JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b);
    var x = a == null || a === "" ? "" : String(a);
    var y = b == null || b === "" ? "" : String(b);
    return x === y;
  }

  function lockOf(doc) {
    var lock = doc && doc.printLock;
    if (!lock || typeof lock !== "object" || Array.isArray(lock)) return null;
    if (!str(lock.printed_at).trim() || !lock.rows || typeof lock.rows !== "object") return null;
    return lock;
  }

  function isLocked(doc) {
    return !!lockOf(doc);
  }

  function isAdmin(actor) {
    return str(actor && actor.role).trim().toLowerCase() === "admin";
  }

  function reasonOk(why) {
    return str(why).trim().length >= MIN_WHY;
  }

  function reasonOf(patch) {
    var entry = patch && patch.logEntry;
    if (!entry || typeof entry !== "object") return "";
    return str(entry.why).trim();
  }

  function snapshotRows(doc) {
    var rows = {};
    var src = doc && doc.rows && typeof doc.rows === "object" && !Array.isArray(doc.rows) ? doc.rows : {};
    Object.keys(src).forEach(function (id) {
      if (SKIP[id]) return;
      var row = src[id];
      if (!row || typeof row !== "object" || Array.isArray(row)) return;
      rows[id] = clone(row);
    });
    return rows;
  }

  /* Who the server files the print and the edit under. A shared password
     has no person, so the name typed on the screen is used and no account
     id is stored (every password session would otherwise match). */
  function actorIds(session, fallbackName) {
    var password = !session || session.method === "password" || session.sub === "gate";
    var by = "";
    if (!password && session) {
      by = str(session.name || session.fullName || session.email).trim();
    }
    if (!by) by = str(fallbackName).trim();
    if (!by) by = "HR";
    return {
      by: by.slice(0, 80),
      byEmail: password ? "" : str(session && session.email).trim().slice(0, 120),
      bySub: password ? "" : str(session && session.sub).trim().slice(0, 80),
    };
  }

  /**
   * First print. Copies the stored rows and stamps who and when.
   * A second call returns the same baseline. Does not change row values.
   */
  function lockDay(stored, meta) {
    var src = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : null;
    if (!src) return { doc: null, created: false };
    var doc = clone(src);
    if (lockOf(doc)) return { doc: doc, created: false };
    var m = meta || {};
    doc.printLock = {
      printed_by: str(m.by).trim().slice(0, 80) || "HR",
      printed_at: str(m.at).trim(),
      byEmail: str(m.byEmail).trim().slice(0, 120),
      bySub: str(m.bySub).trim().slice(0, 80),
      rows: snapshotRows(doc),
      edits: [],
    };
    return { doc: doc, created: !!doc.printLock.printed_at };
  }

  function patchTouchesRows(patch) {
    if (!patch || typeof patch !== "object") return false;
    var hit = false;
    var rows = patch.rows && typeof patch.rows === "object" ? patch.rows : {};
    Object.keys(rows).forEach(function (id) {
      if (SKIP[id]) return;
      var fields = rows[id];
      if (!fields || typeof fields !== "object") return;
      Object.keys(fields).forEach(function (f) {
        if (ROW_FIELDS.indexOf(f) >= 0) hit = true;
      });
    });
    ["add", "drop"].forEach(function (k) {
      var bag = patch[k];
      if (bag && typeof bag === "object" && Object.keys(bag).some(function (id) { return !SKIP[id]; })) hit = true;
    });
    var top = patch.top && typeof patch.top === "object" ? patch.top : {};
    TOP_KEYS.forEach(function (k) {
      if (top[k]) hit = true;
    });
    return hit;
  }

  function editsTouchRows(edits) {
    if (!edits || typeof edits !== "object") return false;
    return patchTouchesRows({
      rows: edits.rows,
      add: edits.add,
      drop: edits.drop,
      top: edits.top,
    });
  }

  /* #251 writes OT re-sync lines onto the same log[]: sourceReport, and a
     why that starts "OT re-sync". Those lines are not attendance edits. */
  function isOtSyncEntry(entry) {
    if (!entry || typeof entry !== "object") return false;
    if (str(entry.sourceReport).trim()) return true;
    return /^OT re-sync\b/.test(str(entry.why));
  }

  /* A whole-document save must not drop an OT re-sync line the server already has. */
  function keepOtSyncLog(stored, next) {
    if (!next || typeof next !== "object") return next;
    var prior = stored && Array.isArray(stored.log) ? stored.log : [];
    var incoming = Array.isArray(next.log) ? next.log.slice() : [];
    var seen = {};
    function key(entry) {
      return [str(entry.at), str(entry.sourceReport), str(entry.why), str(entry.n)].join("\0");
    }
    incoming.forEach(function (entry) {
      if (isOtSyncEntry(entry)) seen[key(entry)] = 1;
    });
    var missing = [];
    prior.forEach(function (entry) {
      if (!isOtSyncEntry(entry)) return;
      var id = key(entry);
      if (seen[id]) return;
      seen[id] = 1;
      missing.push(entry);
    });
    next.log = missing.length ? missing.concat(incoming).slice(0, 60) : incoming;
    return next;
  }

  /* The baseline stays the first print. A save cannot replace it. */
  function preserve(stored, next) {
    if (!next || typeof next !== "object") return next;
    if (lockOf(stored)) next.printLock = clone(stored.printLock);
    else if (next.printLock) delete next.printLock;
    return next;
  }

  /* A whole-document save of a locked day (filing the scan, a stale screen)
     cannot change attendance. OT is left to preserveDailyOt. */
  function holdAttendance(stored, next) {
    if (!lockOf(stored) || !next || typeof next !== "object") return next;
    var sRows = stored.rows && typeof stored.rows === "object" && !Array.isArray(stored.rows) ? stored.rows : {};
    var nRows = next.rows && typeof next.rows === "object" && !Array.isArray(next.rows) ? next.rows : {};
    var rows = {};
    Object.keys(sRows).forEach(function (id) {
      if (SKIP[id]) return;
      var s = sRows[id];
      if (!s || typeof s !== "object" || Array.isArray(s)) return;
      var inc = nRows[id] && typeof nRows[id] === "object" && !Array.isArray(nRows[id]) ? Object.assign({}, nRows[id]) : {};
      ROW_FIELDS.forEach(function (f) {
        if (Object.prototype.hasOwnProperty.call(s, f)) inc[f] = s[f];
        else delete inc[f];
      });
      rows[id] = inc;
    });
    next.rows = rows;
    TOP_KEYS.forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(stored, k)) next[k] = clone(stored[k]);
      else delete next[k];
    });
    return next;
  }

  function baselineShow(lock, id, field) {
    var rows = lock && lock.rows;
    if (!rows || !rows[id] || typeof rows[id] !== "object") return "";
    if (field === "row") return "on the day";
    if (!Object.prototype.hasOwnProperty.call(rows[id], field)) return "";
    return show(rows[id][field]);
  }

  function diffAttendance(before, after) {
    var aRows = before && before.rows && typeof before.rows === "object" ? before.rows : {};
    var bRows = after && after.rows && typeof after.rows === "object" ? after.rows : {};
    var ids = {};
    Object.keys(aRows).forEach(function (id) { ids[id] = 1; });
    Object.keys(bRows).forEach(function (id) { ids[id] = 1; });
    var out = [];
    Object.keys(ids).forEach(function (id) {
      if (SKIP[id]) return;
      var a = aRows[id], b = bRows[id];
      var aOk = a && typeof a === "object" && !Array.isArray(a);
      var bOk = b && typeof b === "object" && !Array.isArray(b);
      if (!aOk && bOk) {
        out.push({ id: id, f: "row", prev: "", to: "added to the day" });
        return;
      }
      if (aOk && !bOk) {
        out.push({ id: id, f: "row", prev: "on the day", to: "taken off" });
        return;
      }
      if (!aOk || !bOk) return;
      ROW_FIELDS.forEach(function (f) {
        if (sameVal(a[f], b[f])) return;
        out.push({ id: id, f: f, prev: show(a[f]), to: show(b[f]) });
      });
    });
    return out;
  }

  /**
   * Append one line per attendance field that actually changed.
   * before is the document before this save (its printLock is the baseline).
   */
  function recordEdits(before, after, meta) {
    if (!lockOf(before) || !after || typeof after !== "object") return after;
    if (!lockOf(after)) after.printLock = clone(before.printLock);
    var changes = diffAttendance(before, after);
    if (!changes.length) return after;
    var m = meta || {};
    var why = str(m.why).trim().slice(0, 500);
    var at = str(m.at).trim();
    var by = str(m.by).trim().slice(0, 80);
    var edits = Array.isArray(after.printLock.edits) ? after.printLock.edits.slice() : [];
    changes.forEach(function (c) {
      edits.push({
        at: at,
        by: by,
        byEmail: str(m.byEmail).trim().slice(0, 120),
        bySub: str(m.bySub).trim().slice(0, 80),
        why: why,
        id: c.id,
        f: c.f,
        base: baselineShow(after.printLock, c.id, c.f),
        prev: c.prev,
        to: c.to,
      });
    });
    after.printLock = Object.assign({}, after.printLock, { edits: edits.slice(-EDIT_CAP) });
    /* Leave an OT re-sync line at the top of log[] alone. Its sourceReport
       and hours are a different record from the post-print attendance edits. */
    if (Array.isArray(after.log) && after.log.length && !isOtSyncEntry(after.log[0])) {
      var line = Object.assign({}, after.log[0], { afterPrint: true });
      if (!str(line.why).trim() && why) line.why = why;
      if (Array.isArray(line.ch)) {
        line.ch = line.ch.map(function (ch) {
          if (!ch || typeof ch !== "object") return ch;
          return Object.assign({}, ch, {
            base: baselineShow(after.printLock, ch.id, ch.f),
            prev: ch.from == null ? "" : ch.from,
          });
        });
      }
      after.log = [line].concat(after.log.slice(1));
    }
    return after;
  }

  function namesMatch(by, me) {
    if (!by || !me) return false;
    if (by === me) return true;
    if (by.indexOf(me) !== 0) return false;
    if (by.length === me.length) return true;
    var next = by.charAt(me.length);
    return next === " " || next === "(";
  }

  /* Admin sees every post-print change. Anyone else sees their own. */
  function viewerCanSee(entry, actor, selfName) {
    if (isAdmin(actor)) return true;
    if (!entry) return false;
    var password = !actor || actor.method === "password" || actor.sub === "gate";
    var email = password ? "" : str(actor && actor.email).trim().toLowerCase();
    var sub = password ? "" : str(actor && (actor.sub || actor.uid)).trim();
    if (email && str(entry.byEmail).trim().toLowerCase() === email) return true;
    if (sub && str(entry.bySub).trim() === sub) return true;
    var by = str(entry.by).trim().toLowerCase();
    var me = str(selfName || (!password && actor && (actor.name || actor.fullName)) || "").trim().toLowerCase();
    return namesMatch(by, me);
  }

  function redact(doc, session) {
    if (!doc || typeof doc !== "object" || !doc.printLock) return doc;
    if (!session || session.method === "password" || session.sub === "gate" || isAdmin(session)) return doc;
    var edits = Array.isArray(doc.printLock.edits) ? doc.printLock.edits : [];
    var name = str(session.name || session.fullName).trim();
    var kept = edits.filter(function (e) { return viewerCanSee(e, session, name); });
    if (kept.length === edits.length) return doc;
    return Object.assign({}, doc, {
      printLock: Object.assign({}, doc.printLock, { edits: kept }),
    });
  }

  function cellDiff(doc, id, field) {
    var lock = lockOf(doc);
    if (!lock || ROW_FIELDS.indexOf(field) < 0) return null;
    var cur = doc.rows && doc.rows[id];
    if (!cur || typeof cur !== "object") return null;
    var baseRow = lock.rows && lock.rows[id];
    if (!baseRow || typeof baseRow !== "object") return null;
    var base = Object.prototype.hasOwnProperty.call(baseRow, field) ? baseRow[field] : "";
    if (sameVal(base, cur[field])) return null;
    return { base: show(base), to: show(cur[field]) };
  }

  function rowAdded(doc, id) {
    var lock = lockOf(doc);
    if (!lock || !id) return false;
    var cur = doc.rows && doc.rows[id];
    if (!cur || typeof cur !== "object") return false;
    return !(lock.rows && lock.rows[id]);
  }

  function netDiffs(doc) {
    var lock = lockOf(doc);
    if (!lock) return [];
    var baseRows = lock.rows || {};
    var rows = doc.rows && typeof doc.rows === "object" ? doc.rows : {};
    var ids = {};
    Object.keys(baseRows).forEach(function (id) { ids[id] = 1; });
    Object.keys(rows).forEach(function (id) { ids[id] = 1; });
    var out = [];
    Object.keys(ids).forEach(function (id) {
      if (SKIP[id]) return;
      var a = baseRows[id], b = rows[id];
      var aOk = a && typeof a === "object";
      var bOk = b && typeof b === "object";
      if (!aOk && bOk) { out.push({ id: id, f: "row", base: "", to: "added to the day" }); return; }
      if (aOk && !bOk) { out.push({ id: id, f: "row", base: "on the day", to: "taken off" }); return; }
      if (!aOk || !bOk) return;
      ROW_FIELDS.forEach(function (f) {
        if (sameVal(a[f], b[f])) return;
        out.push({ id: id, f: f, base: show(a[f]), to: show(b[f]) });
      });
    });
    return out;
  }

  function reprintSummary(doc) {
    var lock = lockOf(doc);
    if (!lock) return null;
    return {
      printed_by: lock.printed_by || "",
      printed_at: lock.printed_at || "",
      edits: Array.isArray(lock.edits) ? lock.edits.slice() : [],
      net: netDiffs(doc),
    };
  }

  var api = {
    MIN_WHY: MIN_WHY,
    ROW_FIELDS: ROW_FIELDS,
    actorIds: actorIds,
    baselineShow: baselineShow,
    cellDiff: cellDiff,
    diffAttendance: diffAttendance,
    editsTouchRows: editsTouchRows,
    holdAttendance: holdAttendance,
    isAdmin: isAdmin,
    isLocked: isLocked,
    isOtSyncEntry: isOtSyncEntry,
    keepOtSyncLog: keepOtSyncLog,
    lockDay: lockDay,
    netDiffs: netDiffs,
    patchTouchesRows: patchTouchesRows,
    preserve: preserve,
    reasonOf: reasonOf,
    reasonOk: reasonOk,
    recordEdits: recordEdits,
    redact: redact,
    reprintSummary: reprintSummary,
    rowAdded: rowAdded,
    snapshotRows: snapshotRows,
    viewerCanSee: viewerCanSee,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrPrintLock = api;
})(typeof globalThis !== "undefined" ? globalThis : typeof window !== "undefined" ? window : this);
