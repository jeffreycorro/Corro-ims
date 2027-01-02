"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ledger = require("../public/fuel-ledger.js");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");

describe("fuel tank stock ledger FIFO and running balance", () => {
  it("consumes the oldest purchase layers first and keeps a running litre balance", () => {
    const book = ledger.buildLedger({
      lines: [
        { date: "2026-01-01", vrf: "100", veh: "AV", cat: "Fuel — Diesel", work: "FUEL-BULK", qty: 100, unit: "liters", price: 80, total: 8000, supplier: "Fixture Petron", vstatus: "Closed" },
        { date: "2026-02-01", vrf: "101", veh: "AV", cat: "Fuel — Diesel", work: "FUEL-BULK", qty: 100, unit: "liters", price: 100, total: 10000, supplier: "Fixture Petron", vstatus: "Closed" },
        { date: "2026-02-10", vrf: "200", veh: "BH-01", cat: "Fuel — Diesel", work: "FUEL-RES", qty: 150, unit: "liters", liters: 150, supplier: "FUEL RESERVE", vstatus: "Open", wsNo: "WS-0001" }
      ]
    });
    const draw = book.rows.find((row) => row.kind === "withdrawal");
    assert.equal(draw.fifoCost, 13000);
    assert.equal(book.onHand, 50);
    assert.equal(book.onHandValue, 5000);
    assert.equal(book.rows[0].runningLiters, 100);
    assert.equal(book.rows[1].runningLiters, 200);
    assert.equal(draw.runningLiters, 50);
    assert.equal(draw.wsNo, "WS-0001");
  });

  it("keeps a voided withdrawal on the ledger marked VOID and puts the litres back", () => {
    const book = ledger.buildLedger({
      lines: [
        { date: "2026-01-01", vrf: "100", veh: "AV", cat: "Fuel — Diesel", work: "FUEL-BULK", qty: 100, unit: "liters", price: 80, total: 8000, supplier: "Fixture Petron", vstatus: "Closed" },
        { date: "2026-01-05", vrf: "201", veh: "DT-01", cat: "Fuel — Diesel", work: "FUEL-RES", qty: 40, unit: "liters", liters: 40, supplier: "FUEL RESERVE", vstatus: "Cancelled", wsNo: "WS-0007" }
      ]
    });
    const draw = book.rows.find((row) => row.kind === "withdrawal");
    assert.equal(draw.voided, true);
    assert.equal(draw.wsNo, "WS-0007");
    assert.equal(draw.status, "void");
    assert.equal(book.onHand, 100);
    assert.equal(book.consumedL, 0);
    const csv = ledger.ledgerCsv(book.rows);
    assert.match(csv, /VOID/);
    assert.match(csv, /WS-0007/);
  });

  it("filters by date range and exports CSV for the parallel run", () => {
    const src = {
      lines: [
        { date: "2026-01-01", vrf: "100", veh: "AV", cat: "Fuel — Diesel", work: "FUEL-BULK", qty: 100, unit: "liters", price: 80, total: 8000, supplier: "Fixture Petron", vstatus: "Closed" },
        { date: "2026-03-01", vrf: "202", veh: "BH-01", cat: "Fuel — Diesel", work: "FUEL-RES", qty: 20, unit: "liters", liters: 20, supplier: "FUEL RESERVE", vstatus: "Open", wsNo: "WS-0002" }
      ]
    };
    const book = ledger.buildLedger(src, { from: "2026-02-01", to: "2026-03-31" });
    assert.equal(book.rows.length, 1);
    assert.equal(book.rows[0].vrf, "202");
    const csv = ledger.ledgerCsv(book.rows);
    assert.match(csv, /Running liters/);
    assert.match(csv, /WS-0002/);
  });

  it("is wired on the portal as build 2027-01-02 a", () => {
    assert.match(html, /var BUILD = "2027-01-02 a"/);
    assert.match(html, /<script src="\/fuel-ledger\.js"><\/script>/);
    assert.match(html, /function fuelTankView/);
    assert.match(html, /Fuel tank ledger/);
    assert.match(html, /return api\.mayPrint\(view\)/);
    assert.match(html, /var VARIANCE_PRINT_MAX=0\.50/);
  });
});
