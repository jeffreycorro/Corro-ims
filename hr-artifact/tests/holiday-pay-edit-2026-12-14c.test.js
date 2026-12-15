"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "public", "index.html"), "utf8");
const sheetSrc = fs.readFileSync(path.join(root, "public", "hr-payroll-sheet.js"), "utf8");

function loadPayroll() {
  const src = fs.readFileSync(path.join(root, "public", "hr-payroll.js"), "utf8");
  const ctx = { console, Date, Math, JSON, Intl, Number, String, Object, Array, isNaN };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx);
  return ctx.hrPayroll;
}

function loadSheet() {
  const ctx = { console, TextEncoder, Date, Math, JSON, Intl };
  vm.runInNewContext(sheetSrc, ctx);
  return ctx.hrPaySheet;
}

function loadTransition() {
  const src = fs.readFileSync(path.join(root, "public", "hr-project-pay.js"), "utf8");
  const ctx = { console };
  vm.runInNewContext(src, ctx);
  return ctx.payTransition;
}

const P = loadPayroll();
const Sheet = loadSheet();
const payTransition = loadTransition();

function baseLine(over) {
  return Object.assign({
    empId: "e1",
    name: "Santos, Ana",
    empNo: "1401",
    days: 1,
    daily: 500,
    hourly: 62.5,
    ot: 0,
    otPay: 0,
    basic: 500,
    hol: 0,
    holFactor: 0,
    hol30: 0,
    hol100: 0,
    holPay: 0,
    allowance: 0,
    incentive: 0,
    late: 0,
    ca: 0,
    uniform: 0,
    sssLoan: 0,
    hdmfLoan: 0,
    sss: 0,
    phic: 0,
    hdmf: 0,
    ded: 0,
    gross: 500,
    net: 500,
    rows: [{ date: "2026-12-08", day: 1, hol: 0, holRate: 0, s: "Present", site: "Yard" }],
  }, over || {});
}

