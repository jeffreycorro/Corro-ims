"use strict";

/* The RFD filed on approval carries each person's project split (2026-12-18, Jeffrey: "it's always a standing rule that all
   payroll will be split per project assigned"). Before this, the server's copy of hr-disburse.js never found payPersonSplit,
   so RFD2026-001 … 007 reached Disbursement with no projects. Every person and amount here is made up. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("path");
const vm = require("node:vm");

const hr = require("../public/hr-disburse");
const action = require("../netlify/lib/hr-approve-action");

function engine() {
  const ctx = { console: console, TextEncoder: TextEncoder, Uint8Array: Uint8Array, Uint32Array: Uint32Array, S: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../public/hr-project-pay.js"), "utf8"), ctx);
  return ctx;
}
function line(over) {
  return Object.assign({
    empId: "e1", empNo: "9001", name: "Sample, Ana", site: "Tawason", daily: 500, hourly: 62.5, days: 4, ot: 0, otPay: 0, holPay: 0,
    allowance: 0, incentive: 0, basic: 2000, gross: 2000, late: 0, ca: 0, uniform: 0, sss: 0, phic: 0, hdmf: 0, sssLoan: 0, hdmfLoan: 0,
    ded: 0, net: 2000, payCashAmt: 0, payBdoAmt: 2000, payOtherAmt: 0, payMethod: "bdo",
    rows: [
      { date: "2026-12-03", site: "Tagba-o", day: 1, ot: 0, lateMin: 0 },
      { date: "2026-12-04", site: "Tagba-o", day: 1, ot: 0, lateMin: 0 },
      { date: "2026-12-05", site: "Tawason", day: 1, ot: 0, lateMin: 0 },
      { date: "2026-12-06", site: "Tawason", day: 1, ot: 0, lateMin: 0 },
    ],
  }, over || {});
}
const run = { id: "weekly|2026-12-03", kind: "weekly", from: "2026-12-03", to: "2026-12-09" };

describe("2026-12-18 the RFD filed on approval is split per project", () => {
  it("without the engine's split the RFD had no projects (the old way)", () => {
    const plan = hr.sync({ rfds: {} }, run, [line()], { mode: "finalize", now: "2026-12-18T00:00:00Z" });
    assert.deepEqual(plan.rfd.payees[0].projects, []);
    assert.deepEqual(action.splitProblems(plan.rfd), ["Sample, Ana has no project"]);
  });
  it("with the engine's split each person's projects add up to their pay", () => {
    const eng = engine(), store = { rfds: {}, settings: {}, projects: {} };
    const split = action.personSplit(eng, store, [line()]);
    const plan = hr.sync(store, run, [line()], { mode: "finalize", now: "2026-12-18T00:00:00Z", split: split });
    const parts = plan.rfd.payees[0].projects;
    assert.deepEqual(JSON.parse(JSON.stringify(parts.map((x) => x.site).sort())), ["Tagba-o", "Tawason"]);
    assert.equal(Math.round(parts.reduce((n, x) => n + x.net, 0) * 100) / 100, 2000);
    assert.deepEqual(action.splitProblems(plan.rfd), []);
  });
  it("no engine, no split: the caller is told, nothing is guessed", () => {
    assert.equal(action.personSplit(null, {}, [line()]), null);
    assert.deepEqual(action.splitProblems({ payees: [{ name: "X", net: 100, projects: [{ site: "A", net: 60 }] }] }), ["X's projects add up to 60.00, not 100.00"]);
    assert.deepEqual(action.splitProblems({ payees: [{ name: "Y", net: 0, projects: [] }] }), []);
  });
});
