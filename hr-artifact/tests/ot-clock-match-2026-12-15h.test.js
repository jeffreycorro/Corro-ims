"use strict";

/* Jeffrey, 15 Dec 2026: "lets add a Time in Time out for overtime ... so that
   we can also audit to match the reports"; "for reports for now that are not
   matching , let Catherine Largo add in the report . also put her name in HR
   list". */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const lib = require("../netlify/lib/time-clock");
const fn = require("../netlify/functions/time-clock");
const op = require("../netlify/lib/hr-operator");
const tc = require("../public/hr-timeclock");
const sync = require("../public/hr-ot-sync");
const match = require("../public/hr-ot-match");
const run = require("../netlify/lib/ot-sync-run");
const { createHandler } = require("../netlify/functions/ot-sync");
const { json } = require("../netlify/lib/session");

const page = fs.readFileSync(path.join(ROOT, "public/clock.html"), "utf8");
const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
const JPEG = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20000, 7)]).toString("base64");
const SECRET = "test-secret";
const EMP = { id: "e1", name: "Dela Cruz, Juan", empNo: "1", status: "Project-based", project: "Site A" };
const PID = lib.publicId(SECRET, "e1");
/* "2026-12-12 18:05" in Manila */
const ph = (s) => new Date(s.replace(" ", "T") + ":00+08:00");

