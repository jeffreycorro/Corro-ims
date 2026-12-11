"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
const sheetSrc = fs.readFileSync(path.join(root, "public/hr-payroll-sheet.js"), "utf8");
const engineSrc = fs.readFileSync(path.join(root, "netlify/lib/payroll-engine.js"), "utf8");

function extractFunction(src, name) {
  const needle = "function " + name + "(";
  const start = src.indexOf(needle);
  if (start < 0) throw new Error("missing " + name);
  let i = src.indexOf("{", start);
  let depth = 0;
  for (; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error("unclosed " + name);
}

function loadPay() {
  const ctx = {
    console,
    TextEncoder,
    S: {
      employees: {},
      daily: {},
      settings: { ded: { sss: 0, phic: 0, hdmf: 0 }, otPolicy: 1 },
      advances: {},
      payruns: {},
      projects: {},
      ui: { payKind: "weekly", payAnchor: "2026-11-26" },
    },
    TODAY: "2026-12-01",
    KNOWN_SEP: null,
    STATUS_PENDING: "Has not yet arrived",
    PAY_BREAK_INDEX: null,
    DAY_STATUS: ["Present", "Has not yet arrived", "Present/Late", "Undertime", "Absent"],
    opened: null,
    normNo(v) {
      return String(v == null ? "" : v).replace(/[^0-9]/g, "");
    },
    empList() {
      return Object.values(ctx.S.employees);
    },
    isoDate(t) {
      return (
        t.getFullYear() +
        "-" +
        String(t.getMonth() + 1).padStart(2, "0") +
        "-" +
        String(t.getDate()).padStart(2, "0")
      );
    },
    payDates(from, to) {
      const out = [];
      let d = from;
      while (d && d <= to) {
        out.push(d);
        d = ctx.addDays(d, 1);
      }
      return out;
    },
    dailyGet(d) {
      return ctx.S.daily["d" + String(d).replace(/-/g, "")] || null;
    },
    dayVal(r, k, fallback) {
      return r && r[k] != null && r[k] !== "" ? Number(r[k]) : fallback;
    },
    holCode() {
      return 0;
    },
    holRate() {
      return 0;
    },
    holEligible() {
      return false;
    },
    holidayPremiumApplies() {
      return false;
    },
    dailyPeople() {
      return [];
    },
    payCaDue() {
      return 0;
    },
    pesoCeil(n) {
      return Math.ceil(Number(n || 0) - 1e-9);
    },
    peso(n) {
      return String(n);
    },
    esc(s) {
      return String(s == null ? "" : s);
    },
    longDate(d) {
      return d || "";
    },
    payLabel(from, to) {
      return from + " to " + to;
    },
    otEntryBox() {
      return "";
    },
    flipName(n) {
      const s = String(n || "");
      if (s.indexOf(",") < 0) return s;
      const p = s.split(",");
      return (p.slice(1).join(",") + " " + p[0]).replace(/\s+/g, " ").trim();
    },
    openModal(o) {
      ctx.opened = o;
    },
    closeModal() {},
    $(sel) {
      assert.ok(sel === "#pd-cancel" || sel === "#pd-save");
      return { onclick: null, focus() {} };
    },
    $$() {
      return [];
    },
  };
  const names = [
    "addDays",
    "weekStart",
    "semiPeriod",
    "payPeriod",
    "payCur",
    "payRunKey",
    "payRunGet",
    "statusTextIsSeparated",
    "empStatusIsLive",
    "empStatusIsSeparated",
    "knownSepRec",
    "empSeparatedAsOf",
    "empHireDate",
    "empSeparationDate",
    "empNotYetHired",
    "payDayBeforeHire",
    "rowHasEnteredData",
    "dailyRowShown",
    "dayCredit",
    "dailyId",
    "mergeDailyRowKeep",
    "normPersonName",
    "personMatchKey",
    "summaryPersonId",
    "dailyRecordFor",
    "dailyRowForEmp",
    "logStampKey",
    "otAmountFromHistory",
    "dailyOtEvents",
    "recoverableDailyOt",
    "payrollOtHours",
    "clockMinutes",
    "sessionIsHalf",
    "payDayAmount",
    "payDayAfterSeparation",
    "summaryDayOt",
    "payPersonListed",
    "payKindOf",
    "payRosterInclude",
    "payPeople",
    "payDayRow",
    "payDaysFor",
    "manpowerPayTally",
    "payRate",
    "docSlotRefused",
    "govDeductionRefused",
    "empStatSet",
    "empStat",
    "contribSaveValue",
    "payRunStatValue",
    "payStatKept",
    "payStat",
    "statServiceStart",
    "statTenureOk",
    "payStatForLine",
    "payTotals",
    "payLine",
    "payLooseKey",
    "payUnmatchedWhy",
    "payUnmatchedLines",
    "payFutureHireNotes",
    "payRunLines",
    "payBreakRemember",
    "payBreakFreshLine",
    "payDaysNoRate",
    "payNoRateHtml",
    "payBreakPack",
    "payBreakPanels",
    "payPersonDays",
  ];
  vm.runInNewContext(sheetSrc, ctx);
  vm.runInNewContext(names.map((n) => extractFunction(html, n)).join("\n"), ctx);
  return ctx;
}

function putDay(ctx, date, rows) {
  const id = "d" + date.replace(/-/g, "");
  ctx.S.daily[id] = { id, date, rows, fixed: true };
}

function tableLine(ctx, empId) {
  const cur = ctx.payCur();
  const dates = ctx.payDates(cur.per.from, cur.per.to);
  const saved = ctx.payRunGet(cur.kind, cur.per.from, cur.per.to);
  const lines = ctx.payRunLines(cur.kind, cur.per, dates, saved);
  return lines.find((L) => L.empId === empId) || null;
}

function dialogEarnings(body) {
  const htmlBody = String(body || "");
  const m = htmlBody.match(/id="pay-break-earn"[\s\S]*?<span class="mono">([^<]*)<\/span>/);
  assert.ok(m, "Days dialog has no Earnings figure");
  return Number(String(m[1]).replace(/[^0-9.-]/g, ""));
}

function openDays(ctx, empId) {
  ctx.opened = null;
  ctx.payPersonDays(empId);
  assert.ok(ctx.opened, "Days dialog did not open");
  return ctx.opened;
}

const ID = "e9001";

function hire(rate) {
  return {
    id: ID,
    empNo: "9001",
    name: "Sample, Nia",
    position: "Helper",
    project: "Yard Sample",
    status: "Project-based",
    rateType: "Daily",
    dailyRate: rate,
    dateHired: "2026-11-20",
  };
}

function workedWeek(ctx, rate) {
  ctx.S.employees = {};
  ctx.S.daily = {};
  ctx.S.payruns = {};
  ctx.PAY_BREAK_INDEX = null;
  ctx.S.employees[ID] = hire(rate);
  putDay(ctx, "2026-11-26", {
    [ID]: { s: "Present", day: 1, ot: 0, in: "8:00 AM", out: "5:00 PM", site: "Yard Sample" },
  });
  putDay(ctx, "2026-11-27", {
    [ID]: { s: "Present", day: 1, ot: 0, in: "8:00 AM", out: "5:00 PM", site: "Yard Sample" },
  });
}

describe("Days dialog earnings follow the payroll gross", () => {
  it("is build 2026-12-02a and leaves pay, snapshots, and the print gates alone", () => {
    assert.match(html, /const BUILD = "2026-12-11h"/);
    assert.match(extractFunction(html, "payBreakPack"), /payBreakFreshLine\(empId\)/);
    assert.match(extractFunction(html, "payPersonDays"), /payNoRateHtml\(\)/);
    assert.match(extractFunction(html, "payPersonDays"), /payBreakPanels\(empId,\{dedOpen:true,earnOpen:false\}\)/);
    assert.match(extractFunction(html, "payNoRateHtml"), /no rate/);
    assert.match(extractFunction(html, "payNoRateHtml"), /No daily rate on the 201 file, so gross stays 0 until a rate is set/);
    assert.doesNotMatch(extractFunction(html, "payLine"), /payBreak/);
    assert.doesNotMatch(extractFunction(html, "payTotals"), /payBreak/);
    assert.doesNotMatch(extractFunction(html, "payPrintOptions"), /payBreak/);
    assert.doesNotMatch(engineSrc, /payBreakFreshLine/);
    assert.doesNotMatch(engineSrc, /PAY_BREAK_INDEX/);
  });

  it("shows the dialog Earnings equal to the table Gross after a rate change and a records reload", () => {
    const ctx = loadPay();
    workedWeek(ctx, "");
    const blank = tableLine(ctx, ID);
    assert.equal(blank.days, 2);
    assert.equal(blank.daily, 0);
    assert.equal(blank.gross, 0);
    ctx.payBreakRemember([blank]);
    assert.equal(ctx.PAY_BREAK_INDEX[ID].gross, 0);

    const first = openDays(ctx, ID);
    assert.equal(dialogEarnings(first.body), blank.gross);
    assert.match(first.body, /id="pay-days-norate"/);
    assert.match(first.body, />no rate</);
    assert.match(first.body, /No daily rate on the 201 file, so gross stays 0 until a rate is set/);

    ctx.S.employees[ID].dailyRate = 480;
    assert.equal(ctx.PAY_BREAK_INDEX[ID].gross, 0);
    assert.equal(ctx.PAY_BREAK_INDEX[ID].daily, 0);
    const rated = tableLine(ctx, ID);
    assert.equal(rated.days, 2);
    assert.equal(rated.gross, 960);
    const second = openDays(ctx, ID);
    assert.equal(dialogEarnings(second.body), rated.gross);
    assert.match(second.body, /₱960\.00/);
    assert.doesNotMatch(second.body, /id="pay-days-norate"/);

    const cached = ctx.PAY_BREAK_INDEX[ID].gross;
    assert.equal(cached, 960);
    ctx.S.employees = {
      [ID]: Object.assign({}, ctx.S.employees[ID], { dailyRate: 510 }),
    };
    assert.equal(ctx.PAY_BREAK_INDEX[ID].gross, cached);
    const reloaded = tableLine(ctx, ID);
    assert.equal(reloaded.gross, 1020);
    const third = openDays(ctx, ID);
    assert.equal(dialogEarnings(third.body), reloaded.gross);
    assert.notEqual(dialogEarnings(third.body), cached);
    assert.doesNotMatch(third.body, /id="pay-days-norate"/);
  });

  it("shows the no rate warning when the daily rate is 0", () => {
    const ctx = loadPay();
    workedWeek(ctx, 0);
    ctx.payBreakRemember([
      { empId: ID, name: "Sample, Nia", daily: 480, days: 2, gross: 960, ded: 0, rows: [] },
    ]);
    const line = tableLine(ctx, ID);
    assert.equal(line.daily, 0);
    assert.equal(line.gross, 0);
    const opened = openDays(ctx, ID);
    assert.equal(dialogEarnings(opened.body), line.gross);
    assert.match(opened.body, /id="pay-days-norate"/);
    assert.match(opened.body, />no rate</);
    assert.equal(ctx.payDaysNoRate(ID), true);
  });
});
