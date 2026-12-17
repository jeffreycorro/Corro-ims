"use strict";

/* 2026-12-17a. Two filers at one site stay separate.
   A later afternoon report must not hide the earlier filer's people or
   overtime, and the next morning confirms the filer's own plan. New site
   names stay their own projects. Synthetic names only. */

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

const SECRET = "test-secret";
const pid = (id) => clock.publicId(SECRET, id);
const JPEG = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20000, 7)]).toString("base64");
const SITE = "North Yard";
const DAY = "2026-12-16";
const MORNING = "2026-12-17";
const ADA = "e9101";
const BEN = "e9102";
const CARA = "e9103";
const DAN = "e9104";
const ADA_PM = "sr_" + "a".repeat(32);
const BEN_PM = "sr_" + "b".repeat(32);
const ADA_EARLY = "sr_" + "c".repeat(32);

const EMPLOYEES = [
  { id: ADA, name: "Filer, Ada", empNo: "9101", status: "Project-based", project: SITE },
  { id: BEN, name: "Filer, Ben", empNo: "9102", status: "Project-based", project: SITE },
  { id: CARA, name: "Crew, Cara", empNo: "9103", status: "Project-based", project: SITE },
  { id: DAN, name: "Crew, Dan", empNo: "9104", status: "Project-based", project: SITE },
];

function person(empId, name, present) {
  return { empId: empId, name: name, present: present };
}
function plan(rows) {
  return { kind: "plan", start: "18:00", task: "Pour the footing", reason: "The truck was late", rows: rows };
}
function pm(id, filerId, filerName, at, people, otRows) {
  return {
    id: id, work_date: DAY, part: "pm", site: SITE, status: "New",
    filer_emp_id: filerId, filer_name: filerName,
    counted_at: at, submitted_at: at, people: people, photo_paths: [], files: [],
    ot: plan(otRows),
  };
}
const adaPm = pm(ADA_PM, ADA, "Filer, Ada", "2026-12-16T08:45:00.000Z",
  [person(CARA, "Crew, Cara", true), person(ADA, "Filer, Ada", true)],
  [{ empId: CARA, name: "Crew, Cara", until: "20:00", hours: 2 }]);
const benPm = pm(BEN_PM, BEN, "Filer, Ben", "2026-12-16T10:14:00.000Z",
  [person(DAN, "Crew, Dan", true)],
  [{ empId: DAN, name: "Crew, Dan", until: "21:00", hours: 3 }]);
const adaEarly = pm(ADA_EARLY, ADA, "Filer, Ada", "2026-12-16T08:10:00.000Z",
  [person(ADA, "Filer, Ada", true)],
  [{ empId: ADA, name: "Filer, Ada", until: "19:00", hours: 1 }]);

function store(reports) {
  const rows = reports.slice();
  return {
    reports: rows,
    async employees() { return EMPLOYEES; },
    async tombstones() { return {}; },
    async projects() { return [{ name: SITE, status: "Active" }]; },
    async latestDay() { return null; },
    async punches() { return []; },
    async putPhoto() { return true; },
    async putFile() { return true; },
    async signPhotos() { return {}; },
    async signFiles() { return {}; },
    async getReport(id) { return rows.find((r) => r.id === id) || null; },
    async insertReport(row) { if (rows.some((r) => r.id === row.id)) return null; rows.push(Object.assign({}, row)); return row; },
    async listReports() { return rows; },
    async patchReports() { return []; },
    async recentReports() { return rows.filter((r) => r.status !== "Rejected"); },
    async pmReports() { return rows.filter((r) => r.part === "pm" && r.status !== "Rejected"); },
    async otPlans() { return []; },
    async otConfirmed() { return []; },
    async payruns() { return []; },
  };
}
function handler(s, now) {
  return fn.makeHandler({ store: s, now: () => now, session: () => null, secret: SECRET });
}
async function run(h, body) {
  const res = await h({ httpMethod: "POST", headers: { "x-nf-client-connection-ip": "203.0.113.8" }, body: JSON.stringify(body) });
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") };
}

