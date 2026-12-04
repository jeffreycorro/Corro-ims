"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadPayroll() {
  const src = fs.readFileSync(
    path.join(__dirname, "../public/hr-payroll.js"),
    "utf8"
  );
  const root = { console };
  vm.runInNewContext(src, { window: root, globalThis: root, console, Date, Math, JSON, Intl, Number, String, Object, Array, isNaN });
  return root.hrPayroll;
}

const P = loadPayroll();

function line(partial) {
  return P.computeLine(Object.assign({ otMultiplier: 1 }, partial));
}

describe("pay kinds, periods, release, run keys", () => {
  it("monthly rateType is semi; anything else is weekly", () => {
    assert.equal(P.payKindOf({ rateType: "Monthly" }), "semi");
    assert.equal(P.payKindOf({ rateType: "monthly" }), "semi");
    assert.equal(P.payKindOf({ rateType: "Daily" }), "weekly");
    assert.equal(P.payKindOf({ rateType: "" }), "weekly");
    assert.equal(P.payKindOf({ dept: "Admin", rateType: "Daily" }), "weekly");
  });

  function sameRange(got, from, to) {
    assert.equal(got.from, from);
    assert.equal(got.to, to);
  }

  it("weekly period is Thursday to Wednesday", () => {
    sameRange(P.payPeriod("weekly", "2026-08-20"), "2026-08-20", "2026-08-26");
    sameRange(P.payPeriod("weekly", "2026-08-26"), "2026-08-20", "2026-08-26");
    sameRange(P.payPeriod("weekly", "2026-08-23"), "2026-08-20", "2026-08-26");
    sameRange(P.payPeriod("weekly", "2026-08-19"), "2026-08-13", "2026-08-19");
  });

  it("semi periods are 13–27 and 28–12", () => {
    sameRange(P.payPeriod("semi", "2026-08-20"), "2026-08-13", "2026-08-27");
    sameRange(P.payPeriod("semi", "2026-08-13"), "2026-08-13", "2026-08-27");
    sameRange(P.payPeriod("semi", "2026-08-27"), "2026-08-13", "2026-08-27");
    sameRange(P.payPeriod("semi", "2026-08-28"), "2026-08-28", "2026-09-12");
    sameRange(P.payPeriod("semi", "2026-09-12"), "2026-08-28", "2026-09-12");
    sameRange(P.payPeriod("semi", "2026-09-01"), "2026-08-28", "2026-09-12");
  });

  it("standard release: Saturday after weekly Wednesday; 30th / 15th for semi", () => {
    assert.equal(P.payRelease("weekly", { from: "2026-08-20", to: "2026-08-26" }), "2026-08-29");
    assert.equal(P.payRelease("semi", { from: "2026-08-13", to: "2026-08-27" }), "2026-08-30");
    assert.equal(P.payRelease("semi", { from: "2026-08-28", to: "2026-09-12" }), "2026-09-15");
  });

  it("February semi 13–27 releases on the last day of the month", () => {
    assert.equal(P.payRelease("semi", { from: "2026-02-13", to: "2026-02-27" }), "2026-02-28");
    assert.equal(P.payRelease("semi", { from: "2028-02-13", to: "2028-02-27" }), "2028-02-29");
  });

  it("a hand-chosen range has a blank release date", () => {
    assert.equal(P.payRelease("semi", { from: "2026-08-13", to: "2026-08-20" }), "");
    assert.equal(P.payRelease("weekly", { from: "2026-08-20", to: "2026-08-22" }), "");
  });

  it("custom range uses its own payRunKey and does not collide with the standard run", () => {
    const std = P.payRunKey("semi", "2026-08-13", "2026-08-27");
    const custom = P.payRunKey("semi", "2026-08-13", "2026-08-20");
    assert.equal(std, "semi|2026-08-13");
    assert.equal(custom, "semi|2026-08-13|2026-08-20");
    assert.notEqual(std, custom);
    assert.equal(P.payRunKey("weekly", "2026-08-20", "2026-08-26"), "weekly|2026-08-20");
    assert.equal(P.payRunKey("weekly", "2026-08-20", "2026-08-22"), "weekly|2026-08-20|2026-08-22");
  });

  it("custom ranges step by their own length", () => {
    const n = P.stepRange("2026-08-13", "2026-08-20", 1);
    assert.equal(n.from, "2026-08-21");
    assert.equal(n.to, "2026-08-28");
  });
});

describe("rates", () => {
  it("monthly dailyRate is monthly salary / 26; allowance on the run is per half-month", () => {
    const r = P.payRate({ dailyRate: 19000, rateType: "Monthly", allowance: 1000 }, "semi");
    assert.equal(r.monthly, true);
    assert.equal(r.daily, 19000 / 26);
    assert.equal(r.hourly, 19000 / 26 / 8);
    assert.equal(P.defaultAllowance({ dailyRate: 19000, rateType: "Monthly", allowance: 1000 }), 500);
    assert.equal(P.defaultAllowance({ dailyRate: 570, rateType: "Daily", allowance: 0 }), 0);
  });
});

