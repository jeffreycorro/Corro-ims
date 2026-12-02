"use strict";

/**
 * Numbered slips for inventory and fuel movements.
 *
 * WS- (fuel reserve withdrawal) stays on ws-number.js and
 * motorpool_alloc_ws_no. This file does not allocate WS and does not
 * renumber a WS that is already stored.
 *
 * Series, each with its own counter row in motorpool_docs:
 *   IWS-  inventory withdrawal, when a MOTORPOOL INVENTORY VRF is approved
 *   RS-   parts receiving. A Receive items (IN) save, and an approved VRF
 *         whose lines are a purchase into the store (unit AV or work STOCK)
 *   FRS-  fuel receiving. A drum delivery (fuel purchase IN), not a dispense
 *
 * FRS is its own series, not RS. A drum delivery is litres into the fuel
 * reserve. A parts receipt is pieces into the store. One sequence would mix
 * those two books. FRS sits beside WS on the fuel book. RS stays the parts
 * receiving book.
 *
 * A number is never reused. Cancelling, Not bought, or voiding keeps it.
 * Opening a record does not assign one.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SlipNumber = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var MISSING = "No slip no.";
  var SERIES = {
    IWS: { prefix: "IWS", field: "iwsNo", counterId: "iws-counter", role: "store-out" },
    RS: { prefix: "RS", field: "rsNo", counterId: "rs-counter", role: "store-in" },
    FRS: { prefix: "FRS", field: "frsNo", counterId: "frs-counter", role: "drum-in" }
  };

  function stock() {
    if (typeof globalThis !== "undefined" && globalThis.StockFifo) return globalThis.StockFifo;
    if (typeof require === "function") {
      try { return require("./stock-fifo.js"); } catch (e) { return null; }
    }
    return null;
  }
  function upper(v) {
    return String(v == null ? "" : v).trim().toUpperCase();
  }
  function normStatus(s) {
    return String(s || "").trim().toLowerCase();
  }
  function digits(v) {
    return String(v == null ? "" : v).replace(/\D/g, "");
  }
  function seriesMeta(series) {
    var key = upper(series);
    return SERIES[key] || null;
  }
  function formatSlipNo(series, n) {
    var meta = seriesMeta(series);
    if (!meta) return "";
    var seq = Math.floor(Number(n));
    if (!isFinite(seq) || seq < 1) return "";
    var body = String(seq);
    return meta.prefix + "-" + (body.length < 4 ? body.padStart(4, "0") : body);
  }
  function parseSlipSeq(series, value) {
    var meta = seriesMeta(series);
    if (!meta) return 0;
    var re = new RegExp("^" + meta.prefix + "-0*(\\d+)$", "i");
    var m = re.exec(String(value == null ? "" : value).trim());
    if (!m) return 0;
    var n = parseInt(m[1], 10);
    return n > 0 ? n : 0;
  }
  function canonicalSlipNo(series, value) {
    var n = parseSlipSeq(series, value);
    return n ? formatSlipNo(series, n) : "";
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
  function slipVisibleStatus(st) {
    if (pendingStatus(st) || rejectedStatus(st)) return false;
    return !!normStatus(st);
  }
  function approvedEnough(status) {
    var st = String(status || "");
    return st === "Approved" || st === "Closed" || st === "Flagged";
  }
  function approvalTransition(prior, incoming) {
    if (!incoming || !approvedEnough(incoming.status)) return false;
    if (!prior) return true;
    var prev = String(prior.status || "");
    if (!prev || pendingStatus(prev)) return true;
    return false;
  }
  function linesOf(entry) {
    if (!entry) return [];
    if (Array.isArray(entry.rows) && entry.rows.length) return entry.rows;
    if (Array.isArray(entry.draftLines) && entry.draftLines.length) return entry.draftLines;
    return [];
  }
  function headerOf(entry) {
    entry = entry || {};
    return { work: entry.work, veh: entry.veh, supplier: entry.supplier, cat: entry.cat };
  }
  function roleOf(line, header) {
    var api = stock();
    if (api && api.lineRole) return api.lineRole(line, header);
    return "";
  }
  function entryHasRole(entry, rows, role) {
    var header = headerOf(entry);
    var list = rows && rows.length ? rows : linesOf(entry);
    var i;
    if (entry && roleOf(entry, header) === role) return true;
    for (i = 0; i < list.length; i++) {
      if (list[i] && roleOf(list[i], header) === role) return true;
    }
    return false;
  }
  function qualifies(series, entry, rows) {
    var meta = seriesMeta(series);
    if (!meta) return false;
    return entryHasRole(entry, rows, meta.role);
  }
  function firstNo(series, list) {
    var meta = seriesMeta(series);
    var i, no;
    if (!meta) return "";
    for (i = 0; i < (list || []).length; i++) {
      no = canonicalSlipNo(series, list[i] && list[i][meta.field]);
      if (no) return no;
    }
    return "";
  }
  function readNo(series) {
    var meta = seriesMeta(series);
    var i, arg, no, rows;
    if (!meta) return "";
    for (i = 0; i < arguments.length; i++) {
      if (i === 0) continue;
      arg = arguments[i];
      if (!arg) continue;
      if (typeof arg === "string" || typeof arg === "number") {
        no = canonicalSlipNo(series, arg);
        if (no) return no;
        continue;
      }
      no = canonicalSlipNo(series, arg[meta.field]);
      if (no) return no;
      rows = arg.rows || arg.draftLines;
      no = firstNo(series, rows);
      if (no) return no;
    }
    return "";
  }
  function applyNo(series, hold, rows, no) {
    var meta = seriesMeta(series);
    if (!meta || !no) return "";
    function set(obj) {
      if (!obj || typeof obj !== "object") return;
      obj[meta.field] = no;
    }
    set(hold);
    (hold && hold.draftLines || []).forEach(set);
    (rows || []).forEach(set);
    return no;
  }
  /**
   * Decide one series for one save. Does not allocate.
   * allocate: true means the caller should take the next counter value.
   * A number already stored on the prior record wins.
   */
  function planSeries(series, spec) {
    spec = spec || {};
    var meta = seriesMeta(series);
    if (!meta) return { series: "", no: "", allocate: false };
    var hold = spec.hold || spec.reserve || null;
    var rows = spec.rows || [];
    var prior = spec.prior || null;
    var priorRows = spec.priorRows || [];
    var priorNo = readNo(series, prior, { rows: priorRows });
    if (priorNo) return { series: meta.prefix, no: priorNo, allocate: false };
    var ok = qualifies(series, hold, rows) || qualifies(series, { rows: rows, work: hold && hold.work, veh: hold && hold.veh, supplier: hold && hold.supplier }, rows);
    if (spec.assign === true && ok && approvalTransition(prior, hold)) {
      return { series: meta.prefix, no: "", allocate: true };
    }
    var incoming = readNo(series, hold, { rows: rows });
    if (incoming) return { series: meta.prefix, no: incoming, allocate: false };
    return { series: meta.prefix, no: "", allocate: false };
  }
  function planAll(spec) {
    return {
      IWS: planSeries("IWS", spec),
      RS: planSeries("RS", spec),
      FRS: planSeries("FRS", spec)
    };
  }
  function slipInfo(series, entry, reserve) {
    var meta = seriesMeta(series);
    entry = entry || {};
    if (!meta) return { series: "", text: "", no: "", voided: false, missing: false, qualifies: false };
    var subject = {};
    var key;
    if (reserve) for (key in reserve) if (Object.prototype.hasOwnProperty.call(reserve, key)) subject[key] = reserve[key];
    for (key in entry) if (Object.prototype.hasOwnProperty.call(entry, key)) subject[key] = entry[key];
    if (!subject.rows && reserve && reserve.draftLines) subject.rows = reserve.draftLines;
    var ok = qualifies(series, subject, subject.rows || subject.draftLines);
    var no = readNo(series, entry, reserve);
    var st = entry.status || (reserve && reserve.status) || "";
    var voided = isVoidStatus(st) || isVoidStatus(entry.reserveStatus) || isVoidStatus(reserve && reserve.status);
    if (!ok && !no) return { series: meta.prefix, text: "", no: "", voided: false, missing: false, qualifies: false };
    if (no) return { series: meta.prefix, text: no, no: no, voided: voided, missing: false, qualifies: true };
    var visible = slipVisibleStatus(st) || slipVisibleStatus(reserve && reserve.status) ||
      slipVisibleStatus(entry.reserveStatus) || !!(entry.approvedAt || (reserve && reserve.approvedAt));
    if (ok && visible) return { series: meta.prefix, text: MISSING, no: "", voided: voided, missing: true, qualifies: true };
    return { series: meta.prefix, text: "", no: "", voided: false, missing: false, qualifies: ok };
  }
  function movementInfos(entry, reserve) {
    return ["IWS", "RS", "FRS"].map(function (series) {
      return slipInfo(series, entry, reserve);
    }).filter(function (info) { return info && info.text; });
  }
  function csvCell(v) {
    var s = v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function movementLogCsv(entries) {
    var ws = typeof globalThis !== "undefined" ? globalThis.WsNumber : null;
    if (!ws && typeof require === "function") {
      try { ws = require("./ws-number.js"); } catch (e) { ws = null; }
    }
    var head = ["VRF", "Date", "Unit", "WS", "IWS", "RS", "FRS", "Void", "Status"];
    var lines = [head.join(",")];
    (entries || []).forEach(function (e) {
      if (!e) return;
      var fuel = ws && ws.slipInfo ? ws.slipInfo(e) : { text: "", voided: false, wsNo: "" };
      var iws = slipInfo("IWS", e);
      var rs = slipInfo("RS", e);
      var frs = slipInfo("FRS", e);
      var unit = Array.isArray(e.units) ? e.units.join(" ") : (e.veh || e.unit || "");
      var voided = !!(fuel.voided || iws.voided || rs.voided || frs.voided);
      lines.push([
        e.vrf || e.vrfNo || "",
        e.date || "",
        unit,
        fuel.wsNo || (fuel.missing ? MISSING : (fuel.text && fuel.text !== MISSING ? fuel.text : "")),
        iws.no || (iws.missing ? MISSING : ""),
        rs.no || (rs.missing ? MISSING : ""),
        frs.no || (frs.missing ? MISSING : ""),
        voided ? "VOID" : "",
        e.status || ""
      ].map(csvCell).join(","));
    });
    return lines.join("\r\n") + "\r\n";
  }
  function stockCsv(rows) {
    var head = ["Date", "Item", "Category", "Direction", "Qty", "Unit", "Unit cost", "Amount", "Slip", "Void", "Reference", "Supplier"];
    var lines = [head.join(",")];
    (rows || []).forEach(function (r) {
      if (!r) return;
      var slip = r.slip || r.iwsNo || r.rsNo || r.frsNo || r.wsNo || "";
      lines.push([
        r.date || "",
        r.item || "",
        r.cat || "",
        r.direction || "",
        r.qty == null ? "" : r.qty,
        r.unit || "",
        r.price == null ? "" : r.price,
        r.total == null ? "" : r.total,
        slip,
        r.voided ? "VOID" : "",
        r.reference || r.vrf || "",
        r.supplier || ""
      ].map(csvCell).join(","));
    });
    return lines.join("\r\n") + "\r\n";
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
  function isInventoryIssueRecord(row) {
    if (!row) return false;
    return qualifies("IWS", row, row.rows || row.draftLines);
  }
  /**
   * Number every currently Approved, not-yet-liquidated MOTORPOOL INVENTORY
   * VRF, in approval-date order. A VRF that already has IWS is left as it is.
   * The counter is never lowered. Receipts are not part of this plan.
   */
  function planIwsBackfill(records, counterDoc) {
    var beforeSeq = counterSeq(counterDoc);
    var notes = [];
    var eligible = [];
    (records || []).forEach(function (row) {
      if (!row) return;
      var no = String(row.vrf || row.vrfNo || "").replace(/\D/g, "");
      if (!no) return;
      if (!isInventoryIssueRecord(row)) {
        notes.push({ vrf: no, action: "skip", reason: "not a motorpool inventory issue", iwsNo: canonicalSlipNo("IWS", row.iwsNo) });
        return;
      }
      if (!approvedUnliquidated(row)) {
        notes.push({
          vrf: no,
          action: "skip",
          reason: "not an approved unliquidated issue",
          status: row.status || "",
          iwsNo: canonicalSlipNo("IWS", row.iwsNo)
        });
        return;
      }
      eligible.push(row);
    });
    eligible.sort(function (a, b) {
      var ta = approvalTime(a);
      var tb = approvalTime(b);
      if (ta !== tb) return ta - tb;
      return String(a.vrf || a.vrfNo).localeCompare(String(b.vrf || b.vrfNo));
    });
    var used = {};
    eligible.forEach(function (row) {
      var have = canonicalSlipNo("IWS", row.iwsNo);
      if (have) used[have] = String(row.vrf || row.vrfNo);
    });
    var seq = beforeSeq + 1;
    var changes = [];
    eligible.forEach(function (row) {
      var no = String(row.vrf || row.vrfNo).replace(/\D/g, "");
      var have = canonicalSlipNo("IWS", row.iwsNo);
      if (have) {
        notes.push({ vrf: no, action: "keep", iwsNo: have, approvedAt: row.approvedAt || "" });
        return;
      }
      var slip = "";
      while (seq < 100000) {
        slip = formatSlipNo("IWS", seq);
        seq += 1;
        if (used[slip]) { slip = ""; continue; }
        break;
      }
      if (!slip) {
        notes.push({ vrf: no, action: "skip", reason: "no free slip number", iwsNo: "" });
        return;
      }
      used[slip] = no;
      changes.push({ vrf: no, iwsNo: slip, approvedAt: row.approvedAt || "", before: "" });
      notes.push({ vrf: no, action: "assign", iwsNo: slip, approvedAt: row.approvedAt || "" });
    });
    var highest = beforeSeq;
    Object.keys(used).forEach(function (slip) {
      highest = Math.max(highest, parseSlipSeq("IWS", slip));
    });
    var touched = notes.some(function (n) { return n.action === "keep" || n.action === "assign"; });
    var afterSeq = touched ? Math.max(beforeSeq, highest) : beforeSeq;
    return {
      series: "IWS",
      notes: notes,
      changes: changes,
      counterBefore: beforeSeq,
      counterAfter: afterSeq,
      counterChanges: afterSeq !== beforeSeq
    };
  }
  function num(v) {
    if (v == null || String(v).trim() === "") return null;
    var n = parseFloat(String(v).replace(/[,₱\s]/g, ""));
    return isFinite(n) ? n : null;
  }
  function reservedSupplier(name) {
    var s = upper(name).replace(/[^A-Z0-9]+/g, " ").replace(/\s+/g, " ").trim();
    return s === "MOTORPOOL INVENTORY" || s === "FUEL RESERVE";
  }
  /**
   * A Receive items (IN) row. Does not allocate a number.
   */
  function normalizeReceipt(row) {
    row = row || {};
    var date = String(row.date || "").trim();
    var item = String(row.item || "").trim();
    var cat = String(row.cat || "").trim();
    var unit = String(row.unit || "").trim();
    var supplier = String(row.supplier || "").trim();
    var receivedBy = String(row.receivedBy || "").trim();
    var qty = num(row.qty);
    var price = num(row.price);
    var reference = String(row.reference || row.vrf || "").trim();
    var notes = String(row.notes || "").trim();
    var docLink = String(row.docLink || row.link || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: "Enter the date." };
    if (!cat) return { ok: false, error: "Pick a category." };
    if (!item) return { ok: false, error: "Name the item." };
    if (!unit) return { ok: false, error: "Enter the unit." };
    if (!(qty > 0)) return { ok: false, error: "Enter the quantity received." };
    if (!(price > 0)) return { ok: false, error: "Enter the unit cost." };
    if (!supplier) return { ok: false, error: "Name the supplier." };
    if (reservedSupplier(supplier)) return { ok: false, error: "A receipt comes from a supplier. MOTORPOOL INVENTORY and FUEL RESERVE are not suppliers." };
    if (!receivedBy) return { ok: false, error: "Who received it?" };
    if (docLink && !/^https?:\/\//i.test(docLink)) return { ok: false, error: "The photo or document link must start with http:// or https://." };
    var total = Math.round(qty * price * 100) / 100;
    var id = String(row.id || "").trim();
    return {
      ok: true,
      row: {
        id: id,
        date: date,
        cat: cat,
        item: item,
        unit: unit,
        qty: qty,
        price: price,
        total: total,
        supplier: supplier,
        reference: reference,
        receivedBy: receivedBy,
        notes: notes,
        docLink: docLink,
        rsNo: canonicalSlipNo("RS", row.rsNo),
        status: isVoidStatus(row.status) || row.voided ? "Void" : "Received",
        voided: !!(row.voided || isVoidStatus(row.status)),
        source: "receipt"
      }
    };
  }
  function voidReceipt(row, at) {
    var next = Object.assign({}, row || {});
    next.voided = true;
    next.status = "Void";
    next.voidedAt = at || next.voidedAt || "";
    if (next.rsNo) next.rsNo = canonicalSlipNo("RS", next.rsNo) || next.rsNo;
    return next;
  }

  return {
    MISSING: MISSING,
    SERIES: {
      IWS: Object.assign({}, SERIES.IWS),
      RS: Object.assign({}, SERIES.RS),
      FRS: Object.assign({}, SERIES.FRS)
    },
    formatSlipNo: formatSlipNo,
    parseSlipSeq: parseSlipSeq,
    canonicalSlipNo: canonicalSlipNo,
    isVoidStatus: isVoidStatus,
    pendingStatus: pendingStatus,
    approvalTransition: approvalTransition,
    qualifies: qualifies,
    readNo: readNo,
    applyNo: applyNo,
    planSeries: planSeries,
    planAll: planAll,
    slipInfo: slipInfo,
    movementInfos: movementInfos,
    movementLogCsv: movementLogCsv,
    stockCsv: stockCsv,
    counterSeq: counterSeq,
    isInventoryIssueRecord: isInventoryIssueRecord,
    planIwsBackfill: planIwsBackfill,
    normalizeReceipt: normalizeReceipt,
    voidReceipt: voidReceipt,
    reservedSupplier: reservedSupplier
  };
});