describe("HR-editable holiday pay", () => {
  it("keeps the build stamp on the next letter after main's 2026-12-14c", () => {
    assert.match(html, /const BUILD = "2026-12-15g"/);
    assert.equal(P.OT_MULTIPLIER, 1);
    assert.match(html, /if\(st==="Special Holiday"\) return 0/);
  });

  it("an edit changes gross, net, and the holiday pay line", () => {
    const line = baseLine();
    const saved = {
      holPayEdit: {
        amount: 200,
        reason: "worked the special day",
        by: "Cassie",
        at: "14 Dec 2026, 9:00 am PHT",
        days: { "2026-12-08": 1 },
      },
    };
    const edited = P.applyHolidayPayEdit(line, saved);
    assert.equal(edited.holPay, 200);
    assert.equal(edited.gross, 700);
    assert.equal(edited.net, 700);
    assert.equal(edited.holPayEdited, true);
    const other = baseLine({ empId: "e2", name: "Reyes, Ben", gross: 500, net: 500, holPay: 0 });
    const subtotal = edited.gross + other.gross;
    const grand = edited.net + other.net;
    assert.equal(subtotal, 1200);
    assert.equal(grand, 1200);

    const slip = P.payslipHTML(edited, { from: "2026-12-03", to: "2026-12-09" });
    assert.match(slip, /Holiday pay/);
    assert.match(slip, /edited by Cassie 14 Dec 2026, 9:00 am PHT: worked the special day/);
    assert.doesNotMatch(slip, /Holiday premium/);

    const card = Sheet.payslipCard(edited, { from: "2026-12-03", to: "2026-12-09" });
    assert.match(card, /HOLIDAY PAY/);
    assert.match(card, /edited by Cassie/);
    const pdf = Sheet.printHTML({
      kind: "weekly",
      from: "2026-12-03",
      to: "2026-12-09",
      status: "draft",
      lines: [edited, other],
    });
    assert.match(pdf, /data-holiday-pay="1"/);
    assert.match(pdf, /Holiday pay/);
    assert.match(pdf, /Santos, Ana/);
    assert.match(pdf, /edited by Cassie/);

    const pack = Sheet.payBreakdown(edited, {});
    const holRow = pack.earnings.rows.find((r) => r.key === "hol");
    assert.equal(holRow.label, "Holiday pay");
    assert.match(holRow.detail, /edited by Cassie/);
    assert.equal(pack.earnings.ok, true);
  });

  it("a per-day +100% tick is what the totals use until a peso amount replaces it", () => {
    const line = baseLine();
    const fromDays = P.applyHolidayPayEdit(line, {
      holPayEdit: { amount: null, reason: "regular holiday", by: "HR", at: "T", days: { "2026-12-08": 2 } },
    });
    assert.equal(fromDays.holPay, 500);
    assert.equal(fromDays.gross, 1000);
    assert.equal(fromDays.hol100, 1);
  });

  it("writes an audit row with who, when, old value, new value, and reason", () => {
    const run = { status: "draft", lines: { e1: { holPay: 0 } }, holidayAudit: [] };
    const out = P.editHolidayPay(run, {
      empId: "e1",
      amount: 200,
      amountTouched: true,
      reason: "Dec 8 special, she worked",
      by: "Cassie",
      at: "14 Dec 2026, 9:00 am PHT",
      computed: 0,
      days: { "2026-12-08": 1 },
    });
    assert.equal(out.ok, true);
    assert.equal(out.run.holidayAudit.length, 1);
    const row = out.run.holidayAudit[0];
    assert.equal(row.who, "Cassie");
    assert.equal(row.when, "14 Dec 2026, 9:00 am PHT");
    assert.equal(row.reason, "Dec 8 special, she worked");
    assert.equal(row.oldValue.amount, 0);
    assert.equal(row.newValue.amount, 200);
    assert.equal(row.newValue.days["2026-12-08"], 1);
    assert.equal(out.run.lines.e1.holPay, 200);
    const missing = P.editHolidayPay(run, { empId: "e1", amount: 10, amountTouched: true, reason: "  ", by: "Cassie" });
    assert.equal(missing.ok, false);
  });

  it("locks the edit after submit and leaves an approved run untouched", () => {
    const draft = { status: "draft", lines: { e1: { holPay: 0 } }, holidayAudit: [] };
    const saved = P.editHolidayPay(draft, {
      empId: "e1", amount: 80, amountTouched: true, reason: "set while draft", by: "HR", at: "T",
    });
    const submitted = Object.assign({}, saved.run, { status: "submitted" });
    const blocked = P.editHolidayPay(submitted, {
      empId: "e1", amount: 999, amountTouched: true, reason: "too late", by: "HR",
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.run.lines.e1.holPay, 80);
    assert.equal(blocked.run.holidayAudit.length, 1);

    const approved = {
      status: "approved",
      lines: { e1: { holPay: 80, holPayEdit: { amount: 80, reason: "set while draft", by: "HR", at: "T", days: {} } } },
      holidayAudit: [{ who: "HR", when: "T", reason: "set while draft", oldValue: { amount: 0 }, newValue: { amount: 80 } }],
    };
    const before = JSON.stringify(approved);
    const denied = P.editHolidayPay(approved, {
      empId: "e1", amount: 1, amountTouched: true, reason: "change approved", by: "HR",
    });
    assert.equal(denied.ok, false);
    assert.equal(JSON.stringify(approved), before);
    assert.match(denied.error, /locked/);

    const transition = payTransition(saved.run, "submit", { actor: { role: "hr", email: "hr@corroconstruction.com" }, now: "2026-12-14 09:00", who: "Cassie" });
    assert.equal(transition.ok, true);
    assert.equal(transition.run.status, "submitted");
    assert.equal(transition.run.lines.e1.holPay, 80);
  });

  it("banners the holiday and prefills only in-scope people who worked, without writing", () => {
    const special = P.holidayBannerModel({ d: "2026-12-08", n: "Feast of the Immaculate Conception", t: "Special", scope: "all" });
    assert.equal(special.text, "Feast of the Immaculate Conception (Special): set holiday status and premium");
    assert.equal(special.code, 1);
    const regular = P.holidayBannerModel({ n: "Bonifacio Day", t: "Regular" });
    assert.equal(regular.text, "Bonifacio Day (Regular): set holiday status and premium");
    assert.equal(regular.code, 2);

    const rows = {
      a: { s: "Present", hol: null },
      b: { s: "Absent", hol: null },
      c: { s: "Present", hol: null },
    };
    const holiday = { d: "2026-12-08", n: "Bonifacio Day", t: "Regular", scope: "picked", emps: ["a"] };
    const filled = P.holidayPrefillRows(rows, holiday, "2026-12-08", { employees: {} });
    assert.equal(filled.saved, false);
    assert.equal(filled.code, 2);
    assert.equal([].slice.call(filled.filled).join(","), "a");
    assert.equal(filled.rows.a.hol, 2);
    assert.equal(filled.rows.a.holSet, true);
    assert.equal(filled.rows.b.hol, null);
    assert.equal(filled.rows.c.hol, null);
    assert.equal(rows.a.hol, null);

    const specialRows = { a: { s: "Present" }, d: { s: "Half Day" } };
    const spec = P.holidayPrefillRows(specialRows, { n: "Feast", t: "Special", scope: "all" }, "2026-12-08", {});
    assert.equal(spec.rows.a.hol, 1);
    assert.equal(spec.rows.d.hol, 1);

    assert.match(html, /set holiday status and premium/);
    assert.match(html, /Apply holiday to this day/);
    assert.match(html, /Nothing is saved until you press Save/);
  });

  it("warns before submit and records leave as is without blocking the transition", () => {
    const holidays = [{ d: "2026-12-08", n: "Feast of the Immaculate Conception", t: "Special", scope: "all" }];
    const daily = {
      d20261208: {
        id: "d20261208",
        date: "2026-12-08",
        rows: {
          a: { s: "Present", hol: null },
          b: { s: "Present", hol: 0 },
          c: { s: "Absent", hol: null },
        },
      },
    };
    const run = { status: "draft", lines: {}, holidayAudit: [] };
    const gaps = P.holidayWorkGaps({ from: "2026-12-03", to: "2026-12-09", holidays, daily, run });
    assert.equal(gaps.length, 1);
    assert.equal(gaps[0].date, "2026-12-08");
    assert.equal(gaps[0].type, "Special");
    assert.equal(gaps[0].count, 2);
    assert.equal([].slice.call(gaps[0].empIds).sort().join(","), "a,b");

    const gate = P.holidaySubmitGate(gaps, run);
    assert.equal(gate.ok, true);
    assert.equal(gate.hardBlock, false);
    assert.equal(gate.needsAck, true);
    assert.equal(gate.gaps[0].count, 2);

    const acked = P.acknowledgeHolidayAsIs(run, gate.gaps, { by: "Cassie", at: "14 Dec 2026, 9:05 am PHT" });
    assert.equal(acked.ok, true);
    assert.equal([].slice.call(acked.run.holidayAsIs.keys).sort().join(","), "2026-12-08|a,2026-12-08|b");
    assert.equal(acked.run.holidayAsIs.by, "Cassie");
    const row = acked.run.holidayAudit[acked.run.holidayAudit.length - 1];
    assert.equal(row.who, "Cassie");
    assert.equal(row.when, "14 Dec 2026, 9:05 am PHT");
    assert.equal(row.reason, "leave as is");
    const left = P.outstandingHolidayGaps(gaps, acked.run);
    assert.equal(left.length, 0);
    const after = P.holidaySubmitGate(gaps, acked.run);
    assert.equal(after.needsAck, false);
    assert.equal(after.hardBlock, false);

    const decided = {
      status: "draft",
      lines: { a: { holPayTouched: true, holPayEdit: { amount: 50, days: {} } } },
    };
    const still = P.holidayWorkGaps({ from: "2026-12-03", to: "2026-12-09", holidays, daily, run: decided });
    assert.equal([].slice.call(still[0].empIds).join(","), "b");

    const transition = payTransition(acked.run, "submit", {
      actor: { role: "hr", email: "hr@corroconstruction.com" },
      now: "2026-12-14 09:05",
      who: "Cassie",
    });
    assert.equal(transition.ok, true);
    assert.equal(transition.run.status, "submitted");
    assert.equal([].slice.call(transition.run.holidayAsIs.keys).sort().join(","), "2026-12-08|a,2026-12-08|b");

    assert.match(html, /id="hr-hol-gap-warn"/);
    assert.match(html, /Leave as is/);
    assert.match(html, /hardBlock:false/);
  });

  it("warns that a monthly Special Holiday day counts as unpaid", () => {
    const rows = P.specialHolidayUnpaid([
      { empId: "m1", name: "Cruz, Mia", monthly: true, rows: [{ date: "2026-12-08", s: "Special Holiday", day: 0 }] },
      { empId: "w1", name: "Daily, Dan", monthly: false, rows: [{ date: "2026-12-08", s: "Special Holiday" }] },
      { empId: "m2", name: "Lopez, Pia", monthly: true, rows: [{ date: "2026-12-07", s: "Present", day: 1 }] },
    ]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].empId, "m1");
    assert.equal([].slice.call(rows[0].dates).join(","), "2026-12-08");
    assert.match(html, /Special Holiday days count as unpaid/);
  });
});