describe("weekly statutory half drops the leftover centavo", () => {
  it("halves company defaults the way the paper does", () => {
    assert.equal(P.weeklyHalf(325), 162.5);
    assert.equal(P.weeklyHalf(131.25), 65.62);
    assert.equal(P.weeklyHalf(100), 50);
    const half = P.statutoryOf({}, "weekly", { ded: { sss: 325, phic: 131.25, hdmf: 100 } });
    assert.equal(half.sss, 162.5);
    assert.equal(half.phic, 65.62);
    assert.equal(half.hdmf, 50);
  });

  it("uses the employee record when it is filled, company defaults otherwise", () => {
    const e = { ded: { sss: 400, phic: "", hdmf: 80 } };
    const semi = P.statutoryOf(e, "semi", { ded: { sss: 325, phic: 131.25, hdmf: 100 } });
    assert.equal(semi.sss, 400);
    assert.equal(semi.phic, 131.25);
    assert.equal(semi.hdmf, 80);
  });

  it("keeps an explicit 0 and zeros a signed Kasabutan refusal; benefack means agreed", () => {
    const settings = { ded: { sss: 325, phic: 131.25, hdmf: 100 } };
    const zero = P.statutoryOf({ ded: { sss: 0, phic: 0, hdmf: 0 } }, "semi", settings);
    assert.equal(zero.sss, 0);
    assert.equal(zero.phic, 0);
    assert.equal(zero.hdmf, 0);
    const refused = P.statutoryOf(
      { docs: { kasabutan: { s: "on", link: "https://drive.example/kasabutan.pdf" } } },
      "weekly",
      settings
    );
    assert.equal(refused.sss, 0);
    assert.equal(refused.phic, 0);
    assert.equal(refused.hdmf, 0);
    const agreed = P.statutoryOf({ docs: { benefack: { s: "on" } } }, "semi", settings);
    assert.equal(agreed.sss, 325);
    assert.equal(agreed.phic, 131.25);
    assert.equal(agreed.hdmf, 100);
  });
});

describe("verified paper regressions (to the centavo)", () => {
  it("Arsua weekly G 3348.75 N 2582", () => {
    const L = line({
      days: 5, ot: 7, hol: 0, daily: 570,
      sss: 162.5, phic: 65.62, hdmf: 50, late: 488.63,
    });
    assert.equal(Number(L.gross.toFixed(2)), 3348.75);
    assert.equal(L.net, 2582);
  });

  it("De Asis weekly 5023.13 / 4746", () => {
    const L = line({
      days: 6, ot: 22.5, hol: 0, daily: 570,
      sss: 162.5, phic: 65.62, hdmf: 50,
    });
    assert.equal(Number(L.gross.toFixed(2)), 5023.13);
    assert.equal(L.net, 4746);
  });

  it("Kiamco weekly 4712.50 / 4713 (peso ceiling, no deductions)", () => {
    const L = line({ days: 6, ot: 17, hol: 0, daily: 580 });
    assert.equal(Number(L.gross.toFixed(2)), 4712.5);
    assert.equal(L.net, 4713);
  });

  it("Celestial weekly 1500.00 / 1463", () => {
    const L = line({ days: 5, ot: 0, hol: 0, daily: 300, late: 37 });
    assert.equal(Number(L.gross.toFixed(2)), 1500);
    assert.equal(L.net, 1463);
  });

  it("Abadiano semi 10219.23 / 8591", () => {
    const daily = 19000 / 26;
    const L = line({
      days: 13, ot: 0, hol: 1, daily, allowance: 500, late: 1628.230769230769,
    });
    assert.equal(Number(L.gross.toFixed(2)), 10219.23);
    assert.equal(L.net, 8591);
  });

  it("Batas semi 9141.83 / 7453", () => {
    const daily = 15000 / 26;
    const L = line({
      days: 13, ot: 6.5, hol: 1, daily, allowance: 1000, late: 1688.83,
    });
    assert.equal(Number(L.gross.toFixed(2)), 9141.83);
    assert.equal(L.net, 7453);
  });

  it("Solis semi 14879.81 / 14324", () => {
    const daily = 25000 / 26;
    const L = line({
      days: 13, ot: 15, hol: 2, daily,
      sss: 325, phic: 131.25, hdmf: 100,
    });
    assert.equal(Number(L.gross.toFixed(2)), 14879.81);
    assert.equal(L.net, 14324);
  });

  it("Visere semi 19373.08 / 19374", () => {
    const daily = 23000 / 26;
    const L = line({ days: 21, ot: 4.8, hol: 1, daily });
    assert.equal(Number(L.gross.toFixed(2)), 19373.08);
    assert.equal(L.net, 19374);
  });

  it("Largo semi 9317.31 / 7624", () => {
    const daily = 15000 / 26;
    const L = line({
      days: 13, ot: 2, hol: 1, daily, allowance: 1500,
      sss: 325, phic: 131.25, hdmf: 100, late: 1137.06,
    });
    assert.equal(Number(L.gross.toFixed(2)), 9317.31);
    assert.equal(L.net, 7624);
  });
});

