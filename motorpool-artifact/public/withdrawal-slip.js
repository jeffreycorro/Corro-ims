"use strict";

/**
 * Printable fuel-reserve withdrawal slip.
 *
 * Shown beside Print and Preview for a FUEL-RES / fuel-reserve withdrawal.
 * The slip itself prints only after the VRF is approved. A pending or
 * unapproved VRF gets a message and no slip. This does not change
 * FuelAudit.mayPrint, the variance print gate, or the 50% gate.
 *
 * Approved by is the recorded approver: Jeffrey James M. Corro or Carmel.
 * Tank keeper / Issued by is the name and specimen the page passes in
 * (issuedByName, issuedBySig): Sophie V. Batas since 14 Dec 2026.
 * An e-signature is drawn only when one is already on the record, or when
 * the existing Approved By library applies to that person.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.WithdrawalSlip = api;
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
  var BLOCKED =
    "Not approved — withdrawal slip cannot print. The slip is available only after this fuel-reserve VRF is approved.";
  var NOT_RESERVE = "This VRF is not a fuel-reserve withdrawal.";
  var LITRE = { l: 1, lt: 1, ltr: 1, liter: 1, litre: 1, liters: 1, litres: 1 };
  var GAUGE = {
    E: "Empty",
    RES: "On reserve light",
    "1/8": "1/8",
    "1/4": "1/4",
    "3/8": "3/8",
    "1/2": "Half",
    "5/8": "5/8",
    "3/4": "3/4",
    "7/8": "7/8",
    F: "Full",
    NG: "Gauge not working"
  };
  var HOUR_METER = /^(BH|RR|TM|MBC|Equipment)/i;

  var CSS = [
    "@page{size:A4;margin:12mm}",
    "body{margin:0;background:#fff;color:#111;font:13px/1.45 'Archivo',system-ui,sans-serif}",
    ".vrfdoc{background:#fff;color:#111;padding:0;max-width:190mm;margin:0 auto;position:relative}",
    ".vhead{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:2px solid #111;padding-bottom:8px}",
    ".vco{font-family:'Archivo Narrow',system-ui,sans-serif;font-weight:700;font-size:16px;line-height:1.2}",
    ".vaddr{font-size:10px;color:#444;margin-top:2px}",
    ".vtitle{font-family:'Archivo Narrow',system-ui,sans-serif;font-weight:700;font-size:16px;letter-spacing:.08em;text-transform:uppercase;text-align:right;line-height:1.15}",
    ".vno{font-family:'IBM Plex Mono',monospace;font-size:28px;font-weight:700;text-align:right;margin-top:6px;letter-spacing:.02em}",
    ".vno small{display:block;font-family:'Archivo',sans-serif;font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:#333;font-weight:600}",
    ".vvrf{font-family:'IBM Plex Mono',monospace;font-size:12px;text-align:right;margin-top:2px;color:#333}",
    ".vvoid{position:absolute;left:0;right:0;top:28%;text-align:center;font-family:'Archivo Narrow',sans-serif;font-size:88px;font-weight:700;letter-spacing:.18em;color:rgba(160,0,0,.22);transform:rotate(-18deg);pointer-events:none;z-index:3}",
    ".vvoidtag{display:inline-block;margin-top:4px;border:2px solid #a00;color:#a00;font-family:'Archivo Narrow',sans-serif;font-weight:700;letter-spacing:.16em;font-size:14px;padding:1px 8px}",
    ".vmeta{display:grid;grid-template-columns:repeat(3,1fr);gap:6px 14px;margin:12px 0 10px}",
    ".vmeta .k{font-size:8.5px;letter-spacing:.11em;text-transform:uppercase;color:#666}",
    ".vmeta .v{font-size:11.5px;font-weight:600;border-bottom:1px solid #bbb;padding-bottom:2px;min-height:16px}",
    "table{width:100%;border-collapse:collapse;font-size:10px;margin-top:4px}",
    "th{background:#f0f0f0;border:1px solid #999;padding:4px 5px;font-family:'Archivo Narrow',sans-serif;font-size:8.5px;letter-spacing:.07em;text-transform:uppercase;color:#333;text-align:left;-webkit-print-color-adjust:exact;print-color-adjust:exact}",
    "td{border:1px solid #bbb;padding:4px 5px;vertical-align:top}",
    "td.n{text-align:right;font-family:'IBM Plex Mono',monospace;white-space:nowrap}",
    ".vtot{display:flex;justify-content:flex-end;gap:14px;align-items:baseline;margin-top:8px;font-family:'IBM Plex Mono',monospace;font-size:14px;font-weight:600}",
    ".vsig{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:16px}",
    ".vsig .line{border-bottom:1px solid #111;min-height:48px;display:flex;align-items:flex-end;justify-content:center;background:transparent}",
    ".vsig img.sig{display:block;height:44px;max-height:44px;max-width:160px;width:auto;object-fit:contain;object-position:center bottom;background:transparent;mix-blend-mode:multiply;-webkit-print-color-adjust:exact;print-color-adjust:exact}",
    ".vsig .nm{font-size:10.5px;font-weight:700;margin-top:3px}",
    ".vsig .rl{font-size:9px;color:#555}",
    ".vsig .cap{font-size:8.5px;letter-spacing:.1em;text-transform:uppercase;color:#666}",
    ".vph{margin-top:12px}",
    ".vph h4{font-family:'Archivo Narrow',sans-serif;font-size:12px;letter-spacing:.1em;text-transform:uppercase;border-bottom:1px solid #111;padding-bottom:3px;margin:0 0 8px}",
    ".vgrid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}",
    ".vgrid figure{margin:0;break-inside:avoid}",
    ".vgrid img{width:100%;max-height:70mm;object-fit:contain;border:1px solid #999;display:block;background:#fff}",
    ".vgrid figcaption{font-size:9px;color:#444;margin-top:3px}",
    ".vwait,.vmiss{border:1px dashed #999;padding:10px 8px;font-size:10px;color:#333;background:#f7f7f7}",
    ".vfoot{margin-top:10px;font-size:8.5px;color:#666;border-top:1px solid #ddd;padding-top:5px}",
    "@media screen{body{background:#eee;padding:14px}.vrfdoc{background:#fff;padding:12mm 12mm;box-shadow:0 2px 12px rgba(0,0,0,.2)}}",
    "@media print{.vrfdoc{box-shadow:none;padding:0;max-width:none}}"
  ].join("\n") + (brand() && brand().CSS ? "\n" + brand().CSS : "");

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
    st = normStatus(st);
    return st === "cancelled" || st === "canceled" || st === "not bought" || st === "void" || st === "voided";
  }
  function blockedStatus(st) {
    st = normStatus(st);
    return voidStatus(st) || st === "rejected" || st === "disapproved" || st === "duplicate" || st === "archived";
  }
  function approvedStatus(st) {
    st = normStatus(st);
    if (st === "approved" || st === "open" || st === "closed" || st === "flagged" ||
      st === "legacy" || st === "posted" || st === "liquidated") return true;
    if (st.indexOf("variance") >= 0) return true;
    if (st.indexOf("liquidat") >= 0) return true;
    return false;
  }
  function pendingStatus(st) {
    st = normStatus(st);
    return !st || st === "requested" || st === "draft" || st === "pending" ||
      st === "for approval" || st === "sent for approval";
  }
  function reserveSettled(entry) {
    var rs = String(entry && entry.reserveStatus || "").trim();
    if (rs === "Cancelled" || rs === "Canceled" || rs === "Rejected" || rs === "Requested") return false;
    return rs === "Approved" || rs === "Closed" || rs === "Flagged";
  }
  function lineIsReserveDraw(line, header) {
    if (!line) return false;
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
  function mayPrintSlip(entry) {
    if (!entry || !isReserveWithdrawal(entry)) return { ok: false, message: NOT_RESERVE };
    var vrf = String(entry.vrf || entry.vrfNo || "").trim();
    if (!vrf || /not yet posted/i.test(vrf) || entry.unnumbered) return { ok: false, message: BLOCKED };
    var st = normStatus(entry.status);
    /* A cancelled, Not bought, or voided reserve keeps its slip and may
       print a VOID copy. Rejected and never-approved drafts still cannot. */
    if (voidStatus(st)) return { ok: true, voided: true, message: "" };
    if (blockedStatus(st)) return { ok: false, message: BLOCKED };
    if (approvedStatus(st)) return { ok: true, message: "" };
    if (pendingStatus(st)) {
      if (reserveSettled(entry)) return { ok: true, message: "" };
      return { ok: false, message: BLOCKED };
    }
    if (reserveSettled(entry)) return { ok: true, message: "" };
    return { ok: false, message: BLOCKED };
  }
  function canonicalApprover(name) {
    var raw = String(name == null ? "" : name).trim();
    if (!raw) return "";
    var lib = typeof globalThis !== "undefined" ? globalThis.MotorpoolApprovers : null;
    if (lib && typeof lib.resolveApprover === "function") {
      var hit = lib.resolveApprover(raw);
      if (hit && hit.ok) return hit.name;
    }
    var key = raw.toLowerCase().replace(/\s+/g, " ");
    if (key === "jeffrey" || key === "jeffrey corro" || key === "jeffrey james corro" || key === "jeffrey james m. corro") {
      return "Jeffrey James M. Corro";
    }
    if (key === "carmel") return "Carmel";
    return raw;
  }
  function safeSrc(src) {
    var s = String(src || "").trim();
    if (/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(s)) return s.replace(/\s+/g, "");
    if (/^https?:\/\//i.test(s)) return s;
    if (/^\/signatures\/[a-z0-9._-]+$/i.test(s)) return s;
    return "";
  }
  function approverOf(entry) {
    var name = String(entry.approvedName || "").trim() || canonicalApprover(entry.approvedBy);
    var sig = "";
    var explicit = safeSrc(entry.approvedSig);
    if (explicit) sig = explicit;
    else if (name === "Jeffrey James M. Corro") sig = safeSrc(entry.jeffreySig);
    else if (name === "Carmel") sig = safeSrc(entry.carmelSig);
    if (name === "Carmel" && sig && sig === safeSrc(entry.jeffreySig) && !safeSrc(entry.approvedSig) && !safeSrc(entry.carmelSig)) sig = "";
    return { name: name, sig: sig };
  }
  function lineLitres(line) {
    if (!line || line.notBought) return 0;
    var named = line.liters != null && line.liters !== "" ? num(line.liters) : null;
    if (named != null && named > 0) return named;
    var alt = line.litres != null && line.litres !== "" ? num(line.litres) : null;
    if (alt != null && alt > 0) return alt;
    if (LITRE[String(line.unit || "").trim().toLowerCase()]) {
      var q = num(line.qty);
      if (q != null && q > 0) return q;
    }
    return 0;
  }
  function lineAmount(line, litres) {
    if (!line || line.notBought) return 0;
    var q = num(line.qty);
    var p = num(line.price);
    if (p == null) p = num(line.pricePerL);
    if (q != null && p != null && (q !== 0 || p !== 0)) return q * p;
    var t = num(line.total);
    if (t != null && t !== 0) return t;
    if (litres > 0 && p != null && p > 0) return litres * p;
    return 0;
  }
  function fuelFigures(entry) {
    var rows = (entry.rows || entry.draftLines || []).filter(function (r) {
      return r && (lineIsReserveDraw(r, entry) || (!r.work && !r.supplier && isReserveWithdrawal(entry)));
    });
    var liters = 0;
    var amount = 0;
    var prices = [];
    rows.forEach(function (r) {
      var L = lineLitres(r);
      liters += L;
      amount += lineAmount(r, L);
      var p = num(r.price);
      if (p == null) p = num(r.pricePerL);
      if (p != null && p > 0) prices.push(p);
    });
    if (!(liters > 0)) {
      var headerL = num(entry.liters);
      if (!(headerL > 0)) headerL = num(entry.litres);
      if (headerL > 0) liters = headerL;
    }
    if (!(amount > 0)) {
      var budget = num(entry.amount);
      if (budget == null) budget = num(entry.approvedBudget);
      if (budget == null) budget = num(entry.budget);
      if (budget != null && budget > 0) amount = budget;
    }
    var price = null;
    if (prices.length) {
      var same = prices.every(function (p) { return Math.abs(p - prices[0]) < 0.0001; });
      price = same ? prices[0] : (liters > 0 ? amount / liters : null);
    } else {
      price = num(entry.pricePerL);
      if ((price == null || !(price > 0)) && liters > 0 && amount > 0) price = amount / liters;
    }
    if (!(amount > 0) && liters > 0 && price > 0) amount = Math.round(liters * price * 100) / 100;
    return { liters: liters, price: price, amount: amount };
  }
  function meterKind(entry) {
    var m = String(entry.meter || entry.meterKind || "").trim().toLowerCase();
    if (m === "hr" || m === "hour" || m === "hours") return "hr";
    if (m === "km" || m === "odo" || m === "odometer") return "km";
    var code = String(entry.veh || entry.unitCode || "").trim();
    return HOUR_METER.test(code) ? "hr" : "km";
  }
  function gaugeText(entry) {
    if (entry.gaugeLabel) return String(entry.gaugeLabel);
    var g = String(entry.gauge || "").trim();
    if (!g) return "—";
    return GAUGE[g] || g;
  }
  function readingText(n, meter) {
    if (n == null) return "—";
    var digits = Math.abs(n - Math.round(n)) < 0.001 ? 0 : 1;
    return grouped(n, digits) + (meter === "hr" ? " hrs" : " km");
  }
  /* Same key as the page photoFingerprint: image bytes when present,
     otherwise size and caption for a metadata-only copy of the same file. */
  function slipPhotoKey(p) {
    if (!p) return "";
    var data = p.data || p.src || "";
    if (data) {
      return "img:" + (p.bytes || 0) + "|" + (p.w || "") + "x" + (p.h || "") + "|" +
        String(p.caption || "") + "|" + String(data).length + "|" + String(data).slice(-48);
    }
    if (p.url) return "url:" + String(p.url);
    if (p.bytes != null && p.bytes !== "") {
      return "meta:" + (p.bytes || 0) + "|" + (p.w || "") + "x" + (p.h || "") + "|" +
        String(p.caption || p.filename || p.name || "");
    }
    return String(p.id || ((p.vrf || "") + "__" + (p.idx || "") + "__" + (p.at || "")));
  }
  function slipModel(entry) {
    entry = entry || {};
    var fig = fuelFigures(entry);
    var meter = meterKind(entry);
    var reading = num(entry.odo);
    if (reading == null) reading = num(entry.meterReading);
    if (reading == null) reading = num(entry.draftOdo);
    var code = String(entry.veh || entry.unitCode || "").trim();
    var desc = String(entry.vehicleDesc || entry.unitDesc || entry.desc || "").trim();
    var unit = code && desc ? code + " — " + desc : (code || desc || "—");
    var who = approverOf(entry);
    var wsNo = "";
    if (typeof globalThis !== "undefined" && globalThis.WsNumber && globalThis.WsNumber.canonicalWsNo) {
      wsNo = globalThis.WsNumber.canonicalWsNo(entry.wsNo) || globalThis.WsNumber.readWsNo(entry);
    } else {
      var rawWs = String(entry.wsNo || "").trim();
      if (/^WS-\d+$/i.test(rawWs)) wsNo = rawWs.toUpperCase();
    }
    var voided = voidStatus(entry.status) || voidStatus(entry.reserveStatus);
    var photos = [];
    var seenPhoto = {};
    (entry.photos || []).forEach(function (p) {
      if (!p || p.kind === "link") return;
      var mime = String(p.mime || p.type || "");
      if (mime && mime.indexOf("image/") !== 0 && mime.indexOf("video/") === 0) return;
      if (p.kind === "video") return;
      var key = slipPhotoKey(p);
      var data = safeSrc(p.data || p.src || "");
      var prev = seenPhoto[key];
      if (prev) {
        if (!prev.data && data) {
          prev.data = data;
          if (p.id != null) prev.id = String(p.id);
          if (p.caption) prev.caption = String(p.caption);
        }
        return;
      }
      var row = {
        id: p.id != null ? String(p.id) : "",
        caption: String(p.caption || "Photo"),
        data: data
      };
      seenPhoto[key] = row;
      photos.push(row);
    });
    return {
      vrf: String(entry.vrf || entry.vrfNo || "").trim(),
      date: String(entry.date || "").trim() || "—",
      unit: unit,
      unitCode: code,
      unitDesc: desc,
      driver: String(entry.driver || entry.operator || "").trim() || "—",
      project: String(entry.project || "").trim() || "—",
      liters: fig.liters,
      litersText: fig.liters > 0 ? grouped(fig.liters, 2) + " L" : "—",
      price: fig.price,
      priceText: fig.price != null && fig.price > 0 ? peso(fig.price) : "—",
      amount: fig.amount,
      amountText: fig.amount > 0 ? peso(fig.amount) : "—",
      meterKind: meter,
      meterLabel: meter === "hr" ? "Hour meter" : "Odometer",
      meterText: readingText(reading, meter),
      gauge: gaugeText(entry),
      approver: who.name,
      approvedSig: who.sig,
      issuedBy: String(entry.issuedByName || "").trim(),
      issuedSig: safeSrc(entry.issuedBySig),
      wsNo: wsNo,
      wsText: wsNo || "No slip no.",
      voided: voided,
      photos: photos,
      company: COMPANY,
      address: ADDRESS
    };
  }
  function field(label, value) {
    return "<div><div class=\"k\">" + esc(label) + "</div><div class=\"v\">" + esc(value || "—") + "</div></div>";
  }
  function sigSlot(cap, name, role, sig, alt) {
    var img = sig ? "<img class=\"sig\" alt=\"" + esc(alt || cap) + "\" src=\"" + esc(sig) + "\">" : "";
    return "<div><div class=\"cap\">" + esc(cap) + "</div><div class=\"line\">" + img + "</div>" +
      "<div class=\"nm\">" + esc(name || " ") + "</div><div class=\"rl\">" + esc(role) + "</div></div>";
  }
  /* The letterhead: logo and address at the left, the ISO badge beside the
     title. Without print-brand.js the company name prints as text. */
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
  function slipInner(model) {
    model = model || slipModel({});
    var photos = model.photos || [];
    var photoHtml = "";
    if (photos.length) {
      var figs = photos.map(function (p, n) {
        var body = p.data
          ? "<img alt=\"" + esc(p.caption || "Photo") + "\" src=\"" + esc(p.data) + "\">"
          : "<div class=\"vwait\">Loading picture…</div>";
        var id = p.id ? " data-photo-id=\"" + esc(p.id) + "\"" : "";
        return "<figure" + id + ">" + body +
          "<figcaption>" + esc((n + 1) + ". " + (p.caption || "Photo")) + "</figcaption></figure>";
      }).join("");
      photoHtml = "<div class=\"vph\"><h4>Photos on file — VRF " + esc(model.vrf) + " (" + photos.length + ")</h4>" +
        "<div class=\"vgrid\">" + figs + "</div></div>";
    }
    var slipNo = model.wsText || model.wsNo || "No slip no.";
    return "<div class=\"vrfdoc vslip\">" +
      (model.voided ? "<div class=\"vvoid\">VOID</div>" : "") +
      "<div class=\"vhead\">" + headLeft(model) +
      "<div class=\"vright\">" + headBadge() + "<div><div class=\"vtitle\">Fuel reserve<br>withdrawal slip</div>" +
      (model.voided ? "<div class=\"vvoidtag\">VOID</div>" : "") +
      "<div class=\"vno\"><small>Withdrawal Slip No.</small>" + esc(slipNo) + "</div>" +
      "<div class=\"vvrf\">VRF " + esc(model.vrf || "—") + "</div></div></div></div>" +
      "<div class=\"vmeta\">" +
      field("Date", model.date) +
      field("Unit", model.unit) +
      field("Driver", model.driver) +
      field("Project", model.project) +
      field(model.meterLabel || "Odometer", model.meterText) +
      field("Fuel gauge before fill", model.gauge) +
      "</div>" +
      "<table><thead><tr><th>Liters</th><th class=\"n\">Price per liter</th><th class=\"n\">Amount</th></tr></thead><tbody><tr>" +
      "<td class=\"n\">" + esc(model.litersText) + "</td>" +
      "<td class=\"n\">" + esc(model.priceText) + "</td>" +
      "<td class=\"n\">" + esc(model.amountText) + "</td>" +
      "</tr></tbody></table>" +
      "<div class=\"vtot\"><span>AMOUNT</span><span>" + esc(model.amountText) + "</span></div>" +
      photoHtml +
      "<div class=\"vsig\">" +
      sigSlot("Tank keeper / Issued by", model.issuedBy || "", "Issues the fuel", model.issuedSig || "", "Tank keeper") +
      sigSlot("Driver / Received by", model.driver === "—" ? "" : model.driver, "Receives the fuel", "", "Driver") +
      sigSlot("Approved by", model.approver, "Approver", model.approvedSig, "Approved by") +
      "</div>" +
      headControl("ws") +
      "<div class=\"vfoot\">Printed from the Corcondev Motorpool portal. Fuel reserve withdrawal for VRF " +
      esc(model.vrf || "—") + ". Laid out for A4; the form fits the top half of the sheet when no photos are attached.</div>" +
      "</div>";
  }
  function slipDocument(model) {
    model = model && model.vrf != null && model.company ? model : slipModel(model || {});
    return "<!doctype html><html><head><meta charset=\"utf-8\">" +
      "<title>Withdrawal slip VRF " + esc(model.vrf) + "</title>" +
      "<link rel=\"stylesheet\" href=\"https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600&family=Archivo+Narrow:wght@600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap\">" +
      "<style>" + CSS + "</style></head><body>" + slipInner(model) + "</body></html>";
  }

  return {
    COMPANY: COMPANY,
    ADDRESS: ADDRESS,
    headLeft: headLeft,
    headBadge: headBadge,
    headControl: headControl,
    BLOCKED: BLOCKED,
    NOT_RESERVE: NOT_RESERVE,
    CSS: CSS,
    isReserveWithdrawal: isReserveWithdrawal,
    mayPrintSlip: mayPrintSlip,
    voidStatus: voidStatus,
    canonicalApprover: canonicalApprover,
    slipModel: slipModel,
    slipInner: slipInner,
    slipDocument: slipDocument
  };
});
