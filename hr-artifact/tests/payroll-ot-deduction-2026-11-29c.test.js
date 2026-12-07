"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const { loadEngine } = require("../netlify/lib/payroll-engine");

function engine() {
  const ctx = loadEngine();
  ctx.S.employees = {};
  ctx.S.daily = {};
  ctx.S.advances = {};
  ctx.S.projects = {};
  ctx.S.payruns = {};
  ctx.S.leaves = {};
  ctx.S.settings = {
    otPolicy: 1,
    otFormGateWaived: true,
    ded: { sss: 0, phic: 0, hdmf: 0 },
  };
  ctx.TODAY = "2026-11-29";
  return ctx;
}

function person() {
  return {
    id: "e1",
    empNo: "21",
    name: "Sample, Ada",
    position: "Staff",
    project: "OFFICE",
    status: "Regular",
    dateHired: "2020-01-01",
    payType: "Weekly",
    rateType: "daily",
    dailyRate: 540,
    recur: {
      sssLoan: { amount: 622.95, balance: 5000 },
      uniform: { amount: 100, balance: 400 },
      hdmfLoan: { amount: 50, balance: 200 },
    },
  };
}

describe("OT comes from the Daily Manpower cell", function () {
  it("does not pay clock time on an Undertime Saturday when OT is blank", function () {
    const ctx = engine();
    ctx.S.employees.e1 = person();
    const row = { s: "Undertime", in: "08:00", out: "15:00", ot: "", site: "OFFICE" };
    assert.equal(ctx.scheduleEndFor(ctx.S.employees.e1, "2026-11-07"), "12:00");
    const parts = ctx.payrollOtParts({ date: "2026-11-07" }, "e1", row);
    assert.ok(parts.clock > 0);
    assert.equal(parts.hours, 0);
    assert.equal(parts.source, "none");
    assert.equal(ctx.payrollOtHours({ date: "2026-11-07" }, "e1", row), 0);
  });

  it("treats an explicit OT of 0 as zero even when the clock has hours", function () {
    const ctx = engine();
    ctx.S.employees.e1 = person();
    const row = { s: "Present", in: "08:00", out: "19:00", ot: 0, site: "OFFICE" };
    const parts = ctx.payrollOtParts({ date: "2026-11-13" }, "e1", row);
    assert.ok(parts.clock > 0);
    assert.equal(parts.cellSet, true);
    assert.equal(parts.manual, 0);
    assert.equal(parts.hours, 0);
    assert.equal(parts.source, "manual");
  });

  it("pays a typed OT number on an Undertime row and ignores the clock", function () {
    const ctx = engine();
    ctx.S.employees.e1 = person();
    const row = { s: "Undertime", in: "08:00", out: "15:00", ot: 1.5, site: "OFFICE" };
    const parts = ctx.payrollOtParts({ date: "2026-11-07" }, "e1", row);
    assert.equal(parts.hours, 1.5);
    assert.equal(parts.source, "manual");
    assert.ok(parts.clock > 0);
  });
});

describe("201 recurring deductions stay off a line HR already edited", function () {
  it("keeps an explicit 0 SSS loan and still applies an untouched uniform", function () {
    const ctx = engine();
    const emp = person();
    emp.payType = "Semi-monthly";
    ctx.S.employees.e1 = emp;
    ctx.S.daily.d20261113 = {
      id: "d20261113",
      date: "2026-11-13",
      rows: { e1: { s: "Present", day: 1, ot: 0, in: "08:00", out: "17:00", site: "OFFICE" } },
    };
    const held = ctx.payLine(emp, "semi", ["2026-11-13"], { sssLoan: 0 }, { from: "2026-11-13", to: "2026-11-27" });
    assert.equal(held.sssLoan, 0);
    assert.equal(held.uniform, 100);
    assert.equal(held.hdmfLoan, 50);
    assert.equal(held.ot, 0);
  });

  it("applies the 201 loan and uniform when the line has not stored them", function () {
    const ctx = engine();
    const emp = person();
    emp.payType = "Semi-monthly";
    ctx.S.employees.e1 = emp;
    ctx.S.daily.d20261113 = {
      id: "d20261113",
      date: "2026-11-13",
      rows: { e1: { s: "Present", day: 1, ot: 0, in: "08:00", out: "17:00", site: "OFFICE" } },
    };
    const fresh = ctx.payLine(emp, "semi", ["2026-11-13"], {}, { from: "2026-11-13", to: "2026-11-27" });
    assert.equal(fresh.sssLoan, 622.95);
    assert.equal(fresh.uniform, 100);
    assert.equal(fresh.hdmfLoan, 50);
  });

  it("keeps a typed loan that is not the 201 amount", function () {
    const ctx = engine();
    const emp = person();
    const line = { empId: "e1", name: "Sample, Ada", sssLoan: 10, uniform: 0, hdmfLoan: 0, rows: [], daily: 540 };
    ctx.hrPaySheet.decorateLine(line, { emp: emp, kind: "weekly", per: {}, saved: { sssLoan: 10 } });
    assert.equal(line.sssLoan, 10);
    assert.equal(line.sssLoanTouched, true);
  });

  it("is build 2026-12-02a", function () {
    const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
    assert.match(html, /const BUILD = "2026-12-08a"/);
    assert.match(html, /Time out past the schedule end is not overtime/);
  });
});