function clockStore(opts) {
  const o = opts || {}, punches = [];
  return {
    punches,
    async employees() { return [EMP]; },
    async tombstones() { return {}; },
    async projects() { return []; },
    async putPhoto() { return true; },
    async signPhotos() { throw new Error("photos asked for"); },
    async getPunch(id) { return punches.find((r) => r.id === id) || null; },
    async insertPunch(row) { if (o.fail) throw o.fail; punches.push(Object.assign({}, row)); return row; },
    async lastOtIns(id) { return punches.filter((r) => r.emp_id === id && r.kind === "ot_in" && r.status !== "Rejected"); },
    async listPunches(from, to) { return punches.filter((r) => r.work_date >= from && r.work_date <= to); },
    async patchPunches() { return []; },
  };
}
let seq = 0;
async function tap(store, kind, when) {
  const h = fn.makeHandler({ store, now: () => ph(when), session: () => null, secret: SECRET });
  const res = await h({ httpMethod: "POST", headers: {}, body: JSON.stringify({ action: "punch", clientId: "client-id-0000000" + (++seq), empId: PID, kind, photo: JPEG, lat: 10.3, lng: 123.9, accuracy: 10, takenAt: ph(when).toISOString() }) });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

describe("2026-12-15h the HR list", () => {
  it("has Catherine Largo although her 201 says Safety, and nobody else from Safety", () => {
    const her = { id: "e1282", name: "Largo, Catherine A.", dept: "Safety", position: "SAFETY OFFICER", status: "Regular" };
    assert.equal(op.isHrAdminEmployee(her), true);
    assert.equal(op.isHrAdminEmployee(Object.assign({}, her, { id: "e9999" })), false);
    assert.equal(op.isHrAdminEmployee(Object.assign({}, her, { status: "Resigned" })), false, "off the list when she leaves");
    assert.equal(op.isHrAdminEmployee(Object.assign({}, her, { deleted: true })), false);
  });
});

describe("2026-12-15h OT in / OT out on the phone", () => {
  it("files an OT out after midnight to the night its OT in began", async () => {
    const s = clockStore();
    assert.equal((await tap(s, "ot_in", "2026-12-12 18:05")).body.date, "2026-12-12");
    const out = await tap(s, "ot_out", "2026-12-13 03:08");
    assert.equal(out.status, 200);
    assert.equal(out.body.date, "2026-12-12");
    assert.equal(out.body.clock, "3:08 AM");
    assert.equal(s.punches[1].work_date, "2026-12-12");
  });

  it("chooses the night by the time of day when there is no OT in to close", () => {
    assert.equal(lib.otWorkDate("ot_out", ph("2026-12-13 02:00"), []), "2026-12-12");
    assert.equal(lib.otWorkDate("ot_out", ph("2026-12-13 08:00"), []), "2026-12-13");
    assert.equal(lib.otWorkDate("ot_in", ph("2026-12-13 01:00"), []), "2026-12-12");
    assert.equal(lib.otWorkDate("ot_in", ph("2026-12-13 04:00"), []), "2026-12-13", "an early start is today's");
    const old = [{ work_date: "2026-12-10", counted_at: ph("2026-12-10 18:00").toISOString() }];
    assert.equal(lib.otWorkDate("ot_out", ph("2026-12-12 21:00"), old), "2026-12-12", "an OT in two days old is not the one being closed");
  });

  it("leaves an ordinary time in and time out on their own date", async () => {
    const s = clockStore();
    await tap(s, "ot_in", "2026-12-12 18:05");
    assert.equal((await tap(s, "out", "2026-12-13 03:08")).body.date, "2026-12-13");
    assert.equal((await tap(s, "in", "2026-12-13 08:00")).body.date, "2026-12-13");
    assert.equal((await tap(s, "lunch", "2026-12-13 12:00")).status, 400);
  });

  it("says OT is not open yet when the table has not been widened; time in is unaffected by that answer", async () => {
    const err = Object.assign(new Error("new row violates check constraint \"hr_time_punches_kind\""), { statusCode: 400, details: { code: "23514", message: "hr_time_punches_kind" } });
    const ot = await tap(clockStore({ fail: err }), "ot_in", "2026-12-12 18:05");
    assert.equal(ot.status, 503);
    assert.equal(ot.body.code, "ot_not_ready");
    assert.equal((await tap(clockStore({ fail: err }), "in", "2026-12-12 08:00")).body.code, "server_error");
  });

  it("lists without photos when asked", async () => {
    const s = clockStore();
    await tap(s, "ot_in", "2026-12-12 18:05");
    const h = fn.makeHandler({ store: s, now: () => ph("2026-12-13 09:00"), session: () => ({ email: "x@y.z" }), secret: SECRET });
    const res = await h({ httpMethod: "POST", headers: {}, body: JSON.stringify({ action: "list", from: "2026-12-12", to: "2026-12-12", photos: false }) });
    assert.deepEqual(JSON.parse(res.body).photos, {});
    assert.equal(JSON.parse(res.body).rows.length, 1);
  });

  it("the migration widens the kinds and changes no row", () => {
    const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261215000003_hr_time_punches_ot.sql"), "utf8").replace(/--.*$/gm, "");
    assert.match(sql, /check \(kind in \('in', 'out', 'ot_in', 'ot_out'\)\)/);
    assert.doesNotMatch(sql, /\b(update|delete|insert|drop table)\b/i);
  });

  it("the page has the two buttons and asks before the usual mix-ups", () => {
    assert.match(page, /data-kind="ot_in" disabled>OT in</);
    assert.match(page, /data-kind="ot_out" disabled>OT out</);
    const src = page.split("<script>")[1].split("</script>")[0];
    const body = src.slice(src.indexOf("function askFor("), src.indexOf("/* This person's last overtime tap"));
    const ask = new vm.Script("(" + body.trim() + ")").runInNewContext();
    assert.equal(ask("in", 18, false).other, "ot_in", "Time in again at 6 PM");
    assert.equal(ask("out", 22, true).other, "ot_out", "Time out after an OT in");
    assert.equal(ask("ot_in", 7, false).other, "in", "OT in at 7 AM");
    assert.equal(ask("in", 8, false), null);
    assert.equal(ask("out", 17, false), null);
    assert.equal(ask("ot_in", 18, false), null);
    assert.equal(ask("ot_out", 22, true), null);
  });
});

function p(kind, when, extra) {
  const at = ph(when).toISOString();
  return Object.assign({ id: kind + when, emp_id: "e1", emp_name: "Dela Cruz, Juan", kind, punched_at: at, counted_at: at, work_date: when.slice(0, 10), status: "New", lat: 10.3, lng: 123.9, accuracy_m: 10, photo_path: "x" }, extra || {});
}

describe("2026-12-15h HR's phone time clock screen", () => {
  it("never takes an OT tap as the day's time in or time out", () => {
    const g = tc.groupPunches([p("in", "2026-12-12 07:55"), p("out", "2026-12-12 17:03"), p("ot_in", "2026-12-12 18:01"), p("ot_out", "2026-12-12 22:02")])[0];
    const plan = tc.planAccept(g, { in: "", out: "" });
    assert.deepEqual(plan.set, { in: "7:55 AM", out: "5:03 PM" });
    assert.deepEqual(plan.ot, { in: "6:01 PM", out: "10:02 PM" });
    assert.ok(!g.otOnly);
  });

  it("accepting only OT taps writes nothing, even where HR has since changed the day's time", () => {
    const done = { status: "Accepted" };
    const g = tc.groupPunches([p("in", "2026-12-12 07:55", done), p("out", "2026-12-12 17:03", done), p("ot_in", "2026-12-12 18:01")])[0];
    assert.equal(g.status, "New");
    assert.equal(g.otOnly, true);
    const plan = tc.planAccept(g, { in: "", out: "5:30 PM" }, { out: "phone" });
    assert.deepEqual(plan.set, {});
    assert.deepEqual(plan.conflicts, []);
  });

  it("flags an OT out with no OT in, and a night with no OT out", () => {
    const keys = (rows) => tc.flagsFor(tc.groupPunches(rows)[0], { today: "2026-12-14", dm: {} }).map((f) => f.k);
    assert.ok(keys([p("ot_out", "2026-12-12 22:00")]).includes("ot_out_without_in"));
    assert.ok(keys([p("ot_in", "2026-12-12 18:00")]).includes("no_ot_out"));
    assert.ok(!keys([p("ot_out", "2026-12-12 22:00")]).includes("out_without_in"));
  });
});

const rep = (rows, extra) => Object.assign({ id: "r1", otDate: "2026-12-12", site: "Site A", deptHead: "Head", noPlan: true, rows, deptSign: { signed: true }, hrSign: { signed: true } }, extra || {});
const line = (from, to, hours, extra) => Object.assign({ empId: "e1", name: "Dela Cruz, Juan", timeFrom: from, timeTo: to, hours: String(hours), noOt: false }, extra || {});
const one = (reports, punches) => match.build({ from: "2026-12-12", to: "2026-12-12", reports, punches })[0];

describe("2026-12-15h matching the OT report with the phone", () => {
  it("agrees inside the slack, past midnight too", () => {
    assert.equal(one([rep([line("18:00", "22:00", 4)])], [p("ot_in", "2026-12-12 18:07"), p("ot_out", "2026-12-12 22:03")]).status, "match");
    const night = one([rep([line("18:00", "03:00", 9)])], [p("ot_in", "2026-12-12 18:00"), p("ot_out", "2026-12-13 03:08", { work_date: "2026-12-12" })]);
    assert.equal(night.status, "match");
  });

  it("shows which way it is off", () => {
    const early = one([rep([line("18:00", "22:00", 4)])], [p("ot_in", "2026-12-12 18:40"), p("ot_out", "2026-12-12 20:30")]);
    assert.equal(early.status, "differs");
    assert.deepEqual(early.notes, ["Phone in 6:40 PM, report starts 6:00 PM", "Phone out 8:30 PM, report ends 10:00 PM (1 h 30 min more than the phone)"]);
    const longer = one([rep([line("18:00", "20:00", 2)])], [p("ot_in", "2026-12-12 18:00"), p("ot_out", "2026-12-12 22:00")]);
    assert.match(longer.notes[0], /2 h less than the phone/);
    assert.equal(one([rep([line("18:00", "22:00", 4)])], [p("ot_in", "2026-12-12 18:00")]).notes[0], "No OT out on the phone");
  });

  it("finds a person on the phone but on no report, and one on a report with no tap", () => {
    assert.equal(one([], [p("ot_in", "2026-12-12 18:00"), p("ot_out", "2026-12-12 21:00")]).status, "not_on_report");
    assert.equal(one([rep([line("18:00", "22:00", 4)])], []).status, "no_phone");
    const left = one([rep([line("18:00", "20:00", 2)])], [p("in", "2026-12-12 08:00"), p("out", "2026-12-12 17:04")]);
    assert.equal(left.status, "no_phone");
    assert.match(left.notes[0], /Timed out at 5:04 PM, before the overtime/);
    const inOnly = one([rep([line("18:00", "20:00", 2)])], [p("in", "2026-12-12 08:00")]);
    assert.equal(inOnly.status, "no_phone", "a forgotten Time out does not contradict the report");
    assert.match(inOnly.notes[0], /Only a Time in/);
  });

  it("reads the taps crews made before OT in existed", () => {
    const day = [p("in", "2026-12-12 08:30"), p("out", "2026-12-12 17:14"), p("in", "2026-12-12 18:07"), p("out", "2026-12-12 22:03")];
    assert.equal(one([rep([line("18:00", "22:00", 4)])], day).status, "match");
    assert.equal(one([], day).status, "not_on_report");
    assert.equal(one([rep([line("17:00", "20:00", 3)])], [p("in", "2026-12-12 08:30"), p("out", "2026-12-12 20:09")]).status, "match", "one late Time out");
    assert.equal(one([rep([line("18:00", "03:00", 9)])], [p("in", "2026-12-12 10:13"), p("out", "2026-12-13 03:08")]).status, "match", "Time out filed to the next day");
    assert.equal(one([rep([line("08:00", "17:00", 8)])], [p("in", "2026-12-12 07:58"), p("out", "2026-12-12 17:02")]).status, "match", "a rest day worked");
    assert.equal(match.build({ from: "2026-12-12", to: "2026-12-12", reports: [], punches: [p("in", "2026-12-12 08:00"), p("out", "2026-12-12 18:20")] }).length, 0, "a late time out alone is not overtime");
    assert.equal(one([], [p("in", "2026-12-12 07:43"), p("in", "2026-12-12 18:14")]).status, "not_on_report", "Time in again at 6:14 PM, Time out forgotten");
    assert.equal(one([], [p("in", "2026-12-12 07:40"), p("in", "2026-12-12 17:03"), p("out", "2026-12-12 17:04")]), undefined, "Time in tapped for Time out, then corrected");
  });

  it("catches a report whose times and hours disagree (8 PM typed for 8 AM)", () => {
    const e = one([rep([line("20:00", "17:00", 8)])], []);
    assert.equal(e.status, "differs");
    assert.match(e.notes[0], /8:00 PM to 5:00 PM is 21 h, it says 8 h/);
  });

  it("ignores a rejected tap and a No OT row", () => {
    assert.equal(one([rep([line("18:00", "22:00", 4)])], [p("ot_in", "2026-12-12 18:00", { status: "Rejected" })]).status, "no_phone");
    assert.equal(one([rep([line("", "", "", { noOt: true })])], []).status, "no_ot");
    assert.equal(one([rep([line("", "", "", { noOt: true })])], [p("ot_in", "2026-12-12 18:00"), p("ot_out", "2026-12-12 21:00")]).status, "differs");
  });

  it("starts the Add box on the half hour, never past what the phone shows", () => {
    assert.deepEqual(match.suggest({ in: 18 * 60 + 7, out: 22 * 60 + 18 }), { from: "18:00", to: "22:00", hours: 4 });
    assert.deepEqual(match.suggest({ in: 18 * 60, out: 27 * 60 + 8 }), { from: "18:00", to: "03:00", hours: 9 });
    assert.deepEqual(match.suggest(null), { from: "", to: "", hours: "" });
  });
});

/* ---- Add to report, on the server ---- */
function memIo(docs) {
  const db = Object.assign({
    "employees/e1": EMP,
    "employees/e2": { id: "e2", name: "Santos, Pedro", empNo: "2", rateType: "Monthly" },
    "otreps/r1": rep([line("18:00", "22:00", 4, { empId: "e7", name: "Other, One" })]),
    "daily/d20261212": { date: "2026-12-12", rows: { e1: { s: "Present", in: "8:00 AM", out: "5:00 PM", site: "Site A" }, e7: { s: "Present", site: "Site A", ot: 4, otSynced: 4 } } },
  }, docs || {});
  const copy = (v) => JSON.parse(JSON.stringify(v));
  return {
    db,
    async getDoc(c, id) { const d = db[c + "/" + id]; return d ? { id, data: copy(d) } : null; },
    async setDoc(c, id, data) { db[c + "/" + id] = copy(data); return { id, data }; },
    async listCollection(c) { return Object.keys(db).filter((k) => k.startsWith(c + "/")).map((k) => ({ id: k.slice(c.length + 1), data: copy(db[k]) })); },
    async rest() { throw new Error("use the list"); },
  };
}
const add = (io, extra) => run.runReportAdd(Object.assign({ io, reportId: "r1", empId: "e1", timeFrom: "18:00", timeTo: "21:00", hours: "3", description: "Formworks", reason: "Left out", by: "Catherine A. Largo <hr@x>", at: "2026-12-15 13:00" }, extra || {}));

describe("2026-12-15h adding a person to an OT report", () => {
  it("adds one row, keeps the signatures and everyone else, names who did it, and updates Daily Manpower", async () => {
    const io = memIo();
    const before = JSON.parse(JSON.stringify(io.db["otreps/r1"]));
    const out = await add(io, { phone: { in: "6:01 PM", out: "9:04 PM" } });
    assert.equal(out.error, undefined);
    const after = io.db["otreps/r1"];
    assert.deepEqual(after.rows[0], before.rows[0]);
    assert.deepEqual(after.deptSign, before.deptSign);
    assert.equal(after.rows[1].hours, 3);
    assert.equal(after.rows[1].added.by, "Catherine A. Largo <hr@x>");
    assert.equal(after.rows[1].notInPlanReason, "Left out");
    assert.match(after.amendments[0].what, /Added Dela Cruz, Juan: 18:00 to 21:00, 3 h\. Reason: Left out/);
    assert.equal(io.db["daily/d20261212"].rows.e1.ot, 3);
    assert.equal(io.db["daily/d20261212"].rows.e1.out, "5:00 PM");
    assert.equal(io.db["daily/d20261212"].rows.e7.ot, 4);
    assert.ok(Object.keys(io.db).some((k) => k.startsWith("otbak/r1-")), "the old report is backed up");
    assert.equal(out.counts, true);
  });

  it("an unsigned report takes the person but pays nothing yet", async () => {
    const io = memIo({ "otreps/r1": rep([], { deptSign: { signed: false } }) });
    const out = await add(io);
    assert.equal(out.counts, false);
    assert.ok(!(io.db["daily/d20261212"].rows.e1.ot > 0));
  });

  it("refuses without a reason, work, a fair number of hours, or a second report the same night", async () => {
    assert.match((await add(memIo(), { reason: " " })).error, /reason is required/);
    assert.match((await add(memIo(), { description: "" })).error, /what work/);
    assert.match((await add(memIo(), { hours: "5" })).error, /more than the start and end/);
    assert.match((await add(memIo(), { timeTo: "18:00" })).error, /after the OT start|No hours|end must/);
    assert.match((await add(memIo(), { empId: "e7" })).error, /not on the employee list/);
    const two = memIo({ "otreps/r2": rep([line("18:00", "20:00", 2)], { id: "r2", site: "Site B" }) });
    const dup = await add(two);
    assert.equal(dup.status, 409);
    assert.match(dup.error, /already on the OT report of Site B/);
    const io = memIo();
    await add(io);
    assert.match((await add(io)).error, /already on this report/);
  });

  it("stops at the person's own closed payroll, not at another group's", async () => {
    const semi = { kind: "semi", from: "2026-11-28", to: "2026-12-12", status: "submitted" };
    assert.equal((await add(memIo({ "payruns/semi": semi }))).error, undefined, "a weekly worker; the admin run is closed");
    const monthly = await add(memIo({ "payruns/semi": semi }), { empId: "e2" });
    assert.equal(monthly.status, 409);
    assert.match(monthly.error, /already submitted/);
    assert.equal((await add(memIo({ "payruns/w": { kind: "weekly", from: "2026-12-10", to: "2026-12-16", status: "approved" } }))).status, 409);
  });

  it("the shared HR login must say who is working, and that name is written", async (t) => {
    const prev = process.env.HR_SESSION_SECRET;
    process.env.HR_SESSION_SECRET = "ot-match-test-secret";
    t.after(() => { if (prev == null) delete process.env.HR_SESSION_SECRET; else process.env.HR_SESSION_SECRET = prev; });
    const io = memIo();
    const shared = { email: "hr@corroconstruction.com" };
    const h = createHandler({ session: { requireSession: () => shared, json }, io });
    const ev = (cookie) => ({ httpMethod: "POST", headers: cookie ? { cookie } : {}, body: JSON.stringify({ op: "add-person", reportId: "r1", empId: "e1", timeFrom: "18:00", timeTo: "21:00", description: "Formworks", reason: "Left out" }) });
    const no = await h(ev(""));
    assert.equal(no.statusCode, 401);
    assert.equal(JSON.parse(no.body).code, "needs_operator");
    const token = op.signOperator({ empId: "e1282", name: "Largo, Catherine A.", email: shared.email }, new Date());
    const yes = await h(ev(op.COOKIE_NAME + "=" + encodeURIComponent(token)));
    assert.equal(yes.statusCode, 200, yes.body);
    assert.match(io.db["otreps/r1"].rows[1].added.by, /^Largo, Catherine A\. </);
  });

  it("a later save of the filing keeps who added the person", () => {
    const f = require("../public/hr-ot-filing");
    const row = Object.assign(line("18:00", "21:00", 3), { added: { by: "C", reason: "Left out" } });
    const draft = f.draftFromDoc(rep([row]), "report");
    const doc = f.build(Object.assign({}, draft, { existing: draft.existing }), { S: { employees: { e1: EMP }, otplans: {}, otreps: {}, settings: {}, ui: {} } });
    assert.equal(doc.rows[0].added.reason, "Left out");
  });
});

describe("2026-12-15h wiring", () => {
  it("the matching screen loads after the filing page and shows as a tab", () => {
    assert.ok(html.indexOf('src="/hr-ot-match.js"') > html.indexOf('src="/hr-ot-filing.js"'));
    assert.match(fs.readFileSync(path.join(ROOT, "public/hr-ot-filing.js"), "utf8"), /data-otf-tab="match">Match with phone</);
    assert.match(html, /const BUILD = "2026-12-17a"/);
  });
  it("the matching screen itself writes nothing to Daily Manpower, payroll or the report store", () => {
    const src = fs.readFileSync(path.join(ROOT, "public/hr-ot-match.js"), "utf8");
    assert.doesNotMatch(src, /dailySave|payruns|\bput\(/);
  });
});
