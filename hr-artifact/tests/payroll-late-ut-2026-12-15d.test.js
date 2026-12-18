"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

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
  ctx.TODAY = "2026-12-16";
  return ctx;
}

function daily(ctx, date, rows) {
  const id = "d" + date.replace(/-/g, "");
  ctx.S.daily[id] = { id: id, date: date, rows: rows };
}

function labor() {
  return {
    id: "e1",
    empNo: "21",
    name: "Sample, Ada",
    position: "Labor",
    project: "YARD",
    status: "Regular",
    dateHired: "2020-01-01",
    payType: "Weekly",
    rateType: "daily",
    dailyRate: 520,
  };
}

function pesos(daily, minutes) {
  return Math.round(minutes * (daily / 8 / 60) * 100) / 100;
}

describe("2026-12-15e payroll late and undertime from attendance", function () {
  it("is build 2026-12-15i", function () {
    const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
    assert.match(html, /const BUILD = "2026-12-18b"/);
  });

  it("fills late and undertime from the schedule at the hourly rate, and keeps a typed amount", function () {
    const ctx = engine();
    const emp = labor();
    ctx.S.employees.e1 = emp;
    /* Thursday 10 Dec, Friday 11, Saturday 12, Sunday 13. */
    daily(ctx, "2026-12-10", {
      e1: { s: "Present", in: "8:30 AM", out: "4:00 PM", ot: 2, site: "YARD" },
    });
    daily(ctx, "2026-12-11", {
      e1: { s: "Present", in: "8:15 AM", out: "5:00 PM", ot: 0, site: "YARD" },
    });
    daily(ctx, "2026-12-12", {
      e1: { s: "Present", in: "8:00 AM", out: "11:00 AM", day: 1, ot: 0, site: "YARD" },
    });
    daily(ctx, "2026-12-13", {
      e1: { s: "Present", in: "8:40 AM", out: "11:00 AM", day: 1, ot: 0, site: "YARD" },
    });
    const per = { from: "2026-12-10", to: "2026-12-16" };
    const dates = ctx.payDates(per.from, per.to);
    const line = ctx.payLine(emp, "weekly", dates, {}, per);
    const dailyRate = 520;
    const lateThu = pesos(dailyRate, 30);
    const utThu = pesos(dailyRate, 60);
    const utSat = pesos(dailyRate, 60);
    const lateSun = pesos(dailyRate, 40);
    assert.equal(line.lateLateMin, 30 + 40);
    assert.equal(line.lateUnderMin, 60 + 60);
    assert.equal(line.late, Math.round((lateThu + utThu + utSat + lateSun) * 100) / 100);
    assert.equal(line.lateBasis, "rate");
    assert.equal(line.ot, 2);
    assert.equal(line.otPay, 2 * (dailyRate / 8));
    assert.equal(ctx.S.settings.otPolicy, 1);
    const thu = line.lateParts.filter(function (p) { return p.date === "2026-12-10"; });
    assert.equal(thu.length, 2);
    assert.equal(thu[0].kind, "late");
    assert.equal(thu[0].minutes, 30);
    assert.equal(thu[0].amount, lateThu);
    assert.equal(thu[1].kind, "undertime");
    assert.equal(thu[1].minutes, 60);
    assert.equal(thu[1].amount, utThu);
    assert.equal(line.lateParts.some(function (p) { return p.date === "2026-12-11"; }), false, "8:15 and 5:00 are not a deduction");
    const sat = line.lateParts.find(function (p) { return p.date === "2026-12-12"; });
    assert.equal(sat.kind, "undertime");
    assert.equal(sat.minutes, 60);
    assert.equal(sat.end, "12:00");
    const sun = line.lateParts.filter(function (p) { return p.date === "2026-12-13"; });
    assert.equal(sun.length, 1);
    assert.equal(sun[0].kind, "late");
    assert.equal(line.lateParts.some(function (p) { return p.date === "2026-12-13" && p.kind === "undertime"; }), false);

    const typed = ctx.payLine(emp, "weekly", dates, { late: 0, lateTouched: true }, per);
    assert.equal(typed.late, 0);
    assert.ok(typed.lateUnderMin > 0, "the minutes stay visible when HR types 0");
    const kept = ctx.payLine(emp, "weekly", dates, { late: 40 }, per);
    assert.equal(kept.late, 40);

    const html = ctx.hrPaySheet.screenHTML({
      kind: "weekly",
      from: per.from,
      to: per.to,
      release: "2026-12-17",
      lines: [line],
    });
    assert.match(html, /min late/);
    assert.match(html, /min undertime/);
    assert.match(html, /data-payf="e1\|late"/);
    const pack = ctx.hrPaySheet.payBreakdown(line, { kind: "weekly", saved: {} });
    const parent = pack.deductions.rows.find(function (r) { return r.key === "late"; });
    assert.match(parent.detail, /min late/);
    assert.match(parent.detail, /min undertime/);
    assert.match(parent.detail, /hourly rate/);
    const under = pack.deductions.rows.find(function (r) { return r.label === "Undertime"; });
    assert.ok(under);
    assert.equal(under.counts, false);
  });

  it("uses a 201 schedule, a bare afternoon time out, and does not charge an excused reason", function () {
    const ctx = engine();
    const emp = labor();
    emp.scheduleStart = "7:00";
    emp.scheduleEnd = "18:00";
    ctx.S.employees.e1 = emp;
    daily(ctx, "2026-12-10", {
      e1: { s: "Present", in: "7:20 AM", out: "5:00 PM", site: "YARD" },
    });
    daily(ctx, "2026-12-11", {
      e1: { s: "Undertime", in: "8:00 AM", out: "4:00", site: "YARD" },
    });
    daily(ctx, "2026-12-12", {
      e1: { s: "Present", in: "8:50 AM", out: "5:00 PM", day: 1, r: "errand", site: "YARD" },
    });
    const per = { from: "2026-12-10", to: "2026-12-16" };
    const line = ctx.payLine(emp, "weekly", ctx.payDates(per.from, per.to), {}, per);
    const thu = line.lateParts.filter(function (p) { return p.date === "2026-12-10"; });
    assert.equal(thu.find(function (p) { return p.kind === "late"; }).minutes, 20);
    assert.equal(thu.find(function (p) { return p.kind === "undertime"; }).minutes, 60);
    assert.equal(thu.find(function (p) { return p.kind === "undertime"; }).end, "18:00");
    const fri = line.lateParts.filter(function (p) { return p.date === "2026-12-11"; });
    /* 8:00 is after the 7:15 grace on a 7:00 start, and 4:00 with no AM/PM is 4:00 PM. */
    assert.equal(fri.find(function (p) { return p.kind === "late"; }).minutes, 60);
    assert.equal(fri.find(function (p) { return p.kind === "undertime"; }).minutes, 120);
    assert.equal(line.lateParts.some(function (p) { return p.date === "2026-12-12"; }), false);
    assert.equal(ctx.scheduleEndFor(emp, "2026-12-12"), "18:00");
    assert.equal(ctx.scheduleStartFor(emp, "2026-12-10", "7:20 AM"), "07:00");
  });

  it("does not change an approved or submitted run, and still prices a draft monthly day from monthly ÷ 26", function () {
    const ctx = engine();
    const emp = labor();
    ctx.S.employees.e1 = emp;
    daily(ctx, "2026-12-10", {
      e1: { s: "Present", in: "8:16 AM", out: "4:00 PM", site: "YARD" },
    });
    const per = { from: "2026-12-10", to: "2026-12-16" };
    const dates = ctx.payDates(per.from, per.to);
    const key = ctx.payRunKey("weekly", per.from, per.to);
    ctx.S.payruns[key] = { id: key, kind: "weekly", from: per.from, to: per.to, status: "approved", lines: { e1: {} } };
    const locked = ctx.payLine(emp, "weekly", dates, {}, per);
    assert.equal(locked.attendanceOpen, false);
    assert.equal(locked.lateBasis, "");
    assert.equal(locked.late, 16 + 60, "approved run keeps the previous ₱1 worksheet figure");
    ctx.S.payruns[key].status = "submitted";
    const submitted = ctx.payLine(emp, "weekly", dates, {}, per);
    assert.equal(submitted.late, locked.late);
    ctx.S.payruns[key].status = "draft";
    const draft = ctx.payLine(emp, "weekly", dates, {}, per);
    assert.equal(draft.lateBasis, "rate");
    assert.equal(draft.lateLateMin, 16);
    assert.equal(draft.lateUnderMin, 60);
    assert.equal(draft.late, Math.round((pesos(520, 16) + pesos(520, 60)) * 100) / 100);

    const staff = {
      id: "e2",
      empNo: "22",
      name: "Sample, Bea",
      position: "Staff",
      project: "OFFICE",
      status: "Regular",
      dateHired: "2020-01-01",
      payType: "Semi-monthly",
      rateType: "monthly",
      dailyRate: 26000,
    };
    ctx.S.employees.e2 = staff;
    daily(ctx, "2026-12-10", {
      e1: { s: "Present", in: "8:16 AM", out: "4:00 PM", site: "YARD" },
      e2: { s: "Present", in: "8:30 AM", out: "5:00 PM", site: "OFFICE" },
    });
    daily(ctx, "2026-12-11", {
      e2: { s: "Special Holiday", in: "", out: "", site: "OFFICE" },
    });
    const semi = { from: "2026-11-28", to: "2026-12-12" };
    const staffLine = ctx.payLine(staff, "semi", ctx.payDates(semi.from, semi.to), {}, semi);
    assert.equal(staffLine.monthly, true);
    assert.equal(staffLine.daily, 1000);
    assert.equal(staffLine.lateLateMin, 30);
    assert.equal(staffLine.lateUnderMin, 0);
    assert.equal(staffLine.late, pesos(1000, 30));
    const holiday = staffLine.rows.find(function (r) { return r.date === "2026-12-11"; });
    assert.equal(holiday.day, 0);
    assert.equal(staffLine.lateParts.some(function (p) { return p.date === "2026-12-11"; }), false);
  });

  it("does not treat a half day as undertime, and a blank day on Present still is a full day", function () {
    const ctx = engine();
    const one = ctx.payAttendanceDeduction(labor(), [
      { date: "2026-12-10", s: "Half Day", in: "8:00 AM", out: "12:00 PM", day: 0.5 },
      { date: "2026-12-11", s: "Present", in: "8:00 AM", out: "4:00 PM" },
    ], 520);
    assert.equal(one.lateMinutes, 0);
    assert.equal(one.undertimeMinutes, 60);
    assert.equal(one.parts.length, 1);
    assert.equal(one.parts[0].date, "2026-12-11");
  });
});