describe("attendance is the only source of days / OT / premium", () => {
  it("does not pay a default row from before the hire date, and keeps typed OT", () => {
    const ctx = {
      employees: {
        e1: { id: "e1", name: "Nuevo, Bea", dateHired: "2026-09-15", status: "Probationary" },
      },
      daily: {
        d20260912: {
          id: "d20260912",
          date: "2026-09-12",
          rows: { e1: { s: "Present", ot: null } },
        },
        d20260914: {
          id: "d20260914",
          date: "2026-09-14",
          rows: { e1: { s: "Present", ot: 6 } },
        },
        d20260915: {
          id: "d20260915",
          date: "2026-09-15",
          rows: { e1: { s: "Present", ot: 2 } },
        },
      },
      holidays: [],
    };
    const t = P.tallyPersonPeriod("e1", "2026-09-12", "2026-09-15", ctx);
    assert.equal(t.ot, 8, "Sept 14 OT is kept because it was typed; Sept 12 default is not");
    assert.equal(t.days, 2);
    assert.deepEqual([].concat(t.otDates), ["2026-09-14", "2026-09-15"]);
    const noHire = P.tallyPersonPeriod("e1", "2026-09-12", "2026-09-12", {
      employees: { e1: { id: "e1", status: "Regular" } },
      daily: ctx.daily,
      holidays: [],
    });
    assert.equal(noHire.days, 1, "no hire date still counts the saved row");
  });

  it("a typed day override wins over the status when tallying pay", () => {
    const ctx = {
      daily: {
        d20260820: {
          id: "d20260820",
          date: "2026-08-20",
          rows: { e1: { s: "Present", day: 0, ot: 2, hol: 1 } },
        },
      },
      holidays: [],
    };
    const t = P.tallyPersonPeriod("e1", "2026-08-20", "2026-08-20", ctx);
    assert.equal(t.days, 0);
    assert.equal(t.ot, 2);
    assert.equal(t.hol, 1);
  });

  it("late is still a full day of credit", () => {
    assert.equal(P.dayCredit("Present/Late"), 1);
    assert.equal(P.payDayCredit({ s: "Present/Late" }, "e", "2026-08-20", {}), 1);
  });

  it("undertime is a full day of credit", () => {
    assert.equal(P.dayCredit("Undertime"), 1);
    assert.equal(P.payDayCredit({ s: "Undertime" }, "e", "2026-08-20", {}), 1);
  });

  it("does not credit a day on or after separatedOn, and a leaver status credits nothing", () => {
    assert.equal(P.dayCredit("Separated"), 0);
    assert.equal(P.dayCredit("Resigned"), 0);
    const ctx = {
      employees: {
        e1: { id: "e1", status: "Regular", separatedOn: "2026-09-12", dateHired: "2026-01-01" },
      },
      daily: {
        d20260911: { id: "d20260911", date: "2026-09-11", rows: { e1: { s: "Present", ot: 1 } } },
        d20260912: { id: "d20260912", date: "2026-09-12", rows: { e1: { s: "Present", ot: 4 } } },
      },
      holidays: [],
    };
    const t = P.tallyPersonPeriod("e1", "2026-09-11", "2026-09-12", ctx);
    assert.equal(t.days, 1);
    assert.equal(t.ot, 1);
  });
});

describe("holiday premium rates: as is / +30% / +100%", () => {
  it("reads stored hol 1 as +30% and hol 2 as +100%", () => {
    assert.equal(P.holidayPremiumRate({ hol: 1 }), 0.3);
    assert.equal(P.holidayPremiumRate({ hol: true }), 0.3);
    assert.equal(P.holidayPremiumRate({ hol: 2 }), 1);
    assert.equal(P.holidayPremiumRate({ hol: 0 }), 0);
    assert.equal(P.holidayGranted({ hol: 2 }), true);
    assert.equal(P.holidayGranted({ hol: 0 }), false);
    assert.equal(P.holLabel(2), "+100%");
    assert.equal(P.holLabel(1), "+30%");
    assert.equal(P.holLabel(0), "as is");
  });

  it("tally sums mixed day rates; computeLine keeps paper 30% when holFactor is omitted", () => {
    const ctx = {
      daily: {
        d20260820: {
          id: "d20260820",
          date: "2026-08-20",
          rows: { e1: { s: "Present", hol: 1 } },
        },
        d20260821: {
          id: "d20260821",
          date: "2026-08-21",
          rows: { e1: { s: "Present", hol: 2 } },
        },
      },
      holidays: [{ d: "2026-08-20", n: "Test", t: "Special" }, { d: "2026-08-21", n: "Test 2", t: "Regular" }],
    };
    const t = P.tallyPersonPeriod("e1", "2026-08-20", "2026-08-21", ctx);
    assert.equal(t.hol, 2);
    assert.equal(t.hol30, 1);
    assert.equal(t.hol100, 1);
    assert.equal(t.holFactor, 1.3);
    const paper = line({ days: 1, hol: 1, daily: 570 });
    assert.equal(paper.holPay, 570 * 0.3);
    const doubled = P.computeLine({ days: 1, hol: 1, holFactor: 1, daily: 570, otMultiplier: 1 });
    assert.equal(doubled.holPay, 570);
    assert.ok(doubled.gross > paper.gross);
  });

  it("payslip workings name 30% and 100% days", () => {
    const run = { kind: "weekly", from: "2026-08-20", to: "2026-08-26", release: "2026-08-29" };
    const L = P.computeLine({
      name: "Arsua, Jonard A.", empNo: "1251", days: 5, hol: 2, holFactor: 1.3,
      hol30: 1, hol100: 1, daily: 570, otMultiplier: 1,
    });
    const slip = P.payslipHTML(L, run);
    assert.match(slip, /30%/);
    assert.match(slip, /100%/);
    assert.match(slip, /Holiday premium/);
  });
});

