"use strict";
const test = require("node:test");
const assert = require("node:assert");
const api = require("../public/stock-fifo.js");

const delivery = { vrf: "100", date: "2026-11-01", veh: "AV", cat: "Fuel — Diesel", work: "FUEL-BULK", supplier: "Petron", qty: 400, liters: 400, unit: "liters", price: 60, total: 24000, vstatus: "Closed" };
function draw(vstatus, extra) {
  return Object.assign({ id: "row-200", vrf: "200", date: "2026-11-20", veh: "BH-08", cat: "Fuel — Diesel", work: "FUEL-RES", supplier: "FUEL RESERVE", qty: 100, liters: 100, unit: "liters", vstatus }, extra || {});
}
function reserve(status, extra) {
  return Object.assign({ vrfNo: "200", date: "2026-11-20", work: "FUEL-RES", kind: "fuel-issue", status: status, veh: "BH-08", litres: 100 }, extra || {});
}
function onHand(lines, reserves, withdrawals) {
  const m = api.fuelMovements({ purchases: [], withdrawals: withdrawals || [], lines, reserves: reserves || [] });
  return api.fifoConsume(m.lots, m.draws).onHand;
}
function litres(lines, reserves, withdrawals) {
  const m = api.fuelMovements({ purchases: [], withdrawals: withdrawals || [], lines, reserves: reserves || [] });
  return m.draws.reduce(function (sum, row) { return sum + row.liters; }, 0);
}

test("reserve balance before approve, after approve, liquidate, and cancel", () => {
  const before = onHand([delivery]);
  assert.strictEqual(before, 400);

  assert.strictEqual(onHand([delivery, draw("Requested")]), before);
  assert.strictEqual(onHand([delivery], [reserve("Requested")]), before);

  const approved = onHand([delivery, draw("Open")]);
  assert.strictEqual(approved, before - 100);
  assert.strictEqual(onHand([delivery], [reserve("Approved")]), before - 100);

  const liquidatedSame = onHand([delivery, draw("Closed", { liq: { at: "2026-11-21", by: "Fixture" } })]);
  assert.strictEqual(liquidatedSame, before - 100);
  assert.strictEqual(onHand([
    delivery,
    draw("Open"),
    draw("Closed", { liq: { at: "2026-11-21", by: "Fixture" } })
  ], [reserve("Closed", { liquidatedAt: "2026-11-21" })]), before - 100);

  const liquidatedLess = draw("Closed", { qty: 80, liters: 80, liq: { at: "2026-11-21", by: "Fixture" } });
  assert.strictEqual(onHand([delivery, draw("Open"), liquidatedLess]), before - 80);
  assert.strictEqual(onHand([delivery, liquidatedLess], [reserve("Closed", { litres: 100, liquidatedAt: "2026-11-21" })]), before - 80);
  assert.strictEqual(litres([draw("Open"), liquidatedLess], [reserve("Approved")]), 80);

  assert.strictEqual(onHand([delivery, draw("Cancelled")]), before);
  assert.strictEqual(onHand([delivery, draw("Not bought", { notBought: true })]), before);
  assert.strictEqual(onHand([delivery], [reserve("Cancelled")]), before);
  assert.strictEqual(onHand([
    delivery,
    draw("Cancelled")
  ], [], [{ vrf: "200", date: "2026-11-20", vehicle: "BH-08", liters: 100 }]), before);
});

test("an approved reserve draw comes off the drums before liquidation", () => {
  const base = onHand([delivery]);
  assert.strictEqual(onHand([delivery, draw("Open")]), base - 100);
  assert.strictEqual(onHand([delivery, draw("Approved")]), base - 100);
});

test("liquidation does not take the same litres off a second time", () => {
  const base = onHand([delivery]);
  assert.strictEqual(onHand([delivery, draw("Closed", { liq: { at: "2026-11-21", by: "Fixture" } })]), base - 100);
  assert.strictEqual(onHand([
    delivery,
    draw("Open"),
    draw("Closed", { liq: { at: "2026-11-21", by: "Fixture" } })
  ]), base - 100);
});

test("an old workbook line with no status still counts", () => {
  const base = onHand([delivery]);
  assert.strictEqual(onHand([delivery, draw("")]), base - 100);
});

test("a Fuel-screen withdrawal is not counted again once the approved line is on the ledger", () => {
  const base = onHand([delivery]);
  assert.strictEqual(onHand([delivery, draw("Open")], [], [{ vrf: "200", date: "2026-11-20", vehicle: "BH-08", liters: 100 }]), base - 100);
});

test("a dispense recorded only on the Fuel screen still counts", () => {
  const base = onHand([delivery]);
  assert.strictEqual(onHand([delivery], [], [{ vrf: "200", date: "2026-11-20", vehicle: "BH-08", liters: 100 }]), base - 100);
});

test("two liquidated lines on one VRF both count, and the approved copy of a row does not add again", () => {
  const base = onHand([delivery]);
  const a = draw("Closed", { id: "row-a", qty: 40, liters: 40, liq: { at: "2026-11-21", by: "Fixture" } });
  const b = draw("Closed", { id: "row-b", qty: 40, liters: 40, liq: { at: "2026-11-21", by: "Fixture" } });
  const open = draw("Open", { id: "row-a", qty: 40, liters: 40 });
  assert.strictEqual(onHand([delivery, a, b, open]), base - 80);
  assert.strictEqual(onHand([delivery, open, a, b]), base - 80);
});
