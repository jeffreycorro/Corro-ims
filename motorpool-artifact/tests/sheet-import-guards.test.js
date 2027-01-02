"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const sheet = require("../public/sheet-import.js");
const ledger = require("../public/fuel-ledger.js");

const dir = path.join(__dirname, "fixtures/sheet-import");

function loadFixtures() {
  return fs.readdirSync(dir).filter((name) => /\.csv$/i.test(name)).map((name) => ({
    name: name,
    tab: name.replace(/\.csv$/i, ""),
    text: fs.readFileSync(path.join(dir, name), "utf8")
  }));
}

describe("sheet import guards", () => {
  it("reads day-first slash dates from the tab month and rejects bad years and out-of-month dates", () => {
    const files = loadFixtures();
    const plan = sheet.planImport(files, { checked: true, vrfs: [] });
    const jan = plan.fills.find((row) => row.vrf_no === "9301");
    assert.ok(jan);
    assert.equal(jan.occurred_on, "2026-01-05");
    const reasons = plan.flagged.map((row) => row.reason).join("\n");
    assert.match(reasons, /20296|year outside 2025-2027/);
    assert.match(reasons, /202025|year outside 2025-2027/);
    assert.match(reasons, /2029/);
    assert.match(reasons, /2028/);
    assert.equal(plan.fills.some((row) => /2029|2028|20296|202025/.test(String(row.occurred_on))), false);
    const order = sheet.chooseDateOrder(["5/1/2026", "20/1/2026"], { month: 1, year: 2026 });
    assert.equal(order, "dmy");
    assert.equal(sheet.resolveDate("5/1/2026", "dmy").iso, "2026-01-05");
  });

  it("rejects implausible liters", () => {
    const plan = sheet.planImport(loadFixtures(), { checked: false });
    const reasons = plan.flagged.map((row) => row.reason).join("\n");
    assert.match(reasons, /greater than Qty/);
    assert.match(reasons, /500 L vehicle fill cap/);
    assert.match(reasons, /liters equal the peso amount/);
    assert.equal(plan.fills.some((row) => row.liters === 28668 || row.liters === 1210 || row.liters === 620), false);
  });

  it("keeps two rows that share a VRF and reports the collision", () => {
    const plan = sheet.planImport(loadFixtures(), { checked: false });
    const same = plan.fills.filter((row) => row.vrf_no === "9307");
    assert.equal(same.length, 2);
    assert.ok(plan.collisions.some((row) => row.vrf === "9307"));
    const keys = plan.fills.map((row) => row.import_key);
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(keys.every((key) => /\|/.test(key)));
    const again = sheet.planImport([
      {
        tab: "JAN Fuel",
        text: "Jan-26",
        rows: [
          { sheetRow: 5, date: "5/1/2026", vrf: "9400", vehicle: "SV-01", liters: "20", category: "Fuel", amount: "1000" },
          { sheetRow: 6, date: "5/1/2026", vrf: "9400", vehicle: "SV-01", liters: "15", category: "Fuel", amount: "750" }
        ]
      }
    ], { checked: false });
    assert.equal(again.fills.length, 2);
    assert.notEqual(again.fills[0].import_key, again.fills[1].import_key);
    assert.equal(again.collisions.length, 1);
    assert.equal(again.collisions[0].vrf, "9400");
  });

  it("imports only fuel categories and rejects Engine Oil even when liters are present", () => {
    const plan = sheet.planImport(loadFixtures(), { checked: false });
    assert.ok(plan.skipped.some((row) => row.reason === "not a fuel fill"));
    assert.equal(plan.fills.some((row) => /oil/i.test((row.data && row.data.category) || "")), false);
    assert.equal(sheet.isFuelFill({ category: "Engine Oil", liters: "4" }), false);
    assert.equal(sheet.isFuelFill({ category: "Maintenance", liters: "4" }), false);
    assert.equal(sheet.isFuelFill({ category: "Fuel", fuelType: "Fuel — Diesel", liters: "20" }), true);
  });

  it("uses Tolls PHP only when no proper amount column exists, and reports the column", () => {
    const plan = sheet.planImport(loadFixtures(), { checked: false });
    const jan = plan.columns.find((col) => col.tab === "JAN Fuel");
    const may = plan.columns.find((col) => col.tab === "Motorpool May 2026");
    const purchases = plan.columns.find((col) => col.tab === "FUEL RESERVE Purchases");
    assert.equal(jan.amountColumn, "Tolls PHP");
    assert.match(may.amountColumn, /Total/);
    assert.match(purchases.amountColumn, /Total Cost/);
    const text = sheet.summarize(plan);
    assert.match(text, /amount column Tolls PHP/);
    assert.match(text, /amount column Total/);
  });

  it("does not add a second stock movement for a Fuel-Reserve fill, and prefers the live portal row", () => {
    const plan = sheet.planImport(loadFixtures(), {
      checked: true,
      vrfs: [{ vrf: "9101" }],
      ledger: [{ vrf: "9101", date: "2026-03-09" }]
    });
    assert.ok(plan.overlaps.some((row) => /Fuel-Reserve fill overlaps reserve withdrawal/.test(row.reason)));
    assert.ok(plan.overlaps.some((row) => /live portal VRF 9101/.test(row.reason)));
    assert.equal(plan.stock.filter((row) => row.vrf_no === "9202" && row.kind === "withdrawal").length, 1);
    const book = ledger.buildLedger({
      lines: [
        { date: "2026-03-09", vrf: "9101", veh: "BH-01", cat: "Fuel — Diesel", work: "FUEL-RES", qty: 40, unit: "liters", liters: 40, supplier: "FUEL RESERVE", vstatus: "Open" }
      ],
      imported: [
        { kind: "withdrawal", occurred_on: "2026-03-09", vrf_no: "9101", liters: 40, vehicle: "BH-01", source: "import" }
      ]
    });
    assert.equal(book.allRows.filter((row) => row.vrf === "9101").length, 1);
    assert.equal(book.allRows.find((row) => row.vrf === "9101").source, "ledger");
    assert.ok(book.overlaps.some((row) => row.vrf === "9101"));
  });

  it("prints every flagged row, the tank balance, and the offline VRF note", () => {
    const plan = sheet.planImport(loadFixtures(), { checked: false });
    const text = sheet.summarize(plan);
    assert.match(text, /Tank balance:/);
    assert.equal(plan.tankBalance, plan.totals.purchaseLiters - plan.totals.withdrawalLiters);
    assert.ok(plan.flagged.length > 0);
    plan.flagged.forEach((row) => {
      assert.match(text, new RegExp("flagged " + row.tab.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " row " + row.row));
    });
    assert.doesNotMatch(text, /more unmatched/);
    assert.match(text, /VRF not checked \(offline\)/);
    assert.doesNotMatch(text, /VRF not on the portal/);
    const env = Object.assign({}, process.env);
    delete env.SUPABASE_URL;
    delete env.SUPABASE_SERVICE_ROLE_KEY;
    delete env.SUPABASE_SERVICE_ROLE;
    const dry = spawnSync(process.execPath, ["scripts/import-motorpool-sheet.mjs", "--dir", "tests/fixtures/sheet-import"], {
      cwd: path.join(__dirname, ".."),
      env: env,
      encoding: "utf8"
    });
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /Tank balance:/);
    assert.match(dry.stdout, /VRF not checked \(offline\)/);
    assert.doesNotMatch(dry.stdout, /VRF not on the portal/);
  });
});