describe("opening Payroll Maker shows period attendance or a load CTA", () => {
  it("empty window names the blank and how to load it", () => {
    const html = P.viewPayMaker();
    assert.match(html, /Period attendance/);
    assert.match(html, /Paste Claude JSON/);
    assert.match(html, /Open Daily Manpower/);
    assert.match(html, /No Daily Manpower report|No report filed/);
  });

  it("snaps to the latest filed period when this week has no reports", () => {
    const S = {
      ui: {},
      daily: {
        d20260820: { id: "d20260820", date: "2026-08-20", rows: { e1: { s: "Present" } } },
      },
      employees: {},
    };
    const snapped = P.maybeSnapPayWindow(S);
    assert.ok(snapped);
    assert.equal(snapped.from, "2026-08-20");
    assert.equal(snapped.to, "2026-08-26");
    assert.equal(S.ui.payFrom, "2026-08-20");
    assert.equal(P.maybeSnapPayWindow(S), null, "does not snap again once a window is chosen");
  });

  it("does not snap when the current window already has a report", () => {
    const today = P.isoDate(new Date());
    const std = P.payPeriod("weekly", today);
    const S = {
      ui: {},
      daily: {
        ["d" + std.from.replace(/-/g, "")]: {
          id: "d" + std.from.replace(/-/g, ""),
          date: std.from,
          rows: { e1: { s: "Present" } },
        },
      },
      employees: {},
    };
    assert.equal(P.maybeSnapPayWindow(S), null);
  });
});

describe("holiday premium: eligible is not granted", () => {
  const holidays = P.FIXED_REGULAR_HOLIDAYS;

  it("ships seven fixed regular holidays and no movable specials", () => {
    assert.equal(holidays.length, 7);
    assert.ok(holidays.every(function (h) { return h.t === "Regular"; }));
    const names = holidays.map(function (h) { return h.n; }).join(" ");
    assert.doesNotMatch(names, /Maundy|Good Friday|Eid|EDSA|Ninoy|All Saints|Chinese New/i);
    assert.ok(P.holidayOn("2026-12-25", holidays));
    assert.equal(P.holidayOn("2026-04-17", holidays), null);
  });

  it("a worked holiday or Sunday is eligible; Hol must be ticked to grant", () => {
    const ctx = { holidays: holidays };
    const workedXmas = { s: "Present" };
    assert.equal(P.holEligible(workedXmas, "2026-12-25", "e1", ctx), true);
    assert.equal(P.holidayGranted(workedXmas), false);
    const granted = { s: "Present", hol: 1 };
    assert.equal(P.holidayGranted(granted), true);
    const sunday = { s: "Present" };
    assert.equal(P.holEligible(sunday, "2026-08-23", "e1", { holidays: [] }), true);
    const weekday = { s: "Present" };
    assert.equal(P.holEligible(weekday, "2026-08-20", "e1", { holidays: [] }), false);
    const absentHoliday = { s: "Absent" };
    assert.equal(P.holEligible(absentHoliday, "2026-12-25", "e1", ctx), false);
  });
});

