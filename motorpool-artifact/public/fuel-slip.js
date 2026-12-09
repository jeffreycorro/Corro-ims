"use strict";

/**
 * Fuel Purchase Slip (FPS-####), 2026-12-09.
 *
 * Jeffrey, 9 Dec 2026: "yes can we drop the QBO P.O ? and make the P.O in the portal of motorpool after i approve ?",
 * "the P.O will be like a purchase slip". Carmel had found that what Motorpool approved never matched what reached
 * Finance (the POF came out at the PSRF's qty and a QuickBooks price).
 *
 * So a site VRF paid "by P.O." (fuel on the station's account) no longer makes a P.O. form or a QuickBooks P.O.:
 *  - Approve in Office → Approvals makes one slip here, numbered in its own series FPS-0001 …, frozen from the
 *    approved request: station, vehicle + plate, driver, fuel, approved liters, price per liter, ceiling, project,
 *    approved by. Motorpool prints it or shows it on a phone at the station.
 *  - The site's PSRF lines are closed in the web app as "FUEL SLIP FPS-…" (mp_slip), so no desk and no P.O. queue
 *    offers them.
 *  - After liquidation (receipt photo + actual liters, price, amount) Finance books ONE QuickBooks Bill from the receipt
 *    in the company portal. Within the slip (liters ≤ approved and amount ≤ ceiling + 5%) no new approval is needed;
 *    over it, Jeffrey taps once first.
 *
 * Pure helpers (build, limit, print HTML) shared by the page, netlify/functions/fuel-slip.js and the tests.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.FuelSlip = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var PREFIX = "FPS-";
  var ALLOWANCE = 0.05;   // amount may run 5% over the ceiling before it comes back to Jeffrey
  var FORM_KEY = "FPS";

  function num(v) {
    var n = typeof v === "number" ? v : parseFloat(String(v == null ? "" : v).replace(/[₱,\s]/g, ""));
    return isFinite(n) ? n : 0;
  }
  function r2(n) { return Math.round(num(n) * 100) / 100; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function peso(n) {
    return "₱" + r2(n).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function liters(n) { return r2(n).toLocaleString("en-PH", { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + " L"; }

  function formatNo(seq) {
    var n = Math.floor(num(seq));
    return n > 0 ? PREFIX + String(n).padStart(4, "0") : "";
  }
  function seqOf(no) {
    var m = /^FPS-(\d+)$/i.exec(String(no || "").trim());
    return m ? Number(m[1]) : 0;
  }
  function isFuelCat(cat) { return /fuel|diesel|gasoline|unleaded/i.test(String(cat || "")); }
  function fuelKind(text) {
    var t = String(text || "").toLowerCase();
    if (/diesel/.test(t)) return "Diesel";
    if (/gasoline|unleaded|premium|\bgas\b/.test(t)) return "Gasoline";
    return "";
  }
  function lineLiters(l) {
    var lit = num(l && l.liters);
    if (lit > 0) return lit;
    return /^(l|lt|ltr|liters?|litres?)$/i.test(String(l && l.unit || "").trim()) ? num(l && l.qty) : 0;
  }

  /** A site VRF Motorpool sent "Paid by P.O." (site-vrf.js make()): the request carries site.route.payBy "P.O.". */
  function paidByPo(reserve) {
    var r = reserve || {};
    var pay = r.site && r.site.route && String(r.site.route.payBy || "").trim();
    return pay === "P.O." && (r.draftLines || []).some(function (l) { return l && isFuelCat(l.cat); });
  }

  /**
   * Any station fuel VRF (Jeffrey, 9 Dec 2026: "yes all station fuel VRFs with the check"): a site VRF sent "Paid by P.O.",
   * or Motorpool's own VRF whose fuel is bought at a station (work FUEL-STN), never a FUEL RESERVE draw. Whether it is
   * already paid another way (ORF, Petty Cash / GCash voucher) is checked by the server before a number is given.
   */
  function isStation(reserve) {
    var r = reserve || {};
    if (r.site && r.site.route) return paidByPo(r);
    var fuel = (r.draftLines || []).filter(function (l) { return l && isFuelCat(l.cat); });
    if (!fuel.length) return false;
    var stn = String(r.work || "").toUpperCase() === "FUEL-STN" || /station/i.test(String(r.job || "")) ||
      fuel.some(function (l) { return String(l.work || "").toUpperCase() === "FUEL-STN"; });
    var fromReserve = fuel.every(function (l) { return /^fuel reserve$/i.test(String(l.supplier || "").trim()); });
    return stn && !fromReserve;
  }

  function stationOf(reserve) {
    var r = reserve || {};
    var s = r.site && r.site.route && String(r.site.route.supplier || "").trim();
    if (s) return s;
    var line = (r.draftLines || []).filter(function (l) {
      var sup = String(l && l.supplier || "").trim();
      return l && isFuelCat(l.cat) && sup && !/^fuel reserve$/i.test(sup);
    })[0];
    return line ? String(line.supplier).trim() : "";
  }

  /**
   * The slip as frozen at approval, from the approved request (reserve) and the fleet list.
   * priceHint: price per liter to use when the request's fuel lines carry none (the web app's QuickBooks station price).
   */
  function buildSlip(reserve, vehicles, opts) {
    var r = reserve || {};
    opts = opts || {};
    var fuel = (r.draftLines || []).filter(function (l) { return l && isFuelCat(l.cat); });
    var lit = r2(fuel.reduce(function (n, l) { return n + lineLiters(l); }, 0));
    var spent = r2(fuel.reduce(function (n, l) { return n + num(l.price) * (lineLiters(l) || num(l.qty)); }, 0));
    var price = lit > 0 && spent > 0 ? r2(spent / lit) : 0;
    var priceFrom = price > 0 ? "request" : "";
    if (!(price > 0) && num(opts.priceHint) > 0) { price = r2(opts.priceHint); priceFrom = String(opts.priceFrom || "QuickBooks station price"); }
    var ceiling = r2(num(r.approvedBudget) > 0 ? r.approvedBudget : (spent > 0 ? spent : r.budget));
    /* the approved liters are the request's, unless the approved budget buys fewer at that price */
    var apprLit = lit;
    if (price > 0 && ceiling > 0 && ceiling < r2(lit * price) - 0.005) apprLit = Math.floor(ceiling / price * 100) / 100;
    var veh = null;
    (vehicles || []).forEach(function (v) { if (!veh && v && String(v.code || "") === String(r.veh || "")) veh = v; });
    var kinds = {};
    fuel.forEach(function (l) { var k = fuelKind(l.cat + " " + (l.item || "")); if (k) kinds[k] = 1; });
    return {
      no: String(opts.no || ""),
      vrf: String(r.vrfNo || ""),
      reserve: String(r.no || ""),
      date: String(opts.date || r.approvedAt || "").slice(0, 10),
      station: stationOf(r),
      veh: String(r.veh || ""),
      vehicle: veh ? String(veh.desc || veh.name || "") : "",
      plate: veh ? String(veh.plate || "") : "",
      driver: String(r.driver || ""),
      fuel: Object.keys(kinds).join(" / ") || "Fuel",
      liters: apprLit,
      requestedLiters: lit,
      price: price,
      priceFrom: priceFrom,
      ceiling: ceiling,
      project: String(r.project || ""),
      psrf: r.site ? String(r.site.psrf || "") : "",
      approvedBy: String(r.approvedBy || ""),
      approvedAt: String(r.approvedAt || ""),
      purpose: String(r.draftPurpose || r.scope || "").slice(0, 240),
      lines: fuel.map(function (l) {
        return { item: String(l.item || l.cat || ""), liters: lineLiters(l), price: num(l.price), cat: String(l.cat || "") };
      })
    };
  }

  /** What the slip still lacks before it can be printed (empty = ready). */
  function missing(slip) {
    var s = slip || {}, out = [];
    if (!s.station) out.push("the station");
    if (!(num(s.liters) > 0)) out.push("approved liters");
    if (!(num(s.ceiling) > 0)) out.push("the ceiling amount");
    return out;
  }

  /**
   * The liquidation against the slip: within means Finance books the Bill without asking again.
   * liq = { liters, amount }. Liters may not pass the approved liters; the amount may run 5% over the ceiling.
   */
  function limit(slip, liq) {
    var s = slip || {}, q = liq || {};
    var cap = r2(num(s.ceiling) * (1 + ALLOWANCE));
    var litOk = !(num(s.liters) > 0) || num(q.liters) <= num(s.liters) + 0.005;
    var amtOk = num(q.amount) <= cap + 0.005;
    var why = [];
    if (!litOk) why.push(liters(q.liters) + " is above the approved " + liters(s.liters));
    if (!amtOk) why.push(peso(q.amount) + " is above the ceiling " + peso(s.ceiling) + " + 5% (" + peso(cap) + ")");
    return { within: litOk && amtOk, litersOk: litOk, amountOk: amtOk, cap: cap, why: why.join("; ") };
  }

  function brand() {
    var lib = typeof globalThis !== "undefined" ? globalThis.PrintBrand : null;
    if (!lib && typeof require === "function") {
      try { lib = require("./print-brand.js"); } catch (e) { lib = null; }
    }
    return lib;
  }

  var CSS = [
    "@page{size:A5 portrait;margin:10mm}",
    "body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:0}",
    ".vrfdoc{max-width:148mm;margin:0 auto}",
    ".fps-top{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}",
    ".fps-title{font-size:18px;font-weight:800;letter-spacing:.04em;margin:10px 0 2px}",
    ".fps-no{font-size:16px;font-weight:800}",
    ".fps-sub{font-size:10px;color:#444}",
    "table.fps{width:100%;border-collapse:collapse;margin-top:8px}",
    "table.fps td{border:1px solid #111;padding:5px 7px;font-size:12px;vertical-align:top}",
    "table.fps td.k{width:38%;font-size:9px;text-transform:uppercase;letter-spacing:.06em;color:#444;background:#f4f4f4}",
    "table.fps td.big{font-size:15px;font-weight:800}",
    ".fps-note{font-size:10px;margin-top:8px;line-height:1.35}",
    ".fps-sign{display:flex;gap:14px;margin-top:22px;align-items:flex-end}",
    ".fps-sign .col{flex:1;text-align:center}",
    ".fps-sign .ink{height:58px;display:flex;align-items:flex-end;justify-content:center}",
    ".fps-sign .ink img{max-height:56px;max-width:170px;object-fit:contain}",
    ".fps-sign .nm{font-size:11px;font-weight:700;border-bottom:1px solid #111;padding-bottom:2px;min-height:15px}",
    ".fps-sign .rl{font-size:9px;padding-top:3px}"
  ].join("\n");

  /** One page for the station: what may be filled, and up to how much. */
  /* Jeffrey's specimen (the one the VRF print uses) — only on a slip he approved in the portal: the slip is made from that
     in-app approval (Jeffrey, 9 Dec 2026: "put driver name and my signature on the fuel slip … since i approved the VRF already").
     Other approvers print their name only, no specimen. */
  var JEFFREY_SIG = "/signatures/jeffrey-slip.png";   /* jeffrey.png cropped to the ink (2728×280 → 496×218), so it fills the line */
  function approverSig(name) { return /jeffrey/i.test(String(name || "")) ? JEFFREY_SIG : ""; }
  /* the approval may carry a short name ("Jeffrey"): the slip prints the full one */
  function approverName(name) { return /jeffrey/i.test(String(name || "")) ? "Jeffrey James M. Corro" : String(name || ""); }
  function signBlock(s) {
    var sig = approverSig(s.approvedBy);
    function col(ink, name, role) {
      return "<div class=\"col\"><div class=\"ink\">" + ink + "</div><div class=\"nm\">" + esc(name || "") + "</div><div class=\"rl\">" + esc(role) + "</div></div>";
    }
    return "<div class=\"fps-sign\">" +
      col("", s.driver, "Driver — received the fuel") +
      col("", "", "Station attendant") +
      col(sig ? "<img src=\"" + sig + "\" alt=\"signature\">" : "", approverName(s.approvedBy), "Approved by") +
      "</div>";
  }

  function printHtml(slip) {
    var s = slip || {}, b = brand();
    var rows = [
      ["Slip No.", s.no, "big"],
      ["VRF No.", s.vrf + (s.psrf ? " (site PSRF " + s.psrf + ")" : "")],
      ["Station", s.station, "big"],
      ["Vehicle / plate", [s.veh, s.vehicle, s.plate ? "Plate " + s.plate : ""].filter(Boolean).join(" · ")],
      ["Driver", s.driver || "—"],
      ["Fuel", s.fuel],
      ["Approved liters", "Up to " + liters(s.liters), "big"],
      ["Price per liter", num(s.price) > 0 ? peso(s.price) + (s.priceFrom && s.priceFrom !== "request" ? " (" + s.priceFrom + ")" : "") : "at the pump"],
      ["Ceiling amount", "Up to " + peso(s.ceiling), "big"],
      ["Project charged", s.project],
      ["Approved by", approverName(s.approvedBy) + (s.approvedAt ? " · " + String(s.approvedAt).slice(0, 16).replace("T", " ") : "")]
    ];
    var body =
      "<div class=\"vrfdoc\"><div class=\"fps-top\">" + (b ? b.brandHtml() : "<b>" + esc("CORRO CONST. DEVELOPMENT AND TRADE CORPORATION") + "</b>") +
      "<div class=\"vright\">" + (b ? b.badgeHtml() : "") + "</div></div>" +
      "<div class=\"fps-title\">FUEL PURCHASE SLIP</div>" +
      "<div class=\"fps-sub\">Charge to Corro Const. Development and Trade Corp. account · dated " + esc(s.date || "") + "</div>" +
      "<table class=\"fps\">" + rows.map(function (x) {
        return "<tr><td class=\"k\">" + esc(x[0]) + "</td><td class=\"" + (x[2] || "") + "\">" + esc(x[1] == null ? "" : x[1]) + "</td></tr>";
      }).join("") + "</table>" +
      "<div class=\"fps-note\"><b>To the station:</b> fill only the vehicle named above, no more than the approved liters and the ceiling amount. " +
      "Write this slip number on your sales invoice. This slip is not cash and cannot be used twice.</div>" +
      signBlock(s) +
      (b ? b.controlHtml(FORM_KEY) : "") + "</div>";
    return "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
      "<title>" + esc(s.no || "Fuel Purchase Slip") + "</title><style>" + (b ? b.CSS : "") + "\n" + CSS + "</style></head><body>" + body + "</body></html>";
  }

  return {
    PREFIX: PREFIX,
    ALLOWANCE: ALLOWANCE,
    FORM_KEY: FORM_KEY,
    formatNo: formatNo,
    seqOf: seqOf,
    isFuelCat: isFuelCat,
    fuelKind: fuelKind,
    paidByPo: paidByPo,
    isStation: isStation,
    stationOf: stationOf,
    buildSlip: buildSlip,
    missing: missing,
    limit: limit,
    printHtml: printHtml,
    approverSig: approverSig,
    peso: peso
  };
});
