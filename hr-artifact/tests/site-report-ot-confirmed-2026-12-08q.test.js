"use strict";

/* 2026-12-08q — a plan is asked about once.
   After 08p went live (8 Dec 2026, 13:35 PH) the live crew list for Tawason
   Yard 2 offered HR's own Afternoon OT Plan of 7 Dec. HR files Morning OT
   Reports in the portal (13 since 5 Dec). A second Morning OT Report for the
   same plan, with another until time, is a second clock span to the OT sync:
   it pays twice. So the phone skips a plan that already has a Morning OT
   Report or whose morning has passed, and Accept never adds a second Morning
   OT Report for one plan. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const clock = require("../netlify/lib/time-clock");
const lib = require("../netlify/lib/site-report");
const fn = require("../netlify/functions/site-report");
const sr = require("../public/hr-sitereport");
const otSync = require("../public/hr-ot-sync");
const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");

const SECRET = "test-secret";
const pid = (id) => clock.publicId(SECRET, id);
/* the live 7 Dec plan, as HR made it (site filed as "Tawason") */
const HR_PLAN = { id: "otp_g0o3s73hhnx", otDate: "2026-12-07", site: "Tawason", rows: [{ empId: "e1253", name: "Dela Cruz, Juan", timeFrom: "18:00", timeTo: "22:00", expectedHours: 4 }] };
const pmPlan = (id, date) => ({ id: id, part: "pm", status: "New", work_date: date, site: "Tawason Yard 2", counted_at: date + "T08:30:00Z",
  ot: { kind: "plan", start: "17:00", task: "pour", reason: "late truck", rows: [{ empId: "e1255", name: "Santos, Pedro", until: "20:00", hours: 3 }] } });
const amReport = (date, planIds) => ({ id: "sr_am" + date, part: "am", status: "New", work_date: date, site: "Tawason Yard 2", counted_at: date + "T00:40:00Z",
  ot: planIds ? { kind: "confirm", planIds: planIds, rows: [] } : {} });

