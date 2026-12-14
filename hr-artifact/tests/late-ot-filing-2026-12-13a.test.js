"use strict";

/* Late Morning and Afternoon reports.
   HR can file one up to LATE_OT_FILING_DAYS (2) before today, with overtime
   hours and the other details, a short reason, and a late-filed flag the
   payrun review shows. A future date is refused. A late filing whose
   overtime date is already in a submitted or approved payroll is refused.
   The attendance lock after first print, payrun approval and print gates,
   requireChromium, FuelAudit.mayPrint, and the variance and 50% gates stay. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const clock = require("../netlify/lib/time-clock");
const lib = require("../netlify/lib/site-report");
const fn = require("../netlify/functions/site-report");
const sr = require("../public/hr-sitereport");

const page = fs.readFileSync(path.join(ROOT, "public/report.html"), "utf8");
const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
const forms = fs.readFileSync(path.join(ROOT, "public/hr-ot-forms.js"), "utf8");
const paySrc = fs.readFileSync(path.join(ROOT, "public/hr-project-pay.js"), "utf8");

const SECRET = "test-secret";
const NOW = new Date("2026-12-09T00:40:00.000Z"); /* Wed 9 Dec, 8:40 AM Manila */
const JPEG = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20000, 7)]).toString("base64");
const pid = (id) => clock.publicId(SECRET, id);

const EMPLOYEES = [
  { id: "e1253", name: "Dela Cruz, Juan", empNo: "1253", status: "Project-based", project: "Tawason Yard 2" },
  { id: "e1255", name: "Santos, Pedro", empNo: "1255", status: "Project-based", project: "Tawason Yard 2" },
];
const PROJECTS = [{ name: "Tawason Yard 2", status: "Active", lat: 10.3512, lng: 123.9021, radius: 300 }];
const NIGHT = {
  id: "sr_pm7", part: "pm", status: "New", work_date: "2026-12-07", site: "Tawason Yard 2",
  counted_at: "2026-12-07T10:00:00Z",
  ot: { kind: "plan", start: "18:00", task: "pour", reason: "truck", rows: [{ empId: "e1253", name: "Dela Cruz, Juan", until: "21:00", hours: 3 }] },
};

function store(o) {
  const opts = o || {};
  const reports = (opts.reports || []).slice();
  return {
    reports,
    async employees() { return EMPLOYEES; },
    async tombstones() { return {}; },
    async projects() { return PROJECTS; },
    async latestDay() { return null; },
    async punches() { return []; },
    async recentReports() { return opts.recent || []; },
    async otPlans() { return []; },
    async otConfirmed() { return []; },
    async pmReports() { return []; },
    async payruns() {
      if (opts.payrunError) throw new Error("payruns down");
      return opts.payruns || [];
    },
    async putPhoto() { return true; },
    async putFile() { return true; },
    async getReport(id) { return reports.find((r) => r.id === id) || null; },
    async insertReport(row) {
      if (reports.some((r) => r.id === row.id)) return null;
      reports.push(Object.assign({}, row));
      return row;
    },
  };
}
function handler(s) {
  return fn.makeHandler({ store: s, now: () => NOW, session: () => ({ email: "hr@example.com" }), secret: SECRET });
}
async function run(h, body) {
  const res = await h({ httpMethod: "POST", body: JSON.stringify(body), headers: { "x-nf-client-connection-ip": "1.2.3.4", "user-agent": "Phone" } });
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") };
}
function reportBody(extra) {
  return Object.assign({
    action: "report",
    clientId: "lateotlateotlateot1",
    site: "Tawason Yard 2",
    part: "pm",
    filerId: pid("e1253"),
    people: [{ id: pid("e1253"), present: true }],
    work: "Formworks.",
    photos: [JPEG],
    takenAt: "2026-12-09T00:39:50.000Z",
    phoneTime: "2026-12-09T00:39:50.000Z",
    sentAt: "2026-12-09T00:39:55.000Z",
    clock: { synced: true, sameSession: true, perfElapsed: 60000, phoneElapsed: 60000 },
  }, extra || {});
}
const OT_PM = { start: "18:00", task: "pour the slab", reason: "the truck was late", people: [{ id: pid("e1253"), until: "21:00" }] };

