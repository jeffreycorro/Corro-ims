"use strict";

/**
 * Printable inventory withdrawal slip (IWS) and receiving slips (RS, FRS).
 *
 * The sheet uses the same type, rules, and CorConDev header as the fuel
 * reserve withdrawal slip. The number sits large at the top right.
 *
 * An inventory withdrawal prints only after the VRF is approved. A cancel
 * or Not bought prints a VOID copy and keeps the number. A receiving slip
 * prints once the IN is saved. A voided receipt prints VOID and is not deleted.
 * This file does not change FuelAudit.mayPrint, the variance gate, or the
 * 50% gate.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.MovementSlip = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  /* Logo, ISO badge and control footer, shared with the VRF (print-brand.js). */
  function brand() {
    var lib = typeof globalThis !== "undefined" ? globalThis.PrintBrand : null;
    if (!lib && typeof require === "function") {
      try { lib = require("./print-brand.js"); } catch (e) { lib = null; }
    }
    return lib;
  }
  var COMPANY = "CORRO CONST. DEVELOPMENT AND TRADE CORPORATION";
  var ADDRESS = (brand() && brand().ADDRESS_LINE) ||
    "15 First Street, La Guardia, Lahug, Cebu City, Cebu 6000 \u00b7 (032) 324 1790 \u00b7 0917 323 4915 \u00b7 admin@corcondev.com";
  var BLOCKED = {
    IWS: "Not approved — inventory withdrawal slip cannot print. The slip is available only after this VRF is approved.",
    RS: "Not approved — receiving slip cannot print. The slip is available only after this receipt is approved.",
    FRS: "Not approved — fuel receiving slip cannot print. The slip is available only after this drum delivery is approved."
  };
  var NOT_KIND = {
    IWS: "This VRF is not an inventory withdrawal.",
    RS: "This record is not a receiving slip.",
    FRS: "This VRF is not a fuel drum delivery."
  };

  function withdrawalCss() {
    var lib = typeof globalThis !== "undefined" ? globalThis.WithdrawalSlip : null;
    if (!lib && typeof require === "function") {
      try { lib = require("./withdrawal-slip.js"); } catch (e) { lib = null; }
    }
    return (lib && lib.CSS) || "";
  }
  function slips() {
    var lib = typeof globalThis !== "undefined" ? globalThis.SlipNumber : null;
    if (!lib && typeof require === "function") {
      try { lib = require("./slip-number.js"); } catch (e) { lib = null; }
    }
    return lib;
  }
  function stock() {
    var lib = typeof globalThis !== "undefined" ? globalThis.StockFifo : null;
    if (!lib && typeof require === "function") {
      try { lib = require("./stock-fifo.js"); } catch (e) { lib = null; }
    }
    return lib;
  }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function upper(v) {
    return String(v == null ? "" : v).trim().toUpperCase();
  }
  function num(v) {
    if (v == null || String(v).trim() === "") return null;
    var n = parseFloat(String(v).replace(/[,₱\s]/g, ""));
    return isFinite(n) ? n : null;
  }
  function grouped(n, digits) {
    var v = num(n);
    if (v == null) return "—";
    var body = digits != null ? v.toFixed(digits) : String(Math.round(v));
    var parts = body.split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return parts.join(".");
  }
  function peso(n) {
    var v = num(n);
    if (v == null) return "—";
    var sign = v < 0 ? "-" : "";
    return "₱" + sign + grouped(Math.abs(v), 2);
  }
  function normStatus(s) {
    return String(s || "").trim().toLowerCase();
  }
  function voidStatus(st) {
    var lib = slips();
    if (lib && lib.isVoidStatus) return lib.isVoidStatus(st);
    st = normStatus(st);
    return st === "cancelled" || st === "canceled" || st === "not bought" || st === "void" || st === "voided";
  }
  function approvedStatus(st) {
    st = normStatus(st);
    if (st === "approved" || st === "open" || st === "closed" || st === "flagged" ||
      st === "legacy" || st === "posted" || st === "liquidated" || st === "received") return true;
    if (st.indexOf("variance") >= 0) return true;
    if (st.indexOf("liquidat") >= 0) return true;
    return false;
  }
  function pendingStatus(st) {
    var lib = slips();
    if (lib && lib.pendingStatus) return lib.pendingStatus(st);
    st = normStatus(st);
    return !st || st === "requested" || st === "draft" || st === "pending" ||
      st === "for approval" || st === "sent for approval";
  }
  function kindSeries(kind) {
    var k = upper(kind);
    if (k === "IWS" || k === "INVENTORY") return "IWS";
    if (k === "FRS" || k === "FUEL") return "FRS";
    return "RS";
  }
  function linesOf(entry) {
    if (!entry) return [];
    if (Array.isArray(entry.lines) && entry.lines.length) return entry.lines;
    if (Array.isArray(entry.rows) && entry.rows.length) return entry.rows;
    if (Array.isArray(entry.draftLines) && entry.draftLines.length) return entry.draftLines;
    if (entry.item || entry.cat) return [entry];
    return [];
  }
  function qualifies(series, entry) {
    var lib = slips();
    if (entry && entry.source === "receipt" && series === "RS") return true;
    if (!lib || !lib.qualifies) return false;
    return lib.qualifies(series, entry, linesOf(entry));
  }
  function mayPrint(kind, entry) {
    var series = kindSeries(kind);
    entry = entry || {};
    if (entry.source === "receipt" && series === "RS") {
      if (voidStatus(entry.status) || entry.voided) return { ok: true, voided: true, message: "" };
      if (entry.rsNo || normStatus(entry.status) === "received") return { ok: true, voided: false, message: "" };
      return { ok: false, voided: false, message: "Save the receipt before printing the receiving slip." };
    }
    if (!qualifies(series, entry)) return { ok: false, voided: false, message: NOT_KIND[series] };
    var st = entry.status || entry.reserveStatus || "";
    if (voidStatus(st) || voidStatus(entry.reserveStatus)) return { ok: true, voided: true, message: "" };
    var vrf = String(entry.vrf || entry.vrfNo || entry.reference || "").trim();
    if (series !== "RS" && (!vrf || /not yet posted/i.test(vrf) || entry.unnumbered)) {
      return { ok: false, voided: false, message: BLOCKED[series] };
    }
    if (normStatus(st) === "rejected" || normStatus(st) === "disapproved" || normStatus(st) === "duplicate" || normStatus(st) === "archived") {
      return { ok: false, voided: false, message: BLOCKED[series] };
    }
    if (approvedStatus(st)) return { ok: true, voided: false, message: "" };
    if (pendingStatus(st)) return { ok: false, voided: false, message: BLOCKED[series] };
    if (series === "RS" && (entry.rsNo || entry.source === "receipt")) return { ok: true, voided: false, message: "" };
    return { ok: false, voided: false, message: BLOCKED[series] };
  }
  function canonicalApprover(name) {
    var raw = String(name == null ? "" : name).trim();
    if (!raw) return "";
    var lib = typeof globalThis !== "undefined" ? globalThis.WithdrawalSlip : null;
    if (!lib && typeof require === "function") {
      try { lib = require("./withdrawal-slip.js"); } catch (e) { lib = null; }
    }
    if (lib && lib.canonicalApprover) return lib.canonicalApprover(raw);
    return raw;
  }
  function safeSrc(src) {
    var s = String(src || "").trim();
    if (/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(s)) return s.replace(/\s+/g, "");
    if (/^https?:\/\//i.test(s)) return s;
    if (/^\/signatures\/[a-z0-9._-]+$/i.test(s)) return s;
    return "";
  }
  function lineAmount(line) {
    var q = num(line && line.qty);
    var p = num(line && line.price);
    if (q != null && p != null) return Math.round(q * p * 100) / 100;
    var t = num(line && line.total);
    return t != null ? t : 0;
  }
  function roleOk(series, line, entry) {
    var api = stock();
    if (!api || !api.lineRole) return true;
    var header = { work: (line && line.work) || (entry && entry.work), veh: (line && line.veh) || (entry && entry.veh), supplier: (line && line.supplier) || (entry && entry.supplier), cat: line && line.cat };
    var want = series === "IWS" ? "store-out" : series === "FRS" ? "drum-in" : "store-in";
    return api.lineRole(line, header) === want || api.lineRole(Object.assign({}, header, line || {}), header) === want;
  }
  function slipLines(series, entry) {
    var raw = linesOf(entry).filter(function (line) { return line && (line.item || line.cat || series === "FRS"); });
    var picked = raw.filter(function (line) { return roleOk(series, line, entry); });
    if (!picked.length) picked = raw;
    return picked.map(function (line) {
      var qty = num(line.qty);
      var price = num(line.price);
      if (price == null) price = num(line.pricePerL);
      var amount = lineAmount(line);
      var item = String(line.item || line.cat || "").trim();
      if (series === "FRS" && !item) item = "Diesel into the reserve";
      return {
        item: item || "—",
        cat: String(line.cat || "").trim(),
        qty: qty,
        qtyText: qty != null ? grouped(qty, 2) : "—",
        unit: String(line.unit || (series === "FRS" ? "liters" : "")).trim() || "—",
        price: price,
        priceText: price != null && price > 0 ? peso(price) : "—",
        amount: amount,
        amountText: amount ? peso(amount) : "—"
      };
    });
  }
  function titles(series) {
    if (series === "IWS") {
      return {
        title: "Inventory<br>withdrawal slip",
        numberLabel: "Inventory Withdrawal Slip No.",
        docTitle: "Inventory withdrawal slip",
        foot: "Inventory withdrawal"
      };
    }
    if (series === "FRS") {
      return {
        title: "Fuel receiving<br>slip",
        numberLabel: "Fuel Receiving Slip No.",
        docTitle: "Fuel receiving slip",
        foot: "Fuel receiving"
      };
    }
    return {
      title: "Receiving<br>slip",
      numberLabel: "Receiving Slip No.",
      docTitle: "Receiving slip",
      foot: "Receiving"
    };
  }
  function slipNoOf(series, entry) {
    var lib = slips();
    var field = series === "IWS" ? "iwsNo" : series === "FRS" ? "frsNo" : "rsNo";
    if (lib && lib.canonicalSlipNo) {
      var direct = lib.canonicalSlipNo(series, entry && entry[field]);
      if (direct) return direct;
      var read = lib.readNo(series, entry);
      if (read) return read;
    }
    var raw = String(entry && entry[field] || "").trim();
    return raw;
  }
  function slipModel(kind, entry) {
    var series = kindSeries(kind);
    entry = entry || {};
    var copy = titles(series);
    var lines = slipLines(series, entry);
    var amount = 0;
    lines.forEach(function (line) { amount += line.amount || 0; });
    amount = Math.round(amount * 100) / 100;
    var who = canonicalApprover(entry.approvedBy || entry.approvedName || "");
    var no = slipNoOf(series, entry);
    var voided = voidStatus(entry.status) || voidStatus(entry.reserveStatus) || !!entry.voided;
    var ref = String(entry.reference || entry.vrf || entry.vrfNo || "").trim();
    return {
      series: series,
      title: copy.title,
      numberLabel: copy.numberLabel,
      docTitle: copy.docTitle,
      foot: copy.foot,
      slipNo: no,
      slipText: no || "No slip no.",
      voided: voided,
      date: String(entry.date || "").trim() || "—",
      reference: ref || "—",
      supplier: String(entry.supplier || "").trim() || "—",
      receivedBy: String(entry.receivedBy || entry.requestedBy || entry.driver || "").trim(),
      issuedTo: String(entry.veh || entry.unit || entry.issuedTo || "").trim(),
      project: String(entry.project || "").trim() || "—",
      notes: String(entry.notes || "").trim(),
      docLink: String(entry.docLink || "").trim(),
      approver: who,
      approvedSig: safeSrc(entry.approvedSig),
      issuedBy: series === "IWS" ? String(entry.issuedByName || "").trim() : "",
      issuedSig: series === "IWS" ? safeSrc(entry.issuedBySig) : "",
      lines: lines,
      amount: amount,
      amountText: amount ? peso(amount) : "—",
      company: COMPANY,
      address: ADDRESS,
      receiving: series !== "IWS"
    };
  }
  function field(label, value) {
    return "<div><div class=\"k\">" + esc(label) + "</div><div class=\"v\">" + esc(value || "—") + "</div></div>";
  }
  function sigSlot(cap, name, role, sig) {
    var img = sig ? "<img class=\"sig\" alt=\"" + esc(cap) + "\" src=\"" + esc(sig) + "\">" : "";
    return "<div><div class=\"cap\">" + esc(cap) + "</div><div class=\"line\">" + img + "</div>" +
      "<div class=\"nm\">" + esc(name || " ") + "</div><div class=\"rl\">" + esc(role) + "</div></div>";
  }
  function headLeft(model) {
    var b = brand();
    if (b && b.brandHtml) return b.brandHtml();
    return "<div><div class=\"vco\">" + esc(model.company || COMPANY) + "</div>" +
      "<div class=\"vaddr\">" + esc(model.address || ADDRESS) + "</div></div>";
  }
  function headBadge() {
    var b = brand();
    return b && b.badgeHtml ? b.badgeHtml() : "";
  }
  function headControl(key) {
    var b = brand();
    return b && b.controlHtml ? b.controlHtml(key) : "";
  }
  function slipInner(kind, entryOrModel) {
    var model = entryOrModel && entryOrModel.company && entryOrModel.series
      ? entryOrModel
      : slipModel(kind, entryOrModel || {});
    var rows = (model.lines || []).map(function (line) {
      return "<tr><td>" + esc(line.item) + (line.cat && line.cat !== line.item ? "<div style=\"color:#555;font-size:9px\">" + esc(line.cat) + "</div>" : "") + "</td>" +
        "<td class=\"n\">" + esc(line.qtyText) + "</td>" +
        "<td>" + esc(line.unit) + "</td>" +
        "<td class=\"n\">" + esc(line.priceText) + "</td>" +
        "<td class=\"n\">" + esc(line.amountText) + "</td></tr>";
    }).join("");
    if (!rows) {
      rows = "<tr><td colspan=\"5\">—</td></tr>";
    }
    var qtyHead = model.series === "FRS" ? "Litres" : "Qty";
    var priceHead = model.series === "FRS" ? "Price / litre" : "Unit cost";
    var sigs = model.receiving
      ? sigSlot("Received by", model.receivedBy, "Receives the goods", "") +
        sigSlot("Checked by", "", "Checks the count", "") +
        sigSlot("Approved by", model.approver, "Approver", model.approvedSig)
      : sigSlot("Issued by", model.issuedBy || "", "Issues the item", model.issuedSig || "") +
        sigSlot("Received by", model.receivedBy, "Receives the item", "") +
        sigSlot("Approved by", model.approver, "Approver", model.approvedSig);
    var notes = model.notes ? "<div class=\"vfoot\">" + esc(model.notes) + "</div>" : "";
    var link = model.docLink ? "<div class=\"vfoot\">Document: " + esc(model.docLink) + "</div>" : "";
    return "<div class=\"vrfdoc vslip\">" +
      (model.voided ? "<div class=\"vvoid\">VOID</div>" : "") +
      "<div class=\"vhead\">" + headLeft(model) +
      "<div class=\"vright\">" + headBadge() + "<div><div class=\"vtitle\">" + model.title + "</div>" +
      (model.voided ? "<div class=\"vvoidtag\">VOID</div>" : "") +
      "<div class=\"vno\"><small>" + esc(model.numberLabel) + "</small>" + esc(model.slipText) + "</div>" +
      "<div class=\"vvrf\">" + esc(model.reference && model.reference !== "—" ? model.reference : "") + "</div></div></div></div>" +
      "<div class=\"vmeta\">" +
      field("Date", model.date) +
      field(model.receiving ? "Supplier" : "Issued to", model.receiving ? model.supplier : (model.issuedTo || "—")) +
      field(model.receiving ? "Reference" : "Project", model.receiving ? model.reference : model.project) +
      field("Received by", model.receivedBy || "—") +
      (model.receiving ? field("Notes", model.notes || "—") : field("Supplier", model.supplier)) +
      field("Slip", model.slipText) +
      "</div>" +
      "<table><thead><tr><th>Item</th><th class=\"n\">" + esc(qtyHead) + "</th><th>Unit</th><th class=\"n\">" + esc(priceHead) + "</th><th class=\"n\">Amount</th></tr></thead><tbody>" +
      rows + "</tbody></table>" +
      "<div class=\"vtot\"><span>AMOUNT</span><span>" + esc(model.amountText) + "</span></div>" +
      "<div class=\"vsig\">" + sigs + "</div>" +
      notes + link +
      headControl(model.series) +
      "<div class=\"vfoot\">Printed from the Corcondev Motorpool portal. " + esc(model.foot) +
      " " + esc(model.slipText) + ". Laid out for A4.</div></div>";
  }
  function slipDocument(kind, entryOrModel) {
    var model = entryOrModel && entryOrModel.company && entryOrModel.series
      ? entryOrModel
      : slipModel(kind, entryOrModel || {});
    return "<!doctype html><html><head><meta charset=\"utf-8\">" +
      "<title>" + esc(model.docTitle) + " " + esc(model.slipText) + "</title>" +
      "<link rel=\"stylesheet\" href=\"https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600&family=Archivo+Narrow:wght@600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap\">" +
      "<style>" + withdrawalCss() + "</style></head><body>" + slipInner(kind, model) + "</body></html>";
  }

  return {
    COMPANY: COMPANY,
    ADDRESS: ADDRESS,
    BLOCKED: BLOCKED,
    NOT_KIND: NOT_KIND,
    css: withdrawalCss,
    kindSeries: kindSeries,
    qualifies: qualifies,
    mayPrint: mayPrint,
    slipModel: slipModel,
    slipInner: slipInner,
    slipDocument: slipDocument
  };
});
