"use strict";

/**
 * Fuel-reserve and parts-store stock.
 *
 * The stock card is driven by VRF ledger lines. fuel/purchases and
 * fuel/withdrawals stopped being written on 4 Sep 2026, so a new VRF never
 * moved those lists. Lots are AV fuel lines and real drum deliveries
 * (FUEL-BULK). Draws are FUEL RESERVE / FUEL-RES lines, one per ledger
 * row. An approved reserve withdrawal comes off the drums when the VRF
 * is approved. Liquidation does not take those litres off a second time.
 * If the liquidated litres differ, that figure is the one that counts.
 * Two fills that share a VRF number both count. The same row id stored
 * twice counts once. A cancelled or not-bought VRF releases its litres.
 * A station fill (FUEL-STN) is a cash purchase and is neither a lot nor a draw.
 *
 * Purchases and withdrawals are still read, but only for a VRF that has no
 * ledger line of that kind. A delivery that is already on the ledger is not
 * taken from the purchases list as well. Sheet number 5840 is ledger:5798
 * (AV, 860 L) and is not inserted again. VRF 5787 stays at the litres on
 * the ledger (1,940 L). Nothing here rewrites a stored row.
 *
 * fifoConsume is the existing oldest-litres-first rule. Parts issues use
 * the same rule per item. Nothing in this file writes a record.
 *
 * A Receive items (IN) row is an extra store-in lot. foldReceipts adds it
 * beside the VRF lines. A receipt whose reference is a VRF that already
 * has a store-in line for the same item is not added again. A voided
 * receipt is left out, which reverses it. Fuel drum maths are unchanged.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.StockFifo = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var LITRE_UNIT = { l: 1, lt: 1, ltr: 1, liter: 1, litre: 1, liters: 1, litres: 1 };
  var STORE_SUPPLIER = "MOTORPOOL INVENTORY";
  var RESERVE_SUPPLIER = "FUEL RESERVE";

  function num(v) {
    if (v == null || String(v).trim() === "") return null;
    var n = parseFloat(String(v).replace(/,/g, ""));
    return isFinite(n) ? n : null;
  }
  function upper(v) {
    return String(v == null ? "" : v).trim().toUpperCase();
  }
  function isFuelCat(text) {
    return /^\s*fuel\s*[—–-]/i.test(text == null ? "" : text);
  }
  function isLitreUnit(unit) {
    return !!LITRE_UNIT[String(unit || "").trim().toLowerCase()];
  }
  function digits(vrf) {
    var d = String(vrf == null ? "" : vrf).replace(/\D/g, "");
    return d;
  }
  function dateKey(v) {
    var s = String(v || "");
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + m[2] + m[3];
    var t = Date.parse(s);
    if (isFinite(t)) return new Date(t).toISOString().slice(0, 10).replace(/-/g, "");
    return "00000000";
  }
  function closedLine(line) {
    if (!line || line.notBought) return true;
    var s = String(line.vstatus || line.status || "").trim().toLowerCase();
    return s === "cancelled" || s === "canceled" || s === "duplicate" ||
      s === "not bought" || s === "rejected" || s === "archived";
  }
  function drawLiquidated(x) {
    if (!x) return false;
    if (x.liq && x.liq.at) return true;
    if (x.liquidatedAt) return true;
    var s = String(x.vstatus || "").trim().toLowerCase();
    if (x.vstatus != null && s === "") return true;            // old workbook line: no status = settled
    return s === "closed" || s === "liquidated";
  }
  function statusKey(x) {
    if (!x) return "";
    if (x.vstatus != null && String(x.vstatus).trim() !== "") return String(x.vstatus).trim().toLowerCase();
    return String(x.status || "").trim().toLowerCase();
  }
  /* Approved litres leave the drums at approval. A settled line is the
     liquidated figure. Cancelled and Not bought are closedLine and do not count. */
  function drawSettled(x) {
    if (!x) return false;
    if (drawLiquidated(x)) return true;
    var s = statusKey(x);
    return s === "closed" || s === "liquidated" || s === "variance pending";
  }
  function drawCounts(x) {
    if (!x || closedLine(x)) return false;
    if (drawLiquidated(x)) return true;
    var s = statusKey(x);
    return s === "approved" || s === "open" || s === "flagged" || s === "posted" ||
      s === "legacy" || s === "variance pending" || s === "closed" || s === "liquidated";
  }
  function liveReserve(reserve) {
    var s = String(reserve && reserve.status || "").trim().toLowerCase();
    return s === "approved" || s === "closed" || s === "flagged";
  }

  function workOf(line, header) {
    return upper((line && line.work) || (header && header.work));
  }
  function vehOf(line, header) {
    return upper((line && line.veh) || (header && header.veh));
  }
  function supplierOf(line) {
    return upper(line && line.supplier);
  }
  function fuelish(line, header) {
    var work = workOf(line, header);
    return isFuelCat(line && line.cat) || work === "FUEL-RES" || work === "FUEL-STN" || work === "FUEL-BULK";
  }

  /* drum-in | drum-out | station | store-in | store-out | other */
  function lineRole(line, header) {
    line = line || {};
    var work = workOf(line, header);
    var sup = supplierOf(line);
    var veh = vehOf(line, header);
    var fuel = fuelish(line, header);
    var reserveDraw = sup === RESERVE_SUPPLIER || work === "FUEL-RES";
    var station = work === "FUEL-STN";
    var bulk = work === "FUEL-BULK";
    if (fuel && bulk) return "drum-in";
    if (fuel && reserveDraw) return "drum-out";
    if (fuel && veh === "AV") return "drum-in";
    if (fuel && station) return "station";
    if (fuel && sup && sup !== RESERVE_SUPPLIER && veh !== "AV") return "station";
    if (!fuel && sup === STORE_SUPPLIER) return "store-out";
    if (!fuel && (veh === "AV" || work === "STOCK") && sup !== STORE_SUPPLIER) return "store-in";
    return "other";
  }

  function reserveRole(reserve) {
    if (!reserve) return "other";
    var work = upper(reserve.work);
    var kind = String(reserve.kind || "");
    var veh = upper(reserve.veh);
    if (work === "FUEL-STN" || kind === "job" && work === "FUEL-STN") return "station";
    if (work === "FUEL-STN") return "station";
    if (work === "FUEL-RES" || kind === "fuel-issue") {
      if (work === "FUEL-BULK") return "drum-in";
      if (work === "FUEL-STN") return "station";
      return "drum-out";
    }
    if (work === "FUEL-BULK") return "drum-in";
    if (kind === "fuel-bulk" && veh === "AV") return "drum-in";
    if (kind === "fuel-bulk") return "station";
    if (veh === "AV" && isFuelCat(reserve.cat)) return "drum-in";
    return "other";
  }

  function priceInputMode(line, header) {
    var role = lineRole(line, header);
    if (role === "drum-out" || role === "store-out") return "auto";
    if (role === "drum-in" || role === "store-in") return "required";
    return "enter";
  }

  function missingPrice(line, header) {
    if (priceInputMode(line, header) !== "required") return false;
    if (!line || !String(line.cat || line.item || "").trim()) return false;
    var price = num(line.price);
    return !(price > 0);
  }

  /**
   * Litres on a fuel line. A litre unit uses qty. A drum line whose unit was
   * left blank or "pc" still counts when qty × a per-litre price matches the
   * total. qty 1 at a peso lump (5787, a ₱400 station line) does not.
   * This does not change the stored unit.
   */
  function fuelLineLitres(line, role) {
    line = line || {};
    if (isLitreUnit(line.unit)) {
      var qUnit = num(line.qty);
      if (qUnit != null && qUnit > 0) return qUnit;
    }
    var named = line.liters != null && line.liters !== "" ? num(line.liters) : null;
    if (named != null && named > 0 && (isLitreUnit(line.unit) || role === "drum-in" || role === "drum-out")) {
      if (isLitreUnit(line.unit) || (line.liters !== "" && line.liters != null && !isReserveHeader(line))) return named;
    }
    if (role !== "drum-in" && role !== "drum-out") return 0;
    var qty = num(line.qty);
    var price = num(line.price);
    if (price == null) price = num(line.pricePerL);
    var total = num(line.total);
    if (qty != null && qty > 1 && price != null && price >= 40 && price <= 200) {
      if (total == null || Math.abs(qty * price - total) <= 1.01) return qty;
    }
    var asked = num(line.litres);
    if ((qty == null || qty <= 0) && asked != null && asked > 0) return asked;
    return 0;
  }
  function isReserveHeader(line) {
    return line.draftLines != null || (line.litres != null && line.qty == null && line.liters == null);
  }

  function qtyLooksLikePesos(line) {
    line = line || {};
    var fuel = fuelish(line);
    if (!fuel) return { flag: false, label: "" };
    var qty = num(line.qty);
    var price = num(line.price);
    if (qty === 1 && price != null && price >= 200) {
      return {
        flag: true,
        label: "Quantity is 1 and the price looks like a peso total. Enter the litres. A delivery also needs the price per litre."
      };
    }
    if (!isLitreUnit(line.unit) && qty != null && qty >= 500) {
      return {
        flag: true,
        label: "This quantity looks like pesos. Fuel lines are in litres."
      };
    }
    if (qty != null && qty >= 3000) {
      return {
        flag: true,
        label: "This quantity looks like pesos. Enter the litres, not the peso amount."
      };
    }
    return { flag: false, label: "" };
  }

  function lotRate(line, litres) {
    var total = num(line.total);
    var price = num(line.price);
    if (price == null) price = num(line.pricePerL);
    if (litres > 0 && total != null && total > 0 && (price == null || price > 500)) return total / litres;
    if (price != null && price > 0 && price <= 500) return price;
    if (litres > 0 && total != null && total > 0) return total / litres;
    return 0;
  }

  function emptyBook() {
    return { lots: [], draws: [] };
  }

  function fuelMovements(src) {
    src = src || {};
    var lots = [];
    var lotMap = {};
    var draws = [];
    var drawMap = {};
    var liveVrf = {};
    var deadVrf = {};

    function lotId(vrf, date) {
      return digits(vrf) || ("d-" + dateKey(date));
    }
    function drawId(vrf, date, veh) {
      return digits(vrf) || ("w-" + dateKey(date) + "-" + upper(veh));
    }
    /* Two fills can share a VRF number. They are different rows. A true
       duplicate is the same row id stored twice (the approved copy and the
       liquidated copy). Collapsing by VRF number drops the second fill. */
    function explicitRowId(line) {
      if (!line) return "";
      var fields = ["id", "rowId", "lineId", "lineKey"];
      var i;
      for (i = 0; i < fields.length; i++) {
        var v = line[fields[i]];
        if (v != null && String(v).trim() !== "") return String(v).trim();
      }
      return "";
    }
    function ledgerDrawKey(line, index) {
      var row = explicitRowId(line);
      if (row) return "row:" + row;
      return "line:" + index;
    }
    function vrfKey(vrf, date, veh) {
      return digits(vrf) || drawId(vrf, date, veh);
    }
    function addLot(id, partial) {
      if (!lotMap[id]) {
        lotMap[id] = {
          id: id, vrf: partial.vrf || "", date: partial.date || "",
          liters: 0, value: 0, rate: 0, total: 0,
          source: partial.source || "", seenLedger: false, supplier: partial.supplier || ""
        };
        lots.push(lotMap[id]);
      }
      var lot = lotMap[id];
      if (partial.seenLedger) lot.seenLedger = true;
      if (partial.reserveNo != null && String(partial.reserveNo) !== "") lot.reserveNo = partial.reserveNo;
      if (partial.ledgerTotal > 0) lot.ledgerTotal = partial.ledgerTotal;
      if (partial.date && (!lot.date || dateKey(partial.date) < dateKey(lot.date))) lot.date = partial.date;
      if (partial.source && !lot.source) lot.source = partial.source;
      if (partial.frsNo && !lot.frsNo) lot.frsNo = partial.frsNo;
      if (!(partial.liters > 0)) return lot;
      lot.value += partial.liters * (partial.rate || 0);
      lot.liters += partial.liters;
      lot.total = lot.value;
      lot.rate = lot.liters ? lot.value / lot.liters : 0;
      lot.pricePerL = lot.rate;
      return lot;
    }
    function addDraw(id, partial) {
      if (!drawMap[id]) {
        drawMap[id] = {
          id: id, vrf: partial.vrf || "", date: partial.date || "",
          liters: 0, vehicle: partial.vehicle || "", source: partial.source || "",
          fromLedger: false, reserve: partial.reserve || "", settled: false
        };
        draws.push(drawMap[id]);
      }
      var draw = drawMap[id];
      if (partial.fromLedger) draw.fromLedger = true;
      if (partial.date && (!draw.date || dateKey(partial.date) < dateKey(draw.date))) draw.date = partial.date;
      if (!(partial.liters > 0)) return draw;
      /* This key is one row. A repeated row id does not add litres again.
         When the liquidated copy disagrees with the approved copy, the
         liquidated litres replace it. */
      if (partial.fromLedger && draw.fromLedger && draw.liters > 0) {
        if (partial.settled && !draw.settled) {
          draw.liters = partial.liters;
          draw.settled = true;
          return draw;
        }
        if (partial.settled) draw.settled = true;
        return draw;
      }
      draw.liters += partial.liters;
      if (partial.settled) draw.settled = true;
      return draw;
    }

    (src.lines || []).forEach(function (line, index) {
      if (!line) return;
      var role = lineRole(line);
      if (closedLine(line)) {
        if (role === "drum-out") deadVrf[vrfKey(line.vrf, line.date, line.veh)] = true;
        return;
      }
      var id = lotId(line.vrf, line.date);
      if (role === "drum-in") {
        var litres = fuelLineLitres(line, "drum-in");
        addLot(id, {
          vrf: line.vrf, date: line.date, liters: litres, rate: lotRate(line, litres),
          source: "ledger", seenLedger: true, supplier: line.supplier || "",
          ledgerTotal: num(line.total) || 0, frsNo: line.frsNo || ""
        });
      } else if (role === "drum-out") {
        /* Approved reserve litres come off at approval. Liquidation does not
           take them off again. Old workbook lines with no status still count.
           A Fuel-screen withdrawal counts only when this VRF is not already here. */
        if (!drawCounts(line)) return;
        var outL = fuelLineLitres(line, "drum-out");
        addDraw(ledgerDrawKey(line, index), {
          vrf: line.vrf, date: line.date, liters: outL, vehicle: line.veh || "",
          source: "ledger", fromLedger: true, reserve: line.reserve || "",
          settled: drawSettled(line)
        });
        liveVrf[vrfKey(line.vrf, line.date, line.veh)] = true;
      }
    });

    (src.reserves || []).forEach(function (reserve) {
      if (!reserve) return;
      var role = reserveRole(reserve);
      var vrf = reserve.vrfNo || reserve.vrf || "";
      if (closedLine(reserve)) {
        if (role === "drum-out") deadVrf[vrfKey(vrf, reserve.date, reserve.veh)] = true;
        return;
      }
      if (!liveReserve(reserve)) return;
      if (role === "drum-in") {
        var id = lotId(vrf, reserve.date);
        if (lotMap[id] && lotMap[id].seenLedger) return;
        var litres = fuelLineLitres(reserve, "drum-in");
        if (!(litres > 0) && reserve.draftLines) {
          (reserve.draftLines || []).forEach(function (line) {
            if (line && lineRole(line, reserve) === "drum-in") litres += fuelLineLitres(line, "drum-in");
          });
        }
        addLot(id, {
          vrf: vrf, date: reserve.date, liters: litres, reserveNo: reserve.no,
          rate: lotRate({ price: reserve.pricePerL, total: reserve.budget, pricePerL: reserve.pricePerL }, litres),
          source: "reserve", seenLedger: false
        });
      } else if (role === "drum-out") {
        if (!drawCounts(reserve)) return;   /* a request takes nothing off the drums */
        var did = vrfKey(vrf, reserve.date, reserve.veh);
        /* Ledger rows already hold this VRF, one draw per row id. */
        if (liveVrf[did]) return;
        var outL = fuelLineLitres(reserve, "drum-out");
        if (!(outL > 0) && reserve.draftLines) {
          (reserve.draftLines || []).forEach(function (line) {
            if (!line || closedLine(line)) return;
            if (lineRole(line, reserve) !== "drum-out") return;
            outL += fuelLineLitres(line, "drum-out");
          });
        }
        addDraw(did, {
          vrf: vrf, date: reserve.date, liters: outL,
          vehicle: reserve.veh || "", source: "reserve", fromLedger: false,
          reserve: reserve.no || "", settled: drawSettled(reserve)
        });
      }
    });

    (src.purchases || []).forEach(function (row) {
      if (!row) return;
      var id = lotId(row.vrf, row.date);
      if (lotMap[id] && lotMap[id].seenLedger) return;
      var litres = num(row.liters);
      if (litres == null) litres = num(row.litres);
      if (!(litres > 0)) return;
      var rate = num(row.pricePerL);
      if (!(rate > 0) && num(row.total) > 0) rate = num(row.total) / litres;
      addLot(id, {
        vrf: row.vrf, date: row.date, liters: litres, rate: rate || 0,
        source: "purchases", seenLedger: false, supplier: row.supplier || ""
      });
    });

    (src.withdrawals || []).forEach(function (row) {
      if (!row) return;
      var id = drawId(row.vrf, row.date, row.vehicle || row.veh);
      var vkey = vrfKey(row.vrf, row.date, row.vehicle || row.veh);
      if (liveVrf[vkey]) return;
      if (deadVrf[vkey]) return;
      if (drawMap[id] && drawMap[id].liters > 0) return;
      var litres = num(row.liters);
      if (litres == null) litres = num(row.litres);
      if (!(litres > 0)) return;
      if (drawMap[id]) {
        drawMap[id].liters += litres;
        if (!drawMap[id].date) drawMap[id].date = row.date || "";
        return;
      }
      addDraw(id, {
        vrf: row.vrf, date: row.date, liters: litres,
        vehicle: row.vehicle || row.veh || "", source: "withdrawals", fromLedger: false
      });
    });

    var outLots = lots.filter(function (lot) { return lot.liters > 0; });
    var outDraws = draws.filter(function (draw) { return draw.liters > 0; });
    return { lots: outLots, draws: outDraws };
  }

  function fifoConsume(lotsIn, drawsIn) {
    var lots = (lotsIn || []).slice().filter(function (p) { return p && p.liters > 0; })
      .sort(function (a, b) { return dateKey(a.date) < dateKey(b.date) ? -1 : dateKey(a.date) > dateKey(b.date) ? 1 : 0; })
      .map(function (p) {
        var rate = p.pricePerL || p.rate || ((p.total && p.liters) ? p.total / p.liters : 0) || 0;
        return { date: p.date, left: p.liters, rate: rate, vrf: p.vrf, liters: p.liters, source: p.source || "", frsNo: p.frsNo || "" };
      });
    var draws = (drawsIn || []).slice().filter(function (w) { return w && w.liters > 0; })
      .sort(function (a, b) { return dateKey(a.date) < dateKey(b.date) ? -1 : dateKey(a.date) > dateKey(b.date) ? 1 : 0; });
    var li = 0, costed = [], short = 0;
    draws.forEach(function (w) {
      var need = w.liters, cost = 0;
      while (need > 0.0001 && li < lots.length) {
        if (lots[li].left <= 0.0001) { li += 1; continue; }
        var take = Math.min(need, lots[li].left);
        cost += take * lots[li].rate;
        lots[li].left -= take;
        need -= take;
      }
      if (need > 0.0001) short += need;
      costed.push(Object.assign({}, w, { fifoCost: cost, fifoRate: w.liters ? cost / w.liters : 0 }));
    });
    var onHand = 0, onHandValue = 0, purchasedL = 0, purchasedValue = 0;
    lots.forEach(function (l) {
      onHand += l.left;
      onHandValue += l.left * l.rate;
      purchasedL += l.liters || 0;
      purchasedValue += (l.liters || 0) * (l.rate || 0);
    });
    var consumedL = 0, costOfUse = 0;
    costed.forEach(function (d) { consumedL += d.liters || 0; costOfUse += d.fifoCost || 0; });
    return {
      lots: lots, draws: costed, onHand: onHand, onHandValue: onHandValue, shortfall: short,
      purchasedL: purchasedL, purchasedValue: purchasedValue, consumedL: consumedL, costOfUse: costOfUse
    };
  }

  function consumeQuote(lots, litres) {
    var quote = quoteFromRemaining(lots, litres);
    var need = num(litres) || 0;
    var i = 0;
    while (need > 0.0001 && i < (lots || []).length) {
      var left = lots[i].left != null ? lots[i].left : (num(lots[i].liters) || 0);
      if (left <= 0.0001) { i += 1; continue; }
      var take = Math.min(need, left);
      lots[i].left = left - take;
      need -= take;
    }
    return quote;
  }

  function quoteFromRemaining(lots, litres) {
    var asked = num(litres) || 0;
    var need = asked;
    var cost = 0;
    var i = 0;
    var copy = (lots || []).map(function (lot) {
      var left = lot.left != null ? lot.left : (num(lot.liters) || 0);
      var rate = lot.rate || lot.pricePerL || 0;
      return { left: left, rate: rate };
    });
    while (need > 0.0001 && i < copy.length) {
      if (copy[i].left <= 0.0001) { i += 1; continue; }
      var take = Math.min(need, copy[i].left);
      cost += take * copy[i].rate;
      copy[i].left -= take;
      need -= take;
    }
    var shortfall = need > 0.0001 ? need : 0;
    return { cost: cost, rate: asked > 0 ? cost / asked : 0, shortfall: shortfall, covered: asked - shortfall };
  }

  function blended(cost, litres) {
    var L = num(litres) || 0;
    var total = Math.round((num(cost) || 0) * 100) / 100;
    if (!(L > 0)) return { price: 0, total: 0 };
    var raw = total / L;
    var p4 = Math.round(raw * 10000) / 10000;
    var price = Math.round(p4 * L * 100) === Math.round(total * 100) ? p4 : raw;
    return { price: price, total: Math.round(price * L * 100) / 100 };
  }

  function valueRemaining(receipts, outQty) {
    var lots = (receipts || []).slice().sort(function (a, b) {
      return dateKey(a.date) < dateKey(b.date) ? -1 : dateKey(a.date) > dateKey(b.date) ? 1 : 0;
    }).map(function (row) {
      var qty = num(row.qty) || 0;
      var total = num(row.total);
      var price = num(row.price);
      var rate = qty > 0 && total != null ? total / qty : (price || 0);
      return { left: qty, rate: rate };
    });
    var need = num(outQty) || 0;
    var i = 0;
    while (need > 0.0001 && i < lots.length) {
      if (lots[i].left <= 0.0001) { i += 1; continue; }
      var take = Math.min(need, lots[i].left);
      lots[i].left -= take;
      need -= take;
    }
    var leftQty = 0, leftVal = 0, nextRate = null;
    lots.forEach(function (lot) {
      if (lot.left > 0.0001) {
        if (nextRate == null) nextRate = lot.rate;
        leftQty += lot.left;
        leftVal += lot.left * lot.rate;
      }
    });
    return {
      qty: leftQty,
      value: leftVal,
      rate: leftQty > 0 ? leftVal / leftQty : null,
      nextRate: nextRate
    };
  }

  function quoteStore(lines, keyFn, key, qty, alreadyQty) {
    var receipts = [];
    var issued = num(alreadyQty) || 0;
    (lines || []).forEach(function (row) {
      if (!row || closedLine(row)) return;
      if (keyFn(row) !== key) return;
      var role = lineRole(row);
      if (role === "store-in") receipts.push(row);
      else if (role === "store-out") issued += num(row.qty) || 0;
    });
    var remain = valueRemaining(receipts, issued);
    var lots = [];
    var sorted = receipts.slice().sort(function (a, b) {
      return dateKey(a.date) < dateKey(b.date) ? -1 : dateKey(a.date) > dateKey(b.date) ? 1 : 0;
    });
    var skip = issued;
    sorted.forEach(function (row) {
      var q = num(row.qty) || 0;
      var total = num(row.total);
      var price = num(row.price);
      var rate = q > 0 && total != null ? total / q : (price || 0);
      var left = q;
      if (skip > 0) {
        var use = Math.min(skip, left);
        left -= use;
        skip -= use;
      }
      if (left > 0.0001) lots.push({ left: left, rate: rate });
    });
    var quote = quoteFromRemaining(lots, qty);
    quote.remaining = remain;
    return quote;
  }

  function receiptVoid(row) {
    if (!row) return true;
    if (row.voided) return true;
    var s = String(row.status || row.vstatus || "").trim().toLowerCase();
    return s === "void" || s === "voided" || s === "cancelled" || s === "canceled" || s === "not bought";
  }
  function receiptItemKey(row, keyFn) {
    if (keyFn) return keyFn(row);
    return upper(row && row.cat) + "|" + upper(row && row.item);
  }
  /**
   * Manual receipts become store-in lines. A receipt that repeats a VRF
   * store-in for the same item is omitted, so the VRF lot is the only one
   * that counts. A voided receipt is omitted, which takes it back out.
   */
  function foldReceipts(lines, receipts, keyFn) {
    var covered = {};
    var rsCovered = {};
    (lines || []).forEach(function (line) {
      if (!line || closedLine(line) || receiptVoid(line)) return;
      if (lineRole(line) !== "store-in") return;
      var id = digits(line.vrf || line.reference);
      if (id) covered[id + "|" + receiptItemKey(line, keyFn)] = line;
      var rs = String(line.rsNo || "").trim().toUpperCase();
      if (rs) rsCovered[rs] = line;
    });
    var extra = [];
    (receipts || []).forEach(function (rec) {
      if (!rec || receiptVoid(rec)) return;
      var ref = digits(rec.reference || rec.vrf);
      var key = receiptItemKey(rec, keyFn);
      if (ref && covered[ref + "|" + key]) return;
      var rs = String(rec.rsNo || "").trim().toUpperCase();
      if (rs && rsCovered[rs]) return;
      var qty = num(rec.qty) || 0;
      var price = num(rec.price) || 0;
      var total = num(rec.total);
      if (total == null) total = qty * price;
      extra.push({
        id: rec.id || "",
        date: rec.date || "",
        vrf: ref || String(rec.reference || ""),
        reference: rec.reference || "",
        veh: "AV",
        work: "STOCK",
        cat: rec.cat || "",
        item: rec.item || "",
        qty: qty,
        unit: rec.unit || "",
        price: price,
        total: total,
        supplier: rec.supplier || "",
        vstatus: "Received",
        status: "Received",
        rsNo: rec.rsNo || "",
        source: "receipt",
        notes: rec.notes || "",
        receivedBy: rec.receivedBy || ""
      });
    });
    return (lines || []).concat(extra);
  }

  function inventorySummary(lines, keyFn) {
    var groups = {};
    (lines || []).forEach(function (row) {
      if (!row || closedLine(row)) return;
      var role = lineRole(row);
      if (role !== "store-in" && role !== "store-out") return;
      var key = keyFn(row);
      if (!groups[key]) {
        groups[key] = {
          key: key, cat: row.cat || "", item: row.item || "",
          inQty: 0, outQty: 0, inValue: 0, receipts: []
        };
      }
      var g = groups[key];
      var q = num(row.qty) || 0;
      if (role === "store-in") {
        g.inQty += q;
        g.inValue += num(row.total) || 0;
        g.receipts.push(row);
      } else {
        g.outQty += q;
      }
    });
    return Object.keys(groups).map(function (key) {
      var g = groups[key];
      var fifo = valueRemaining(g.receipts, g.outQty);
      g.onHand = g.inQty - g.outQty;
      g.onHandValue = g.onHand > 0 ? fifo.value : 0;
      g.fifoRate = fifo.rate;
      g.nextRate = fifo.nextRate;
      return g;
    }).sort(function (a, b) { return (b.onHandValue || 0) - (a.onHandValue || 0); });
  }

  return {
    isFuelCat: isFuelCat,
    isLitreUnit: isLitreUnit,
    lineRole: lineRole,
    reserveRole: reserveRole,
    priceInputMode: priceInputMode,
    missingPrice: missingPrice,
    fuelLineLitres: fuelLineLitres,
    qtyLooksLikePesos: qtyLooksLikePesos,
    fuelMovements: fuelMovements,
    fifoConsume: fifoConsume,
    quoteFromRemaining: quoteFromRemaining,
    consumeQuote: consumeQuote,
    blended: blended,
    valueRemaining: valueRemaining,
    quoteStore: quoteStore,
    inventorySummary: inventorySummary,
    foldReceipts: foldReceipts,
    receiptVoid: receiptVoid
  };
});