describe("2026-12-17a different filers at one site", () => {
  it("keeps each filer's card, and collapses only that filer's re-submission", () => {
    const groups = sr.groupReports([adaEarly, benPm, adaPm]);
    assert.equal(groups.length, 2);
    const ada = groups.find((g) => g.filer === "Filer, Ada");
    const ben = groups.find((g) => g.filer === "Filer, Ben");
    assert.ok(ada && ben);
    assert.equal(ada.pm.id, ADA_PM, "Ada's later filing is the one on her card");
    assert.equal(ada.pmCount, 2);
    assert.equal(ben.pm.id, BEN_PM);
    assert.equal(ben.pmCount, 1);
    assert.ok(sr.flagsFor(ada, { today: MORNING, hour: 9 }).some((f) => f.k === "repeat" && /Afternoon filed 2 times/.test(f.text)));
    assert.equal(sr.flagsFor(ben, { today: MORNING, hour: 9 }).some((f) => f.k === "repeat"), false);
    assert.deepEqual(sr.waitingPartIds(ada, "pm").sort(), [ADA_EARLY, ADA_PM].sort());
    assert.deepEqual(sr.waitingPartIds(ben, "pm"), [BEN_PM]);
  });

  it("accepting Ada's afternoon leaves Ben waiting and writes Ada's overtime plan", async () => {
    const rows = [adaPm, benPm];
    const day = {
      id: "d20261216", date: DAY,
      rows: {
        [CARA]: { s: "Has not yet arrived", site: SITE },
        [ADA]: { s: "Present", site: SITE },
        [DAN]: { s: "Has not yet arrived", site: SITE },
      },
    };
    const S = {
      ui: { view: "sitereports", sr: { date: DAY, loadedFor: "waiting", rows: rows, photos: {}, files: {}, choice: {}, show: "waiting", prev: [] } },
      employees: Object.fromEntries(EMPLOYEES.map((e) => [e.id, e])),
      otplans: {}, otreps: {},
      daily: { d20261216: day },
    };
    const saved = [];
    const calls = [];
    const was = global.fetch;
    global.fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      return { ok: true, json: async () => ({ ok: true, rows: body.ids.map((id) => ({ id: id, status: body.status })) }) };
    };
    const listeners = [];
    const host = {
      __hrS: S,
      document: { getElementById: () => null, addEventListener: (t, f) => listeners.push([t, f]) },
      dailyGet: (d) => S.daily["d" + String(d).replace(/-/g, "")] || null,
      dailyRow: (rec, e) => rec.rows[e.id],
      dailySiteOf: (rec, e) => (rec.rows[e.id] && rec.rows[e.id].site) || "",
      clone: (x) => JSON.parse(JSON.stringify(x)),
      persistRosterOnDay: () => {},
      dailySave: async (rec, why) => { saved.push({ rec: rec, why: why }); S.daily[rec.id] = rec; return rec; },
      put: async (col, id, doc) => { S[col][id] = doc; return true; },
      toast() {}, render() {}, renderNav() {},
      whoEdits: () => "Sample HR",
    };
    sr.attach(host);
    try {
      const ada = sr.groupReports(rows).find((g) => g.filer === "Filer, Ada");
      const button = { disabled: false, hasAttribute: (a) => a === "data-sr-accept", getAttribute: () => ada.key };
      listeners.find((x) => x[0] === "click")[1]({ target: { closest: () => button } });
      for (let i = 0; i < 30 && !calls.length; i++) await new Promise((r) => setTimeout(r, 5));
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(calls.length, 1);
      assert.equal(calls[0].action, "decide");
      assert.deepEqual(calls[0].ids, [ADA_PM]);
      assert.equal(calls[0].status, "Accepted");
      assert.equal(saved[0].rec.rows[CARA].s, "Present");
      assert.equal(saved[0].rec.rows[DAN].s, "Has not yet arrived", "Ben's person is not written by Ada's accept");
      assert.equal(S.otplans["otp_" + ADA_PM].rows[0].empId, CARA);
      assert.equal(S.otplans["otp_" + BEN_PM], undefined);
      const byId = Object.fromEntries(S.ui.sr.rows.map((r) => [r.id, r.status]));
      assert.equal(byId[ADA_PM], "Accepted");
      assert.equal(byId[BEN_PM], "New");
    } finally {
      global.fetch = was;
    }
  });

  it("pairs a morning with its own afternoon, and only falls back when one afternoon exists", () => {
    const amAda = {
      id: "sr_" + "d".repeat(32), work_date: MORNING, part: "am", site: SITE, status: "New",
      filer_emp_id: ADA, filer_name: "Filer, Ada", counted_at: "2026-12-17T00:40:00.000Z",
      people: [person(CARA, "Crew, Cara", true)],
      ot: { kind: "confirm", otDate: DAY, planIds: ["otp_" + ADA_PM], rows: [] },
    };
    const amBen = {
      id: "sr_" + "e".repeat(32), work_date: MORNING, part: "am", site: SITE, status: "New",
      filer_emp_id: BEN, filer_name: "Filer, Ben", counted_at: "2026-12-17T00:50:00.000Z",
      people: [person(DAN, "Crew, Dan", true)],
      ot: { kind: "confirm", otDate: DAY, planIds: [], rows: [] },
    };
    const rows = [adaPm, benPm, amAda, amBen];
    const adaMorning = sr.groupReports(rows).find((g) => g.am && g.am.id === amAda.id);
    const benMorning = sr.groupReports(rows).find((g) => g.am && g.am.id === amBen.id);
    assert.equal(sr.prevPmFor(adaMorning, rows).id, ADA_PM, "plan ids win over the later filer");
    assert.equal(sr.prevPmFor(benMorning, rows).id, BEN_PM, "Ben's morning uses Ben's afternoon");
    const stranger = {
      id: "sr_" + "f".repeat(32), work_date: MORNING, part: "am", site: SITE, status: "New",
      filer_emp_id: "e9109", filer_name: "Filer, Quin", counted_at: "2026-12-17T00:55:00.000Z", people: [],
    };
    assert.equal(sr.prevPmFor(sr.groupReports([stranger])[0], [adaPm, benPm, stranger]), null, "two other filers are not a match");
    assert.equal(sr.prevPmFor(sr.groupReports([stranger])[0], [adaPm, stranger]).id, ADA_PM, "one afternoon is unambiguous");
  });
});

