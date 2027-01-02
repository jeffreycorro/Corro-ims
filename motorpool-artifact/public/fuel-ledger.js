"use strict";

/**
 * Fuel tank stock ledger.
 *
 * Replaces the Motorpool Report workbook's FUEL RESERVE Purchases and
 * Withdrawals tabs. Live rows come from the VRF ledger (FUEL-BULK lots and
 * FUEL-RES draws). Imported sheet rows fill gaps the portal never stored.
 * A voided withdrawal stays on the ledger marked VOID. Its WS number is
 * never reused and the litres go back on hand.
 *
 * Nothing in this file writes a record.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.FuelLedger = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  var stock = (root && root.StockFifo) || (typeof require === "function" ? require("./stock-fifo.js") : null);
  var wsApi = (root && root.WsNumber) || (typeof require === "function" ? require("./ws-number.js") : null);

  function num(v) {
    if (v == null || String(v).trim() === "") return null;
    var n = parseFloat(String(v).replace(/[₱,\s]/g, ""));
    return isFinite(n) ? n : null;
  }
  function digits(v) {
    return String(v == null ? "" : v).replace(/\D/g, "");
  }
  function upper(v) {
    return String(v == null ? "" : v).trim().toUpperCase();
  }
  function dateKey(v) {
    var s = String(v || "");
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + "-" + m[2] + "-" + m[3];
    var t = Date.parse(s);
    if (isFinite(t)) return new Date(t).toISOString().slice(0, 10);
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (m) {
      var y = m[3].length === 2 ? "20" + m[3] : m[3];
      return y + "-" + String(m[1]).padStart(2, "0") + "-" + String(m[2]).padStart(2, "0");
    }
    return "";
  }
  function inRange(date, from, to) {
    var d = dateKey(date);
    if (!d) return !from && !to;
    if (from && d < dateKey(from)) return false;
    if (to && d > dateKey(to)) return false;
    return true;
  }
  function voidStatus(st) {
    st = String(st || "").trim().toLowerCase();
    return st === "cancelled" || st === "canceled" || st === "not bought" ||
      st === "void" || st === "voided" || st === "duplicate";
  }
  function csvCell(v) {
    var s = v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function livePurchases(src) {
    var rows = [];
    var seen = {};
    (src.lines || []).forEach(function (line, i) {
      if (!line || !stock) return;
      if (stock.lineRole(line) !== "drum-in") return;
      if (voidStatus(line.vstatus || line.status) || line.notBought) return;
      var litres = stock.fuelLineLitres(line, "drum-in");
      if (!(litres > 0)) return;
      var vrf = digits(line.vrf);
      var id = "live-in:" + (vrf || i);
      if (seen[id]) return;
      seen[id] = true;
      var price = num(line.price);
      var amount = num(line.total);
      if (amount == null && price != null) amount = litres * price;
      if (price == null && amount != null && litres) price = amount / litres;
      rows.push({
        id: id,
        kind: "purchase",
        date: dateKey(line.date),
        supplier: line.supplier || "",
        liters: litres,
        pricePerL: price,
        amount: amount,
        vrf: vrf,
        billRef: line.billRef || line.frsNo || line.notes || "",
        wsNo: "",
        vehicle: line.veh || "AV",
        status: "posted",
        source: "ledger",
        voided: false
      });
    });
    (src.purchases || []).forEach(function (row, i) {
      if (!row) return;
      var vrf = digits(row.vrf);
      var id = "purchases:" + (vrf || i);
      if (vrf && seen["live-in:" + vrf]) return;
      var litres = num(row.liters);
      if (litres == null) litres = num(row.litres);
      if (!(litres > 0)) return;
      var price = num(row.pricePerL);
      var amount = num(row.total);
      if (amount == null && price != null) amount = litres * price;
      rows.push({
        id: id,
        kind: "purchase",
        date: dateKey(row.date),
        supplier: row.supplier || "",
        liters: litres,
        pricePerL: price,
        amount: amount,
        vrf: vrf,
        billRef: row.remarks || row.billRef || "",
        wsNo: "",
        vehicle: "AV",
        status: "posted",
        source: "purchases",
        voided: false
      });
    });
    return rows;
  }

  function liveWithdrawals(src) {
    var rows = [];
    var seen = {};
    function add(partial) {
      var key = partial.wsNo || ("vrf:" + partial.vrf + ":" + (partial.vehicle || "") + ":" + (partial.date || ""));
      if (seen[key]) {
        if (partial.voided) seen[key].voided = true;
        if (partial.wsNo && !seen[key].wsNo) seen[key].wsNo = partial.wsNo;
        return;
      }
      seen[key] = partial;
      rows.push(partial);
    }
    (src.lines || []).forEach(function (line, i) {
      if (!line || !stock) return;
      if (stock.lineRole(line) !== "drum-out") return;
      var litres = stock.fuelLineLitres(line, "drum-out");
      if (!(litres > 0) && !voidStatus(line.vstatus)) return;
      var vrf = digits(line.vrf);
      var wsNo = wsApi ? wsApi.canonicalWsNo(line.wsNo) : String(line.wsNo || "");
      add({
        id: "live-out:" + (line.id || vrf || i),
        kind: "withdrawal",
        date: dateKey(line.date),
        supplier: "FUEL RESERVE",
        liters: litres || 0,
        pricePerL: num(line.price),
        amount: num(line.total),
        vrf: vrf,
        billRef: "",
        wsNo: wsNo,
        vehicle: line.veh || "",
        project: line.project || "",
        status: voidStatus(line.vstatus) ? "void" : "posted",
        source: "ledger",
        voided: voidStatus(line.vstatus)
      });
    });
    (src.reserves || []).forEach(function (reserve) {
      if (!reserve || !stock) return;
      if (stock.reserveRole(reserve) !== "drum-out") return;
      var st = String(reserve.status || "");
      if (st === "Requested" || st === "Rejected" || st === "Draft") return;
      var vrf = digits(reserve.vrfNo || reserve.vrf);
      var already = rows.some(function (r) { return r.vrf && r.vrf === vrf; });
      if (already) {
        rows.forEach(function (r) {
          if (r.vrf === vrf && !r.wsNo) r.wsNo = wsApi ? wsApi.canonicalWsNo(reserve.wsNo) : (reserve.wsNo || "");
          if (r.vrf === vrf && voidStatus(reserve.status)) {
            r.voided = true;
            r.status = "void";
          }
        });
        return;
      }
      var litres = stock.fuelLineLitres(reserve, "drum-out");
      add({
        id: "reserve:" + (reserve.no || vrf),
        kind: "withdrawal",
        date: dateKey(reserve.date),
        supplier: "FUEL RESERVE",
        liters: litres || 0,
        pricePerL: num(reserve.pricePerL),
        amount: num(reserve.budget),
        vrf: vrf,
        billRef: "",
        wsNo: wsApi ? wsApi.canonicalWsNo(reserve.wsNo) : String(reserve.wsNo || ""),
        vehicle: reserve.veh || "",
        project: reserve.project || "",
        status: voidStatus(reserve.status) ? "void" : "posted",
        source: "reserve",
        voided: voidStatus(reserve.status)
      });
    });
    (src.withdrawals || []).forEach(function (row, i) {
      if (!row) return;
      var vrf = digits(row.vrf);
      if (vrf && rows.some(function (r) { return r.vrf === vrf; })) return;
      var litres = num(row.liters);
      if (litres == null) litres = num(row.litres);
      if (!(litres > 0)) return;
      add({
        id: "withdrawals:" + (vrf || i),
        kind: "withdrawal",
        date: dateKey(row.date),
        supplier: "FUEL RESERVE",
        liters: litres,
        pricePerL: num(row.rate),
        amount: num(row.cost),
        vrf: vrf,
        billRef: "",
        wsNo: wsApi ? wsApi.canonicalWsNo(row.wsNo) : String(row.wsNo || ""),
        vehicle: row.vehicle || row.veh || "",
        project: row.project || "",
        status: "posted",
        source: "withdrawals",
        voided: false
      });
    });
    return rows;
  }

  function importedRows(list) {
    return (list || []).map(function (row, i) {
      if (!row) return null;
      var kind = row.kind === "withdrawal" || row.kind === "purchase" ? row.kind : (row.ws_no || row.wsNo ? "withdrawal" : "purchase");
      var voided = row.status === "void" || row.voided === true;
      return {
        id: row.id || ("import:" + i),
        kind: kind,
        date: dateKey(row.occurred_on || row.date),
        supplier: row.supplier || (kind === "withdrawal" ? "FUEL RESERVE" : ""),
        liters: num(row.liters) || 0,
        pricePerL: num(row.price_per_l != null ? row.price_per_l : row.pricePerL),
        amount: num(row.amount),
        vrf: digits(row.vrf_no || row.vrf),
        billRef: row.bill_ref || row.billRef || "",
        wsNo: wsApi ? wsApi.canonicalWsNo(row.ws_no || row.wsNo) : String(row.ws_no || row.wsNo || ""),
        vehicle: row.vehicle || "",
        project: row.project || "",
        status: voided ? "void" : "posted",
        source: row.source || "import",
        voided: voided
      };
    }).filter(Boolean);
  }

  function mergeImported(live, imported) {
    var byVrfKind = {};
    live.forEach(function (row) {
      if (row.vrf) byVrfKind[row.kind + ":" + row.vrf + ":" + (row.date || "")] = row;
      if (row.vrf) byVrfKind[row.kind + ":" + row.vrf] = row;
    });
    var extra = [];
    var overlaps = [];
    imported.forEach(function (row) {
      var dated = row.vrf ? row.kind + ":" + row.vrf + ":" + (row.date || "") : "";
      var loose = row.vrf ? row.kind + ":" + row.vrf : "";
      var liveRow = (dated && byVrfKind[dated]) || (loose && byVrfKind[loose]) || null;
      if (liveRow) {
        if (!liveRow.wsNo && row.wsNo) liveRow.wsNo = row.wsNo;
        if (!liveRow.billRef && row.billRef) liveRow.billRef = row.billRef;
        if (row.voided) {
          liveRow.voided = true;
          liveRow.status = "void";
        }
        overlaps.push({
          vrf: row.vrf,
          date: row.date || "",
          kind: row.kind,
          reason: "imported " + row.kind + " overlaps live portal VRF " + row.vrf + "; live entry kept"
        });
        return;
      }
      extra.push(row);
    });
    mergeImported.overlaps = overlaps;
    return live.concat(extra);
  }

  function sortRows(rows) {
    return rows.slice().sort(function (a, b) {
      var da = a.date || "";
      var db = b.date || "";
      if (da !== db) return da < db ? -1 : 1;
      if (a.kind !== b.kind) return a.kind === "purchase" ? -1 : 1;
      return String(a.vrf || a.id).localeCompare(String(b.vrf || b.id));
    });
  }

  function applyFifo(rows) {
    if (!stock) {
      return { rows: rows, onHand: 0, onHandValue: 0, shortfall: 0, purchasedL: 0, consumedL: 0, costOfUse: 0 };
    }
    var lots = [];
    var draws = [];
    rows.forEach(function (row) {
      if (row.kind === "purchase" && !row.voided && row.liters > 0) {
        lots.push({
          date: row.date,
          liters: row.liters,
          pricePerL: row.pricePerL || (row.amount && row.liters ? row.amount / row.liters : 0),
          vrf: row.vrf,
          rate: row.pricePerL || 0
        });
      } else if (row.kind === "withdrawal" && !row.voided && row.liters > 0) {
        draws.push({ date: row.date, liters: row.liters, vrf: row.vrf, id: row.id });
      }
    });
    var book = stock.fifoConsume(lots, draws);
    var costById = {};
    book.draws.forEach(function (d) { costById[d.id] = d; });
    var running = 0;
    var valued = rows.map(function (row) {
      var next = Object.assign({}, row);
      if (row.kind === "purchase" && !row.voided) running += row.liters || 0;
      if (row.kind === "withdrawal" && !row.voided) {
        running -= row.liters || 0;
        var costed = costById[row.id];
        if (costed) {
          next.fifoCost = costed.fifoCost;
          next.fifoRate = costed.fifoRate;
          next.amount = next.amount != null ? next.amount : costed.fifoCost;
          next.pricePerL = next.pricePerL != null ? next.pricePerL : costed.fifoRate;
        }
      }
      if (row.voided) {
        next.fifoCost = 0;
        next.fifoRate = 0;
      }
      next.runningLiters = running;
      return next;
    });
    return {
      rows: valued,
      onHand: book.onHand,
      onHandValue: book.onHandValue,
      shortfall: book.shortfall,
      purchasedL: book.purchasedL,
      purchasedValue: book.purchasedValue,
      consumedL: book.consumedL,
      costOfUse: book.costOfUse,
      lots: book.lots
    };
  }

  function buildLedger(src, opts) {
    src = src || {};
    opts = opts || {};
    var live = livePurchases(src).concat(liveWithdrawals(src));
    var imported = importedRows(src.imported || src.stockRows || []);
    var mergedLive = mergeImported(live, imported);
    var overlaps = mergeImported.overlaps || [];
    var merged = sortRows(mergedLive);
    var book = applyFifo(merged);
    var filtered = book.rows.filter(function (row) {
      return inRange(row.date, opts.from, opts.to);
    });
    return {
      rows: filtered,
      allRows: book.rows,
      onHand: book.onHand,
      onHandValue: book.onHandValue,
      shortfall: book.shortfall,
      purchasedL: book.purchasedL,
      purchasedValue: book.purchasedValue,
      consumedL: book.consumedL,
      costOfUse: book.costOfUse,
      lots: book.lots,
      overlaps: overlaps
    };
  }

  function ledgerCsv(rows) {
    var head = [
      "Date", "Kind", "VRF", "WS", "Status", "Supplier", "Vehicle", "Project",
      "Liters", "Price per L", "Amount", "FIFO cost", "Running liters", "Bill ref", "Source"
    ];
    var lines = [head.join(",")];
    (rows || []).forEach(function (row) {
      lines.push([
        row.date || "",
        row.kind || "",
        row.vrf || "",
        row.wsNo || "",
        row.voided ? "VOID" : (row.status || ""),
        row.supplier || "",
        row.vehicle || "",
        row.project || "",
        row.liters != null ? row.liters : "",
        row.pricePerL != null ? row.pricePerL : "",
        row.amount != null ? row.amount : "",
        row.fifoCost != null ? row.fifoCost : "",
        row.runningLiters != null ? row.runningLiters : "",
        row.billRef || "",
        row.source || ""
      ].map(csvCell).join(","));
    });
    return lines.join("\r\n") + "\r\n";
  }

  function fillsCsv(rows) {
    var head = ["Date", "Unit", "VRF", "Liters", "Odometer", "Prev odo", "km/L", "L/hr", "Amount", "Supplier", "Tab"];
    var lines = [head.join(",")];
    (rows || []).forEach(function (row) {
      lines.push([
        row.occurred_on || row.date || "",
        row.unit_code || row.unit || "",
        row.vrf_no || row.vrf || "",
        row.liters != null ? row.liters : "",
        row.odo != null ? row.odo : "",
        row.prev_odo != null ? row.prev_odo : "",
        row.km_per_l != null ? row.km_per_l : "",
        row.l_per_hr != null ? row.l_per_hr : "",
        row.amount != null ? row.amount : "",
        row.supplier || "",
        row.source_tab || row.sourceTab || ""
      ].map(csvCell).join(","));
    });
    return lines.join("\r\n") + "\r\n";
  }

  return {
    dateKey: dateKey,
    inRange: inRange,
    voidStatus: voidStatus,
    buildLedger: buildLedger,
    ledgerCsv: ledgerCsv,
    fillsCsv: fillsCsv
  };
});