describe("holiday scope: who receives the premium", () => {
  const employees = {
    e1: { id: "e1", empNo: "1001", name: "Site, Ana", project: "Tawason" },
    e2: { id: "e2", empNo: "1002", name: "Other, Ben", project: "Mandaue" },
    e3: { id: "e3", empNo: "1003", name: "Crew, Cal", project: "Mandaue" },
  };

  function day(empRows) {
    return {
      daily: {
        d20261102: {
          id: "d20261102",
          date: "2026-11-02",
          rows: empRows,
        },
      },
      employees: employees,
    };
  }

  it("a saved holiday with no scope still pays everyone who was ticked", () => {
    const ctx = day({
      e1: { s: "Present", site: "Tawason", hol: 2 },
      e2: { s: "Present", site: "Mandaue", hol: 1 },
    });
    ctx.holidays = [{ d: "2026-11-02", n: "Local", t: "Special" }];
    const a = P.tallyPersonPeriod("e1", "2026-11-02", "2026-11-02", ctx);
    const b = P.tallyPersonPeriod("e2", "2026-11-02", "2026-11-02", ctx);
    assert.equal(a.holFactor, 1);
    assert.equal(b.holFactor, 0.3);
    assert.equal(a.days, 1);
    assert.equal(b.days, 1);
    assert.equal(P.holidayScopeAll(ctx.holidays[0]), true);
  });

  it("scope all is the same as a holiday that never recorded a scope", () => {
    const open = P.withHolidayScope({ d: "2026-11-02", n: "Local", t: "Special", scope: "all", prem: 1, by: "Cassie" });
    assert.equal(open.scope, "all");
    assert.equal(open.sites, undefined);
    assert.equal(P.holidayScopeAll(open), true);
    assert.equal(P.holidayAppliesTo(open, "e2", "Mandaue", { employees: employees }), true);
  });

  it("a site-only holiday pays that site and treats everyone else as a normal day", () => {
    const holiday = P.withHolidayScope({
      d: "2026-11-02", n: "Tawason day", t: "Special", scope: "picked",
      sites: ["Tawason"], prem: 2, by: "Cassie", at: "2026-11-03 09:00",
    });
    const ctx = day({
      e1: { s: "Present", site: "Tawason", hol: 2 },
      e2: { s: "Present", site: "Mandaue", hol: 2 },
    });
    ctx.holidays = [holiday];
    const a = P.tallyPersonPeriod("e1", "2026-11-02", "2026-11-02", ctx);
    const b = P.tallyPersonPeriod("e2", "2026-11-02", "2026-11-02", ctx);
    assert.equal(a.holFactor, 1);
    assert.equal(a.days, 1);
    assert.equal(b.hol, 0);
    assert.equal(b.holFactor, 0);
    assert.equal(b.days, 1);
    assert.equal(P.holEligible({ s: "Present", site: "Mandaue" }, "2026-11-02", "e2", ctx), false);
    assert.equal(P.holidayPremiumForRow({ s: "Present", hol: 2, site: "Mandaue" }, "2026-11-02", "e2", ctx), 0);
  });

  it("named employees are covered even when their site is not, and the two lists combine", () => {
    const holiday = P.withHolidayScope({
      d: "2026-11-02", n: "Crew day", t: "Regular", scope: "picked",
      sites: ["Tawason"], emps: ["e3"], prem: 1,
    });
    const ctx = day({
      e1: { s: "Present", site: "Tawason", hol: 1 },
      e2: { s: "Present", site: "Mandaue", hol: 1 },
      e3: { s: "Present", site: "Mandaue", hol: 1 },
    });
    ctx.holidays = [holiday];
    assert.equal(P.tallyPersonPeriod("e1", "2026-11-02", "2026-11-02", ctx).holFactor, 0.3);
    assert.equal(P.tallyPersonPeriod("e3", "2026-11-02", "2026-11-02", ctx).holFactor, 0.3);
    assert.equal(P.tallyPersonPeriod("e2", "2026-11-02", "2026-11-02", ctx).holFactor, 0);
    assert.equal(P.holidayAppliesTo(holiday, "e3", "Mandaue", { employees: employees }), true);
    assert.equal(P.scopeLabel(holiday), "Tawason · 1 employee");
  });

  it("an exact dated holiday wins over the annual all-employees entry", () => {
    const annual = { d: "11-02", n: "Annual", t: "Special" };
    const local = P.withHolidayScope({
      d: "2026-11-02", n: "Local", t: "Special", scope: "picked", sites: ["Tawason"], prem: 2,
    });
    const found = P.holidayOn("2026-11-02", [annual, local]);
    assert.equal(found.n, "Local");
    const ctx = day({
      e1: { s: "Present", site: "Tawason", hol: 2 },
      e2: { s: "Present", site: "Mandaue", hol: 2 },
    });
    ctx.holidays = [annual, local];
    assert.equal(P.tallyPersonPeriod("e1", "2026-11-02", "2026-11-02", ctx).holFactor, 1);
    assert.equal(P.tallyPersonPeriod("e2", "2026-11-02", "2026-11-02", ctx).holFactor, 0);
  });

  it("as-is leaves covered ticks alone and clears everyone outside the scope", () => {
    const holiday = P.withHolidayScope({
      d: "2026-11-02", n: "Local", t: "Special", scope: "picked", sites: ["Tawason"], prem: 0, by: "Cassie",
    });
    const rec = {
      date: "2026-11-02",
      rows: {
        e1: { s: "Present", site: "Tawason", hol: 1 },
        e2: { s: "Present", site: "Mandaue", hol: 2 },
        e3: { s: "Absent", site: "Mandaue", hol: 2 },
      },
    };
    const changed = P.applyHolidayPremium(rec, holiday, { employees: employees });
    assert.equal(changed.slice().sort().join(","), "e2,e3");
    assert.equal(rec.rows.e1.hol, 1);
    assert.equal(rec.rows.e2.hol, 0);
    assert.equal(rec.rows.e3.hol, 0);
  });

  it("+100% is written onto covered paid days and not onto an absence", () => {
    const holiday = P.withHolidayScope({
      d: "2026-11-02", n: "Local", t: "Regular", scope: "picked", emps: ["1001", "e2"], prem: 2, by: "Cassie", at: "2026-11-03 10:15",
    });
    assert.equal(holiday.scopeBy, "Cassie");
    const rec = {
      date: "2026-11-02",
      rows: {
        e1: { s: "Present", site: "Elsewhere", hol: 0 },
        e2: { s: "Absent", site: "Mandaue", hol: 0 },
      },
    };
    const changed = P.applyHolidayPremium(rec, holiday, { employees: employees });
    assert.equal(changed.join(","), "e1");
    assert.equal(rec.rows.e1.hol, 2);
    assert.equal(rec.rows.e2.hol, 0);
    assert.match(P.holidayScopeWhy(holiday), /Cassie/);
    assert.match(P.holidayScopeWhy(holiday), /\+100%/);
  });

  it("records who set the scope without dropping the holiday itself", () => {
    const settings = { holidays: [] };
    const holiday = P.withHolidayScope({
      d: "2026-11-02", n: "Local", t: "Special", scope: "picked", sites: ["Tawason"], prem: 1,
      by: "Cassie", at: "2026-11-03 10:15",
    });
    const entry = P.rememberHolidayScope(settings, holiday);
    assert.equal(entry.by, "Cassie");
    assert.equal(entry.scope, "picked");
    assert.equal(entry.sites.join(","), "Tawason");
    assert.equal(settings.holidayLog.length, 1);
    assert.equal(settings.holidayLog[0].d, "2026-11-02");
    const kept = P.copyHolidayScope(holiday, { d: holiday.d, n: "Renamed", t: "Special" });
    assert.equal(kept.n, "Renamed");
    assert.equal(kept.scopeBy, "Cassie");
    assert.equal(kept.sites.join(","), "Tawason");
  });

  it("register and payslip columns stay in the company order", () => {
    const run = {
      kind: "weekly",
      from: "2026-10-29",
      to: "2026-11-04",
      release: "2026-11-07",
      lines: [{
        empId: "e1", name: "Site, Ana", empNo: "1001", project: "Tawason",
        days: 1, ot: 0, daily: 500, basic: 500, otPay: 0, holPay: 150,
        allowance: 0, incentive: 0, gross: 650, late: 0, ca: 0,
        sss: 0, phic: 0, hdmf: 0, ded: 0, net: 650,
        hol30: 1, hol100: 0, hol: 1,
      }],
    };
    const html = P.registerHTML(run);
    const heads = html.slice(html.indexOf("<thead>"), html.indexOf("</thead>"));
    assert.equal(
      heads,
      "<thead><tr><th>No.</th><th>ID</th><th>Name</th><th>Project</th><th>Days</th><th>OT</th><th>Daily</th><th>Basic</th><th>OT pay</th><th>Hol</th><th>Inc.</th><th>Gross</th><th>Late</th><th>CA</th><th>SSS</th><th>PHIC</th><th>HDMF</th><th>Ded</th><th>Net</th></tr>"
    );
    const slip = P.payslipHTML(run.lines[0], run);
    assert.match(slip, /Basic pay/);
    assert.match(slip, /Holiday premium/);
    assert.match(slip, /NET PAY/);
    assert.equal(slip.indexOf("Basic pay") < slip.indexOf("Holiday premium"), true);
    assert.doesNotMatch(slip, /Who receives|scopeBy/);
  });
});