describe("2026-12-08q the phone asks about a plan once", () => {
  it("a plan with a Morning OT Report in the portal is not offered", () => {
    assert.equal(lib.lastNightOf({ date: "2026-12-08", site: "Tawason Yard 2", reports: [], plans: [HR_PLAN], confirmed: [] }).otDate, "2026-12-07", "8 Dec morning: still open");
    assert.equal(lib.lastNightOf({ date: "2026-12-08", site: "Tawason Yard 2", reports: [], plans: [HR_PLAN], confirmed: ["otp_g0o3s73hhnx"] }), null);
  });

  it("a plan whose morning has passed (a morning site report after it) is not offered again", () => {
    assert.equal(lib.lastNightOf({ date: "2026-12-09", site: "Tawason Yard 2", reports: [amReport("2026-12-08")], plans: [HR_PLAN], confirmed: [] }), null,
      "9 Dec: the 7 Dec plan was 8 Dec morning's to confirm");
    assert.equal(lib.lastNightOf({ date: "2026-12-09", site: "Tawason Yard 2", reports: [Object.assign(amReport("2026-12-08"), { status: "Rejected" })], plans: [HR_PLAN], confirmed: [] }).otDate, "2026-12-07",
      "a rejected morning report does not count");
    const night = lib.lastNightOf({ date: "2026-12-09", site: "Tawason Yard 2", reports: [amReport("2026-12-08"), pmPlan("sr_pm8", "2026-12-08")], plans: [HR_PLAN], confirmed: [] });
    assert.equal(night.otDate, "2026-12-08", "the afternoon after that morning is tonight's plan");
    assert.deepEqual(night.planIds, ["otp_sr_pm8"]);
  });

  it("a plan a morning site report already answered is not offered, even if HR has not accepted it yet", () => {
    const reports = [pmPlan("sr_pm8", "2026-12-08"), Object.assign(amReport("2026-12-09", ["otp_sr_pm8"]), { work_date: "2026-12-09" })];
    assert.equal(lib.lastNightOf({ date: "2026-12-10", site: "Tawason Yard 2", reports: reports, plans: [], confirmed: [] }), null);
  });

  it("the crew call reads the Morning OT Reports; if that read fails, no plan is offered", async () => {
    const base = {
      async employees() { return [{ id: "e1253", name: "Dela Cruz, Juan", empNo: "1253", status: "Project-based", project: "Tawason" }]; },
      async tombstones() { return {}; },
      async projects() { return [{ name: "Tawason Yard 2", status: "Active" }]; },
      async latestDay() { return null; },
      async punches() { return []; },
      async recentReports() { return []; },
      async otPlans() { return [HR_PLAN]; },
    };
    const call = async (store) => {
      const h = fn.makeHandler({ store: store, now: () => new Date("2026-12-08T00:40:00Z"), session: () => null, secret: SECRET });
      const res = await h({ httpMethod: "POST", headers: {}, body: JSON.stringify({ action: "crew", site: "Tawason Yard 2" }) });
      return JSON.parse(res.body);
    };
    assert.deepEqual((await call(Object.assign({}, base, { async otConfirmed() { return []; } }))).lastNight.people.map((p) => p.id), [pid("e1253")]);
    assert.equal((await call(Object.assign({}, base, { async otConfirmed() { return ["otp_g0o3s73hhnx"]; } }))).lastNight, null);
    assert.equal((await call(Object.assign({}, base, { async otConfirmed() { throw new Error("down"); } }))).lastNight, null);
  });

  it("the server reads morning reports too, and the Morning OT Reports' plan ids", () => {
    const src = fs.readFileSync(path.join(ROOT, "netlify/functions/site-report.js"), "utf8");
    assert.match(src, /select=id,work_date,part,site,status,counted_at,submitted_at,filer_emp_id,filer_name,ot&status=neq\.Rejected"/);
    assert.match(src, /collection=eq\.otreps&data->>otDate=gte\." \+ enc\(from\) \+ "&data->>otDate=lte\." \+ enc\(to\) \+ "&select=id,planId:data->>planId/);
  });
});

describe("2026-12-08q Accept never makes a second Morning OT Report for one plan", () => {
  const PM = Object.assign(pmPlan("sr_" + "d".repeat(32), "2026-12-09"), { filer_name: "Dela Cruz, Juan", people: [] });
  const AM = { id: "sr_" + "e".repeat(32), part: "am", status: "New", work_date: "2026-12-09", site: "Tawason Yard 2", filer_name: "Dela Cruz, Juan", counted_at: "2026-12-09T00:40:00Z", people: [],
    ot: { kind: "confirm", otDate: "2026-12-07", start: "18:00", description: "Poured", planIds: ["otp_g0o3s73hhnx"], unanswered: [], rows: [{ empId: "e1253", name: "Dela Cruz, Juan", planned: true, did: true, until: "21:30", hours: 3.5, start: "18:00" }] } };
  const S = () => ({ employees: { e1253: { id: "e1253", empNo: "1253" }, e1255: { id: "e1255", empNo: "1255" } }, otplans: { otp_g0o3s73hhnx: HR_PLAN },
    otreps: { otr_hr: { id: "otr_hr", planId: "otp_g0o3s73hhnx", otDate: "2026-12-07", site: "Tawason", rows: [{ empId: "e1253", timeFrom: "18:00", timeTo: "22:00", hours: 4 }], deptSign: { signed: true }, hrSign: { signed: true } } } });

  it("the OT is left out with a note; the afternoon plan and the attendance still go", async () => {
    const st = S();
    const host = { whoEdits: () => "HR", puts: [], async put(c, id) { this.puts.push(c + "/" + id); return true; }, fetch: async () => { throw new Error("no sync expected"); } };
    const g = sr.groupReports([PM, AM])[0];
    const work = sr.otPlanForAccept(host, st, g);
    assert.equal(work.error, undefined);
    assert.equal(work.reports.length, 0);
    assert.deepEqual(work.syncDates, []);
    assert.equal(work.plans.length, 1, "the same day's afternoon plan is still made");
    assert.match(work.notes[0], /Overtime not added: the portal already has Morning OT Report otr_hr for that plan/);
    const done = await sr.saveOt(host, st, work);
    assert.deepEqual(host.puts, ["otplans/otp_" + PM.id]);
    assert.match(done.notes.join(" | "), /^Overtime not added.*\| Afternoon OT Plan made \(1 person\)$/);
  });

  it("why: two reports for one night with different times are two spans, and the sync pays both", () => {
    const mine = { otDate: "2026-12-07", planId: "otp_g0o3s73hhnx", rows: [{ empId: "e1253", timeFrom: "18:00", timeTo: "21:30", hours: 3.5 }], deptSign: { signed: true }, hrSign: { signed: true } };
    const day = { rows: { e1253: { s: "Present", site: "Tawason Yard 2" } } };
    assert.equal(otSync.planDaySync(day, [S().otreps.otr_hr, mine], "2026-12-07", {}, {}).next.rows.e1253.ot, 7.5);
  });
});

describe("the current build", () => {
  it("this is build 2026-12-09h", () => {
    assert.match(html, /const BUILD = "2026-12-18c"/);
  });
});
