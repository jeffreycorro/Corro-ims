"use strict";

/**
 * One-time Motorpool Report workbook import.
 *
 * Reads exported CSV or JSON of the fuel-reserve tabs and the monthly
 * fill logs. Dry-run prints every flagged row, the tank balance, and
 * which amount column each tab used. Apply upserts the ledger and
 * fill-history tables only. Existing portal VRF amounts and statuses
 * are never overwritten.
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

  var MONTHS = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
    apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
    aug: 8, august: 8, sep: 9, sept: 9, september: 9,
    oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
  };

  var FIELD_ALIASES = {
    date: ["date", "log date", "purchase date", "withdrawal date", "txn date"],
    vrf: ["vrf number", "vrf no", "vrf no.", "vrf", "vrf #", "portal vrf"],
    supplier: ["supplier", "station", "source"],
    fuelType: ["fuel type", "fuel", "sub-category", "sub category"],
    containers: ["containers", "cont", "drums"],
    liters: ["liters (auto)", "litres (auto)", "liters", "litres"],
    qty: ["qty", "quantity"],
    price: ["price / liter", "price / litre", "price per liter", "price per litre", "unit price", "rate / liter", "rate/liter"],
    amount: ["total cost", "total (php)", "total", "amount", "cost (fifo, auto)", "cost"],
    tolls: ["tolls php", "tolls"],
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

  var FILL_CAP_L = 500;
  var DATE_TOLERANCE_DAYS = 3;
  var YEAR_MIN = 2025;
  var YEAR_MAX = 2027;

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
  function pad2(n) {
    return String(n).padStart(2, "0");
  }
  function isoDate(y, m, d) {
    if (!(y >= 1) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return "";
    var dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return "";
    return y + "-" + pad2(m) + "-" + pad2(d);
  }
  function parseIso(v) {
    var m = String(v || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return "";
    return isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  function slashParts(v) {
    var m = String(v || "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,6})$/);
    if (!m) return null;
    return { a: Number(m[1]), b: Number(m[2]), yearRaw: m[3] };
  }
  function yearFromRaw(raw) {
    var s = String(raw || "");
    if (s.length === 2) return Number(s) >= 70 ? 1900 + Number(s) : 2000 + Number(s);
    if (s.length === 4) return Number(s);
    return null;
  }
  function readSlash(parts, order) {
    if (!parts) return "";
    var year = yearFromRaw(parts.yearRaw);
    if (year == null) return "";
    if (order === "dmy") return isoDate(year, parts.b, parts.a);
    return isoDate(year, parts.a, parts.b);
  }
  function monthIndex(name) {
    return MONTHS[String(name || "").toLowerCase()] || 0;
  }
  function tabMonth(tab) {
    var n = normHeader(tab).replace(/\.csv$|\.json$/i, "");
    var motor = n.match(/motorpool\s+(january|february|march|april|may|june|july|august|september|october|november|december)\s+2026/);
    if (motor) return monthIndex(motor[1]);
    var short = n.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\b/);
    if (short) return monthIndex(short[1]);
    return 0;
  }
  function yearFromToken(raw) {
    var s = String(raw || "");
    if (/^202[5-7]$/.test(s)) return Number(s);
    if (/^\d{2}$/.test(s)) {
      var y = 2000 + Number(s);
      if (y >= YEAR_MIN && y <= YEAR_MAX) return y;
    }
    return 0;
  }
  function titleYear(tab, text, month) {
    var lines = String(text || "").split(/\r?\n/).slice(0, 6).join("\n").toLowerCase();
    var tabYear = String(tab || "").toLowerCase().match(/\b(202[5-7])\b/);
    if (tabYear) return Number(tabYear[1]);
    var re = /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s*-?\s*(\d{2}|202[5-7])\b/g;
    var hit;
    while ((hit = re.exec(lines))) {
      if (month && monthIndex(hit[1]) !== month) continue;
      var year = yearFromToken(hit[2]);
      if (year) return year;
    }
    return 0;
  }
  function yearOfRawDate(raw) {
    var iso = parseIso(raw);
    if (iso) return Number(iso.slice(0, 4));
    var parts = slashParts(raw);
    if (!parts) return 0;
    var year = yearFromRaw(parts.yearRaw);
    return year || 0;
  }
  function majorityYear(rawDates) {
    var counts = {};
    var best = 0;
    var bestN = 0;
    (rawDates || []).forEach(function (raw) {
      var year = yearOfRawDate(raw);
      if (year < YEAR_MIN || year > YEAR_MAX) return;
      counts[year] = (counts[year] || 0) + 1;
      if (counts[year] > bestN) {
        bestN = counts[year];
        best = year;
      }
    });
    return best;
  }
  function tabPeriod(tab, text, rawDates) {
    var month = tabMonth(tab);
    var titled = titleYear(tab, text, month);
    var majority = majorityYear(rawDates);
    var year = titled || majority;
    if (titled && majority && titled !== majority) year = majority;
    return { month: month, year: year };
  }
  function expectedTab(name) {
    return !!tabKind(name);
  }
  function dayStamp(iso) {
    var m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  function inTabMonth(iso, period, toleranceDays) {
    if (!period || !period.month || !period.year) return true;
    var t = dayStamp(iso);
    if (t == null) return false;
    var start = Date.UTC(period.year, period.month - 1, 1) - toleranceDays * 86400000;
    var end = Date.UTC(period.year, period.month, 0) + toleranceDays * 86400000;
    return t >= start && t <= end;
  }
  function fitsPeriod(iso, period) {
    if (!iso) return false;
    if (!period || !period.month || !period.year) return true;
    return inTabMonth(iso, period, DATE_TOLERANCE_DAYS);
  }
  function resolveRowDate(raw, period, hint) {
    var text = String(raw || "").trim();
    var iso = parseIso(text);
    if (iso) {
      return { iso: iso, year: Number(iso.slice(0, 4)), order: "iso", ambiguous: false };
    }
    var parts = slashParts(text);
    if (!parts) return { iso: "", year: null, order: "", ambiguous: false, badYear: false };
    if (String(parts.yearRaw).length > 4) {
      return { iso: "", year: null, order: "", ambiguous: false, badYear: true };
    }
    var year = yearFromRaw(parts.yearRaw);
    var dmy = readSlash(parts, "dmy");
    var mdy = readSlash(parts, "mdy");
    var dayFirst = parts.a > 12 && parts.b <= 12;
    var monthFirst = parts.b > 12 && parts.a <= 12;
    if (dayFirst || monthFirst) {
      var only = dayFirst ? dmy : mdy;
      return { iso: only, year: year, order: dayFirst ? "dmy" : "mdy", ambiguous: false, badYear: false };
    }
    if (parts.a > 12 && parts.b > 12) {
      return { iso: "", year: year, order: "", ambiguous: false, badYear: false };
    }
    var dmyFits = fitsPeriod(dmy, period);
    var mdyFits = fitsPeriod(mdy, period);
    if (dmyFits && !mdyFits) return { iso: dmy, year: year, order: "dmy", ambiguous: true };
    if (mdyFits && !dmyFits) return { iso: mdy, year: year, order: "mdy", ambiguous: true };
    if (dmyFits && mdyFits && dmy === mdy) return { iso: dmy, year: year, order: "same", ambiguous: true };
    if ((!period || !period.month) && hint && hint.order) {
      var ordered = hint.order === "dmy" ? dmy : mdy;
      if (ordered) return { iso: ordered, year: year, order: hint.order, ambiguous: true };
    }
    if ((!period || !period.month) && hint) {
      var dmyOk = dmy && (!hint.prev || dmy >= hint.prev) && (!hint.next || dmy <= hint.next);
      var mdyOk = mdy && (!hint.prev || mdy >= hint.prev) && (!hint.next || mdy <= hint.next);
      if (dmyOk && !mdyOk) return { iso: dmy, year: year, order: "dmy", ambiguous: true };
      if (mdyOk && !dmyOk) return { iso: mdy, year: year, order: "mdy", ambiguous: true };
    }
    if (dmyFits && mdyFits) {
      return { iso: dmy, year: year, order: "dmy", ambiguous: true };
    }
    return { iso: "", year: year, order: "", ambiguous: true, badYear: false };
  }
  function resolveDate(raw, order) {
    var resolved = resolveRowDate(raw, null, null);
    if (resolved.iso || !order) return resolved;
    var parts = slashParts(raw);
    if (!parts) return resolved;
    return { iso: readSlash(parts, order), year: yearFromRaw(parts.yearRaw), order: order, ambiguous: false };
  }
  function emptyFormulaRow(row) {
    if (!row) return true;
    var vrf = digits(row.vrf);
    var liters = num(row.liters);
    var amount = num(row.amount);
    return !vrf && !(liters > 0) && amount == null;
  }
  function dateKey(v) {
    var resolved = resolveDate(v, "mdy");
    return resolved.iso || "";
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
  function amountColumnName(header, map) {
    if (map.amount != null) return String(header[map.amount] || "amount").trim();
    if (map.tolls != null) return String(header[map.tolls] || "Tolls PHP").trim();
    return "";
  }
  function objectsFromTable(rows) {
    if (!rows.length) return { rows: [], amountColumn: "", header: [] };
    if (!Array.isArray(rows[0]) && typeof rows[0] === "object") {
      return { rows: rows, amountColumn: "", header: [] };
    }
    var hi = findHeaderRow(rows);
    var header = rows[hi] || [];
    var map = mapColumns(header);
    var amountFromTolls = map.amount == null && map.tolls != null;
    var out = [];
    var i;
    for (i = hi + 1; i < rows.length; i++) {
      var r = rows[i];
      if (!r || !r.some(function (c) { return String(c).trim() !== ""; })) continue;
      out.push({
        sheetRow: i + 1,
        date: cell(r, map, "date"),
        vrf: cell(r, map, "vrf"),
        supplier: cell(r, map, "supplier"),
        fuelType: cell(r, map, "fuelType"),
        containers: cell(r, map, "containers"),
        liters: cell(r, map, "liters"),
        qty: cell(r, map, "qty"),
        price: cell(r, map, "price"),
        amount: amountFromTolls ? cell(r, map, "tolls") : cell(r, map, "amount"),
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
    return {
      rows: out,
      amountColumn: amountColumnName(header, map),
      amountFromTolls: amountFromTolls,
      header: header
    };
  }
  function parseInput(text, filename) {
    var raw = String(text || "").trim();
    if (!raw) return { tab: filename || "", rows: [], amountColumn: "", text: "" };
    if (raw[0] === "{" || raw[0] === "[") {
      var json = JSON.parse(raw);
      var rows = Array.isArray(json) ? json : (json.rows || json.values || []);
      var tab = (json.tab || json.sheet || filename || "");
      var parsed = rows.length && Array.isArray(rows[0]) ? objectsFromTable(rows) : { rows: rows, amountColumn: json.amountColumn || "" };
      return { tab: tab, rows: parsed.rows, amountColumn: parsed.amountColumn || "", text: raw };
    }
    var table = objectsFromTable(parseCsv(raw));
    return { tab: filename || "", rows: table.rows, amountColumn: table.amountColumn || "", text: raw };
  }
  function categoryText(row) {
    return [row.category, row.fuelType, row.supplier].map(function (v) {
      return String(v || "");
    }).join(" ").toLowerCase();
  }
  function isFuelFill(row) {
    var cat = categoryText(row);
    if (/engine oil|maintenance|repair|pms|oil change/.test(cat) && !/\bfuel\b|diesel|gasoline/.test(cat)) return false;
    return /\bfuel\b|diesel|gasoline/.test(cat);
  }
  function isReserveSource(row) {
    return /fuel[-\s]?reserve/.test(categoryText(row) + " " + String(row.remarks || "").toLowerCase());
  }
  function litersProblem(row, kind) {
    var liters = num(row.liters);
    var qty = num(row.qty);
    var amount = num(row.amount);
    var price = num(row.price);
    var reasons = [];
    if (liters == null) return "";
    if (qty != null && qty > 0 && liters > qty + 0.001) {
      reasons.push("liters " + liters + " greater than Qty " + qty);
    }
    if (kind === "fill" && liters > FILL_CAP_L) {
      reasons.push("liters " + liters + " above the " + FILL_CAP_L + " L vehicle fill cap");
    }
    if (amount != null && Math.abs(liters - amount) < 0.001 && !(price != null && Math.abs(price - 1) < 0.05)) {
      reasons.push("liters equal the peso amount and price/L is not about 1");
    }
    return reasons.join("; ");
  }
  function importKey(kind, tab, row, dateIso) {
    return [
      kind,
      normHeader(tab),
      dateIso || "",
      digits(row.vrf),
      String(row.vehicle || "").trim().toUpperCase(),
      String(num(row.liters) || ""),
      String(row.supplier || "").trim().toUpperCase(),
      String(row.sheetRow || row.line || "")
    ].join("|");
  }
  function collisionKey(kind, tab, row, dateIso) {
    return [
      kind,
      normHeader(tab),
      dateIso || "",
      digits(row.vrf),
      String(row.vehicle || "").trim().toUpperCase()
    ].join("|");
  }
  function purchaseRow(tab, row, dateIso) {
    var liters = num(row.liters);
    var containers = num(row.containers);
    if (!(liters > 0) && containers > 0) liters = containers * 20;
    var price = num(row.price);
    var amount = num(row.amount);
    if (amount == null && liters != null && price != null) amount = liters * price;
    if (price == null && amount != null && liters) price = amount / liters;
    var key = importKey("purchase", tab, row, dateIso);
    return {
      id: key,
      kind: "purchase",
      occurred_on: dateIso,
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
      import_key: key,
      data: { tab: tab, sheetRow: row.sheetRow || "", receivedBy: row.receivedBy || "", remarks: row.remarks || "" }
    };
  }
  function withdrawalRow(tab, row, dateIso) {
    var liters = num(row.liters);
    var containers = num(row.containers);
    if (!(liters > 0) && containers > 0) liters = containers * 20;
    var key = importKey("withdrawal", tab, row, dateIso);
    return {
      id: key,
      kind: "withdrawal",
      occurred_on: dateIso,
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
      import_key: key,
      data: { tab: tab, sheetRow: row.sheetRow || "", remarks: row.remarks || "", portalVrf: row.vrf || "" }
    };
  }
  function fillRow(tab, row, dateIso) {
    var liters = num(row.liters);
    var odo = num(row.odo);
    var prev = num(row.prevOdo);
    var km = num(row.kmPerL);
    var key = importKey("fill", tab, row, dateIso);
    if (km == null && odo != null && prev != null && liters > 0 && odo > prev) {
      km = (odo - prev) / liters;
    }
    return {
      id: key,
      occurred_on: dateIso,
      unit_code: String(row.vehicle || "").trim().toUpperCase(),
      liters: liters,
      odo: odo,
      prev_odo: prev,
      meter_kind: "",
      km_per_l: km,
      l_per_hr: null,
      amount: num(row.amount),
      vrf_no: digits(row.vrf),
      supplier: row.supplier || "",
      project: row.project || "",
      source_tab: tab,
      import_key: key,
      data: {
        tab: tab,
        sheetRow: row.sheetRow || "",
        remarks: row.remarks || "",
        category: row.category || row.fuelType || "",
        reserveSource: isReserveSource(row)
      }
    };
  }
  function flag(list, tab, row, reason, vrf) {
    list.push({
      tab: tab,
      row: row.sheetRow || "",
      reason: reason,
      vrf: vrf || digits(row.vrf)
    });
  }
  function checkDate(tab, row, period, flagged, hint) {
    var resolved = resolveRowDate(row.date, period, hint);
    if (resolved.badYear || (resolved.year != null && (resolved.year < YEAR_MIN || resolved.year > YEAR_MAX))) {
      flag(flagged, tab, row, "year outside 2025-2027 (" + (row.date || "") + ")", digits(row.vrf));
      return "";
    }
    if (!resolved.iso) {
      flag(flagged, tab, row, "date could not be read (" + (row.date || "") + ")", digits(row.vrf));
      return "";
    }
    if (period.month && period.year && !inTabMonth(resolved.iso, period, DATE_TOLERANCE_DAYS)) {
      flag(flagged, tab, row, "date " + resolved.iso + " is outside " + period.year + "-" + pad2(period.month), digits(row.vrf));
      return "";
    }
    return resolved.iso;
  }
  function chronologicalOrder(rows) {
    function drops(order) {
      var prev = "";
      var n = 0;
      (rows || []).forEach(function (row) {
        if (emptyFormulaRow(row)) return;
        var iso = parseIso(row && row.date);
        var parts = slashParts(row && row.date);
        if (!iso && parts) {
          if (parts.a > 12 && parts.b <= 12) iso = readSlash(parts, "dmy");
          else if (parts.b > 12 && parts.a <= 12) iso = readSlash(parts, "mdy");
          else iso = readSlash(parts, order);
        }
        if (!iso) return;
        if (prev && iso < prev) n += 1;
        prev = iso;
      });
      return n;
    }
    var dmyDrops = drops("dmy");
    var mdyDrops = drops("mdy");
    if (dmyDrops === mdyDrops) return "";
    return dmyDrops < mdyDrops ? "dmy" : "mdy";
  }
  function neighborHints(rows, period) {
    var hints = [];
    var known = [];
    var i;
    for (i = 0; i < rows.length; i++) {
      var resolved = resolveRowDate(rows[i] && rows[i].date, period, null);
      known[i] = resolved.iso && (!resolved.ambiguous || (period && period.month)) ? resolved.iso : "";
    }
    for (i = 0; i < rows.length; i++) {
      var prev = "";
      var next = "";
      var p;
      for (p = i - 1; p >= 0; p--) if (known[p]) { prev = known[p]; break; }
      for (p = i + 1; p < rows.length; p++) if (known[p]) { next = known[p]; break; }
      hints[i] = { prev: prev, next: next };
    }
    return hints;
  }

  function planImport(files, portal) {
    portal = portal || {};
    var checked = portal.checked === true;
    var known = {};
    (portal.vrfs || []).forEach(function (v) {
      var no = digits(v && (v.vrf || v.vrfNo || v));
      if (no) known[no] = v;
    });
    var live = {};
    (portal.ledger || []).forEach(function (row) {
      if (!row) return;
      var no = digits(row.vrf || row.vrf_no);
      var date = parseIso(row.date || row.occurred_on) || "";
      if (no) live[no + "|" + date] = row;
    });
    var stock = [];
    var fills = [];
    var unmatched = [];
    var skipped = [];
    var flagged = [];
    var collisions = [];
    var overlaps = [];
    var columns = [];
    var ignoredFiles = [];
    var emptyRows = 0;
    var seenCollision = {};
    var withdrawalKeys = {};
    var totals = {
      purchases: 0, withdrawals: 0, fills: 0,
      purchaseLiters: 0, withdrawalLiters: 0, fillLiters: 0,
      purchaseAmount: 0, withdrawalAmount: 0, fillAmount: 0
    };

    function noteVrf(tab, row, vrf, label) {
      if (!vrf) return;
      if (!checked) {
        flag(unmatched, tab, row, label + " VRF not checked (offline)", vrf);
        return;
      }
      if (!known[vrf]) flag(unmatched, tab, row, label + " VRF not on the portal", vrf);
    }
    function noteCollision(kind, tab, row, dateIso) {
      var key = collisionKey(kind, tab, row, dateIso);
      if (!digits(row.vrf)) return;
      if (seenCollision[key]) {
        collisions.push({
          tab: tab,
          row: row.sheetRow || "",
          vrf: digits(row.vrf),
          otherRow: seenCollision[key],
          reason: "same VRF as row " + seenCollision[key]
        });
      } else {
        seenCollision[key] = row.sheetRow || "";
      }
    }
    function noteLive(tab, row, vrf, dateIso, label) {
      if (!vrf || !dateIso) return;
      if (live[vrf + "|" + dateIso] || live[vrf + "|"]) {
        overlaps.push({
          tab: tab,
          row: row.sheetRow || "",
          vrf: vrf,
          date: dateIso,
          reason: label + " overlaps live portal VRF " + vrf + " on " + dateIso + "; live entry kept"
        });
      }
    }

    (files || []).forEach(function (file) {
      var parsed = file.rows ? file : parseInput(file.text, file.name || file.tab);
      var tab = file.tab || parsed.tab || file.name || "";
      var kind = file.kind || tabKind(tab) || tabKind(file.name || "");
      if (!kind) {
        ignoredFiles.push(tab || file.name || "");
        return;
      }
      var text = file.text || parsed.text || "";
      var rows = parsed.rows || [];
      var period = tabPeriod(tab, text, rows.map(function (r) { return r && r.date; }));
      var hints = neighborHints(rows, period);
      var reserveOrder = period.month ? "" : chronologicalOrder(rows);
      if (reserveOrder) hints.forEach(function (hint) { hint.order = reserveOrder; });
      columns.push({
        tab: tab,
        amountColumn: parsed.amountColumn || file.amountColumn || "",
        dateOrder: "per-row",
        period: period.year && period.month ? period.year + "-" + pad2(period.month) : (period.year ? String(period.year) : "")
      });
      rows.forEach(function (row, idx) {
        if (!row) return;
        if (!row.sheetRow) row.sheetRow = "";
        if (emptyFormulaRow(row)) {
          emptyRows += 1;
          return;
        }
        if (kind === "purchases" || kind === "withdrawals" || kind === "fill") {
          var dateIso = checkDate(tab, row, period, flagged, hints[idx]);
          if (!dateIso) return;
          var problem = litersProblem(row, kind === "fill" ? "fill" : kind);
          if (problem) {
            flag(flagged, tab, row, problem, digits(row.vrf));
            return;
          }
        }
        if (kind === "purchases") {
          var p = purchaseRow(tab, row, dateIso);
          if (!(p.liters > 0)) {
            flag(flagged, tab, row, "purchase missing liters", p.vrf_no);
            return;
          }
          noteCollision("purchase", tab, row, dateIso);
          noteLive(tab, row, p.vrf_no, dateIso, "purchase");
          stock.push(p);
          totals.purchases += 1;
          totals.purchaseLiters += p.liters || 0;
          totals.purchaseAmount += p.amount || 0;
          noteVrf(tab, row, p.vrf_no, "purchase");
        } else if (kind === "withdrawals") {
          var w = withdrawalRow(tab, row, dateIso);
          if (!(w.liters > 0)) {
            flag(flagged, tab, row, "withdrawal missing liters", w.vrf_no);
            return;
          }
          noteCollision("withdrawal", tab, row, dateIso);
          noteLive(tab, row, w.vrf_no, dateIso, "withdrawal");
          if (w.vrf_no) withdrawalKeys[w.vrf_no + "|" + dateIso] = true;
          stock.push(w);
          totals.withdrawals += 1;
          totals.withdrawalLiters += w.liters || 0;
          totals.withdrawalAmount += w.amount || 0;
          noteVrf(tab, row, w.vrf_no, "withdrawal");
        } else if (kind === "fill") {
          if (!isFuelFill(row)) {
            skipped.push({ tab: tab, row: row.sheetRow || "", reason: "not a fuel fill", vrf: digits(row.vrf) });
            return;
          }
          var f = fillRow(tab, row, dateIso);
          if (!(f.liters > 0) || !f.unit_code) {
            flag(flagged, tab, row, "fill missing unit or liters", f.vrf_no);
            return;
          }
          noteCollision("fill", tab, row, dateIso);
          noteLive(tab, row, f.vrf_no, dateIso, "fill");
          fills.push(f);
          totals.fills += 1;
          totals.fillLiters += f.liters || 0;
          totals.fillAmount += f.amount || 0;
          noteVrf(tab, row, f.vrf_no, "fill");
        } else {
          flag(flagged, tab, row, "unrecognised tab", digits(row.vrf));
        }
      });
    });

    fills.forEach(function (fill) {
      if (!fill || !fill.data || !fill.data.reserveSource || !fill.vrf_no) return;
      if (!withdrawalKeys[fill.vrf_no + "|" + fill.occurred_on]) return;
      overlaps.push({
        tab: fill.source_tab,
        row: fill.data.sheetRow || "",
        vrf: fill.vrf_no,
        date: fill.occurred_on,
        reason: "Fuel-Reserve fill overlaps reserve withdrawal; fill kept for history only, no second stock movement"
      });
    });

    return {
      stock: stock,
      fills: fills,
      unmatched: unmatched,
      skipped: skipped,
      flagged: flagged,
      collisions: collisions,
      overlaps: overlaps,
      columns: columns,
      ignoredFiles: ignoredFiles,
      emptyRows: emptyRows,
      totals: totals,
      tankBalance: totals.purchaseLiters - totals.withdrawalLiters,
      overwritePortalVrfs: false,
      portalChecked: checked
    };
  }

  function summarize(plan) {
    var t = plan.totals;
    var lines = [
      "Sheet history import",
      "Purchases: " + t.purchases + "  liters " + t.purchaseLiters + "  amount " + t.purchaseAmount,
      "Withdrawals: " + t.withdrawals + "  liters " + t.withdrawalLiters + "  amount " + t.withdrawalAmount,
      "Tank balance: " + plan.tankBalance + " L",
      "Fills: " + t.fills + "  liters " + t.fillLiters + "  amount " + t.fillAmount,
      "Flagged: " + (plan.flagged || []).length,
      "Unmatched: " + plan.unmatched.length,
      "Skipped non-fuel: " + plan.skipped.length,
      "Collisions: " + (plan.collisions || []).length,
      "Overlaps: " + (plan.overlaps || []).length,
      "Empty formula rows skipped: " + (plan.emptyRows || 0),
      "Ignored files: " + ((plan.ignoredFiles || []).length),
      "Portal VRF amounts and statuses are not overwritten."
    ];
    var byTab = {};
    (plan.flagged || []).forEach(function (row) {
      var tab = row.tab || "—";
      if (!byTab[tab]) byTab[tab] = {};
      var reason = String(row.reason || "flagged").replace(/\s*\(.*\)$/, "");
      reason = reason.replace(/^date \d{4}-\d{2}-\d{2} is outside /, "date outside ");
      byTab[tab][reason] = (byTab[tab][reason] || 0) + 1;
    });
    Object.keys(byTab).sort().forEach(function (tab) {
      lines.push("Rejected " + tab + ":");
      Object.keys(byTab[tab]).sort().forEach(function (reason) {
        lines.push("  " + reason + ": " + byTab[tab][reason]);
      });
    });
    (plan.columns || []).forEach(function (col) {
      lines.push("  tab " + col.tab + "  amount column " + (col.amountColumn || "—") +
        "  date order " + col.dateOrder + (col.period ? "  period " + col.period : ""));
    });
    function dump(title, rows) {
      (rows || []).forEach(function (row) {
        lines.push("  " + title + " " + row.tab + " row " + (row.row || "—") +
          " VRF " + (row.vrf || "—") + " — " + row.reason);
      });
    }
    dump("flagged", plan.flagged);
    dump("unmatched", plan.unmatched);
    dump("skipped", plan.skipped);
    dump("collision", plan.collisions);
    dump("overlap", plan.overlaps);
    return lines.join("\n");
  }

  return {
    TAB_ALIASES: TAB_ALIASES,
    FIELD_ALIASES: FIELD_ALIASES,
    tabKind: tabKind,
    tabPeriod: tabPeriod,
    parseCsv: parseCsv,
    parseInput: parseInput,
    dateKey: dateKey,
    resolveRowDate: resolveRowDate,
    resolveDate: resolveDate,
    expectedTab: expectedTab,
    emptyFormulaRow: emptyFormulaRow,
    isFuelFill: isFuelFill,
    litersProblem: litersProblem,
    planImport: planImport,
    summarize: summarize,
    importKey: importKey
  };
});