describe("cash advance plan rate", () => {
  it("adds min(perPeriod, balance) and skips closed statuses", () => {
    const advances = {
      a: { empId: "e1", status: "Released", amount: 2000, deducted: 500, deductPerPeriod: 400, liquidations: [] },
      b: { empId: "e1", status: "Cancelled", amount: 900, deducted: 0, deductPerPeriod: 300, liquidations: [] },
      c: { empId: "e1", status: "Disapproved", amount: 900, deducted: 0, deductPerPeriod: 300, liquidations: [] },
      d: { empId: "e1", status: "Liquidated", amount: 900, deducted: 0, deductPerPeriod: 300, liquidations: [] },
      e: { empId: "e1", status: "Recovered from pay", amount: 900, deducted: 0, deductPerPeriod: 300, liquidations: [] },
      f: { empId: "e1", status: "Released", amount: 1000, deducted: 0, deductPerPeriod: 0, liquidations: [] },
    };
    assert.equal(P.caDueForPeriod(advances, "e1"), 400);
    advances.a.deducted = 1750;
    assert.equal(P.caDueForPeriod(advances, "e1"), 250);
  });
});

describe("attendance edit log", () => {
  it("diffs before write, flags first import, and caps name / entries", () => {
    const next = {
      id: "d20260820",
      date: "2026-08-20",
      source: "08.20.2026.pdf",
      rows: { e1: { s: "Present", r: "", site: "Tawason" } },
    };
    P.attachDailyLog(null, next, {
      by: "x".repeat(80),
      import: true,
      nameOf: function () { return "Arsua"; },
    });
    assert.equal(next.log.length, 1);
    assert.equal(next.log[0].firstImport, true);
    assert.equal(next.log[0].by.length, 40);
    const edited = {
      id: "d20260820",
      date: "2026-08-20",
      source: "08.20.2026.pdf",
      driveLink: "https://drive.example/x",
      rows: { e1: { s: "Absent", r: "AWOL", site: "Tawason", hol: 1, ot: 2 } },
      log: next.log.slice(),
    };
    P.attachDailyLog(next, edited, { by: "Catherine Largo", nameOf: function () { return "Arsua"; } });
    assert.ok(edited.log.length >= 2);
    const last = edited.log[edited.log.length - 1];
    assert.equal(last.firstImport, false);
    assert.ok(last.changes.some(function (c) { return c.field === "s"; }));
    assert.ok(last.changes.some(function (c) { return /holiday premium granted/.test(c.text); }));
    assert.equal(P.editedAfterFiling(edited), true);
    assert.equal(P.editedAfterFiling(next), false);
  });

  it("keeps at most 60 log entries", () => {
    let rec = { id: "d1", rows: { e1: { s: "Present" } }, log: [] };
    for (let i = 0; i < 65; i++) {
      const next = {
        id: "d1",
        rows: { e1: { s: i % 2 ? "Absent" : "Present" } },
        log: rec.log.slice(),
      };
      P.attachDailyLog(rec, next, { by: "HR" });
      rec = next;
    }
    assert.equal(rec.log.length, 60);
  });
});