function loadPayFns() {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(paySrc, sandbox);
  global.payrunBlockingLateOt = sandbox.payrunBlockingLateOt;
  global.lateOtPayrunMessage = sandbox.lateOtPayrunMessage;
  return sandbox;
}

describe("late OT filing window", () => {
  it("is one constant of 2 days, and the phone uses that same window", () => {
    assert.equal(lib.LATE_OT_FILING_DAYS, 2);
    assert.match(page, /var LATE_OT_FILING_DAYS = 2;/);
    assert.match(html, /const BUILD = "2026-12-14a"/);
    assert.match(html, /hrLateOtReviewHtml\(per\.from, per\.to\)/);
  });

  it("allows today and the two days before, and blocks a future date and anything older", () => {
    assert.deepEqual(lib.workDateOf("", "2026-12-09"), { date: "2026-12-09", late: false });
    assert.deepEqual(lib.workDateOf("2026-12-08", "2026-12-09"), { date: "2026-12-08", late: true });
    assert.deepEqual(lib.workDateOf("2026-12-07", "2026-12-09"), { date: "2026-12-07", late: true });
    assert.equal(lib.workDateOf("2026-12-06", "2026-12-09").error.code, "bad_date");
    assert.match(lib.workDateOf("2026-12-10", "2026-12-09").error.error, /future/);
    assert.equal(lib.lateReasonOf("ok", false).reason, "");
    assert.equal(lib.lateReasonOf("ab", true).error.code, "late_reason");
    assert.equal(lib.lateReasonOf("  signal came back  ", true).reason, "signal came back");
  });
});

describe("a late report keeps overtime and is flagged", () => {
  it("saves afternoon overtime filed two days late, with who filed it and when", async () => {
    const s = store();
    const out = await run(handler(s), reportBody({
      forDate: "2026-12-07",
      lateReason: "Sudden request, filed two days later",
      ot: OT_PM,
      clientId: "lateotlateotlateot2",
    }));
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(out.body.date, "2026-12-07");
    assert.equal(out.body.late, true);
    assert.equal(out.body.lateFiled, true);
    assert.equal(out.body.filedBy, "Dela Cruz, Juan");
    assert.match(out.body.ot, /1 on overtime tonight/);
    const row = s.reports[0];
    assert.equal(row.ot.kind, "plan");
    assert.equal(row.ot.rows[0].hours, 3);
    assert.equal(row.ot.rows[0].until, "21:00");
    assert.equal(row.ot.task, "pour the slab");
    assert.equal(row.ot.lateFiled, true);
    assert.equal(row.ot.lateReason, "Sudden request, filed two days later");
    assert.equal(row.ot.filedBy, "Dela Cruz, Juan");
    assert.equal(row.ot.filedAt, row.submitted_at);
    assert.equal(row.filer_name, "Dela Cruz, Juan");
  });

  it("saves a late morning confirmation with the same hours as an on-time one", async () => {
    const s = store({ recent: [NIGHT] });
    const out = await run(handler(s), reportBody({
      part: "am",
      forDate: "2026-12-08",
      lateReason: "Filed the morning after, the signal was down",
      clientId: "lateotlateotlateot3",
      ot: { description: "Poured the slab", people: [{ id: pid("e1253"), did: true, until: "21:00" }] },
    }));
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.match(out.body.ot, /1 did overtime last night/);
    const row = s.reports[0];
    assert.equal(row.ot.kind, "confirm");
    assert.equal(row.ot.otDate, "2026-12-07");
    assert.equal(row.ot.rows[0].hours, 3);
    assert.equal(row.ot.rows[0].did, true);
    assert.equal(row.ot.lateFiled, true);
    assert.equal(row.ot.filedBy, "Dela Cruz, Juan");
  });

  it("an on-time report does not need a reason and is not flagged, even inside a closed payroll", async () => {
    const closed = [{ id: "weekly|2026-12-03", status: "approved", from: "2026-12-03", to: "2026-12-09" }];
    const s = store({ payruns: closed });
    const out = await run(handler(s), reportBody({ ot: OT_PM, clientId: "lateotlateotlateot4" }));
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(out.body.late, false);
    assert.equal(out.body.lateFiled, false);
    assert.equal(s.reports[0].ot.lateFiled, undefined);
    assert.equal(s.reports[0].ot.rows[0].hours, 3);
  });

  it("refuses a late report with no reason, and does not save it", async () => {
    const s = store();
    const out = await run(handler(s), reportBody({ forDate: "2026-12-08", ot: OT_PM, clientId: "lateotlateotlateot5" }));
    assert.equal(out.status, 400);
    assert.equal(out.body.code, "late_reason");
    assert.match(out.body.error, /short reason/);
    assert.equal(s.reports.length, 0);
  });
});