describe("2026-12-17a the morning confirms the filer's own afternoon plan", () => {
  const amNow = new Date("2026-12-17T00:40:00.000Z");

  it("Ada's morning receives Ada's plan even though Ben filed later", () => {
    const night = lib.lastNightOf({
      date: MORNING, site: SITE, reports: [adaPm, benPm], plans: [], confirmed: [],
      filerEmpId: ADA, filerName: "Filer, Ada",
    });
    assert.equal(night.otDate, DAY);
    assert.deepEqual(night.planIds, ["otp_" + ADA_PM]);
    assert.deepEqual(night.rows.map((r) => r.empId), [CARA]);
    const choices = lib.nightChoicesOf({ date: MORNING, site: SITE, reports: [adaPm, benPm], plans: [], confirmed: [] });
    assert.deepEqual(choices.map((c) => c.planIds[0]).sort(), ["otp_" + ADA_PM, "otp_" + BEN_PM].sort());
    const picked = lib.lastNightOf({
      date: MORNING, site: SITE, reports: [adaPm, benPm], plans: [], confirmed: [],
      filerEmpId: ADA, planId: "otp_" + BEN_PM,
    });
    assert.deepEqual(picked.planIds, ["otp_" + BEN_PM], "a filer can confirm another team's open plan");
    assert.equal(lib.prevPmOf({ date: MORNING, site: SITE, reports: [adaPm, benPm], filerEmpId: ADA }).id, ADA_PM);
    assert.equal(lib.prevPmOf({ date: MORNING, site: SITE, reports: [adaPm, benPm] }).id, BEN_PM, "no filer still uses the latest");
  });

  it("the crew list offers Ada her plan and Ben's as another choice", async () => {
    const s = store([adaPm, benPm]);
    const h = handler(s, amNow);
    const out = await run(h, { action: "crew", site: SITE, filerId: pid(ADA) });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(out.body.lastNight.planId, "otp_" + ADA_PM);
    assert.deepEqual(out.body.lastNight.people.map((p) => p.name), ["Crew, Cara"]);
    assert.equal(out.body.openNights.length, 2);
    assert.equal(out.body.prevPm.id, ADA_PM);
    assert.equal(out.body.prevPm.filer, "Filer, Ada");
    assert.equal(out.body.openPrev.length, 2);
    assert.doesNotMatch(JSON.stringify(out.body.lastNight), /e910/);
    assert.doesNotMatch(JSON.stringify(out.body.openPrev), /e910/);
  });

  it("filing Ada's morning stores Ada's plan ids, not Ben's", async () => {
    const s = store([adaPm, benPm]);
    const out = await run(handler(s, amNow), {
      action: "report",
      clientId: "client-ada-morning-01",
      site: SITE,
      part: "am",
      filerId: pid(ADA),
      people: [{ id: pid(CARA), present: true }, { id: pid(ADA), present: true }],
      work: "Set the line.",
      photos: [JPEG],
      takenAt: amNow.toISOString(), phoneTime: amNow.toISOString(), sentAt: amNow.toISOString(),
      clock: { synced: true, sameSession: true, perfElapsed: 1000, phoneElapsed: 1000 },
      ot: { description: "Poured the footing", people: [{ id: pid(CARA), did: true, until: "20:30" }] },
    });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const am = s.reports.find((r) => r.part === "am");
    assert.equal(am.filer_emp_id, ADA);
    assert.deepEqual(am.ot.planIds, ["otp_" + ADA_PM]);
    assert.equal(am.ot.rows[0].empId, CARA);
    assert.equal(am.ot.rows[0].planned, true);
    assert.equal(am.ot.rows[0].hours, 2.5);
  });
});