describe("printed register and payslips", () => {
  it("uses a fixed colgroup and lifts figures from the run only", () => {
    const run = {
      kind: "weekly",
      from: "2026-08-20",
      to: "2026-08-26",
      release: "2026-08-29",
      lines: [
        line({
          name: "Arsua, Jonard A.", empNo: "1251", project: "Motorpool",
          days: 5, ot: 7, daily: 570, sss: 162.5, phic: 65.62, hdmf: 50, late: 488.63,
        }),
      ],
    };
    const html = P.registerHTML(run);
    assert.match(html, /<colgroup>/);
    assert.match(html, /PERIOD 2026-08-20/);
    assert.match(html, /RELEASE DATE 2026-08-29/);
    assert.match(html, /2,582/);
    assert.match(html, /width:2\.6%/);
    const slip = P.payslipHTML(run.lines[0], run);
    assert.match(slip, /NET PAY/);
    assert.match(slip, /5 days/);
    assert.doesNotMatch(slip, /data-pay-emp/);
    const pair = P.payslipsSheetHTML(run.lines.concat(run.lines), run);
    assert.match(pair, /hr-pay-cut/);
  });

  it("prints a blank release on a custom range", () => {
    const html = P.registerHTML({
      kind: "semi",
      from: "2026-08-13",
      to: "2026-08-20",
      release: "",
      lines: [line({ name: "X", days: 1, daily: 100 })],
    });
    assert.match(html, /RELEASE DATE\s+</);
  });
});

describe("acceptance helpers", () => {
  it("folds empty optional deduction columns and always keeps late/CA/SSS/PHIC/HDMF", () => {
    const show = P.foldDeductionKeys([
      line({ days: 1, daily: 100, late: 1, ca: 0, sss: 1, phic: 1, hdmf: 1 }),
    ]);
    assert.equal(show.late, 1);
    assert.equal(show.ca, 1);
    assert.equal(show.sss, 1);
    assert.equal(show.phic, 1);
    assert.equal(show.hdmf, 1);
    assert.equal(show.uniform, undefined);
    assert.equal(show.sssLoan, undefined);
  });

  it("keeps Hol/OT when Daily Manpower collect drops them and the UI is not mounted", () => {
    const rec = {
      date: "2026-08-20",
      rows: { e1: { s: "Present", r: "", site: "Tawason" } },
    };
    const prev = {
      rows: { e1: { s: "Present", r: "", site: "Tawason", hol: 1, ot: 2.5 } },
    };
    const out = P.applyHolOtFromUi(rec, prev, function () { return null; });
    assert.equal(out.rows.e1.hol, 1);
    assert.equal(out.rows.e1.ot, 2.5);
  });

  it("reads holiday from Daily Manpower and keeps stored OT", () => {
    const rec = { rows: { e1: { s: "Present" } } };
    const q = function (sel) {
      if (sel.indexOf("data-dmhol") >= 0) return { checked: true };
      if (sel.indexOf("data-dmot") >= 0) return { value: "3.5" };
      return null;
    };
    const out = P.applyHolOtFromUi(rec, { rows: { e1: { hol: 0, ot: 1 } } }, q);
    assert.equal(out.rows.e1.hol, 1);
    assert.equal(out.rows.e1.ot, 1);
    assert.equal(out.rows.e1.s, "Present");
  });

  it("leaves a blank OT cell blank instead of writing 0 for every row", () => {
    const rec = { rows: { e1: { s: "Present", ot: null }, e2: { s: "Present", ot: 2 } } };
    const q = function (sel) {
      if (sel.indexOf("data-dmot") >= 0 && sel.indexOf("e1") >= 0) return { value: "" };
      if (sel.indexOf("data-dmot") >= 0 && sel.indexOf("e2") >= 0) return { value: "2" };
      return null;
    };
    const out = P.applyHolOtFromUi(rec, { rows: { e1: { ot: null }, e2: { ot: 2 } } }, q);
    assert.equal(out.rows.e1.ot, null);
    assert.equal(out.rows.e2.ot, 2);
  });

  it("Payroll Maker HTML locks days/OT and names a missing weekday", () => {
    const html = P.viewPayMaker();
    assert.doesNotMatch(html, /data-pay-k="days"/);
    assert.doesNotMatch(html, /data-pay-k="ot"/);
    assert.match(html, /Open Daily Manpower/);
    assert.match(html, /No report filed/);
    assert.match(html, /cannot be typed here/);
    assert.match(html, /Period attendance/);
    assert.match(html, /Paste Claude JSON/);
    assert.match(html, /\+30%/);
    assert.match(html, /\+100%/);
    assert.match(html, /As is/);
  });

  it("names missing weekday reports in a period", () => {
    const miss = P.missingReportDays("2026-08-20", "2026-08-26", {
      d20260820: { date: "2026-08-20" },
      d20260821: { date: "2026-08-21" },
    });
    assert.ok(miss.indexOf("2026-08-22") >= 0);
    assert.ok(miss.indexOf("2026-08-23") < 0);
  });
});

