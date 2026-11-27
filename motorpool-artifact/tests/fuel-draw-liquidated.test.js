"use strict";
const test = require("node:test");
const assert = require("node:assert");
const api = require("../public/stock-fifo.js");

const delivery = { vrf: "100", date: "2026-11-01", veh: "AV", cat: "Fuel — Diesel", work: "FUEL-BULK", supplier: "Petron", qty: 400, liters: 400, unit: "liters", price: 60, total: 24000, vstatus: "Closed" };
function draw(vstatus, extra) {
  return Object.assign({ vrf: "200", date: "2026-11-20", veh: "BH-08", cat: "Fuel — Diesel", work: "FUEL-RES", supplier: "FUEL RESERVE", qty: 100, liters: 100, unit: "liters", vstatus }, extra || {});
}
function onHand(lines, reserves, withdrawals) {
  const m = api.fuelMovements({ purchases: [], withdrawals: withdrawals || [], lines, reserves: reserves || [] });
  return api.fifoConsume(m.lots, m.draws).onHand;
}

test("an approved reserve draw not yet liquidated takes nothing off the drums", () => {
  const base = onHand([delivery]);
  assert.strictEqual(onHand([delivery, draw("Open")]), base);
});
test("once liquidated it comes off", () => {
  const base = onHand([delivery]);
  assert.strictEqual(onHand([delivery, draw("Closed", { liq: { at: "2026-11-21", by: "Sophie" } })]), base - 100);
});
test("an old workbook line with no status still counts", () => {
  const base = onHand([delivery]);
  assert.strictEqual(onHand([delivery, draw("")]), base - 100);
});
test("a dispense recorded on the Fuel screen counts through its withdrawal", () => {
  const base = onHand([delivery]);
  assert.strictEqual(onHand([delivery, draw("Open")], [], [{ vrf: "200", date: "2026-11-20", vehicle: "BH-08", liters: 100 }]), base - 100);
});
