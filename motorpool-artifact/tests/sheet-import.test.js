"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const sheet = require("../public/sheet-import.js");

const dir = path.join(__dirname, "fixtures/sheet-import");

function loadFixtures() {
  return fs.readdirSync(dir).filter((name) => /\.csv$/i.test(name)).map((name) => ({
    name: name,
    tab: name.replace(/\.csv$/i, ""),
    text: fs.readFileSync(path.join(dir, name), "utf8")
  }));
}

describe("sheet history import", () => {
  it("reads the fixture tabs, prints totals, and lists unmatched rows", () => {
    const files = loadFixtures();
    const plan = sheet.planImport(files, { vrfs: [{ vrf: "9001" }, { vrf: "9101" }] });
    assert.equal(plan.totals.purchases, 3);
    assert.equal(plan.totals.purchaseLiters, 380);
    assert.equal(plan.totals.withdrawals, 3);
    assert.equal(plan.totals.withdrawalLiters, 140);
    assert.ok(plan.totals.fills >= 6);
    assert.equal(plan.overwritePortalVrfs, false);
    assert.ok(plan.unmatched.some((row) => row.vrf === "9002" || row.vrf === "9102" || row.vrf === "9003"));
    const text = sheet.summarize(plan);
    assert.match(text, /Purchases:/);
    assert.match(text, /Portal VRF amounts and statuses are not overwritten/);
    assert.ok(plan.skipped.some((row) => row.reason === "not a fuel fill"));
  });

  it("is idempotent: the same files produce the same import keys", () => {
    const files = loadFixtures();
    const a = sheet.planImport(files, {});
    const b = sheet.planImport(files, {});
    assert.deepEqual(a.stock.map((row) => row.import_key), b.stock.map((row) => row.import_key));
    assert.deepEqual(a.fills.map((row) => row.import_key), b.fills.map((row) => row.import_key));
    const keys = a.stock.map((row) => row.import_key);
    assert.equal(new Set(keys).size, keys.length);
  });

  it("accepts header variations", () => {
    const parsed = sheet.parseInput(
      fs.readFileSync(path.join(dir, "purchases-alt-headers.csv"), "utf8"),
      "FUEL RESERVE Purchases"
    );
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0].date, "2026-06-01");
    const plan = sheet.planImport([{ tab: "FUEL RESERVE Purchases", rows: parsed.rows }], {});
    assert.equal(plan.stock[0].liters, 80);
    assert.equal(plan.stock[0].amount, 4400);
    assert.equal(plan.stock[0].bill_ref, "BILL-77");
  });

  it("dry-run script writes nothing and does not embed a secret or a live export", () => {
    const file = fs.readFileSync(path.join(__dirname, "../scripts/import-motorpool-sheet.mjs"), "utf8");
    assert.match(file, /--apply/);
    assert.match(file, /Dry run/);
    assert.doesNotMatch(file, /eyJ[A-Za-z0-9_-]{20,}/);
    assert.doesNotMatch(file, /spreadsheets\/d\//);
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
    assert.match(dry.stdout, /Dry run/);
    assert.match(dry.stdout, /Purchases:/);
    assert.match(dry.stdout, /Ignored files: 1/);
    assert.match(dry.stdout, /Empty formula rows skipped: 2/);
    assert.match(dry.stdout, /Rejected JAN Fuel:/);
    const apply = spawnSync(process.execPath, ["scripts/import-motorpool-sheet.mjs", "--dir", "tests/fixtures/sheet-import", "--apply"], {
      cwd: path.join(__dirname, ".."),
      env: env,
      encoding: "utf8"
    });
    assert.equal(apply.status, 2);
  });
});
