"use strict";

/* 2026-12-09g — the date, the morning/afternoon match, HR's edits.
   Jeffrey, 9 Dec 2026:
   - "i noticed that you cant choose a date in the morning and afternoon
     report" → today or yesterday; a report for yesterday is flagged as filed
     late and has no overtime.
   - "when making morning report you should match it. and note if theres no
     match or the person in the morning report is not in the afternoon
     report", "morning report is for the previous" → "Yes, match yesterday's
     PM": the morning is matched with the site's last afternoon report, on
     the phone and on HR's screen.
   - "when someone files the afternoon report, make sure that person is
     present in the daily manpower for the day" → "Check on the phone too".
   - "let also HR edit the reports to match" → who is here, plus names; the
     phone's list kept with the report.
   - "then when accepting give hr. the summary on what to add in the
     manpower report".
   - "and sometimes OT starts at 6pm": 6 PM carries through to the OT forms
     and the sync. */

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
const otSync = require("../public/hr-ot-sync");

const page = fs.readFileSync(path.join(ROOT, "public/report.html"), "utf8");
const src = page.split("<script>")[1].split("</script>")[0];
const screen = fs.readFileSync(path.join(ROOT, "public/hr-sitereport.js"), "utf8");
const fnSrc = fs.readFileSync(path.join(ROOT, "netlify/functions/site-report.js"), "utf8");
const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261209000002_hr_site_report_edits.sql"), "utf8");

const SECRET = "test-secret";
const NOW = new Date("2026-12-09T00:40:00.000Z"); /* Wed 9 Dec, 8:40 AM Manila */
const JPEG = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20000, 7)]).toString("base64");
const pid = (id) => clock.publicId(SECRET, id);

const EMPLOYEES = [
  { id: "e1253", name: "Dela Cruz, Juan", empNo: "1253", status: "Project-based", project: "Tawason Yard 2" },
  { id: "e1255", name: "Santos, Pedro", empNo: "1255", status: "Project-based", project: "Tawason Yard 2" },
  { id: "e1260", name: "Reyes, Ana", empNo: "1260", status: "Project-based", project: "Tawason Yard 2" },
  { id: "e1270", name: "Worker, Old", empNo: "1270", status: "Project-based", project: "Tawason Yard 2", deleted: true },
];
const PROJECTS = [{ name: "Tawason Yard 2", status: "Active", lat: 10.3512, lng: 123.9021, radius: 300 }];
const P = (empId, name, present) => ({ empId: empId, name: name, present: present });
const pmOf = (id, date, people, extra) => Object.assign({ id: id, part: "pm", status: "New", work_date: date, site: "Tawason Yard 2", counted_at: date + "T08:30:00Z", filer_name: "Dela Cruz, Juan", people: people }, extra || {});
const amOf = (id, date, people, extra) => Object.assign({ id: id, part: "am", status: "New", work_date: date, site: "Tawason Yard 2", counted_at: date + "T00:30:00Z", filer_name: "Dela Cruz, Juan", people: people }, extra || {});

function store(o) {
  const opts = o || {};
  const reports = (opts.reports || []).slice();
  const s = {
    reports,
    patched: [],
    async employees() { return EMPLOYEES; },
    async tombstones() { return opts.tombstones || {}; },
    async projects() { return PROJECTS; },
    async latestDay(date) { return opts.day ? opts.day(date) : null; },
    async punches() { return [{ emp_id: "e1253", kind: "in", near_site: "Tawason Yard 2" }]; },
    async recentReports() { return []; },
    async otPlans() { return []; },
    async otConfirmed() { return []; },
    async pmReports(from, to) { return reports.filter((r) => r.part === "pm" && r.status !== "Rejected" && r.work_date >= from && r.work_date <= to); },
    async putPhoto() { return true; },
    async putFile() { return true; },
    async signPhotos() { return {}; },
    async signFiles() { return {}; },
    async getReport(id) { return reports.find((r) => r.id === id) || null; },
    async insertReport(row) { if (reports.some((r) => r.id === row.id)) return null; reports.push(Object.assign({}, row)); return row; },
    async listReports(from, to) { return reports.filter((r) => r.work_date >= from && r.work_date <= to); },
    async patchReports() { return []; },
    async patchReport(id, patch) {
      const r = reports.find((x) => x.id === id && x.status === "New");
      if (!r) return [];
      Object.assign(r, patch);
      s.patched.push({ id, patch });
      return [Object.assign({}, r)];
    },
  };
  return s;
}
function handler(s, extra) {
  return fn.makeHandler(Object.assign({ store: s, now: () => NOW, session: () => ({ email: "hr@example.com" }), secret: SECRET }, extra || {}));
}
async function run(h, body) {
  const res = await h({ httpMethod: "POST", body: JSON.stringify(body), headers: { "x-nf-client-connection-ip": "1.2.3.4", "user-agent": "Phone" } });
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") };
}
function reportBody(extra) {
  return Object.assign({
    action: "report",
    clientId: "matchmatchmatch12345",
    site: "Tawason Yard 2",
    part: "pm",
    filerId: pid("e1253"),
    people: [{ id: pid("e1253"), present: true }, { id: pid("e1255"), present: true }],
    work: "Formworks, 2nd floor.",
    photos: [JPEG],
    takenAt: "2026-12-09T00:39:50.000Z",
    phoneTime: "2026-12-09T00:39:50.000Z",
    sentAt: "2026-12-09T00:39:55.000Z",
    clock: { synced: true, sameSession: true, perfElapsed: 60000, phoneElapsed: 60000 },
  }, extra || {});
}

