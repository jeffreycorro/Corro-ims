"use strict";

/**
 * One-time Motorpool Report workbook import.
 *
 * Reads exported CSV or JSON of:
 *   FUEL RESERVE Purchases
 *   FUEL RESERVE Withdrawals
 *   Motorpool May 2026 … Motorpool December 2026
 *   JAN/FEB/MAR/APR Fuel and Main
 *   NOV Fuel Expense, NOV Main, DEC Fuel, DEC Main
 *
 * Header names may vary. Dry-run prints counts and unmatched rows.
 * Apply upserts the ledger and fill-history tables only. Existing portal
 * VRF amounts and statuses are never overwritten.
 *
 * This file does not contain a spreadsheet id, a key, or live rows.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SheetImport = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var TAB_ALIASES = {
    purchases: ["fuel reserve purchases", "purchases", "fuel purchases"],
    withdrawals: ["fuel reserve withdrawals", "withdrawals", "fuel withdrawals"],
    fill: [
      "motorpool may 2026", "motorpool june 2026", "motorpool july 2026",
      "motorpool august 2026", "motorpool september 2026", "motorpool october 2026",
      "motorpool november 2026", "motorpool december 2026",
      "jan fuel", "feb fuel", "mar fuel", "apr fuel",
      "jan main", "feb main", "mar main", "apr main",
      "nov fuel", "nov fuel expense", "nov main",
      "dec fuel", "dec main", "nov 25", "dec 25"
    ]
  };

  var FIELD_ALIASES = {
    date: ["date", "log date", "purchase date", "withdrawal date", "txn date"],
    vrf: ["vrf number", "vrf no", "vrf no.", "vrf", "vrf #", "portal vrf"],
    supplier: ["supplier", "station", "source"],
    fuelType: ["fuel type", "fuel", "part category", "sub-category", "sub category"],
    containers: ["containers", "cont", "drums"],
    liters: ["liters (auto)", "litres (auto)", "liters", "litres", "quantity", "qty"],
    price: ["price / liter", "price / litre", "price per liter", "price per litre", "unit price", "rate / liter", "rate/liter"],
    amount: ["total cost", "total (php)", "total", "amount", "cost (fifo, auto)", "cost", "tolls php"],
    receivedBy: ["received by", "operator", "released to"],
    remarks: ["remarks", "notes", "notes by motorpool", "purpose"],
    vehicle: ["vehicle code", "vehicle", "id", "unit", "unit code"],
    project: ["project", "project tag", "site"],
    odo: ["odometer", "odo", "hour meter", "meter"],
    prevOdo: ["prev odo", "previous odo", "prev. odo"],
    kmPerL: ["km / l", "km/l", "km per l"],
    category: ["category", "part category"],
    billRef: ["bill", "bill ref", "bill reference", "invoice", "or no", "or number"]
  };

  function normHeader(h) {
    return String(h == null ? "" : h)
      .replace(/^\uFEFF/, "")
      .trim()
      .toLowerCase()
      .replace(/[_]+/g, " ")
      .replace(/\s+/g, " ");
  }
  function num(v) {
    if (v == null || String(v).trim() === "") return null;
    var n = parseFloat(String(v).replace(/[₱,\s]/g, ""));
    return isFinite(n) ? n : null;
  }
  function digits(v) {
    var s = String(v == null ? "" : v);
    var m = s.match(/(\d{3,})/);
    return m ? m[1] : s.replace(/\D/g, "");
  }
  function dateKey(v) {
    var s = String(v || "").trim();
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + "-" + m[2] + "-" + m[3];
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (m) {
      var y = m[3].length === 2 ? (Number(m[3]) >= 70 ? "19" + m[3] : "20" + m[3]) : m[3];
      var a = Number(m[1]);
      var b = Number(m[2]);
      /* Sheet exports mix M/D/YYYY and D/M/YYYY. Prefer month-first when the
         first number is 1-12 and the second is > 12; otherwise keep month-first
         for US-style exports and swap only when month-first is impossible. */
      var month = a;
      var day = b;
      if (a > 12 && b <= 12) {
        month = b;
        day = a;
      }
      return y + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
    }
    var t = Date.parse(s);
    if (isFinite(t)) return new Date(t).toISOString().slice(0, 10);
    return "";
  }
  function tabKind(name) {
    var n = normHeader(name).replace(/\.csv$|\.json$/i, "");
    var key;
    for (key in TAB_ALIASES) {
      if (!Object.prototype.hasOwnProperty.call(TAB_ALIASES, key)) continue;
      if (TAB_ALIASES[key].some(function (alias) { return n === alias || n.indexOf(alias) >= 0; })) return key;
    }
    if (/motorpool\s+(may|june|july|august|september|october|november|december)\s+2026/.test(n)) return "fill";
    if (/^(jan|feb|mar|apr|nov|dec)\b/.test(n)) return "fill";
    return "";
  }
  function parseCsv(text) {
    var rows = [];
    var row = [];
    var cell = "";
    var i = 0;
    var s = String(text || "").replace(/^\uFEFF/, "");
    var inQuotes = false;
    while (i < s.length) {
      var ch = s[i];
      if (inQuotes) {
        if (ch === '"') {
          if (s[i + 1] === '"') { cell += '"'; i += 2; continue; }
          inQuotes = false; i += 1; continue;
        }
        cell += ch; i += 1; continue;
      }
      if (ch === '"') { inQuotes = true; i += 1; continue; }
      if (ch === ",") { row.push(cell); cell = ""; i += 1; continue; }
      if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && s[i + 1] === "\n") i += 1;
        row.push(cell); cell = "";
        if (row.some(function (c) { return String(c).trim() !== ""; })) rows.push(row);
        row = [];
        i += 1;
        continue;
      }
      cell += ch; i += 1;
    }
    if (cell !== "" || row.length) {
      row.push(cell);
      if (row.some(function (c) { return String(c).trim() !== ""; })) rows.push(row);
    }
    return rows;
  }
  function headerScore(cells) {
    var hits = 0;
    (cells || []).forEach(function (c) {
      var n = normHeader(c);
      Object.keys(FIELD_ALIASES).forEach(function (field) {
        if (FIELD_ALIASES[field].indexOf(n) >= 0) hits += 1;
      });
    });
    return hits;
  }
  function findHeaderRow(rows) {
    var best = 0;
    var bestScore = -1;
    var i;
    for (i = 0; i < Math.min(rows.length, 12); i++) {
      var score = headerScore(rows[i]);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return bestScore >= 2 ? best : 0;
  }
  function mapColumns(header) {
    var map = {};
    var heads = (header || []).map(normHeader);
    Object.keys(FIELD_ALIASES).forEach(function (field) {
      var aliases = FIELD_ALIASES[field];
      var a, i;
      for (a = 0; a < aliases.length; a++) {
        i = heads.indexOf(aliases[a]);
        if (i >= 0) {
          map[field] = i;
          return;
        }
      }
    });
    return map;
  }
  function cell(row, map, field) {
    if (map[field] == null) return "";
    return row[map[field]] == null ? "" : String(row[map[field]]).trim();
  }
  function objectsFromTable(rows) {
    if (!rows.length) return [];
    if (!Array.isArray(rows[0]) && typeof rows[0] === "object") return rows;
    var hi = findHeaderRow(rows);
    var map = mapColumns(rows[hi]);
    var out = [];
    var i;
    for (i = hi + 1; i < rows.length; i++) {
      var r = rows[i];
      if (!r || !r.some(function (c) { return String(c).trim() !== ""; })) continue;
      out.push({
        date: cell(r, map, "date"),
        vrf: cell(r, map, "vrf"),
        supplier: cell(r, map, "supplier"),
        fuelType: cell(r, map, "fuelType"),
        containers: cell(r, map, "containers"),
        liters: cell(r, map, "liters"),
        price: cell(r, map, "price"),
        amount: cell(r, map, "amount"),
        receivedBy: cell(r, map, "receivedBy"),
        remarks: cell(r, map, "remarks"),
        vehicle: cell(r, map, "vehicle"),
        project: cell(r, map, "project"),
        odo: cell(r, map, "odo"),
        prevOdo: cell(r, map, "prevOdo"),
        kmPerL: cell(r, map, "kmPerL"),
        category: cell(r, map, "category"),
        billRef: cell(r, map, "billRef")
      });
    }
    return out;
  }
  function parseInput(text, filename) {
    var raw = String(text || "").trim();
    if (!raw) return { tab: filename || "", rows: [] };
    if (raw[0] === "{" || raw[0] === "[") {
      var json = JSON.parse(raw);
      var rows = Array.isArray(json) ? json : (json.rows || json.values || []);
      var tab = (json.tab || json.sheet || filename || "");
      if (rows.length && Array.isArray(rows[0])) rows = objectsFromTable(rows);
      return { tab: tab, rows: rows };
    }
    return { tab: filename || "", rows: objectsFromTable(parseCsv(raw)) };
  }
  function isFuelFill(row) {
    var cat = String(row.category || row.fuelType || "").toLowerCase();
    var liters = num(row.liters);
    if (/maint|repair|pms|part/.test(cat) && !(liters > 0)) return false;
    if (liters != null && liters > 0) return true;
    return /fuel/.test(cat);
  }
  function importKey(kind, tab, row) {
    return [
      kind,
      normHeader(tab),
      dateKey(row.date),
      digits(row.vrf),
      String(row.vehicle || "").trim().toUpperCase(),
      String(num(row.liters) || ""),
      String(row.supplier || "").trim().toUpperCase()
    ].join("|");
  }
  function purchaseRow(tab, row) {
    var liters = num(row.liters);
    var containers = num(row.containers);
    if (!(liters > 0) && containers > 0) liters = containers * 20;
    var price = num(row.price);
    var amount = num(row.amount);
    if (amount == null && liters != null && price != null) amount = liters * price;
    if (price == null && amount != null && liters) price = amount / liters;
    return {
      id: importKey("purchase", tab, row),
      kind: "purchase",
      occurred_on: dateKey(row.date),
      supplier: row.supplier || "",
      liters: liters,
      price_per_l: price,
      amount: amount,
      vrf_no: digits(row.vrf),
      bill_ref: row.billRef || row.remarks || "",
      ws_no: "",
      vehicle: "AV",
      project: "",
      status: "posted",
      source: "import",
      import_key: importKey("purchase", tab, row),
      data: { tab: tab, receivedBy: row.receivedBy || "", remarks: row.remarks || "" }
    };
  }
  function withdrawalRow(tab, row) {
    var liters = num(row.liters);
    var containers = num(row.containers);
    if (!(liters > 0) && containers > 0) liters = containers * 20;
    return {
      id: importKey("withdrawal", tab, row),
      kind: "withdrawal",
      occurred_on: dateKey(row.date),
      supplier: "FUEL RESERVE",
      liters: liters,
      price_per_l: num(row.price),
      amount: num(row.amount),
      vrf_no: digits(row.vrf),
      bill_ref: "",
      ws_no: "",
      vehicle: row.vehicle || "",
      project: row.project || "",
      status: /void/i.test(row.remarks || "") ? "void" : "posted",
      source: "import",
      import_key: importKey("withdrawal", tab, row),
      data: { tab: tab, remarks: row.remarks || "", portalVrf: row.vrf || "" }
    };
  }
  function fillRow(tab, row) {
    var liters = num(row.liters);
    var odo = num(row.odo);
    var prev = num(row.prevOdo);
    var km = num(row.kmPerL);
    var lph = null;
    if (km == null && odo != null && prev != null && liters > 0 && odo > prev) {
      km = (odo - prev) / liters;
    }
    return {
      id: importKey("fill", tab, row),
      occurred_on: dateKey(row.date),
      unit_code: String(row.vehicle || "").trim().toUpperCase(),
      liters: liters,
      odo: odo,
      prev_odo: prev,
      meter_kind: "",
      km_per_l: km,
      l_per_hr: lph,
      amount: num(row.amount),
      vrf_no: digits(row.vrf),
      supplier: row.supplier || "",
      project: row.project || "",
      source_tab: tab,
      import_key: importKey("fill", tab, row),
      data: { tab: tab, remarks: row.remarks || "", category: row.category || row.fuelType || "" }
    };
  }

  function planImport(files, portal) {
    portal = portal || {};
    var known = {};
    (portal.vrfs || []).forEach(function (v) {
      var no = digits(v && (v.vrf || v.vrfNo || v));
      if (no) known[no] = v;
    });
    var stock = [];
    var fills = [];
    var unmatched = [];
    var skipped = [];
    var totals = {
      purchases: 0, withdrawals: 0, fills: 0,
      purchaseLiters: 0, withdrawalLiters: 0, fillLiters: 0,
      purchaseAmount: 0, withdrawalAmount: 0, fillAmount: 0
    };
    (files || []).forEach(function (file) {
      var parsed = file.rows ? file : parseInput(file.text, file.name || file.tab);
      var tab = file.tab || parsed.tab || file.name || "";
      var kind = file.kind || tabKind(tab) || tabKind(file.name || "");
      (parsed.rows || []).forEach(function (row, idx) {
        if (!row) return;
        if (kind === "purchases") {
          var p = purchaseRow(tab, row);
          if (!(p.liters > 0) || !p.occurred_on) {
            unmatched.push({ tab: tab, row: idx + 1, reason: "purchase missing date or liters", vrf: p.vrf_no });
            return;
          }
          stock.push(p);
          totals.purchases += 1;
          totals.purchaseLiters += p.liters || 0;
          totals.purchaseAmount += p.amount || 0;
          if (p.vrf_no && portal.vrfs && !known[p.vrf_no]) {
            unmatched.push({ tab: tab, row: idx + 1, reason: "purchase VRF not on the portal", vrf: p.vrf_no });
          }
        } else if (kind === "withdrawals") {
          var w = withdrawalRow(tab, row);
          if (!(w.liters > 0) || !w.occurred_on) {
            unmatched.push({ tab: tab, row: idx + 1, reason: "withdrawal missing date or liters", vrf: w.vrf_no });
            return;
          }
          stock.push(w);
          totals.withdrawals += 1;
          totals.withdrawalLiters += w.liters || 0;
          totals.withdrawalAmount += w.amount || 0;
          if (w.vrf_no && portal.vrfs && !known[w.vrf_no]) {
            unmatched.push({ tab: tab, row: idx + 1, reason: "withdrawal VRF not on the portal", vrf: w.vrf_no });
          }
        } else if (kind === "fill") {
          if (!isFuelFill(row)) {
            skipped.push({ tab: tab, row: idx + 1, reason: "not a fuel fill" });
            return;
          }
          var f = fillRow(tab, row);
          if (!(f.liters > 0) || !f.occurred_on || !f.unit_code) {
            unmatched.push({ tab: tab, row: idx + 1, reason: "fill missing date, unit, or liters", vrf: f.vrf_no });
            return;
          }
          fills.push(f);
          totals.fills += 1;
          totals.fillLiters += f.liters || 0;
          totals.fillAmount += f.amount || 0;
          if (f.vrf_no && portal.vrfs && !known[f.vrf_no]) {
            unmatched.push({ tab: tab, row: idx + 1, reason: "fill VRF not on the portal", vrf: f.vrf_no });
          }
        } else {
          unmatched.push({ tab: tab, row: idx + 1, reason: "unrecognised tab", vrf: digits(row.vrf) });
        }
      });
    });
    return {
      stock: stock,
      fills: fills,
      unmatched: unmatched,
      skipped: skipped,
      totals: totals,
      overwritePortalVrfs: false
    };
  }

  function summarize(plan) {
    var t = plan.totals;
    var lines = [
      "Sheet history import",
      "Purchases: " + t.purchases + "  liters " + t.purchaseLiters + "  amount " + t.purchaseAmount,
      "Withdrawals: " + t.withdrawals + "  liters " + t.withdrawalLiters + "  amount " + t.withdrawalAmount,
      "Fills: " + t.fills + "  liters " + t.fillLiters + "  amount " + t.fillAmount,
      "Unmatched: " + plan.unmatched.length,
      "Skipped non-fuel: " + plan.skipped.length,
      "Portal VRF amounts and statuses are not overwritten."
    ];
    plan.unmatched.slice(0, 50).forEach(function (row) {
      lines.push("  unmatched " + row.tab + " row " + row.row + " VRF " + (row.vrf || "—") + " — " + row.reason);
    });
    if (plan.unmatched.length > 50) lines.push("  … " + (plan.unmatched.length - 50) + " more unmatched");
    return lines.join("\n");
  }

  return {
    TAB_ALIASES: TAB_ALIASES,
    FIELD_ALIASES: FIELD_ALIASES,
    tabKind: tabKind,
    parseCsv: parseCsv,
    parseInput: parseInput,
    dateKey: dateKey,
    planImport: planImport,
    summarize: summarize,
    importKey: importKey
  };
});
