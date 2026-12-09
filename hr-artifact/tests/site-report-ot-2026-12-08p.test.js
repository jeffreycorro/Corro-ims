"use strict";

/* 2026-12-08p — overtime in the site reports.
   Jeffrey, 8 Dec 2026: "just let them choose person who will OT ?", then his
   pick "Pick tonight, confirm AM": the afternoon report ticks who will do OT
   tonight (until what time, the task); HR's Accept makes the Afternoon OT
   Plan. The next morning's report says who really did OT and the real hours
   (filled in from the plan); HR's Accept makes the Morning OT Report and the
   OT hours reach Daily Manpower.
   Daily Manpower's OT fields are written only by the OT sync from signed
   Morning OT Reports (the portal's own save keeps them), so Accept makes the
   report with both ticks and runs that sync. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const clock = require("../netlify/lib/time-clock");
const lib = require("../netlify/lib/site-report");
const fn = require("../netlify/functions/site-report");
const supabase = require("../netlify/lib/supabase");
const sr = require("../public/hr-sitereport");
const otSync = require("../public/hr-ot-sync");

const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
const page = fs.readFileSync(path.join(ROOT, "public/report.html"), "utf8");
const forms = fs.readFileSync(path.join(ROOT, "public/hr-ot-forms.js"), "utf8");
const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261208000006_hr_site_reports_ot.sql"), "utf8");

const SECRET = "test-secret";
const pid = (id) => clock.publicId(SECRET, id);
const JPEG = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20000, 7)]).toString("base64");
const PM_NOW = new Date("2026-12-08T08:30:00.000Z"); /* 4:30 PM Manila, Tuesday */
const AM_NOW = new Date("2026-12-09T00:40:00.000Z"); /* 8:40 AM Manila, Wednesday */

const EMPLOYEES = [
  { id: "e1253", name: "Dela Cruz, Juan", empNo: "1253", status: "Project-based", project: "Tawason" },
  { id: "e1255", name: "Santos, Pedro", empNo: "1255", status: "Project-based", project: "Tawason Yard 2" },
  { id: "e1256", name: "Lim, Rosa", empNo: "1256", status: "Project-based", project: "Tawason Yard 2" },
  { id: "e1257", name: "Go, Ben", empNo: "1257", status: "Project-based", project: "UP She Shelter" },
];
const PROJECTS = [
  { name: "Tawason Yard 2", status: "Active", lat: 10.3512, lng: 123.9021, radius: 300 },
  { name: "UP She Shelter", status: "Active" },
];

function store(o) {
  const opts = o || {};
  const reports = (opts.reports || []).slice();
  return {
    reports: reports,
    async employees() { return EMPLOYEES; },
    async tombstones() { return {}; },
    async projects() { return PROJECTS; },
    async latestDay() { return null; },
    async punches() { return []; },
    async putPhoto() { return true; },
    async signPhotos() { return {}; },
    async getReport(id) { return reports.find((r) => r.id === id) || null; },
    async insertReport(row) { if (reports.some((r) => r.id === row.id)) return null; reports.push(Object.assign({}, row)); return row; },
    async listReports(from, to) { return reports.filter((r) => r.work_date >= from && r.work_date <= to); },
    async patchReports() { return []; },
    async recentReports(from, to) { return reports.filter((r) => r.part === "pm" && r.status !== "Rejected" && r.work_date >= from && r.work_date <= to); },
    async otPlans() { return opts.plans || []; },
  };
}
function handler(s, now) {
  return fn.makeHandler({ store: s, now: () => now, session: () => null, secret: SECRET });
}
async function run(h, body) {
  const res = await h({ httpMethod: "POST", body: JSON.stringify(body), headers: { "x-nf-client-connection-ip": "1.2.3.4", "user-agent": "Phone" } });
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") };
}
function body(now, extra) {
  const t = now.toISOString();
  return Object.assign({
    action: "report",
    clientId: "clientid-" + now.getTime() + "-abcdef",
    site: "Tawason Yard 2",
    filerId: pid("e1253"),
    people: [{ id: pid("e1253"), present: true }, { id: pid("e1255"), present: true }, { id: pid("e1256"), present: false }],
    work: "Slab pour.",
    photos: [JPEG],
    takenAt: t, phoneTime: t, sentAt: t,
    clock: { synced: true, sameSession: true, perfElapsed: 1000, phoneElapsed: 1000 },
  }, extra || {});
}
const PM_OT = { start: "17:00", task: "Finish the slab pour", reason: "Concrete truck came late", people: [{ id: pid("e1253"), until: "20:00" }, { id: pid("e1255"), until: "01:00" }] };