describe("a closed payroll blocks the late filing", () => {
  const runCovering = (status) => [{ id: "weekly|2026-12-03", status: status, kind: "weekly", from: "2026-12-03", to: "2026-12-09" }];

  it("refuses when the overtime date is in a submitted or approved payroll", async () => {
    for (const status of ["submitted", "approved", "finalized", "submitted for approval"]) {
      const s = store({ payruns: runCovering(status) });
      const out = await run(handler(s), reportBody({
        forDate: "2026-12-08",
        lateReason: "The foreman sent it the next day",
        ot: OT_PM,
        clientId: "lateotlateotlateot6",
      }));
      assert.equal(out.status, 400, status);
      assert.equal(out.body.code, "payrun_closed");
      assert.match(out.body.error, /already (submitted|approved)/);
      assert.match(out.body.error, /2026-12-08/);
      assert.match(out.body.error, /can't change that payroll/);
      assert.equal(s.reports.length, 0, status);
    }
  });

  it("still files when that payroll is a draft or has been returned", async () => {
    for (const status of ["draft", "returned", ""]) {
      const s = store({ payruns: runCovering(status) });
      const out = await run(handler(s), reportBody({
        forDate: "2026-12-08",
        lateReason: "Filed the next morning",
        ot: OT_PM,
        clientId: "lateotlateotlateot7" + status.length,
      }));
      assert.equal(out.status, 200, status + " " + JSON.stringify(out.body));
      assert.equal(s.reports[0].ot.rows[0].hours, 3);
    }
  });

  it("says so when the payroll list cannot be read, and does not save the report", async () => {
    const s = store({ payrunError: true });
    const out = await run(handler(s), reportBody({
      forDate: "2026-12-08",
      lateReason: "Filed the next morning",
      ot: OT_PM,
      clientId: "lateotlateotlateot8",
    }));
    assert.equal(out.status, 503);
    assert.equal(out.body.code, "payrun_unknown");
    assert.equal(s.reports.length, 0);
  });

  it("Accept refuses to write late overtime into a submitted payroll, and allows a draft", () => {
    loadPayFns();
    const pm = {
      id: "sr_latepm", status: "New", work_date: "2026-12-08",
      counted_at: "2026-12-09T01:00:00.000Z", submitted_at: "2026-12-09T01:00:00.000Z",
      filer_name: "Dela Cruz, Juan",
      ot: {
        kind: "plan", lateFiled: true, filedAt: "2026-12-09T01:00:00.000Z", filedBy: "Dela Cruz, Juan",
        lateReason: "Filed the next morning", start: "18:00", task: "pour", reason: "truck",
        rows: [{ empId: "e1253", name: "Dela Cruz, Juan", until: "21:00", hours: 3 }],
      },
    };
    const g = { site: "Tawason Yard 2", date: "2026-12-08", pm: pm, am: null };
    const closed = sr.otPlanForAccept({}, {
      otplans: {}, otreps: {}, employees: { e1253: { empNo: "1253" } },
      payruns: { "weekly|2026-12-03": { status: "submitted", from: "2026-12-03", to: "2026-12-09" } },
    }, g);
    assert.match(closed.error, /already submitted/);
    assert.match(closed.error, /can't change that payroll/);
    const open = sr.otPlanForAccept({}, {
      otplans: {}, otreps: {}, employees: { e1253: { empNo: "1253" } },
      payruns: { "weekly|2026-12-03": { status: "draft", from: "2026-12-03", to: "2026-12-09" } },
    }, g);
    assert.equal(open.error, undefined);
    assert.equal(open.plans.length, 1);
    assert.equal(open.plans[0].lateFiled, true);
    assert.equal(open.plans[0].filedBy, "Dela Cruz, Juan");
    assert.equal(open.plans[0].lateReason, "Filed the next morning");
    assert.equal(open.plans[0].rows[0].expectedHours, 3);
    assert.equal(open.plans[0].rows[0].timeFrom, "18:00");
    assert.equal(open.plans[0].rows[0].timeTo, "21:00");
  });
});

describe("the payrun review shows a late filing", () => {
  it("names the report, when it was filed, who filed it, and the reason", () => {
    const ctx = { S: { employees: {}, daily: {}, otplans: {}, otreps: {}, settings: {} } };
    vm.runInNewContext(forms, ctx);
    ctx.S.otplans.p1 = {
      id: "p1", otDate: "2026-12-08", lateFiled: true, filedAt: "2026-12-09T01:15:00.000Z",
      filedBy: "Dela Cruz, Juan", lateReason: "Sudden request",
    };
    ctx.S.otreps.r1 = {
      id: "r1", otDate: "2026-12-07", reportDate: "2026-12-08", lateFiled: true,
      filedAt: "2026-12-09T00:40:00.000Z", filedBy: "Santos, Pedro", lateReason: "Filed the next morning",
    };
    ctx.S.otreps.onTime = { id: "onTime", otDate: "2026-12-08", lateFiled: false };
    ctx.S.otplans.other = { id: "other", otDate: "2026-11-01", lateFiled: true, filedBy: "Reyes, Ana", lateReason: "old period" };
    const shown = ctx.hrLateOtReviewHtml("2026-12-03", "2026-12-09");
    assert.match(shown, /id="pay-late-ot"/);
    assert.match(shown, /Late overtime filing/);
    assert.match(shown, /Afternoon OT Plan for 2026-12-08/);
    assert.match(shown, /Dela Cruz, Juan/);
    assert.match(shown, /Sudden request/);
    assert.match(shown, /2026-12-09 01:15/);
    assert.match(shown, /Morning OT Report for 2026-12-07/);
    assert.match(shown, /Santos, Pedro/);
    assert.match(shown, /Filed the next morning/);
    assert.doesNotMatch(shown, /Reyes, Ana/);
    assert.doesNotMatch(shown, /onTime/);
    assert.equal(ctx.hrLateOtReviewHtml("2026-12-03", "2026-12-09", { S: { otplans: {}, otreps: {} } }), "");
  });
});

describe("existing gates are unchanged", () => {
  it("keeps the print lock, Chromium print, fuel print, and the variance cap", () => {
    const lock = fs.readFileSync(path.join(ROOT, "public/hr-print-lock.js"), "utf8");
    assert.match(lock, /function recordEdits/);
    assert.match(lock, /why: why/);
    const pdf = fs.readFileSync(path.join(ROOT, "netlify/lib/print-pdf.js"), "utf8");
    assert.match(pdf, /opts\.requireChromium/);
    const fuel = fs.readFileSync(path.join(ROOT, "../motorpool-artifact/public/fuel-audit.js"), "utf8");
    assert.match(fuel, /function mayPrint\(entry\)/);
    assert.match(fuel, /window\.FuelAudit = api/);
    const liq = fs.readFileSync(path.join(ROOT, "../motorpool-artifact/public/liquidation-print.js"), "utf8");
    assert.match(liq, /const VARIANCE_PRINT_MAX = 0\.5/);
    const guard = fs.readFileSync(path.join(ROOT, "public/hr-project-pay.js"), "utf8");
    assert.match(guard, /function payRunAllowsEdit\(run\)/);
    assert.match(guard, /function payDateLockedByPayroll\(date, runs\)/);
    assert.match(guard, /return payRunStatusOf\(run\) === "draft"/);
  });
});