describe("portal payrun uses the edited holiday pay", () => {
  it("changes the line totals and prints a Holiday pay line", () => {
    const { linesFor, printHtmlFor } = require("../netlify/lib/payroll-engine");
    const store = {
      employees: {
        e1: {
          id: "e1",
          empNo: "1401",
          name: "Santos, Ana",
          position: "Staff",
          project: "OFFICE",
          payType: "Weekly",
          rateType: "daily",
          dailyRate: 500,
          status: "Regular",
          dateHired: "2020-01-01",
        },
      },
      daily: {
        d20261203: {
          id: "d20261203",
          date: "2026-12-03",
          rows: { e1: { s: "Present", day: 1, ot: 0, site: "OFFICE", in: "8:00 AM", out: "5:00 PM", hol: 0 } },
        },
      },
      settings: {
        signatory: "Jeffrey James M. Corro",
        payrollBy: "Catherine A. Largo",
        otPolicy: 1,
        otFormGateWaived: true,
        ded: { sss: 0, phic: 0, hdmf: 0 },
        holidays: [{ d: "2026-12-08", n: "Feast of the Immaculate Conception", t: "Special", scope: "all" }],
      },
      advances: {},
      projects: {},
      payruns: {
        "weekly|2026-12-03": {
          id: "weekly|2026-12-03",
          kind: "weekly",
          from: "2026-12-03",
          to: "2026-12-09",
          status: "draft",
          lines: {
            e1: {
              holPayTouched: true,
              holPayEdit: {
                amount: 200,
                reason: "worked the special day",
                by: "Cassie",
                at: "14 Dec 2026, 9:00 am PHT",
                days: {},
              },
            },
          },
          holidayAudit: [{
            empId: "e1",
            who: "Cassie",
            when: "14 Dec 2026, 9:00 am PHT",
            oldValue: { amount: 0, days: {} },
            newValue: { amount: 200, days: {} },
            reason: "worked the special day",
          }],
        },
      },
      rfds: {},
      otplans: {},
      otreps: {},
      leaves: {},
      ui: {},
    };
    const lines = linesFor(store, "weekly", "2026-12-03", "2026-12-09", "2026-12-14");
    const line = lines.find((L) => L.empId === "e1");
    assert.ok(line);
    assert.equal(line.holPay, 200);
    assert.equal(line.gross, line.basic + line.otPay + 200);
    assert.equal(line.net, Math.ceil(line.gross - line.ded - 1e-9));
    assert.match(line.holPayMark, /edited by Cassie 14 Dec 2026, 9:00 am PHT: worked the special day/);
    const pdf = printHtmlFor(store, "weekly", { from: "2026-12-03", to: "2026-12-09" }, lines, store.payruns["weekly|2026-12-03"], "2026-12-14");
    assert.match(pdf, /Holiday pay/);
    assert.match(pdf, /edited by Cassie/);
  });
});