describe("2026-12-09g today or yesterday", () => {
  it("the day it is made, or up to two days before", () => {
    assert.equal(lib.LATE_OT_FILING_DAYS, 2);
    assert.deepEqual(lib.workDateOf("", "2026-12-09"), { date: "2026-12-09", late: false });
    assert.deepEqual(lib.workDateOf("2026-12-09", "2026-12-09"), { date: "2026-12-09", late: false });
    assert.deepEqual(lib.workDateOf("2026-12-08", "2026-12-09"), { date: "2026-12-08", late: true });
    assert.deepEqual(lib.workDateOf("2026-12-07", "2026-12-09"), { date: "2026-12-07", late: true }, "two days back is still in the window");
    assert.equal(lib.workDateOf("2026-12-06", "2026-12-09").error.code, "bad_date");
    assert.equal(lib.workDateOf("2026-12-10", "2026-12-09").error.error, "A report can't be for a future date.");
    assert.deepEqual(lib.workDateOf("2026-12-01", "2026-12-02"), { date: "2026-12-01", late: true });
    assert.deepEqual(lib.workDateOf("2026-02-28", "2026-03-01"), { date: "2026-02-28", late: true }, "across a month");
  });

  it("a report for yesterday is saved on yesterday and the receipt says filed late", async () => {
    const s = store();
    const out = await run(handler(s), reportBody({ forDate: "2026-12-08", lateReason: "The signal came back the next morning" }));
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(out.body.date, "2026-12-08");
    assert.equal(out.body.late, true);
    assert.equal(s.reports[0].work_date, "2026-12-08");
    assert.equal(s.reports[0].counted_at.slice(0, 10), "2026-12-09", "the time it was made is kept");
    const today = await run(handler(store()), reportBody({ clientId: "matchmatchmatch12399" }));
    assert.equal(today.body.date, "2026-12-09");
    assert.equal(today.body.late, false);
  });

  it("an older date is refused; a late report without a reason is refused", async () => {
    const old = await run(handler(store()), reportBody({ forDate: "2026-12-06", lateReason: "Three days late" }));
    assert.equal(old.status, 400);
    assert.equal(old.body.code, "bad_date");
    const ot = await run(handler(store()), reportBody({ forDate: "2026-12-08", ot: { start: "18:00", task: "pour", reason: "truck", people: [{ id: pid("e1253"), until: "21:00" }] } }));
    assert.equal(ot.status, 400);
    assert.equal(ot.body.code, "late_reason");
  });

  it("the crew list is for the day picked; yesterday asks no overtime", async () => {
    const s = store({ reports: [pmOf("sr_p7", "2026-12-07", [P("e1253", "Dela Cruz, Juan", true)])] });
    const y = await run(handler(s), { action: "crew", site: "Tawason Yard 2", date: "2026-12-08" });
    assert.equal(y.status, 200, JSON.stringify(y.body));
    assert.equal(y.body.date, "2026-12-08");
    assert.equal(y.body.late, true);
    assert.equal(y.body.lastNight, null);
    assert.equal(y.body.prevPm.date, "2026-12-07", "yesterday's morning matched with the 7th's afternoon");
    const bad = await run(handler(s), { action: "crew", site: "Tawason Yard 2", date: "2026-12-05" });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, "bad_date");
  });

  it("the phone: a report date up to 2 days back, sent with the crew call and the report, overtime still on a late day", () => {
    assert.doesNotThrow(() => new vm.Script(src));
    assert.match(page, /id="rep-date"/);
    assert.match(page, /id="late-reason"/);
    assert.match(src, /var LATE_OT_FILING_DAYS = 2;/);
    assert.match(src, /el\.max = t;/);
    assert.match(src, /el\.min = min;/);
    assert.match(src, /A report can't be for a future date|v > t\) v = t/);
    assert.match(src, /if \(wantDay\) ask\.date = wantDay;/);
    assert.match(src, /if \(forDate\) payload\.forDate = forDate;/);
    assert.match(src, /if \(forDate\) payload\.lateReason = lateReason\.trim\(\);/);
    assert.match(src, /if \(!site \|\| !me \|\| !part\) \{ box\.hidden = true; return; \}/);
    assert.doesNotMatch(src, /function otPayload\(\) \{\s+if \(forDate\) return null;/);
    assert.match(src, /report" \+ \(forDate \? " for " \+ shortDay\(forDate\) : ""\)/, "the photo stamp says which day");
    assert.match(src, /forDate = "";\s+drawDays\(\);\s+if \(site\) loadCrew\(\);/, "after sending, back to today");
  });
});

describe("2026-12-09g the morning matched with the last afternoon", () => {
  const reports = [
    pmOf("sr_pm8a", "2026-12-08", [P("e1253", "Dela Cruz, Juan", true), P("e1255", "Santos, Pedro", true)], { counted_at: "2026-12-08T08:30:00Z" }),
    pmOf("sr_pm8b", "2026-12-08", [P("e1253", "Dela Cruz, Juan", true), P("e1260", "Reyes, Ana", false)], { counted_at: "2026-12-08T09:10:00Z" }),
    pmOf("sr_pm8x", "2026-12-08", [P("e1253", "Dela Cruz, Juan", false)], { counted_at: "2026-12-08T09:50:00Z", status: "Rejected" }),
    pmOf("sr_pm8o", "2026-12-08", [P("e1260", "Reyes, Ana", true)], { site: "Menaling", counted_at: "2026-12-08T09:55:00Z" }),
    pmOf("sr_pm9", "2026-12-09", [P("e1260", "Reyes, Ana", true)], { counted_at: "2026-12-09T08:00:00Z" }),
  ];

  it("the latest afternoon report of the site in the 3 days before; not rejected, not another site, not the same day", () => {
    const prev = lib.prevPmOf({ reports: reports, site: "Tawason Yard 2", date: "2026-12-09" });
    assert.equal(prev.id, "sr_pm8b");
    assert.equal(prev.date, "2026-12-08");
    assert.equal(lib.prevPmOf({ reports: reports, site: "Tawason Yard 2", date: "2026-12-13" }), null, "4 days back is too far");
    assert.equal(lib.prevPmOf({ reports: reports, site: "Tawason Yard 2", date: "2026-12-12" }).id, "sr_pm9", "3 days back: a Monday matched with Friday's");
    assert.equal(lib.prevPmOf({ reports: [], site: "Tawason Yard 2", date: "2026-12-09" }), null);
  });

  it("the phone gets ids it already knows, never the employee ids", () => {
    const list = [{ id: pid("e1253"), empId: "e1253", name: "Dela Cruz, Juan" }];
    const out = lib.prevPmForPhone(lib.prevPmOf({ reports: reports, site: "Tawason Yard 2", date: "2026-12-09" }), list);
    assert.deepEqual(out, { date: "2026-12-08", filer: "Dela Cruz, Juan", people: [
      { id: pid("e1253"), name: "Dela Cruz, Juan", present: true },
      { id: "", name: "Reyes, Ana", present: false },
    ] });
    assert.doesNotMatch(JSON.stringify(out), /e12/);
    assert.equal(lib.prevPmForPhone(null, list), null);
  });

  it("the crew call sends it; a failed read is no match, not an error", async () => {
    const ok = await run(handler(store({ reports: reports })), { action: "crew", site: "Tawason Yard 2" });
    assert.equal(ok.body.prevPm.date, "2026-12-08");
    const s = store({ reports: reports });
    s.pmReports = async () => { throw new Error("down"); };
    const down = await run(handler(s), { action: "crew", site: "Tawason Yard 2" });
    assert.equal(down.status, 200);
    assert.equal(down.body.prevPm, null);
    assert.match(fnSrc, /select=id,work_date,part,site,status,counted_at,submitted_at,filer_emp_id,filer_name,people&part=eq\.pm&status=neq\.Rejected/);
  });

  it("the phone notes who differs both ways, or that there is no afternoon report", () => {
    assert.match(src, /No afternoon report from " \+ esc\(shortDay\(addDay\(day, -1\)\)\) \+ " to match this morning with\. HR will see it\./);
    assert.match(src, /<b>Here that afternoon, not ticked now:<\/b>/);
    assert.match(src, /<b>Not in that afternoon's report:<\/b>/);
    assert.match(src, /No signal: this morning can't be matched with the last afternoon report now\./);
  });

  it("HR's screen flags the same, from the afternoon reports of the days before", () => {
    const am = amOf("sr_am9", "2026-12-09", [P("e1253", "Dela Cruz, Juan", true), P("e1255", "Santos, Pedro", false), P("e1260", "Reyes, Ana", true)]);
    const g = sr.groupReports([am])[0];
    const prev = sr.prevPmFor(g, reports);
    assert.equal(prev.id, "sr_pm8b");
    const flags = sr.flagsFor(g, { today: "2026-12-09", hour: 9, prevPm: prev });
    assert.deepEqual(flags.filter((f) => /^prev_|no_prev/.test(f.k)).map((f) => [f.k, f.text]), [
      ["prev_new", "Ticked this morning, not here in the afternoon report of Tue 8 Dec: Reyes, Ana"],
    ]);
    const g2 = sr.groupReports([amOf("sr_am9b", "2026-12-09", [P("e1253", "Dela Cruz, Juan", false)])])[0];
    assert.deepEqual(sr.flagsFor(g2, { today: "2026-12-09", prevPm: prev }).filter((f) => f.k === "prev_gone").map((f) => f.text),
      ["Here in the afternoon report of Tue 8 Dec, not ticked this morning: Dela Cruz, Juan"]);
    assert.equal(sr.flagsFor(g, { today: "2026-12-09", prevPm: null }).filter((f) => f.k === "no_prev_pm").length, 1);
    assert.equal(sr.flagsFor(g, { today: "2026-12-09" }).filter((f) => /prev/.test(f.k)).length, 0, "an older server sends no prev: no flag");
    const same = amOf("sr_am9c", "2026-12-09", [P("e1253", "Dela Cruz, Juan", true)]);
    assert.equal(sr.flagsFor(sr.groupReports([same])[0], { prevPm: prev }).filter((f) => f.k === "prev_same").length, 1);
    /* 14c: one day, or every waiting report; both ask for the afternoons before */
    assert.match(screen, /\{ action: "list", waiting: true, withPrev: true \} : \{ action: "list", from: want, to: want, withPrev: true \}/);
  });

  it("a report filed for yesterday is flagged filed late on HR's screen and the print", () => {
    const late = pmOf("sr_late", "2026-12-08", [P("e1253", "Dela Cruz, Juan", true)], { counted_at: "2026-12-09T00:40:00Z" });
    assert.equal(sr.filedLate(late), true);
    assert.equal(sr.filedLate(pmOf("sr_ok", "2026-12-08", [])), false);
    const f = sr.flagsFor(sr.groupReports([late])[0], { today: "2026-12-09" }).filter((x) => x.k === "filed_late");
    assert.deepEqual(f.map((x) => x.text), ["Afternoon: filed late, on Wed 9 Dec 8:40 AM"]);
    assert.match(screen, /filed late, " \+ esc\(shortDate\(madeOn\(r\)\)\) \+ "<\/i>"/);
  });
});

describe("2026-12-09g the afternoon checked with Daily Manpower", () => {
  const day = (rows) => (date) => ({ id: "d" + date.replace(/-/g, ""), rows: rows });

  it("each person: ok, not (no detail), missing; nothing when the day is not started", () => {
    const dm = lib.dmCheckOf({ id: "d20261209", rows: { e1253: { s: "Present" }, e1255: { s: "Sick Leave" }, e1260: { s: "" } } }, "2026-12-09");
    assert.equal(dm.started, true);
    assert.deepEqual(["e1253", "e1255", "e1260", "e9"].map(dm.of), ["ok", "not", "ok", "missing"]);
    assert.equal(lib.dmCheckOf({ id: "d20261209", rows: { a: { s: "Has not yet arrived" }, b: { s: "Present/Late" }, c: { s: "Half day" }, d: { s: "Absent" } } }, "2026-12-09").of("d"), "not");
    const earlier = lib.dmCheckOf({ id: "d20261208", rows: { e1253: { s: "Present" } } }, "2026-12-09");
    assert.equal(earlier.started, false, "latestDay gave an older day: today is not started");
    assert.equal(earlier.of("e1253"), "");
    assert.equal(lib.dmCheckOf(null, "2026-12-09").started, false);
  });

  it("the crew call sends dm per person and dmStarted; never the status words", async () => {
    const s = store({ day: day({ e1253: { s: "Present" }, e1255: { s: "Sick Leave" } }) });
    const out = await run(handler(s), { action: "crew", site: "Tawason Yard 2" });
    assert.equal(out.body.dmStarted, true);
    const by = {};
    out.body.people.forEach((p) => { by[p.name] = p.dm; });
    assert.equal(by["Dela Cruz, Juan"], "ok");
    assert.equal(by["Santos, Pedro"], "not");
    assert.equal(by["Reyes, Ana"], "missing");
    assert.doesNotMatch(JSON.stringify(out.body), /Sick|Leave/i);
  });

  it("the phone warns on the afternoon report", () => {
    assert.match(src, /<b>Not on Daily Manpower for " \+ esc\(shortDay\(day\)\) \+ ":<\/b> " \+ namesOf\(missing\) \+ "\. HR will add them\."/);
    assert.match(src, /<b>Not marked present on Daily Manpower:<\/b> " \+ namesOf\(notPresent\) \+ "\. HR will check\."/);
    assert.match(src, /Daily Manpower for " \+ esc\(shortDay\(day\)\) \+ " is not started yet\. HR checks it when they accept\./);
    assert.match(src, /Everyone ticked is marked present on Daily Manpower for/);
  });
});

describe("2026-12-09g HR edits who is here", () => {
  const emps = { e1253: { name: "Dela Cruz, Juan" }, e1255: { name: "Santos, Pedro" }, e1260: { name: "Reyes, Ana" }, e1270: { name: "Old Worker", deleted: true } };
  const row = () => pmOf("sr_" + "a".repeat(32), "2026-12-09", [P("e1253", "Dela Cruz, Juan", true), P("e1255", "Santos, Pedro", false)]);

  it("tick, untick, add and remove; the phone's list stays in edits[0].before", () => {
    const r = row();
    const first = lib.editPeople(r, { people: [{ empId: "e1253", present: true }, { empId: "e1255", present: true }, { empId: "e1260", present: true }] }, { employees: emps }, { email: "hr@example.com" }, NOW);
    assert.equal(first.status, 200, JSON.stringify(first));
    assert.deepEqual(first.patch.people, [P("e1253", "Dela Cruz, Juan", true), P("e1255", "Santos, Pedro", true), P("e1260", "Reyes, Ana", true)]);
    assert.equal(first.patch.present_count, 3);
    assert.equal(first.patch.absent_count, 0);
    assert.equal(first.patch.edits.length, 1);
    assert.deepEqual(first.patch.edits[0].before, r.people);
    assert.equal(first.patch.edits[0].by, "hr@example.com");
    Object.assign(r, first.patch);
    const second = lib.editPeople(r, { people: [{ empId: "e1253", present: true }] }, { employees: emps }, { email: "hr2@example.com" }, NOW);
    assert.equal(second.patch.edits.length, 2);
    assert.deepEqual(second.patch.edits[0].before, row().people, "the first before is still the phone's");
    let x = row();
    for (let i = 0; i < 14; i++) {
      const out = lib.editPeople(x, { people: [{ empId: "e1253", present: i % 2 === 0 }] }, { employees: emps }, {}, NOW);
      Object.assign(x, out.patch);
    }
    assert.equal(x.edits.length, 10, "the last 10 kept");
    assert.deepEqual(x.edits[0].before, row().people, "always with the first");
  });

  it("refuses what it should", () => {
    const why = (r, people) => { const o = lib.editPeople(r, { people }, { employees: emps }, {}, NOW); return o.status === 200 ? "ok" : o.error.code; };
    assert.equal(why(Object.assign(row(), { status: "Accepted" }), [{ empId: "e1253", present: true }]), "not_waiting");
    assert.equal(why(row(), [{ empId: "nobody", present: true }]), "bad_person");
    assert.equal(why(row(), [{ empId: "e1270", present: true }]), "bad_person", "deleted from the 201");
    const left = lib.editPeople(Object.assign(row(), { people: [P("e1253", "Dela Cruz, Juan", true), P("e1270", "Worker, Old", true)] }), { people: [{ empId: "e1253", present: true }, { empId: "e1270", present: false }] }, { employees: emps }, {}, NOW);
    assert.equal(left.status, 200, "a name already on the report stays after it leaves the 201");
    assert.deepEqual(left.patch.people[1], P("e1270", "Worker, Old", false));
    assert.equal(why(row(), []), "no_people");
    assert.equal(why(row(), [{ empId: "e1253", present: true }, { empId: "e1255", present: false }]), "no_change");
    const withOt = Object.assign(row(), { ot: { kind: "plan", start: "18:00", rows: [{ empId: "e1253", name: "Dela Cruz, Juan", until: "21:00", hours: 3 }] } });
    const ot = lib.editPeople(withOt, { people: [{ empId: "e1253", present: false }] }, { employees: emps }, {}, NOW);
    assert.match(ot.error.error, /Dela Cruz, Juan is on tonight's overtime on this report/);
    assert.equal(lib.editPeople(null, {}, {}, {}, NOW).status, 404);
  });

  it("the edit action: HR session only, waiting reports only, names from the 201", async () => {
    const s = store({ reports: [row()] });
    const id = "sr_" + "a".repeat(32);
    const anon = await run(handler(s, { session: () => null }), { action: "edit", id, people: [{ empId: "e1260", present: true }] });
    assert.equal(anon.status, 401);
    const ok = await run(handler(s), { action: "edit", id, people: [{ empId: "e1253", present: true }, { empId: "e1260", present: true }] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(ok.body.row.people, [P("e1253", "Dela Cruz, Juan", true), P("e1260", "Reyes, Ana", true)], "Last, First as the phone writes it");
    assert.equal(s.patched.length, 1);
    s.reports[0].status = "Accepted";
    const late = await run(handler(s), { action: "edit", id, people: [{ empId: "e1253", present: true }] });
    assert.equal(late.status, 400);
    assert.equal(late.body.code, "not_waiting");
    const bad = await run(handler(s), { action: "edit", id: "x", people: [] });
    assert.equal(bad.status, 400);
    const gone = await run(handler(store({ tombstones: { e1260: true }, reports: [row()] })), { action: "edit", id, people: [{ empId: "e1260", present: true }] });
    assert.equal(gone.body.code, "bad_person");
  });

  it("raced by an Accept: 409, refresh", async () => {
    const s = store({ reports: [row()] });
    s.patchReport = async () => [];
    const out = await run(handler(s), { action: "edit", id: "sr_" + "a".repeat(32), people: [{ empId: "e1260", present: true }] });
    assert.equal(out.status, 409);
  });

  it("before migration 20261209000002 the edit says so; reading falls back without edits", () => {
    assert.match(sql, /add column if not exists edits jsonb not null default '\[\]'::jsonb;/);
    assert.match(sql, /notify pgrst, 'reload schema';/);
    assert.ok(lib.LIST_COLUMNS.includes("edits"));
    assert.ok(!lib.NO_EDITS_LIST_COLUMNS.includes("edits"));
    assert.ok(lib.NO_EDITS_LIST_COLUMNS.includes("files"));
    assert.equal(lib.missingColumnName({ details: { message: "column hr_site_reports.edits does not exist" } }), "edits");
    assert.equal(lib.missingColumnName(new Error("Could not find the 'edits' column of 'hr_site_reports' in the schema cache")), "edits");
    assert.match(fnSrc, /Editing site reports needs the database update first \(migration 20261209000002\)\. Ask Jeffrey\./);
  });

  it("HR's screen shows what HR changed and what the phone sent", () => {
    const r = Object.assign(row(), {
      people: [P("e1253", "Dela Cruz, Juan", false), P("e1260", "Reyes, Ana", true)],
      edits: [{ at: "2026-12-09T09:00:00Z", by: "hr@example.com", before: row().people, after: [] }],
    });
    assert.deepEqual(sr.diffPeople(row().people, r.people), { added: ["Reyes, Ana"], removed: ["Santos, Pedro"], ticked: [], unticked: ["Dela Cruz, Juan"] });
    const h = sr.editsHtml(r);
    assert.match(h, /Edited by hr@example\.com, Wed 9 Dec 5:00 PM\. HR added Reyes, Ana; removed Santos, Pedro; unticked Dela Cruz, Juan\. The phone sent 1 here of 2\./);
    assert.equal(sr.editsHtml(row()), "");
    assert.match(screen, /data-sr-edit="' \+ esc\(g\.key\) \+ '">Edit afternoon<\/button>/);
    assert.match(screen, /data-sr-edit="' \+ esc\(g\.key\) \+ '">Edit morning<\/button>/);
    assert.match(screen, /opt\("here", "here"\) \+ opt\("away", "not here"\) \+ opt\("off", "not on the report"\)/);
    assert.match(screen, /<select data-sr-ed-add><option value="">Add a name…<\/option>/);
    assert.match(screen, /api\(\{ action: "edit", id: job\.id, people: job\.people \}\)/);
  });
});

describe("2026-12-09g Accept: what HR still does by hand", () => {
  it("not on the day, morning only, afternoon only, and what was kept", () => {
    const g = sr.groupReports([
      amOf("sr_am", "2026-12-09", [P("e1253", "Dela Cruz, Juan", true), P("e1255", "Santos, Pedro", true), P("e1260", "Reyes, Ana", false), P("e9", "New, Guy", true)]),
      pmOf("sr_pm", "2026-12-09", [P("e1253", "Dela Cruz, Juan", true), P("e1255", "Santos, Pedro", false), P("e1260", "Reyes, Ana", true), P("e9", "New, Guy", true)]),
    ])[0];
    const dm = { e1253: { onDay: true, s: "Sick Leave", site: "Tawason Yard 2" }, e1255: { onDay: true, s: "", site: "" }, e1260: { onDay: true, s: "", site: "Menaling" } };
    g.plan = sr.planAccept(g, (id) => dm[id] || { onDay: false }, {});
    const todo = sr.acceptTodo(g);
    assert.deepEqual(todo.map((t) => [t.k, t.names]), [
      ["add", ["New, Guy"]],
      ["am_only", ["Santos, Pedro"]],
      ["pm_only", ["Reyes, Ana"]],
      ["kept", ["Dela Cruz, Juan (yours: Sick Leave; report: Present)"]],
      ["kept_site", ["Reyes, Ana (yours: Menaling)"]],
    ]);
    assert.match(todo[0].text, /^Add to Daily Manpower Wed 9 Dec/);
  });

  it("the morning accepted first, then the afternoon: an Absent the morning Accept wrote becomes Present; HR's own Absent is kept", () => {
    const amDone = amOf("sr_am", "2026-12-09", [P("e1253", "Dela Cruz, Juan", true), P("e1255", "Santos, Pedro", false), P("e1260", "Reyes, Ana", false)],
      { status: "Accepted", applied: { set: { e1253: { s: "Present" }, e1255: { s: "Absent" } } } });
    const pm = pmOf("sr_pm", "2026-12-09", [P("e1253", "Dela Cruz, Juan", true), P("e1255", "Santos, Pedro", true), P("e1260", "Reyes, Ana", true)]);
    const g = sr.groupReports([amDone, pm])[0];
    assert.equal(g.status, "New");
    const dm = { e1253: { onDay: true, s: "Present", site: "Tawason Yard 2" }, e1255: { onDay: true, s: "Absent", site: "Tawason Yard 2" }, e1260: { onDay: true, s: "Absent", site: "Tawason Yard 2" } };
    const plan = sr.planAccept(g, (id) => dm[id], {});
    assert.deepEqual(plan.set.e1255, { s: "Present" }, "the morning Accept's Absent: now Present");
    assert.equal(plan.set.e1260, undefined, "Reyes was Absent before any site report: HR picks");
    assert.deepEqual(plan.conflicts.map((c) => [c.name, c.have, c.report]), [["Reyes, Ana", "Absent", "Present"]]);
    g.plan = plan;
    assert.deepEqual(sr.acceptTodo(g).filter((x) => x.k === "pm_only")[0].names, ["Reyes, Ana", "Santos, Pedro"], "both told to HR as afternoon only");
  });

  it("Accept keeps the list with the report, and shows it at the top until closed", () => {
    assert.match(screen, /notOnDayNames: g\.plan\.notOnDay\.slice\(\), todo: todo,/);
    assert.match(screen, /f\.sr\.summary = \{ site: g\.site, date: g\.date, items: todo, notes: otDone\.notes\.slice\(\), changes: n \};/);
    /* 14c: the waiting list spans days, so the summary shows there whatever its day */
    assert.match(screen, /if \(sr\.summary && \(!oneDay \|\| sr\.summary\.date === date\)\) h \+= summaryHtml\(sr\.summary\);/);
    assert.match(screen, /<b>What to do on Daily Manpower by hand<\/b>/);
    assert.match(screen, /<b>Left for HR on Daily Manpower<\/b>/);
    assert.match(screen, /Nothing to add by hand: Daily Manpower matches the report\./);
  });
});

describe("2026-12-09g overtime from 6 PM", () => {
  it("the phone offers 6 PM; the plan, the morning confirm, both OT forms and the sync keep it", () => {
    assert.match(src, /startOptions|data-ot-start/);
    const byPid = { [pid("e1253")]: { empId: "e1253", name: "Dela Cruz, Juan" } };
    const plan = lib.otPlanOf({ start: "18:00", task: "pour", reason: "truck late", people: [{ id: pid("e1253"), until: "21:30" }] }, { byPid: byPid }, [{ empId: "e1253", present: true }]);
    assert.equal(plan.ot.start, "18:00");
    assert.equal(plan.ot.rows[0].hours, 3.5);

    const pm = pmOf("sr_pm18", "2026-12-08", [P("e1253", "Dela Cruz, Juan", true)], { ot: plan.ot });
    const doc = sr.planDoc({ employees: { e1253: { empNo: "1253" } } }, { site: "Tawason Yard 2" }, pm, "HR", "2026-12-08T09:00:00Z");
    assert.equal(doc.rows[0].timeFrom, "18:00");
    assert.equal(doc.rows[0].timeTo, "21:30");
    assert.equal(doc.rows[0].expectedHours, 3.5);

    const night = lib.lastNightOf({ date: "2026-12-09", site: "Tawason Yard 2", reports: [pm], plans: [], confirmed: [] });
    assert.equal(night.start, "18:00");
    const conf = lib.otConfirmOf({ description: "Poured the slab", people: [{ id: pid("e1253"), did: true, until: "22:00" }] }, { byPid: byPid }, "2026-12-09", night);
    assert.equal(conf.status, undefined, JSON.stringify(conf));
    const row = conf.ot.rows[0];
    assert.equal(row.start, "18:00");
    assert.equal(row.hours, 4, "18:00 to 22:00, not 17:00 to 22:00");

    const am = amOf("sr_am18", "2026-12-09", [P("e1253", "Dela Cruz, Juan", true)], { ot: conf.ot });
    const rep = sr.reportDoc({ employees: {} }, { site: "Tawason Yard 2" }, am, Object.assign({ id: "otp_sr_pm18" }, doc), "HR", "2026-12-09T01:00:00Z");
    assert.equal(rep.rows[0].timeFrom, "18:00");
    assert.equal(rep.rows[0].timeTo, "22:00");
    assert.equal(rep.rows[0].hours, 4);
    const rowsOnDay = { e1253: { site: "Tawason Yard 2", empNo: "1253" } };
    const paid = otSync.syncedHoursFor([rep], "2026-12-08", "e1253", rowsOnDay.e1253, rowsOnDay, {});
    assert.equal(typeof paid === "object" ? paid.hours : paid, 4, "the OT sync pays 4 hours");
  });

  /* Jeffrey, 9 Dec 2026: "so for afternoon or morning they can choose OT
     time ? like 6 - 9 pm ? 6 pm start because most of the time 5-6 is break" */
  it("6 PM is the usual start: the afternoon picker opens on it; the server's fallback is 6 PM", () => {
    assert.equal(lib.OT_START, "18:00");
    const lsrc = fs.readFileSync(path.join(ROOT, "netlify/lib/site-report.js"), "utf8");
    assert.equal((lsrc.match(/"18:00"/g) || []).length, 1, "one OT_START constant");
    assert.doesNotMatch(lsrc, /"17:00"/);
    assert.match(lsrc, /const start = otTime\(r\.start\) \|\| OT_START;/);
    assert.match(lsrc, /const start = \(plan && plan\.start\) \|\| OT_START;/);
    assert.doesNotMatch(src, /"17:00"/);
    assert.match(src, /var otPm = \{ on: false, start: "18:00",/);
    assert.match(src, /for \(var m = 0; m < 24 \* 60; m \+= 30\)/, "any half hour, all day");
    assert.match(src, /var pick = chosen \|\| "18:00";/, "nothing chosen stays on 6 PM");
    assert.doesNotMatch(src, /m = 15 \* 60/);
    const byPid = { [pid("e1253")]: { empId: "e1253", name: "Dela Cruz, Juan" } };
    const noStart = lib.otPlanOf({ task: "pour", reason: "truck late", people: [{ id: pid("e1253"), until: "21:00" }] }, { byPid: byPid }, [{ empId: "e1253", present: true }]);
    assert.equal(noStart.ot.start, "18:00");
    assert.equal(noStart.ot.rows[0].hours, 3, "6 to 9 PM");
  });

  it("the morning: someone not on the plan picks when they started (6 PM unless they say)", () => {
    const byPid = { [pid("e1253")]: { empId: "e1253", name: "Dela Cruz, Juan" }, [pid("e1255")]: { empId: "e1255", name: "Santos, Pedro" } };
    const conf = (people, night) => lib.otConfirmOf({ description: "Formworks", people: people }, { byPid: byPid }, "2026-12-09", night || null);
    const none = conf([{ id: pid("e1253"), did: true, until: "21:00", notInPlanReason: "Truck came late" }]);
    assert.equal(none.status, undefined, JSON.stringify(none));
    assert.equal(none.ot.rows[0].start, "18:00");
    assert.equal(none.ot.rows[0].hours, 3);
    const early = conf([{ id: pid("e1253"), did: true, start: "17:30", until: "21:00", notInPlanReason: "Truck came late" }]);
    assert.equal(early.ot.rows[0].start, "17:30");
    assert.equal(early.ot.rows[0].hours, 3.5);
    const night = { otDate: "2026-12-08", start: "19:00", planIds: ["otp_x"], rows: [{ empId: "e1253", name: "Dela Cruz, Juan", until: "22:00", hours: 3 }] };
    const mixed = conf([{ id: pid("e1253"), did: true, until: "22:00" }, { id: pid("e1255"), did: true, start: "18:00", until: "22:00", notInPlanReason: "Helped pour" }], night);
    assert.deepEqual(mixed.ot.rows.map((x) => [x.name, x.start, x.hours]), [["Dela Cruz, Juan", "19:00", 3], ["Santos, Pedro", "18:00", 4]],
      "on the plan: the plan's start; not on it: their own");
    const bad = conf([{ id: pid("e1253"), did: true, start: "6pm", until: "21:00", notInPlanReason: "x" }]);
    assert.equal(bad.ot.rows[0].start, "18:00", "an unreadable start falls back to 6 PM");
    const rep = sr.reportDoc({ employees: {} }, { site: "Tawason Yard 2" }, amOf("sr_amx", "2026-12-09", [], { ot: early.ot }), null, "HR", "2026-12-09T01:00:00Z");
    assert.equal(rep.rows[0].timeFrom, "17:30", "the Morning OT Report carries their start");
    assert.equal(rep.rows[0].hours, 3.5);
  });

  it("the phone: a From picker for someone not on the plan, sent with the report", () => {
    assert.match(src, /<label>From<span class="ceb">Gikan<\/span><select data-ot-xstart="' \+ i \+ '">' \+ startOptions\(from\)/);
    assert.match(src, /untilOptions\(from, 14, x\.until\)/);
    assert.match(src, /people\.push\(\{ id: x\.id, did: true, start: x\.start \|\| "", until: x\.until,/);
    assert.match(src, /otAm\.extra\.push\(\{ id: p\.id, name: p\.name, start: "", until: "", why: "" \}\)/);
    assert.match(src, /if \(d0 < 30 \|\| d0 > 14 \* 60\) xs\.until = "";/, "a new start clears an until that no longer fits");
  });
});