describe("2026-12-08p the afternoon report: who will do OT tonight", () => {
  it("saves the plan with the people, until when and the hours (after midnight counts on)", async () => {
    const s = store();
    const out = await run(handler(s, PM_NOW), body(PM_NOW, { part: "pm", ot: PM_OT }));
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const row = s.reports[0];
    assert.equal(row.ot.kind, "plan");
    assert.equal(row.ot.start, "17:00");
    assert.equal(row.ot.task, "Finish the slab pour");
    assert.deepEqual(row.ot.rows.map((x) => [x.empId, x.until, x.hours]), [["e1253", "20:00", 3], ["e1255", "01:00", 8]]);
    assert.equal(out.body.ot, "2 on overtime tonight");
  });

  it("refuses someone not ticked as here, no task, no reason, no until, or more than 12 hours", async () => {
    const cases = [
      [{ people: [{ id: pid("e1256"), until: "20:00" }] }, /Lim, Rosa is not ticked as here/],
      [{ task: " " }, /write the task/],
      [{ reason: "" }, /why overtime is needed/],
      [{ people: [{ id: pid("e1253"), until: "" }] }, /until what time for Dela Cruz, Juan/],
      [{ people: [{ id: pid("e1253"), until: "17:00" }] }, /is the start time/],
      [{ people: [{ id: pid("e1253"), until: "05:30" }] }, /more than 12 hours/],
      [{ start: "5pm" }, /start time from the list/],
    ];
    for (const [patch, re] of cases) {
      const out = await run(handler(store(), PM_NOW), body(PM_NOW, { part: "pm", ot: Object.assign({}, PM_OT, patch) }));
      assert.equal(out.status, 400, JSON.stringify(patch));
      assert.match(out.body.error, re);
    }
  });

  it("no one ticked for OT: the report saves as before, with no overtime", async () => {
    const s = store();
    const out = await run(handler(s, PM_NOW), body(PM_NOW, { part: "pm", ot: { task: "x", reason: "y", people: [] } }));
    assert.equal(out.status, 200);
    assert.deepEqual(s.reports[0].ot, {});
    assert.equal(out.body.ot, "");
  });
});

