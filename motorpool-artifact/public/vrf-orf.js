"use strict";

/**
 * ORF out of an approved VRF, 2026-12-09.
 *
 * Jeffrey, 9 Dec 2026: "can Motorpool also make an ORF in the portal ? for items that need cash or a check payment ? for
 * labor parts and also fuel that is paid in cash" — "so 3 outs - WS , Fuel slip or ORF - with either Cash or Check ?" —
 * "then if cash office will choose if Gcash , DV or petty cash ?"
 *
 * An approved VRF leaves motorpool one of three ways:
 *   WS   fuel from our reserve drums — the Withdrawal Slip (withdrawal-slip.js, ws-number.js)
 *   FPS  station fuel on the company account — the Fuel Purchase Slip (fuel-slip.js)
 *   ORF  everything paid in money: labor, parts, fuel bought in cash — an ORF in the Corro Materials web app, paid by
 *        Cash or Check. On Cash the office picks Petty Cash, GCash or Disbursement (DV) when it approves the ORF;
 *        Motorpool does not pick. Never a P.O. form or a QuickBooks P.O.
 * Liquidation stays here: the cash desk's voucher carries this VRF no., and its receipts come to Receipts & proof.
 *
 * Pure helpers shared by the page, netlify/functions/vrf-orf.js and the tests.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.VrfOrf = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var PAY = ["Cash", "Check"];
  /* the site "Paid by" choices that file an ORF at approval (site-vrf.js) */
  var SITE_ROUTES = [
    ["ORF — Cash", "ORF — Cash (the office picks Petty Cash, GCash or DV)"],
    ["ORF — Check", "ORF — Check"]
  ];

  function num(v) {
    var n = typeof v === "number" ? v : parseFloat(String(v == null ? "" : v).replace(/[₱,\s]/g, ""));
    return isFinite(n) ? n : 0;
  }
  function r2(n) { return Math.round(num(n) * 100) / 100; }
  function peso(n) {
    return "₱" + r2(n).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function isFuelCat(cat) { return /fuel|diesel|gasoline|unleaded/i.test(String(cat || "")); }

  /** "Cash" | "Check" from what a screen sent, or "". */
  function normPay(v) {
    var s = String(v || "").trim();
    if (/check|cheque|bank/i.test(s)) return "Check";
    if (/cash/i.test(s)) return "Cash";
    return "";
  }
  /** A site VRF Motorpool sent "Paid by ORF — Cash / Check": the ORF is filed at approval. */
  function sitePay(reserve) {
    var r = reserve || {};
    var p = r.site && r.site.route && String(r.site.route.payBy || "").trim();
    return /^ORF/i.test(p || "") ? normPay(p) : "";
  }

  /* lines that leave by another out: the reserve drums (WS) or our stock, and station fuel on a Fuel Purchase Slip */
  function wsLine(l) {
    var sup = String(l && l.supplier || "").trim().toUpperCase(), w = String(l && l.work || "").trim().toUpperCase();
    /* "Office Stocks", "Motorpool stock": taken from what we already have — nothing to pay */
    return sup === "FUEL RESERVE" || w === "FUEL-RES" || w === "STOCK" || /\bSTOCKS?\b/.test(sup);
  }
  function fpsReserve(reserve) {
    var r = reserve || {};
    var pay = r.site && r.site.route && String(r.site.route.payBy || "").trim();
    return pay === "P.O.";
  }

  function lineLiters(l) {
    var lit = num(l && l.liters);
    if (lit > 0) return lit;
    return /^(l|lt|ltr|liters?|litres?)$/i.test(String(l && l.unit || "").trim()) ? num(l && l.qty) : 0;
  }
  function lineAmount(l) {
    var t = num(l && l.total);
    if (t > 0) return r2(t);
    var q = lineLiters(l) || num(l && l.qty);
    return r2((q > 0 ? q : 1) * num(l && l.price));
  }

  /** The VRF's lines the ORF pays: not WS / stock, not station fuel on a slip, not marked not bought. */
  function orfLines(reserve) {
    var r = reserve || {}, fps = fpsReserve(r);
    return (r.draftLines || []).filter(function (l) {
      if (!l || l.notBought) return false;
      if (wsLine(l)) return false;
      if (fps && isFuelCat(l.cat)) return false;
      return String(l.item || l.cat || "").trim() !== "";
    }).map(function (l) {
      var lit = isFuelCat(l.cat) ? lineLiters(l) : 0;
      return {
        item: String(l.item || l.cat || "").trim(), cat: String(l.cat || ""), supplier: String(l.supplier || "").trim(),
        qty: lit > 0 ? 0 : num(l.qty), liters: lit, unit: lit > 0 ? "liters" : String(l.unit || "").trim(),
        price: num(l.price), amount: lineAmount(l), vehicle: String(r.veh || "")
      };
    });
  }
  function total(lines) { return r2((lines || []).reduce(function (n, l) { return n + num(l.amount); }, 0)); }

  /** Who is paid: the one shop / supplier named on the lines, else blank (the office writes it if it picks a DV). */
  function payToOf(lines) {
    var seen = {};
    (lines || []).forEach(function (l) { var s = String(l.supplier || "").trim(); if (s && !/^fuel reserve$/i.test(s)) seen[s.toLowerCase()] = s; });
    var k = Object.keys(seen);
    return k.length === 1 ? seen[k[0]] : "";
  }

  /**
   * Whether an ORF can be filed for this reserve now: { ok, why, lines, total, cap }.
   * Approved (or liquidated), lines left to pay in money, priced, within the approved budget.
   */
  function check(reserve) {
    var r = reserve || {};
    var lines = orfLines(r), sum = total(lines), cap = r2(num(r.approvedBudget) > 0 ? r.approvedBudget : r.budget);
    var out = { ok: false, why: "", lines: lines, total: sum, cap: cap };
    if (String(r.status || "") !== "Approved" && !r.liquidatedAt) { out.why = "Not approved yet — the ORF comes after Jeffrey or Carmel approves the VRF."; return out; }
    if (!lines.length) { out.why = "Nothing on this VRF is paid in money — it leaves by the withdrawal slip or the fuel purchase slip."; return out; }
    var noPrice = lines.filter(function (l) { return !(num(l.amount) > 0); });
    if (noPrice.length) { out.why = "Put the price on: " + noPrice.map(function (l) { return l.item; }).join(", ") + "."; return out; }
    if (cap > 0 && sum > cap + 0.005) { out.why = "The lines add up to " + peso(sum) + ", above the approved " + peso(cap) + "."; return out; }
    out.ok = true;
    return out;
  }

  /** What the web app's mp_orf takes, from the approved reserve. */
  function payload(reserve, pay, payTo) {
    var r = reserve || {}, c = check(r);
    return {
      vrf: String(r.vrfNo || ""), payBy: normPay(pay), project: String(r.project || ""),
      payTo: String(payTo == null ? payToOf(c.lines) : payTo).trim().slice(0, 160),
      purpose: String(r.draftPurpose || r.scope || "").slice(0, 160),
      approvedBy: String(r.approvedBy || ""), approvedAt: String(r.approvedAt || ""), budget: c.cap,
      lines: c.lines.map(function (l) { return { item: l.item, cat: l.cat, qty: l.qty, liters: l.liters, unit: l.unit, price: l.price, amount: l.amount, vehicle: l.vehicle }; }),
      rows: r.site && Array.isArray(r.site.rows) ? r.site.rows.map(Number).filter(function (n) { return n > 1; }) : [],
      qtys: r.site && Array.isArray(r.site.qtys) ? r.site.qtys : []
    };
  }

  /** A rejected / cancelled ORF no longer pays the VRF: a new one may be filed. */
  function dead(status) { return /^(rejected|cancelled|canceled|void)/i.test(String(status || "").trim()); }

  return {
    PAY: PAY, SITE_ROUTES: SITE_ROUTES, normPay: normPay, sitePay: sitePay, wsLine: wsLine,
    orfLines: orfLines, total: total, payToOf: payToOf, check: check, payload: payload, dead: dead, peso: peso
  };
});