describe("2026-12-17a new sites stay distinct from older aliases", () => {
  const src = fs.readFileSync(path.join(ROOT, "public/hr-project-pay.js"), "utf8");

  function load() {
    const ctx = { console: console };
    vm.runInNewContext(src, ctx);
    return ctx;
  }

  it("does not fold Tawason Yard 1, Logistics, Motorpool, or Operations into another project", () => {
    const ctx = load();
    const fresh = ["Tawason Yard 1", "Logistics", "Motorpool", "Operations"];
    fresh.forEach((name) => {
      assert.equal(ctx.paySiteForPin(name), name, name);
      assert.equal(ctx.payResolveSite(name, { confirmed: true }), name, name);
      assert.equal(ctx.hrIsOffice(name), false, name);
    });
    assert.equal(ctx.paySiteForPin("Tawason"), "Tawason Yard 2");
    assert.equal(ctx.paySiteForPin("TAWASON"), "Tawason Yard 2");
    assert.equal(ctx.payResolveSite("Tawason", { confirmed: true }), "Tawason Yard 2");
    assert.equal(ctx.paySiteForPin("Main Office / Motorpool"), "CORCONDEV Office");
    assert.equal(ctx.payResolveSite("Main Office / Motorpool", { confirmed: true }), "CORCONDEV Office");
    assert.equal(ctx.hrIsOffice("Main Office / Motorpool"), true);
    const names = ctx.paySiteChoices({
      projects: fresh.concat(["Tawason Yard 2"]),
      dailySites: ["Tawason", "Main Office / Motorpool"],
      confirmed: true,
    });
    fresh.forEach((name) => assert.equal(names.filter((n) => n === name).length, 1, name));
    assert.equal(names.includes("Tawason"), false, "the old daily name still folds when the alias is on");
    assert.equal(names.includes("Main Office / Motorpool"), false);
    assert.ok(names.includes("Tawason Yard 2"));
    assert.ok(names.includes("CORCONDEV Office"));
    const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
    assert.match(html, /const onProject = !!proj && !\/main office\|\^admins\?\$\/i\.test\(proj\)/);
  });
});