describe("2026-12-08p the morning report: who really did OT last night", () => {
  function withPlan(extra) {
    const s = store(extra);
    s.reports.push({
      id: "sr_" + "a".repeat(32), part: "pm", status: "New", work_date: "2026-12-08", site: "Tawason Yard 2",
      counted_at: "2026-12-08T08:30:00.000Z",
      ot: { kind: "plan", start: "17:00", task: "Finish the slab pour", reason: "late truck", rows: [{ empId: "e1253", name: "Dela Cruz, Juan", until: "20:00", hours: 3 }, { empId: "e1255", name: "Santos, Pedro", until: "21:00", hours: 4 }] },
    });
    return s;
  }

  it("the crew list brings last night's plan with public ids only", async () => {
    const out = await run(handler(withPlan(), AM_NOW), { action: "crew", site: "Tawason Yard 2" });
    assert.equal(out.status, 200);
    assert.equal(out.body.lastNight.otDate, "2026-12-08");
    assert.equal(out.body.lastNight.task, "Finish the slab pour");
    assert.deepEqual(out.body.lastNight.people.map((p) => [p.id, p.name, p.until]), [[pid("e1253"), "Dela Cruz, Juan", "20:00"], [pid("e1255"), "Santos, Pedro", "21:00"]]);
    assert.doesNotMatch(JSON.stringify(out.body.lastNight), /e125\d/);
    const none = await run(handler(store(), AM_NOW), { action: "crew", site: "Tawason Yard 2" });
    assert.equal(none.body.lastNight, null);
  });

  it("saves did / did not, the real until, a person not on the plan with the reason", async () => {
    const s = withPlan();
    const out = await run(handler(s, AM_NOW), body(AM_NOW, {
      part: "am",
      ot: { description: "Poured slab C4", people: [
        { id: pid("e1253"), did: true, until: "21:30" },
        { id: pid("e1255"), did: false, noReason: "Weather" },
        { id: pid("e1256"), did: true, until: "19:00", notInPlanReason: "Helped the pour" },
      ] },
    }));
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const ot = s.reports.find((r) => r.part === "am").ot;
    assert.equal(ot.kind, "confirm");
    assert.equal(ot.otDate, "2026-12-08");
    assert.deepEqual(ot.planIds, ["otp_sr_" + "a".repeat(32)]);
    assert.deepEqual(ot.rows.map((x) => [x.empId, x.planned, x.did, x.until, x.hours, x.noReason, x.notInPlanReason]), [
      ["e1253", true, true, "21:30", 4.5, "", ""],
      ["e1255", true, false, "", 0, "Weather", ""],
      ["e1256", false, true, "19:00", 2, "", "Helped the pour"],
    ]);
    assert.deepEqual(ot.unanswered, []);
    assert.equal(out.body.ot, "2 did overtime last night, 1 did not");
  });

  it("refuses a planned person with no Yes/No reason, Other with no note, no description, an unplanned person with no reason", async () => {
    const cases = [
      [{ people: [{ id: pid("e1253"), did: true, until: "20:00" }, { id: pid("e1255") }] }, /did Santos, Pedro work overtime\? Pick Yes or No/],
      [{ people: [{ id: pid("e1253"), did: true, until: "20:00" }, { id: pid("e1255"), did: false, noReason: "Tired" }] }, /why did Santos, Pedro not work overtime/],
      [{ people: [{ id: pid("e1253"), did: true, until: "20:00" }, { id: pid("e1255"), did: false, noReason: "Other" }] }, /write the reason for Santos, Pedro/],
      [{ description: "", people: [{ id: pid("e1253"), did: true, until: "20:00" }, { id: pid("e1255"), did: false, noReason: "Weather" }] }, /write what was done/],
      [{ people: [{ id: pid("e1253"), did: false, noReason: "Weather" }, { id: pid("e1255"), did: false, noReason: "Weather" }, { id: pid("e1256"), did: true, until: "19:00" }] }, /Lim, Rosa was not on the plan\. Say why/],
    ];
    for (const [patch, re] of cases) {
      const out = await run(handler(withPlan(), AM_NOW), body(AM_NOW, { part: "am", ot: Object.assign({ description: "Poured" }, patch) }));
      assert.equal(out.status, 400, JSON.stringify(patch));
      assert.match(out.body.error, re);
    }
  });

  it("a report made with no signal before the plan reached the phone is saved; the planned people are left for HR", async () => {
    const s = withPlan();
    const out = await run(handler(s, AM_NOW), body(AM_NOW, { part: "am" }));
    assert.equal(out.status, 200);
    const ot = s.reports.find((r) => r.part === "am").ot;
    assert.deepEqual(ot.rows, []);
    assert.deepEqual(ot.unanswered.map((x) => x.name), ["Dela Cruz, Juan", "Santos, Pedro"]);
    const g = sr.groupReports(s.reports.map((r) => Object.assign({}, r, { work_date: r.work_date })))
      .find((x) => x.date === "2026-12-09");
    const flags = sr.flagsFor(g, { today: "2026-12-09", hour: 9 });
    assert.ok(flags.some((f) => f.k === "ot_unanswered" && /Dela Cruz, Juan, Santos, Pedro/.test(f.text)), JSON.stringify(flags));
  });

  it("last night = the latest day in the 3 days before with a plan, old site names included; rejected reports and HR copies of phone plans are skipped", () => {
    const base = { part: "pm", status: "New", counted_at: "2026-12-05T08:00:00Z" };
    const plan = (rows) => ({ kind: "plan", start: "17:00", task: "t", reason: "r", rows: rows });
    const night = lib.lastNightOf({
      date: "2026-12-09",
      site: "Tawason Yard 2",
      reports: [
        Object.assign({}, base, { id: "sr_old", work_date: "2026-12-05", site: "Tawason Yard 2", ot: plan([{ empId: "e1", name: "Old", until: "19:00", hours: 2 }]) }),
        Object.assign({}, base, { id: "sr_sat", work_date: "2026-12-07", site: "Tawason", ot: plan([{ empId: "e2", name: "Sat", until: "19:00", hours: 2 }]) }),
        Object.assign({}, base, { id: "sr_rej", work_date: "2026-12-08", site: "Tawason Yard 2", status: "Rejected", ot: plan([{ empId: "e3", name: "Rej", until: "19:00", hours: 2 }]) }),
        Object.assign({}, base, { id: "sr_other", work_date: "2026-12-08", site: "UP She Shelter", ot: plan([{ empId: "e4", name: "Elsewhere", until: "19:00", hours: 2 }]) }),
      ],
      plans: [
        { id: "otp_sr_sat", otDate: "2026-12-07", site: "Tawason Yard 2", source: { kind: "site-report", reportId: "sr_sat" }, rows: [{ empId: "e9", name: "Copy", timeFrom: "17:00", timeTo: "19:00" }] },
        { id: "otp_hr1", otDate: "2026-12-07", site: "Tawason", rows: [{ empId: "e5", name: "HR plan", timeFrom: "18:00", timeTo: "20:00", expectedHours: 2 }, { empId: "e6", name: "Cancelled", noOt: true, timeFrom: "18:00", timeTo: "20:00" }] },
      ],
    });
    assert.equal(night.otDate, "2026-12-07");
    assert.deepEqual(night.planIds, ["otp_sr_sat", "otp_hr1"]);
    assert.deepEqual(night.rows.map((x) => [x.name, x.start, x.until]), [["Sat", "17:00", "19:00"], ["HR plan", "18:00", "20:00"]]);
    assert.equal(lib.lastNightOf({ date: "2026-12-09", site: "Tawason Yard 2", reports: [], plans: [] }), null);
  });
});

