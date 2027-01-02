"use strict";

/**
 * Fuel-reserve withdrawal slip numbers.
 *
 * A FUEL RESERVE VRF gets WS-0001, WS-0002, … when it is approved.
 * The number is stored on the reserve and on each ledger row as wsNo.
 * It is never reused and never renumbered. Cancelling, Not bought, or
 * voiding the VRF keeps the number. Viewing a VRF does not assign one.
 * An Approved reserve saved with a blank number gets one on the next save.
 *
 * The counter itself lives in Supabase (motorpool_docs config/ws-counter).
 * This file is the shared shape: formatting, which VRF qualifies, and the
 * backfill plan. The Netlify code allocates the next number.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.WsNumber = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var MISSING = "No slip no.";
  var COUNTER_COLLECTION = "config";
  var COUNTER_ID = "ws-counter";
  var BACKFILL_VRFS = ["6453", "6469", "6473", "6476"];

  function upper(v) {
    return String(v == null ? "" : v).trim().toUpperCase();
  }
  function normStatus(s) {
    return String(s || "").trim().toLowerCase();
  }
  function formatWsNo(n) {
    var seq = Math.floor(Number(n));
    if (!isFinite(seq) || seq < 1) return "";
    var body = String(seq);
    return "WS-" + (body.length < 4 ? body.padStart(4, "0") : body);
  }
  function parseWsSeq(value) {
    var m = /^WS-0*(\d+)$/i.exec(String(value == null ? "" : value).trim());
    if (!m) return 0;
    var n = parseInt(m[1], 10);
    return n > 0 ? n : 0;
  }
  function canonicalWsNo(value) {
    var n = parseWsSeq(value);
    return n ? formatWsNo(n) : "";
  }
  function lineIsReserveDraw(line, header) {
    if (!line && !header) return false;
    var work = upper((line && line.work) || (header && header.work));
    var sup = upper((line && line.supplier) || (header && header.supplier));
    if (work === "FUEL-STN" || work === "FUEL-BULK") return sup === "FUEL RESERVE";
    return work === "FUEL-RES" || sup === "FUEL RESERVE";
  }
  function isReserveWithdrawal(entry) {
    if (!entry) return false;
    var work = upper(entry.work);
    var kind = String(entry.kind || "");
    var sup = upper(entry.supplier);
    var rows = entry.rows || entry.draftLines || [];
    if (work === "FUEL-STN" || work === "FUEL-BULK") {
      if (sup === "FUEL RESERVE") return true;
      return rows.some(function (r) { return r && upper(r.supplier) === "FUEL RESERVE"; });
    }
    if (work === "FUEL-RES" || sup === "FUEL RESERVE") return true;
    if (kind === "fuel-issue" && work !== "FUEL-STN" && work !== "FUEL-BULK") return true;
    if (rows.some(function (r) { return lineIsReserveDraw(r, entry); })) return true;
    var works = entry.works || [];
    for (var i = 0; i < works.length; i++) if (upper(works[i]) === "FUEL-RES") return true;
    return false;
  }
  function isVoidStatus(st) {
    st = normStatus(st);
    return st === "cancelled" || st === "canceled" || st === "not bought" || st === "void" || st === "voided";
  }
  function pendingStatus(st) {
    st = normStatus(st);
    return !st || st === "requested" || st === "draft" || st === "pending" ||
      st === "for approval" || st === "sent for approval";
  }
  function rejectedStatus(st) {
    st = normStatus(st);
    return st === "rejected" || st === "disapproved";
  }
  /* Approved, posted, liquidated, cancelled, or otherwise finished.
     A request still waiting does not show a slip number. */
  function slipVisibleStatus(st) {
    if (pendingStatus(st) || rejectedStatus(st)) return false;
    return !!normStatus(st);
  }
  function firstWs(list) {
    var i, ws;
    for (i = 0; i < (list || []).length; i++) {
      ws = canonicalWsNo(list[i] && list[i].wsNo);
      if (ws) return ws;
    }
    return "";
  }
  function readWsNo() {
    var i, ws, arg, rows;
    for (i = 0; i < arguments.length; i++) {
      arg = arguments[i];
      if (!arg) continue;
      if (typeof arg === "string" || typeof arg === "number") {
        ws = canonicalWsNo(arg);
        if (ws) return ws;
        continue;
      }
      ws = canonicalWsNo(arg.wsNo);
      if (ws) return ws;
      rows = arg.rows || arg.draftLines;
      ws = firstWs(rows);
      if (ws) return ws;
    }
    return "";
  }
  function slipInfo(entry, reserve) {
    entry = entry || {};
    reserve = reserve || null;
    var subject = {};
    var key;
    if (reserve) for (key in reserve) if (Object.prototype.hasOwnProperty.call(reserve, key)) subject[key] = reserve[key];
    for (key in entry) if (Object.prototype.hasOwnProperty.call(entry, key)) subject[key] = entry[key];
    if (!subject.rows && reserve && reserve.draftLines) subject.rows = reserve.draftLines;
    if (!isReserveWithdrawal(subject)) {
      return { reserve: false, text: "", wsNo: "", voided: false, missing: false };
    }
    var ws = readWsNo(entry, reserve);
    var st = entry.status || (reserve && reserve.status) || "";
    var voided = isVoidStatus(st) || isVoidStatus(entry.reserveStatus) || isVoidStatus(reserve && reserve.status);
    if (ws) return { reserve: true, text: ws, wsNo: ws, voided: voided, missing: false };
    var visible = slipVisibleStatus(st) || slipVisibleStatus(reserve && reserve.status) ||
      slipVisibleStatus(entry.reserveStatus) || !!(entry.approvedAt || (reserve && reserve.approvedAt));
    if (visible) return { reserve: true, text: MISSING, wsNo: "", voided: voided, missing: true };
    return { reserve: true, text: "", wsNo: "", voided: false, missing: false };
  }
  function csvCell(v) {
    var s = v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function logCsv(entries) {
    var head = ["VRF", "Date", "Unit", "Slip no.", "Void", "Status"];
    var lines = [head.join(",")];
    (entries || []).forEach(function (e) {
      if (!e) return;
      var info = slipInfo(e);
      var unit = Array.isArray(e.units) ? e.units.join(" ") : (e.veh || e.unit || "");
      lines.push([
        e.vrf || e.vrfNo || "",
        e.date || "",
        unit,
        info.wsNo || (info.missing ? MISSING : ""),
        info.voided ? "VOID" : "",
        e.status || ""
      ].map(csvCell).join(","));
    });
    return lines.join("\r\n") + "\r\n";
  }
  function approvedEnough(status) {
    var st = String(status || "");
    return st === "Approved" || st === "Closed" || st === "Flagged";
  }
  /* True when this save is the approval itself (Requested, or nothing, to
     Approved / Closed / Flagged). */
  function approvalTransition(prior, incoming) {
    if (!incoming || !approvedEnough(incoming.status)) return false;
    if (!prior) return true;
    var prev = String(prior.status || "");
    if (!prev || pendingStatus(prev)) return true;
    return false;
  }
  /* An Approved fuel reserve with a blank number is numbered on the save
     or the approval, whichever path stored it. Viewing leaves assign false. */
  function approvedWithBlankSlip(prior, incoming) {
    function isApproved(row) {
      return String((row && row.status) || "") === "Approved";
    }
    return isApproved(incoming) || isApproved(prior);
  }
  function applyWs(hold, rows, ws) {
    if (!ws) return "";
    function set(obj) {
      if (!obj || typeof obj !== "object") return;
      obj.wsNo = ws;
    }
    set(hold);
    (hold && hold.draftLines || []).forEach(set);
    (rows || []).forEach(set);
    return ws;
  }
  function chooseWs(priorWs, incomingWs) {
    if (priorWs && incomingWs && priorWs !== incomingWs) return priorWs;
    return priorWs || incomingWs || "";
  }
  /**
   * Decide the slip number for one save. Does not allocate.
   * allocate: true means the caller should take the next counter value
   * from motorpool_alloc_ws_no. A stored number is never replaced.
   * assign must be true; opening a slip does not set it.
   */
  function planSlip(spec) {
    spec = spec || {};
    var hold = spec.hold || spec.reserve || null;
    var rows = spec.rows || [];
    var prior = spec.prior || null;
    var priorRows = spec.priorRows || [];
    /* A number already stored wins. A client cannot pick the next number. */
    var priorWs = chooseWs(readWsNo(prior), firstWs(priorRows));
    if (priorWs) return { wsNo: priorWs, allocate: false };
    var incomingWs = chooseWs(readWsNo(hold), firstWs(rows));
    var reserve = isReserveWithdrawal(hold) || isReserveWithdrawal({
      rows: rows,
      work: hold && hold.work,
      supplier: hold && hold.supplier,
      kind: hold && hold.kind
    });
    if (spec.assign === true && reserve && (approvalTransition(prior, hold) || approvedWithBlankSlip(prior, hold))) {
      return { wsNo: "", allocate: true };
    }
    if (incomingWs) return { wsNo: incomingWs, allocate: false };
    return { wsNo: "", allocate: false };
  }
  function counterSeq(doc) {
    var data = doc && doc.seq != null ? doc : (doc && doc.data) || doc || {};
    var n = Number(data.seq);
    return isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }
  function approvedUnliquidated(row) {
    if (!row) return false;
    if (String(row.status || "") !== "Approved") return false;
    if (row.liquidatedAt) return false;
    if (row.cancelledAt || isVoidStatus(row.status) || isVoidStatus(row.cancelOutcome)) return false;
    var outcome = String(row.cancelOutcome || "");
    if (outcome === "cancelled" || outcome === "not-bought" || outcome === "duplicate") return false;
    return true;
  }
  function approvalTime(row) {
    var raw = row && (row.approvedAt || row.date || "") || "";
    var t = Date.parse(String(raw));
    if (isFinite(t)) return t;
    return 0;
  }
  function closedEnough(row) {
    var st = String((row && row.status) || "");
    return st === "Closed" || st === "Flagged";
  }
  /**
   * Default: number only the four open fuel-reserve VRFs named in
   * BACKFILL_VRFS, in approval-date order.
   * opts.allApproved: every Approved fuel-reserve VRF that still has a
   * blank wsNo, including a recent one such as 6565. opts.includeClosed
   * also numbers Closed / Flagged rows that never received a slip.
   * Idempotent: a VRF that already has a number is left as it is.
   * A VOID / cancelled slip keeps its number. Numbers are never reused.
   * The counter is never lowered.
   */
  function planBackfill(records, counterDoc, opts) {
    opts = opts || {};
    var byNo = {};
    (records || []).forEach(function (row) {
      if (!row) return;
      var no = String(row.vrf || row.vrfNo || "").replace(/\D/g, "");
      if (no) byNo[no] = row;
    });
    var notes = [];
    var eligible = [];
    var targets = BACKFILL_VRFS.slice();
    if (opts.allApproved) {
      targets = [];
      (records || []).forEach(function (row) {
        if (!row) return;
        var no = String(row.vrf || row.vrfNo || "").replace(/\D/g, "");
        if (!no) return;
        if (!isReserveWithdrawal(row) && row.work) {
          /* keep going: loaders already filter, but a bare row still counts
             when status is Approved. */
        }
        var ok = approvedUnliquidated(row) || (opts.includeClosed && closedEnough(row) && !row.cancelledAt);
        if (!ok) {
          if (canonicalWsNo(row.wsNo) && isVoidStatus(row.status)) {
            notes.push({ vrf: no, action: "keep", wsNo: canonicalWsNo(row.wsNo), reason: "VOID kept" });
          }
          return;
        }
        targets.push(no);
        eligible.push(row);
      });
    } else {
      BACKFILL_VRFS.forEach(function (no) {
        var row = byNo[no];
        if (!row) {
          notes.push({ vrf: no, action: "missing", wsNo: "" });
          return;
        }
        if (!approvedUnliquidated(row)) {
          notes.push({
            vrf: no,
            action: "skip",
            reason: "not an approved unliquidated reserve",
            status: row.status || "",
            wsNo: canonicalWsNo(row.wsNo)
          });
          return;
        }
        eligible.push(row);
      });
    }
    eligible.sort(function (a, b) {
      var ta = approvalTime(a);
      var tb = approvalTime(b);
      if (ta !== tb) return ta - tb;
      return String(a.vrf || a.vrfNo).localeCompare(String(b.vrf || b.vrfNo));
    });
    var used = {};
    (records || []).forEach(function (row) {
      var ws = canonicalWsNo(row && row.wsNo);
      if (ws) used[ws] = String(row.vrf || row.vrfNo || "");
    });
    eligible.forEach(function (row) {
      var ws = canonicalWsNo(row.wsNo);
      if (ws) used[ws] = String(row.vrf || row.vrfNo);
    });
    var beforeSeq = counterSeq(counterDoc);
    var seq = opts.allApproved ? Math.max(1, beforeSeq + 1) : 1;
    var changes = [];
    eligible.forEach(function (row) {
      var no = String(row.vrf || row.vrfNo).replace(/\D/g, "");
      var have = canonicalWsNo(row.wsNo);
      if (have) {
        notes.push({ vrf: no, action: "keep", wsNo: have, approvedAt: row.approvedAt || "" });
        return;
      }
      var ws = "";
      while (seq < 100000) {
        ws = formatWsNo(seq);
        seq += 1;
        if (used[ws]) { ws = ""; continue; }
        /* A counter that has already moved past this seq has issued it.
           The first four-VRF backfill runs at 0 and still uses WS-0001..WS-0004. */
        if (!opts.allApproved && beforeSeq > 0 && parseWsSeq(ws) <= beforeSeq) { ws = ""; continue; }
        break;
      }
      if (!ws) {
        notes.push({ vrf: no, action: "skip", reason: "no free slip number", wsNo: "" });
        return;
      }
      used[ws] = no;
      changes.push({ vrf: no, wsNo: ws, approvedAt: row.approvedAt || "", before: "" });
      notes.push({ vrf: no, action: "assign", wsNo: ws, approvedAt: row.approvedAt || "" });
    });
    var highest = beforeSeq;
    Object.keys(used).forEach(function (ws) {
      highest = Math.max(highest, parseWsSeq(ws));
    });
    var touched = notes.some(function (n) { return n.action === "keep" || n.action === "assign"; });
    var floor = opts.allApproved ? 0 : 4;
    var afterSeq = touched ? Math.max(beforeSeq, highest, floor) : beforeSeq;
    if (opts.allApproved && changes.length) afterSeq = Math.max(afterSeq, highest);
    return {
      targets: targets,
      notes: notes,
      changes: changes,
      counterBefore: beforeSeq,
      counterAfter: afterSeq,
      counterChanges: afterSeq !== beforeSeq
    };
  }

  return {
    MISSING: MISSING,
    COUNTER_COLLECTION: COUNTER_COLLECTION,
    COUNTER_ID: COUNTER_ID,
    BACKFILL_VRFS: BACKFILL_VRFS.slice(),
    formatWsNo: formatWsNo,
    parseWsSeq: parseWsSeq,
    canonicalWsNo: canonicalWsNo,
    isReserveWithdrawal: isReserveWithdrawal,
    isVoidStatus: isVoidStatus,
    readWsNo: readWsNo,
    slipInfo: slipInfo,
    logCsv: logCsv,
    approvalTransition: approvalTransition,
    applyWs: applyWs,
    chooseWs: chooseWs,
    planSlip: planSlip,
    counterSeq: counterSeq,
    planBackfill: planBackfill
  };
});
