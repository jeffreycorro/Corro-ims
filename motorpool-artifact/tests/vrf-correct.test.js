"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const correct = require("../public/vrf-correct.js");
const { resolveApprover } = require("../netlify/lib/approvers");

describe("admin VRF correction audit trail", () => {
  it("lets Jeffrey or Carmel plan a correction and rejects a bare api actor", () => {
    const ok = correct.planCorrection({
      actor: "Jeffrey",
      action: "correct",
      vrf: "9401",
      reason: "Meter slip typed 80 L instead of 60 L",
      liters: 60,
      amount: 3000,
      current: { status: "Approved", amount: 4000, liters: 80, wsNo: "WS-0010" }
    });
    assert.equal(ok.ok, true);
    assert.equal(ok.actor, "Jeffrey James M. Corro");
    const carmel = correct.planCorrection({
      actor: "Carmel",
      action: "liquidate",
      vrf: "9401",
      reason: "Paper slip already filed",
      evidence: "WS-0010 signed copy",
      current: { status: "Approved", amount: 3000, liters: 60 }
    });
    assert.equal(carmel.ok, true);
    assert.equal(carmel.actor, "Carmel");
    const api = correct.planCorrection({
      actor: "api",
      action: "cancel",
      vrf: "9401",
      reason: "should fail"
    });
    assert.equal(api.ok, false);
    assert.equal(resolveApprover("api").ok, false);
    const stranger = correct.planCorrection({
      actor: "Fixture Clerk",
      action: "cancel",
      vrf: "9401",
      reason: "should fail"
    });
    assert.equal(stranger.ok, false);
  });

  it("requires a reason, and liquidation requires evidence", () => {
    const noReason = correct.planCorrection({
      actor: "Carmel",
      action: "cancel",
      vrf: "9401",
      reason: ""
    });
    assert.equal(noReason.code, "reason_required");
    const noEvidence = correct.planCorrection({
      actor: "Carmel",
      action: "liquidate",
      vrf: "9401",
      reason: "Close the open hold",
      current: { status: "Approved" }
    });
    assert.equal(noEvidence.code, "evidence_required");
  });

  it("records who, when, old value, and new value", () => {
    const plan = correct.planCorrection({
      actor: "Jeffrey James M. Corro",
      action: "correct",
      vrf: "9401",
      reason: "Amount keyed twice",
      amount: 2500,
      liters: 50,
      at: "2027-01-02T10:00:00+08:00",
      current: { status: "Open", amount: 5000, liters: 50, wsNo: "WS-0011" }
    });
    const entry = correct.auditEntry(plan, { status: "Open", amount: 2500, liters: 50, wsNo: "WS-0011" });
    assert.equal(entry.actor, "Jeffrey James M. Corro");
    assert.equal(entry.at, "2027-01-02T10:00:00+08:00");
    assert.equal(entry.oldValue.amount, 5000);
    assert.equal(entry.newValue.amount, 2500);
    assert.equal(entry.reason, "Amount keyed twice");
  });

  it("the SQL function and the page keep print gates and named approvers", () => {
    const sql = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20270102000001_motorpool_fuel_ledger.sql"), "utf8");
    assert.match(sql, /force row level security/);
    assert.match(sql, /revoke all on table public.motorpool_fuel_stock from anon/);
    assert.match(sql, /Jeffrey James M. Corro/);
    assert.match(sql, /Carmel/);
    assert.match(sql, /motorpool_vrf_audit/);
    assert.doesNotMatch(sql, /grant .* to anon/);
    const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
    assert.match(html, /function askVrfCorrection/);
    assert.match(html, /return api\.mayPrint\(view\)/);
    assert.match(html, /var VARIANCE_PRINT_MAX=0\.50/);
    const fn = fs.readFileSync(path.join(__dirname, "../netlify/functions/vrf-correct.js"), "utf8");
    assert.match(fn, /planCorrection/);
    assert.doesNotMatch(fn, /approvedBy:\s*"api"/);
  });

  it("refuses one corrected amount for a VRF with several lines", () => {
    const spec = { actor: "Carmel", action: "correct", vrf: "5830", reason: "wrong amount", amount: 900 };
    const two = correct.planCorrection({ ...spec, current: { status: "Open", lines: 2 } });
    assert.equal(two.ok, false);
    assert.equal(two.code, "many_lines");
    assert.equal(correct.planCorrection({ ...spec, current: { status: "Open", lines: 1 } }).ok, true);
    const sql = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20270102000001_motorpool_fuel_ledger.sql"), "utf8");
    assert.match(sql, /admin_correct_many_lines/);
  });
});