describe("2026-12-08p before migration 20261208000006 runs", () => {
  function patchRest(fake) {
    const was = supabase.rest;
    supabase.rest = fake;
    return () => { supabase.rest = was; };
  }
  const missing = () => { const e = new Error("Could not find the 'ot' column of 'hr_site_reports' in the schema cache"); e.statusCode = 400; e.details = { code: "PGRST204" }; return e; };

  it("a report with no overtime saves without the column; one with overtime is refused with a message, not lost", async () => {
    const sent = [];
    const undo = patchRest(async (req) => {
      sent.push(req);
      if (req.method === "POST" && req.body && Object.prototype.hasOwnProperty.call(req.body, "ot")) throw missing();
      return [req.body];
    });
    try {
      const s = fn.defaultStore();
      const saved = await s.insertReport({ id: "sr_1", ot: {} });
      assert.deepEqual(saved, { id: "sr_1" });
      await assert.rejects(s.insertReport({ id: "sr_2", ot: { kind: "plan", rows: [{}] } }), (e) => e.statusCode === 503 && /Overtime can't be saved until HR updates the system/.test(e.message));
    } finally { undo(); }
  });

  it("HR's list reads without the ot column; the phone's last-night lookup finds nothing", async () => {
    const undo = patchRest(async (req) => {
      if (/(^|,)ot(,|&|$)/.test(req.query.replace(/^select=/, "")) || /,ot&/.test(req.query)) throw missing();
      return [{ id: "sr_1" }];
    });
    try {
      const s = fn.defaultStore();
      assert.deepEqual(await s.listReports("2026-12-08", "2026-12-08"), [{ id: "sr_1" }]);
      assert.deepEqual(await s.recentReports("2026-12-05", "2026-12-08"), []);
    } finally { undo(); }
  });

  it("the migration adds one jsonb column and reloads the schema", () => {
    assert.match(sql, /alter table public\.hr_site_reports\s+add column if not exists ot jsonb not null default '\{\}'::jsonb;/);
    assert.match(sql, /notify pgrst, 'reload schema';/);
    assert.doesNotMatch(sql, /drop |delete |update /i);
    assert.ok(lib.LIST_COLUMNS.includes("ot"));
    assert.ok(!lib.BASE_LIST_COLUMNS.includes("ot"));
  });
});

/* ---- HR's Accept ---- */
function portal() {
  const ctx = {
    S: {
      employees: {
        e1253: { id: "e1253", empNo: "1253", name: "Dela Cruz, Juan" },
        e1255: { id: "e1255", empNo: "1255", name: "Santos, Pedro" },
        e1256: { id: "e1256", empNo: "1256", name: "Lim, Rosa" },
      },
      otplans: {}, otreps: {}, settings: {}, daily: {}, ui: {},
    },
    console: console,
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(forms, ctx);
  return ctx;
}
const PM_ROW = {
  id: "sr_" + "b".repeat(32), part: "pm", status: "New", work_date: "2026-12-08", site: "Tawason Yard 2", filer_name: "Dela Cruz, Juan",
  counted_at: "2026-12-08T08:30:00.000Z", people: [],
  ot: { kind: "plan", start: "17:00", task: "Finish the slab pour", reason: "late truck", rows: [{ empId: "e1253", name: "Dela Cruz, Juan", until: "20:00", hours: 3 }, { empId: "e1255", name: "Santos, Pedro", until: "21:00", hours: 4 }] },
};
const AM_ROW = {
  id: "sr_" + "c".repeat(32), part: "am", status: "New", work_date: "2026-12-09", site: "Tawason Yard 2", filer_name: "Dela Cruz, Juan",
  counted_at: "2026-12-09T00:40:00.000Z", people: [],
  ot: { kind: "confirm", otDate: "2026-12-08", start: "17:00", description: "Poured slab C4", planIds: ["otp_" + PM_ROW.id], unanswered: [], rows: [
    { empId: "e1253", name: "Dela Cruz, Juan", planned: true, did: true, until: "21:30", hours: 4.5, start: "17:00", noReason: "", noNote: "", notInPlanReason: "" },
    { empId: "e1255", name: "Santos, Pedro", planned: true, did: false, until: "", hours: 0, noReason: "Weather", noNote: "", notInPlanReason: "" },
    { empId: "e1256", name: "Lim, Rosa", planned: false, did: true, until: "19:00", hours: 2, start: "17:00", noReason: "", noNote: "", notInPlanReason: "Helped the pour" },
  ] },
};
function group(row) {
  return sr.groupReports([row])[0];
}

describe("2026-12-08p HR's Accept makes the OT forms", () => {
  it("afternoon: an Afternoon OT Plan the portal's own check passes; filer ticks as department head, HR as HR", () => {
    const P = portal();
    const host = { hrOtValidatePlan: P.hrOtValidatePlan, hrOtValidateReport: P.hrOtValidateReport, whoEdits: () => "Maria HR" };
    const work = sr.otPlanForAccept(host, P.S, group(PM_ROW), new Date("2026-12-08T09:00:00Z"));
    assert.equal(work.error, undefined, work.error);
    assert.equal(work.plans.length, 1);
    const doc = work.plans[0];
    assert.equal(doc.id, "otp_" + PM_ROW.id);
    assert.equal(doc.otDate, "2026-12-08");
    assert.equal(doc.deptHead, "Dela Cruz, Juan");
    assert.deepEqual(doc.deptSign, { signed: true, name: "Dela Cruz, Juan", at: "2026-12-08T08:30:00.000Z", by: "Site report (phone)" });
    assert.deepEqual(doc.hrSign, { signed: true, name: "Maria HR", at: "2026-12-08T09:00:00.000Z", by: "Maria HR" });
    assert.deepEqual(doc.rows.map((r) => [r.empId, r.empNo, r.timeFrom, r.timeTo, r.expectedHours, r.task]), [["e1253", "1253", "17:00", "20:00", 3, "Finish the slab pour"], ["e1255", "1255", "17:00", "21:00", 4, "Finish the slab pour"]]);
    assert.equal(doc.source.kind, "site-report");
    assert.equal(P.hrOtValidatePlan(doc).ok, true);
    P.S.otplans[doc.id] = doc;
    assert.equal(sr.otPlanForAccept(host, P.S, group(PM_ROW)).plans.length, 0, "already made: not made twice");
  });

  it("morning: refused until the afternoon's plan is in the portal, then a Morning OT Report linked to it", () => {
    const P = portal();
    const host = { hrOtValidatePlan: P.hrOtValidatePlan, hrOtValidateReport: P.hrOtValidateReport, whoEdits: () => "Maria HR" };
    const blocked = sr.otPlanForAccept(host, P.S, group(AM_ROW));
    assert.match(blocked.error, /Accept that afternoon's site report first/);
    const plan = sr.planDoc(P.S, group(PM_ROW), PM_ROW, "Maria HR", "2026-12-08T09:00:00Z");
    P.S.otplans[plan.id] = plan;
    const work = sr.otPlanForAccept(host, P.S, group(AM_ROW), new Date("2026-12-09T01:00:00Z"));
    assert.equal(work.error, undefined, work.error);
    const doc = work.reports[0];
    assert.equal(doc.id, "otr_" + AM_ROW.id);
    assert.equal(doc.planId, plan.id);
    assert.equal(doc.noPlan, false);
    assert.equal(doc.otDate, "2026-12-08");
    assert.equal(doc.reportDate, "2026-12-09");
    assert.deepEqual(doc.rows.map((r) => [r.empId, r.noOt, r.hours, r.timeFrom, r.timeTo, r.noOtReason, r.notInPlan, r.notInPlanReason]), [
      ["e1253", false, 4.5, "17:00", "21:30", "", false, ""],
      ["e1255", true, "", "", "", "Weather", false, ""],
      ["e1256", false, 2, "17:00", "19:00", "", true, "Helped the pour"],
    ]);
    assert.deepEqual(work.syncDates, ["2026-12-08"]);
    const check = P.hrOtValidateReport(doc);
    assert.equal(check.ok, true, check.errors.join(" "));
  });

  it("the OT sync pays the Morning OT Report's hours on Daily Manpower (both ticks on), and a no-OT row pays 0", () => {
    const P = portal();
    const plan = sr.planDoc(P.S, group(PM_ROW), PM_ROW, "Maria HR", "2026-12-08T09:00:00Z");
    P.S.otplans[plan.id] = plan;
    const doc = sr.reportDoc(P.S, group(AM_ROW), AM_ROW, plan, "Maria HR", "2026-12-09T01:00:00Z");
    const daily = { id: "d20261208", date: "2026-12-08", rows: { e1253: { s: "Present", site: "Tawason Yard 2" }, e1255: { s: "Present", site: "Tawason Yard 2" }, e1256: { s: "Present", site: "Tawason Yard 2" } } };
    const out = otSync.planDaySync(daily, [doc], "2026-12-08", {}, {});
    assert.equal(out.changed, true);
    assert.equal(out.next.rows.e1253.ot, 4.5);
    assert.equal(out.next.rows.e1256.ot, 2);
    assert.equal(out.next.rows.e1255.ot, 0);
    const unsigned = Object.assign({}, doc, { hrSign: { signed: false } });
    assert.equal(otSync.planDaySync(daily, [unsigned], "2026-12-08", {}, {}).next.rows.e1253.ot, 0, "the ticks are what make it count");
  });

  it("saving: the plan, the report, then the OT sync for that night; the portal's copy shows the hours", async () => {
    const P = portal();
    const plan = sr.planDoc(P.S, group(PM_ROW), PM_ROW, "Maria HR", "2026-12-08T09:00:00Z");
    P.S.otplans[plan.id] = plan;
    const calls = [];
    const day = { rows: { e1253: { s: "Present" }, e1256: { s: "Present" } } };
    const host = {
      hrOtValidatePlan: P.hrOtValidatePlan, hrOtValidateReport: P.hrOtValidateReport, whoEdits: () => "Maria HR",
      async put(coll, id, doc) { calls.push(["put", coll, id, doc.rows.length]); return true; },
      dailyGet: (d) => (d === "2026-12-08" ? day : null),
      fetch: async (url, opts) => {
        calls.push(["fetch", url, JSON.parse(opts.body)]);
        return { ok: true, status: 200, json: async () => ({ rows: [{ empId: "e1253", syncedHours: 4.5, effectiveHours: 4.5 }, { empId: "e1256", syncedHours: 2, effectiveHours: 2 }, { empId: "e9999", syncedHours: 0, effectiveHours: 0 }], missing: [] }) };
      },
    };
    const g = sr.groupReports([PM_ROW, AM_ROW]).find((x) => x.date === "2026-12-09");
    const work = sr.otPlanForAccept(host, P.S, g);
    const done = await sr.saveOt(host, P.S, work);
    assert.deepEqual(calls.map((c) => c.slice(0, 3)), [
      ["put", "otreps", "otr_" + AM_ROW.id],
      ["fetch", "/.netlify/functions/ot-sync", { op: "sync", from: "2026-12-08", to: "2026-12-08" }],
    ]);
    assert.equal(P.S.otreps["otr_" + AM_ROW.id].planId, plan.id);
    assert.equal(day.rows.e1253.ot, 4.5);
    assert.equal(day.rows.e1253.otSynced, 4.5);
    assert.deepEqual(done.applied.sync[0].rows.map((r) => r.empId), ["e1253", "e1256"]);
    assert.match(done.notes.join(" | "), /Morning OT Report made \(2 did OT\) \| OT hours on Daily Manpower 2026-12-08: 2 people/);
  });

  it("a plan that did not reach the shared store stops the Accept; a sync that fails leaves it to the 10 PM sync", async () => {
    const P = portal();
    const host = { whoEdits: () => "HR", async put() { return false; } };
    await assert.rejects(sr.saveOt(host, P.S, sr.otPlanForAccept(host, P.S, group(PM_ROW))), /did not save to the shared store\. The report is still waiting/);
    P.S.otplans["otp_" + PM_ROW.id] = sr.planDoc(P.S, group(PM_ROW), PM_ROW, "HR", "x");
    const host2 = { whoEdits: () => "HR", async put() { return true; }, fetch: async () => ({ ok: false, status: 500, json: async () => ({ error: "boom" }) }) };
    const done = await sr.saveOt(host2, P.S, sr.otPlanForAccept(host2, P.S, group(AM_ROW)));
    assert.match(done.notes.join(" "), /The OT sync did not run now \(boom\); the 10 PM sync puts the hours on Daily Manpower/);
  });

  it("HR sees the overtime on each report card and in the printed day", () => {
    const pm = sr.otHtml(PM_ROW.ot);
    assert.match(pm, /Overtime tonight<\/b> from 5:00 PM/);
    assert.match(pm, /Santos, Pedro until 9:00 PM \(4 h\)/);
    const am = sr.otHtml(AM_ROW.ot);
    assert.match(am, /Dela Cruz, Juan: did OT until 9:30 PM \(4\.5 h\)/);
    assert.match(am, /Santos, Pedro: <span class="pill mut">no OT — Weather/);
    assert.match(am, /not on the plan: Helped the pour/);
    const printed = sr.printHtml(sr.groupReports([PM_ROW]), {}, "2026-12-08", "");
    assert.match(printed, /Overtime tonight<\/b> from 5:00 PM: Dela Cruz, Juan until 8:00 PM; Santos, Pedro until 9:00 PM/);
  });
});

describe("2026-12-08p the phone page", () => {
  it("has the overtime box: tonight's ticks in the afternoon, Yes/No and the reasons in the morning", () => {
    assert.match(page, /<div id="ot-box" hidden>/);
    assert.match(page, /Overtime tonight/);
    assert.match(page, /Kinsa ang mag-overtime karong gabii/);
    assert.match(page, /Overtime last night/);
    assert.match(page, /Kinsa ang nag-overtime kagabii/);
    ["data-ot-on", "data-ot-start", "data-ot-task", "data-ot-reason", "data-ot-pick", "data-ot-until", "data-ot-did", "data-ot-why", "data-ot-note", "data-ot-add", "data-ot-xwhy", "data-ot-desc"].forEach((a) => assert.match(page, new RegExp(a)));
    assert.match(page, /\["Weather", "Weather · Panahon"\], \["Materials\/Equipment", "Materials\/Equipment · Materyales\/Gamit"\], \["Other", "Other · Uban pa"\]/);
  });

  it("the send button waits for the overtime answers, and the report carries them", () => {
    assert.match(page, /var ot = otMissing\(\);\s+if \(ot\) return ot;/);
    assert.match(page, /var ot = otPayload\(\);\s+if \(ot\) payload\.ot = ot;/);
    assert.match(page, /lastNight = wantDay \? null : out\.lastNight \|\| null;/, "09f: none on a report for yesterday");
    assert.match(page, /lastNight: lastNight, nightDate: today\(\)/, "kept on the phone for a morning with no signal");
    assert.match(page, /function clearForm\(\) \{\s+clearOt\(\);/);
  });

  it("the page script still parses", () => {
    const m = page.match(/<script>([\s\S]*)<\/script>/);
    assert.doesNotThrow(() => new vm.Script(m[1]));
  });
});

describe("2026-12-08p build", () => {
  it("this is build 2026-12-09f", () => {
    assert.match(html, /const BUILD = "2026-12-09f"/);
  });
});