describe("People & Pay auto-include", () => {
  it("copies a 201 dailyRate onto the rate register", () => {
    const e = { id: "e_new1", empNo: "1401", name: "Nuevo, Ana", dailyRate: 520, rateType: "Daily" };
    P.ensureEmpRate(e, "2026-09-15");
    assert.equal(e.rates.length, 1);
    assert.equal(e.rates[0].rate, 520);
    assert.equal(e.rates[0].rateType, "Daily");
    assert.equal(e.rates[0].from, "2026-09-15");
  });

  it("marks a hand-added 201 so People & Pay lists them with their rate", () => {
    const e = P.adoptNewEmployee({
      id: "e_abc1234wxyz",
      empNo: "1402",
      name: "Santos, Ben",
      dailyRate: 19000,
      rateType: "Monthly",
      dateHired: "2026-09-10",
    });
    assert.ok(e.rosterConfirmed);
    assert.match(String(e.rosterConfirmed), /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(e.rates[0].rate, 19000);
    assert.equal(e.payIncludedFrom, "201");
    const parked = {
      id: "e1400",
      empNo: "1400",
      name: "Ghost, Old",
      dailyRate: 500,
    };
    P.adoptNewEmployee(parked);
    assert.equal(parked.rosterConfirmed, undefined);
  });

  it("includes a parked attendance extra on People & Pay with their rate", () => {
    const employees = {
      e1250: { id: "e1250", empNo: "1250", name: "Armenio, Toribio D.", dailyRate: 550, status: "Regular" },
      e1400: { id: "e1400", empNo: "1400", name: "Nuevo, Ana", dailyRate: 480, rateType: "Daily" },
    };
    const S = {
      employees,
      daily: {
        d20260914: {
          id: "d20260914",
          date: "2026-09-14",
          extra: ["e1400"],
          rows: { e1400: { s: "Present", r: "" } },
        },
      },
    };
    const list = P.mergePeoplePay([employees.e1250], S);
    assert.ok(list.some((e) => e.id === "e1250"));
    const ana = list.find((e) => e.id === "e1400");
    assert.ok(ana, "new attendance extra must appear");
    assert.equal(ana.rates[0].rate, 480);
  });

  it("confirms extras on a saved daily report", () => {
    const employees = {
      e1400: { id: "e1400", empNo: "1400", name: "Nuevo, Ana", dailyRate: 480 },
    };
    const root = { S: { employees, daily: {} }, TODAY: "2026-09-15" };
    const src = fs.readFileSync(path.join(__dirname, "../public/hr-payroll.js"), "utf8");
    const live = { console };
    vm.runInNewContext(src, { window: root, globalThis: root, console, Date, Math, JSON, Intl, Number, String, Object, Array, isNaN });
    const rec = { extra: ["e1400"], rows: { e1400: { s: "Present" } } };
    const saved = [];
    root.hrPayroll.adoptDailyPeople(rec, function (coll, id, obj) {
      saved.push([coll, id, obj]);
    });
    assert.ok(employees.e1400.rosterConfirmed);
    assert.equal(employees.e1400.rates[0].rate, 480);
    assert.equal(saved[0][0], "employees");
  });
});

describe("hr-payroll companion wiring", () => {
  it("is not loaded by the shim and not referenced from the artifact HTML", () => {
    const shim = fs.readFileSync(path.join(__dirname, "../public/claude-shim.js"), "utf8");
    const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
    assert.doesNotMatch(shim, /hr-payroll\.js/);
    assert.doesNotMatch(shim, /data-hr-payroll/);
    assert.doesNotMatch(html, /<script[^>]+hr-payroll\.js/);
  });
});
