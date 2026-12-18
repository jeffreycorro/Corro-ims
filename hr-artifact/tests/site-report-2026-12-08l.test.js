"use strict";

/* 2026-12-08l — morning and afternoon site reports.
   Jeffrey, 8 Dec 2026: "how about filing of morning and afternoon report ...
   QR also to make it easier for them where they can attach photos ... and hr
   collates and makes the final reports". His choices: the manpower list and
   the work done with photos; one person per site; the office files too; HR's
   Accept fills Daily Manpower, and HR prints a daily site report. */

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
const qr = require("../public/hr-qr");

const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
const page = fs.readFileSync(path.join(ROOT, "public/report.html"), "utf8");
const swSrc = fs.readFileSync(path.join(ROOT, "public/report-sw.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "public/report.webmanifest"), "utf8"));
const shim = fs.readFileSync(path.join(ROOT, "public/claude-shim.js"), "utf8");
const toml = fs.readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261208000005_hr_site_reports.sql"), "utf8");

const SECRET = "test-secret";
const NOW = new Date("2026-12-08T00:40:00.000Z"); /* 8:40 AM Manila */
const JPEG = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20000, 7)]).toString("base64");
const pid = (id) => clock.publicId(SECRET, id);

const EMPLOYEES = [
  { id: "e1253", name: "Dela Cruz, Juan", empNo: "1253", status: "Project-based", project: "Tawason Yard 2" },
  { id: "e1254", name: "Reyes, Ana", empNo: "1254", status: "Regular", project: "CORCONDEV Office" },
  { id: "e1255", name: "Santos, Pedro", empNo: "1255", status: "Project-based", project: "Tawason Yard 2" },
  { id: "e1256", name: "Lim, Rosa", empNo: "1256", status: "Project-based", project: "UP She Shelter" },
  { id: "e1300", name: "Gone, Former", empNo: "1300", status: "Resigned", separatedOn: "2026-11-30" },
];
const PROJECTS = [
  { name: "Tawason Yard 2", status: "Active", lat: 10.3512, lng: 123.9021, radius: 300 },
  { name: "UP She Shelter", status: "Active" },
  { name: "CORCONDEV Office", status: "Active" },
  { name: "Old Job", status: "Closed" },
];

function store(opts) {
  const o = opts || {};
  const reports = [];
  const photos = {};
  return {
    reports: reports,
    photos: photos,
    async employees() { return EMPLOYEES; },
    async tombstones() { return {}; },
    async projects() { return PROJECTS; },
    /* Pedro was moved to UP She Shelter on Daily Manpower */
    async latestDay() { return o.day === undefined ? { id: "d20261207", rows: { e1255: { s: "Present", site: "UP She Shelter" } } } : o.day; },
    async punches() { return o.punches || [{ emp_id: "e1253", kind: "in", near_site: "Tawason Yard 2" }, { emp_id: "e1254", kind: "in", near_site: "Tawason Yard 2" }]; },
    async putPhoto(p, bytes) { photos[p] = bytes; return true; },
    async signPhotos(paths) { const out = {}; paths.forEach((p) => { out[p] = "https://signed.example/" + p; }); return out; },
    async getReport(id) { return reports.find((r) => r.id === id) || null; },
    async insertReport(row) { if (reports.some((r) => r.id === row.id)) return null; reports.push(Object.assign({}, row)); return row; },
    async listReports(from, to) { return reports.filter((r) => r.work_date >= from && r.work_date <= to); },
    async patchReports(ids, from, patch) { const hit = reports.filter((r) => ids.includes(r.id) && r.status === from); hit.forEach((r) => Object.assign(r, patch)); return hit; },
  };
}
function handler(s, extra) {
  return fn.makeHandler(Object.assign({ store: s, now: () => NOW, session: () => null, secret: SECRET }, extra || {}));
}
async function run(h, body, headers) {
  const res = await h({ httpMethod: "POST", body: JSON.stringify(body), headers: Object.assign({ "x-nf-client-connection-ip": "1.2.3.4", "user-agent": "Phone" }, headers || {}) });
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") };
}
function reportBody(extra) {
  return Object.assign({
    action: "report",
    clientId: "abcdefghijklmnop1234",
    site: "tawason yard 2",
    part: "am",
    filerId: pid("e1253"),
    people: [{ id: pid("e1253"), present: true }, { id: pid("e1255"), present: false }, { id: pid("e1254"), present: true }, { id: "p_unknown", present: true }],
    work: "Formworks for C4 footing.",
    photos: [JPEG, JPEG],
    lat: 10.3515,
    lng: 123.9025,
    accuracy: 9,
    takenAt: "2026-12-08T00:39:50.000Z",
    phoneTime: "2026-12-08T00:39:50.000Z",
    sentAt: "2026-12-08T00:39:55.000Z",
    clock: { synced: true, sameSession: true, perfElapsed: 60000, phoneElapsed: 60000 },
  }, extra || {});
}

describe("2026-12-08l the phone's lists", () => {
  it("start: every open site (the office too) and the names, with opaque ids only", async () => {
    const out = await run(handler(store()), { action: "start" });
    assert.equal(out.status, 200);
    assert.deepEqual(out.body.sites, ["CORCONDEV Office", "Tawason Yard 2", "UP She Shelter"]);
    assert.equal(out.body.now, NOW.toISOString());
    assert.deepEqual(out.body.people.map((p) => p.name).sort(), ["Dela Cruz, Juan", "Lim, Rosa", "Reyes, Ana", "Santos, Pedro"], "the resigned person is not on the list");
    assert.doesNotMatch(JSON.stringify(out.body.people), /e125|125[3-6]|Project-based|Regular/);
    assert.ok(out.body.people.every((p) => /^p_/.test(p.id)));
  });

  it("the office is on the list even when it is not a project", () => {
    assert.deepEqual(lib.activeSites([{ name: "Site A", status: "Active" }]), ["CORCONDEV Office", "Site A"]);
    assert.deepEqual(lib.activeSites([{ name: "corcondev  office", status: "Active" }]), ["corcondev office"]);
  });

  it("crew: where Daily Manpower last put them, else the 201 project, plus who timed in there", async () => {
    const out = await run(handler(store()), { action: "crew", site: "Tawason Yard 2" });
    assert.equal(out.status, 200);
    const by = Object.fromEntries(out.body.people.map((p) => [p.name, p]));
    assert.ok(by["Dela Cruz, Juan"], JSON.stringify(out.body));
    assert.equal(by["Dela Cruz, Juan"].timedIn, true);
    assert.equal(by["Dela Cruz, Juan"].fromElsewhere, false);
    assert.equal(by["Santos, Pedro"], undefined, "moved to UP She Shelter on Daily Manpower");
    assert.equal(by["Reyes, Ana"].fromElsewhere, true, "an office person who timed in at the site");
    assert.equal(by["Lim, Rosa"], undefined);
    assert.doesNotMatch(JSON.stringify(out.body), /e125|125[3-6]/);
    const ups = await run(handler(store()), { action: "crew", site: "UP She Shelter" });
    assert.deepEqual(ups.body.people.map((p) => p.name).sort(), ["Lim, Rosa", "Santos, Pedro"]);
    const bad = await run(handler(store()), { action: "crew", site: "Old Job" });
    assert.equal(bad.status, 400, "a closed site is not on the list");
  });

  it("crew with no Daily Manpower day and no punches: the 201 project", async () => {
    const out = await run(handler(store({ day: null, punches: [] })), { action: "crew", site: "Tawason Yard 2" });
    assert.deepEqual(out.body.people.map((p) => [p.name, p.timedIn]), [["Dela Cruz, Juan", false], ["Santos, Pedro", false]]);
  });
});

describe("2026-12-08l filing a report", () => {
  it("saves the report, the photos and who is here; the receipt says so", async () => {
    const s = store();
    const out = await run(handler(s), reportBody());
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const row = s.reports[0];
    assert.match(row.id, /^sr_[0-9a-f]{32}$/);
    assert.equal(row.site, "Tawason Yard 2", "the project's own spelling");
    assert.equal(row.part, "am");
    assert.equal(row.work_date, "2026-12-08");
    assert.equal(row.filer_emp_id, "e1253");
    assert.deepEqual(row.people, [
      { empId: "e1253", name: "Dela Cruz, Juan", present: true },
      { empId: "e1255", name: "Santos, Pedro", present: false },
      { empId: "e1254", name: "Reyes, Ana", present: true },
    ], "an unknown id is dropped");
    assert.equal(row.present_count, 2);
    assert.equal(row.absent_count, 1);
    assert.equal(row.work_done, "Formworks for C4 footing.");
    assert.deepEqual(row.photo_paths, ["2026-12-08/" + row.id + "-1.jpg", "2026-12-08/" + row.id + "-2.jpg"]);
    assert.equal(Object.keys(s.photos).length, 2);
    assert.ok(row.site_m < 100);
    assert.equal(row.site_radius_m, 300);
    assert.equal(row.offline, false);
    assert.equal(row.status, "New");
    assert.equal(row.ip, "1.2.3.4");
    assert.equal(out.body.partLabel, "Morning");
    assert.equal(out.body.clock, "8:40 AM");
    assert.equal(out.body.present, 2);
    assert.equal(out.body.absent, 1);
    assert.equal(out.body.photos, 2);
    assert.equal(out.body.now, NOW.toISOString());
    const again = await run(handler(s), reportBody());
    assert.equal(again.body.repeat, true);
    assert.equal(s.reports.length, 1);
  });

  it("refuses what is missing", async () => {
    const h = handler(store());
    const code = async (extra) => (await run(h, reportBody(extra))).body.code;
    assert.equal(await code({ part: "noon" }), "bad_part");
    assert.equal(await code({ site: "Nowhere" }), "bad_site");
    assert.equal(await code({ site: "Old Job" }), "bad_site");
    assert.equal(await code({ people: [] }), "no_people");
    assert.equal(await code({ people: [{ id: "p_x", present: true }] }), "no_people");
    assert.equal(await code({ photos: [] }), "no_photo");
    assert.equal(await code({ photos: new Array(9).fill(JPEG) }), "too_many_photos");
    assert.equal(await code({ photos: [JPEG, "data:image/png;base64,AAAA"] }), "no_photo");
    assert.equal(await code({ clientId: "short" }), "bad_request");
    const who = await run(h, reportBody({ filerId: "p_nobody" }));
    assert.equal(who.status, 404);
    assert.equal(who.body.code, "not_found");
  });

  it("location is kept when the phone gives it, never required", async () => {
    const s = store();
    const out = await run(handler(s), reportBody({ lat: null, lng: null }));
    assert.equal(out.status, 200);
    assert.equal(s.reports[0].lat, null);
    assert.equal(s.reports[0].site_m, null);
  });

  it("a report sent late with no signal counts at the time it was made", async () => {
    const s = store();
    const late = new Date("2026-12-08T03:10:00.000Z");
    const out = await run(fn.makeHandler({ store: s, now: () => late, session: () => null, secret: SECRET }), reportBody({
      takenAt: "2026-12-07T09:30:00.000Z", phoneTime: "2026-12-07T09:30:00.000Z", sentAt: "2026-12-08T03:10:00.000Z", part: "pm",
      clock: { synced: true, sameSession: false, phoneElapsed: 1 },
    }));
    assert.equal(out.status, 200);
    const row = s.reports[0];
    assert.equal(row.work_date, "2026-12-07");
    assert.equal(row.counted_at, "2026-12-07T09:30:00.000Z");
    assert.equal(row.submitted_at, late.toISOString());
    assert.equal(row.offline, true);
    assert.equal(row.clock_check, "");
    assert.equal(out.body.clock, "5:30 PM");
    assert.equal(out.body.arrivedClock, "11:10 AM");
  });

  it("caps how many reports one phone address can send", async () => {
    const h = handler(store());
    let last = null;
    for (let i = 0; i < 31; i++) last = await run(h, reportBody({ clientId: "abcdefghijklmnop" + String(1000 + i) }));
    assert.equal(last.status, 429);
    assert.equal(last.body.code, "rate_limited");
  });

  it("HR's list and decide need a signed-in session; decide takes only report ids", async () => {
    const s = store();
    await run(handler(s), reportBody());
    assert.equal((await run(handler(s), { action: "list" })).status, 401);
    const hr = handler(s, { session: () => ({ email: "hr@example.test" }) });
    const list = await run(hr, { action: "list", from: "2026-12-08" });
    assert.equal(list.status, 200);
    assert.equal(list.body.rows.length, 1);
    assert.equal(Object.keys(list.body.photos).length, 2);
    assert.equal((await run(hr, { action: "decide", ids: ["tp_" + "a".repeat(32)], status: "Accepted" })).body.code, "bad_request");
    const ok = await run(hr, { action: "decide", ids: [s.reports[0].id], status: "Accepted", applied: { set: {} } });
    assert.equal(ok.body.changed, 1);
    assert.equal(s.reports[0].decided_by, "hr@example.test");
    assert.ok(!lib.LIST_COLUMNS.includes("ip") && !lib.LIST_COLUMNS.includes("user_agent"));
  });

  it("the store reads the time clock's punches, and none if that table is missing", async () => {
    const was = global.fetch;
    const env = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE };
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE = "test-service-role";
    const urls = [];
    global.fetch = async (url) => {
      urls.push(String(url));
      if (/hr_time_punches/.test(url)) return { ok: false, status: 404, text: async () => JSON.stringify({ code: "42P01", message: "relation does not exist" }) };
      return { ok: true, status: 200, text: async () => JSON.stringify([{ id: "d20261208", rows: { e1: { site: "X" } } }]) };
    };
    try {
      const st = fn.defaultStore();
      assert.deepEqual(await st.punches("2026-12-08"), []);
      assert.deepEqual(await st.latestDay("2026-12-08"), { id: "d20261208", rows: { e1: { site: "X" } } });
      assert.match(urls[1], /collection=eq\.daily&id=lte\.d20261208&order=id\.desc&limit=1/);
    } finally {
      global.fetch = was;
      if (env.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = env.url;
      if (env.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE; else process.env.SUPABASE_SERVICE_ROLE = env.key;
    }
  });
});

describe("2026-12-08l HR collates", () => {
  const am = { id: "sr_" + "a".repeat(32), work_date: "2026-12-08", part: "am", site: "Tawason Yard 2", filer_name: "Dela Cruz, Juan", status: "New",
    counted_at: "2026-12-08T00:40:00.000Z", submitted_at: "2026-12-08T00:40:00.000Z", work_done: "Formworks", photo_paths: ["2026-12-08/a-1.jpg"], site_m: 40, site_radius_m: 300,
    people: [{ empId: "e1253", name: "Dela Cruz, Juan", present: true }, { empId: "e1255", name: "Santos, Pedro", present: false }, { empId: "e1254", name: "Reyes, Ana", present: true }, { empId: "e1256", name: "Lim, Rosa", present: true }] };
  const pm = { id: "sr_" + "b".repeat(32), work_date: "2026-12-08", part: "pm", site: "Tawason Yard 2", filer_name: "Dela Cruz, Juan", status: "New",
    counted_at: "2026-12-08T08:00:00.000Z", submitted_at: "2026-12-08T09:30:00.000Z", offline: true, clock_check: "changed", work_done: "Poured C4", photo_paths: ["2026-12-08/b-1.jpg", "2026-12-08/b-2.jpg"], site_m: 1500, site_radius_m: 300,
    people: [{ empId: "e1253", name: "Dela Cruz, Juan", present: false }, { empId: "e1255", name: "Santos, Pedro", present: true }, { empId: "e1254", name: "Reyes, Ana", present: true }] };
  const oldAm = Object.assign({}, am, { id: "sr_" + "c".repeat(32), counted_at: "2026-12-08T00:10:00.000Z", people: [] });
  const rejected = Object.assign({}, am, { id: "sr_" + "d".repeat(32), counted_at: "2026-12-08T02:00:00.000Z", status: "Rejected" });

  it("one line per site and day; the latest report of each part counts", () => {
    const g = sr.groupReports([pm, am, oldAm, rejected])[0];
    assert.equal(g.am.id, am.id, "the rejected later one does not count");
    assert.equal(g.amCount, 2);
    assert.equal(g.pm.id, pm.id);
    assert.equal(g.status, "New");
    assert.equal(g.waiting.length, 3);
  });

  it("who was here, morning and afternoon", () => {
    const g = sr.groupReports([am, pm])[0];
    const p = Object.fromEntries(sr.peopleOf(g).map((x) => [x.empId, x]));
    assert.deepEqual([p.e1253.am, p.e1253.pm, p.e1253.here], [true, false, true]);
    assert.deepEqual([p.e1255.am, p.e1255.pm, p.e1255.here], [false, true, true]);
    assert.deepEqual([p.e1256.am, p.e1256.pm, p.e1256.here], [true, null, true]);
  });

  it("Accept: a ticked pending person becomes Present; an already Present person who is not ticked is not flipped to Absent", () => {
    const g = sr.groupReports([Object.assign({}, am, { part: "pm" })])[0];
    const dm = {
      e1253: { onDay: true, s: "Has not yet arrived", site: "Tawason Yard 2" },
      e1255: { onDay: true, s: "Present", site: "Tawason Yard 2" },
      e1254: { onDay: true, s: "Present", site: "CORCONDEV Office" },
      e1256: { onDay: true, s: "Leave", site: "" },
    };
    const plan = sr.planAccept(g, (id) => dm[id]);
    assert.deepEqual(plan.set, { e1253: { s: "Present" }, e1256: { site: "Tawason Yard 2" } });
    assert.equal(plan.set.e1255, undefined, "already Present and unticked stays Present");
    assert.deepEqual(plan.conflicts.map((c) => [c.empId, c.f, c.have, c.report]), [
      ["e1256", "s", "Leave", "Present"],
      ["e1254", "site", "CORCONDEV Office", "Tawason Yard 2"],
      ["e1255", "s", "Present", "Absent"],
    ]);
    const pickedAbsent = sr.planAccept(g, (id) => dm[id], { "e1255:s": "report" });
    assert.deepEqual(pickedAbsent.set.e1255, { s: "Absent" }, "HR can still choose the report's Absent");
    const picked = sr.planAccept(g, (id) => dm[id], { "e1256:s": "report", "e1254:site": "report" });
    assert.deepEqual(picked.set.e1256, { s: "Present", site: "Tawason Yard 2" });
    assert.deepEqual(picked.set.e1254, { site: "Tawason Yard 2" });
    const kept = sr.planAccept(g, (id) => Object.assign({}, dm[id], id === "e1255" ? { s: "Leave with Pay" } : {}));
    assert.equal(kept.set.e1255, undefined, "leave already explains the absence");
    const late = sr.planAccept(g, (id) => Object.assign({}, dm[id], id === "e1255" ? { s: "Present/Late" } : {}));
    assert.deepEqual(late.conflicts.filter((c) => c.empId === "e1255").map((c) => c.report), ["Absent"]);
    const off = sr.planAccept(g, (id) => (id === "e1253" ? { onDay: false } : dm[id]));
    assert.deepEqual(off.notOnDay, ["Dela Cruz, Juan"]);
  });

  it("flags: not filed, filed twice, no signal, clock, far from the pin, left early, came late", () => {
    const one = sr.groupReports([am])[0];
    assert.ok(sr.flagsFor(one, { today: "2026-12-09" }).some((f) => f.k === "missing" && /Afternoon/.test(f.text)));
    assert.ok(!sr.flagsFor(one, { today: "2026-12-08", hour: 10 }).some((f) => f.k === "missing"), "the afternoon is not due at 10 AM");
    const g = sr.groupReports([am, oldAm, pm])[0];
    const keys = sr.flagsFor(g, { today: "2026-12-08", hour: 18 }).map((f) => f.k);
    ["repeat", "offline", "clock_changed", "away", "left", "late"].forEach((k) => assert.ok(keys.includes(k), k + " in " + keys));
    assert.ok(sr.flagsFor(g, {}).some((f) => f.text === "Afternoon: filed 1.5 km from the site pin"));
  });

  function host(S, saved) {
    return {
      __hrS: S,
      document: { getElementById: () => null, addEventListener() {} },
      dailyGet: (d) => S.daily["d" + d.replace(/-/g, "")] || null,
      dailyRow: (rec, e) => Object.assign({ s: "Present" }, rec.rows[e.id]),
      dailySiteOf: (rec, e) => (rec.rows[e.id] && rec.rows[e.id].site) || e.project,
      clone: (x) => JSON.parse(JSON.stringify(x)),
      persistRosterOnDay: () => {},
      dailySave: async (rec, why) => { saved.push({ rec, why }); S.daily[rec.id] = rec; return rec; },
      toast() {},
      render() {},
      renderNav() {},
      hrQr: qr,
    };
  }
  function portal() {
    const emps = Object.fromEntries(EMPLOYEES.map((e) => [e.id, e]));
    return { ui: { view: "sitereports" }, employees: emps, projects: {}, daily: { d20261208: { id: "d20261208", date: "2026-12-08", rows: {
      e1253: { s: "Has not yet arrived", site: "Tawason Yard 2" }, e1255: { s: "Present", site: "Tawason Yard 2" }, e1254: { s: "Present", site: "CORCONDEV Office" }, e1256: { s: "Present", site: "UP She Shelter" },
    } } } };
  }

  it("the screen: both reports side by side, photos, flags and what Accept changes", () => {
    const S = portal();
    S.ui.sr = { date: "2026-12-08", loadedFor: "waiting" /* 14c: Waiting is all days */, rows: [am, pm], photos: { "2026-12-08/a-1.jpg": "https://signed.example/a-1" }, choice: {}, show: "waiting" };
    const out = sr.viewHtml(host(S, []), S);
    assert.match(out, /corcondev-hr\.netlify\.app\/report/);
    assert.match(out, /<h3>Tawason Yard 2<\/h3>/);
    assert.match(out, /https:\/\/signed\.example\/a-1/);
    assert.match(out, /Afternoon · Tue 8 Dec/);
    assert.match(out, /Use the report: site Tawason Yard 2/);
    assert.match(out, /data-sr-accept="2026-12-08\|tawason yard 2\|name:dela cruz, juan"/);
    assert.match(out, /here in the morning, not in the afternoon/);
    /* 14c: the same promise, in three steps; the day's print is under One day */
    assert.match(out, /Nothing goes on Daily Manpower until you press Accept/);
    assert.match(out, /To see or print one day, pick <b>One day<\/b>/);
    S.ui.sr = Object.assign({}, S.ui.sr, { show: "all", loadedFor: "2026-12-08" });
    assert.match(sr.viewHtml(host(S, []), S), /data-sr-print>Print the day's site report/);
  });

  it("Accept writes Daily Manpower through dailySave, then marks the reports accepted", async () => {
    const S = portal();
    S.ui.sr = { date: "2026-12-08", loadedFor: "waiting" /* 14c: Waiting is all days */, rows: [am, pm], photos: {}, choice: {}, show: "waiting" };
    const saved = [];
    const calls = [];
    const was = global.fetch;
    global.fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      return { ok: true, json: async () => ({ ok: true, rows: body.ids.map((id) => ({ id, status: body.status })) }) };
    };
    const listeners = [];
    const h = host(S, saved);
    h.document = { getElementById: () => null, addEventListener: (t, f) => listeners.push([t, f]) };
    sr.attach(h);
    try {
      const g = sr.groupReports(S.ui.sr.rows)[0];
      const button = { disabled: false, hasAttribute: (a) => a === "data-sr-accept", getAttribute: () => g.key };
      listeners.find((x) => x[0] === "click")[1]({ target: { closest: () => button } });
      for (let i = 0; i < 20 && !calls.length; i++) await new Promise((r) => setTimeout(r, 5));
      await new Promise((r) => setTimeout(r, 5));
      assert.equal(saved.length, 1, "one save for the site");
      const rows = saved[0].rec.rows;
      assert.equal(rows.e1253.s, "Absent", "not ticked on the afternoon report");
      assert.equal(rows.e1255.s, "Present", "here in the afternoon");
      assert.equal(rows.e1256.s, "Present");
      assert.equal(rows.e1256.site, "UP She Shelter", "the other site is kept until HR picks the report");
      assert.match(saved[0].why, /site report — HR accepted Tawason Yard 2/);
      assert.equal(calls[0].action, "decide");
      assert.deepEqual(calls[0].ids, [pm.id], "the morning is accepted person by person, not with the afternoon");
      assert.equal(calls[0].status, "Accepted");
      const byId = Object.fromEntries(S.ui.sr.rows.map((r) => [r.id, r.status]));
      assert.equal(byId[pm.id], "Accepted");
      assert.equal(byId[am.id], "New");
    } finally {
      global.fetch = was;
    }
  });

  it("Accept refuses a day Daily Manpower has not started", () => {
    const S = portal();
    S.daily = {};
    S.ui.sr = { date: "2026-12-08", loadedFor: "waiting" /* 14c: Waiting is all days */, rows: [am], photos: {}, choice: {}, show: "waiting" };
    const out = sr.viewHtml(host(S, []), S);
    assert.match(out, /day not started/);
  });

  it("the printed day: each site, who was here, the work and the photos; rejected reports left out", () => {
    const groups = sr.groupReports([am, pm, Object.assign({}, am, { id: "sr_" + "e".repeat(32), site: "UP She Shelter", status: "Rejected" })]);
    const out = sr.printHtml(groups, { "2026-12-08/a-1.jpg": "https://signed.example/a-1", "2026-12-08/b-1.jpg": "https://signed.example/b-1" }, "2026-12-08", "<div>HEAD</div>");
    assert.match(out, /^<div>HEAD<\/div>/);
    assert.match(out, /DAILY SITE REPORT/);
    assert.match(out, /Tuesday, December 8, 2026 · 1 site/);
    assert.doesNotMatch(out, /UP She Shelter/);
    assert.match(out, /Afternoon · Tue 8 Dec/);
    assert.match(out, /Morning · Tue 8 Dec/);
    assert.match(out, /Dela Cruz, Juan/);
    assert.match(out, /Santos, Pedro/);
    assert.doesNotMatch(out, /Not here/);
    assert.doesNotMatch(out, /morning only/);
    assert.match(out, /Formworks/);
    assert.match(out, /Poured C4/);
    assert.equal((out.match(/<img src="https:\/\/signed\.example/g) || []).length, 2);
    assert.match(out, /Prepared by:/);
  });

  it("the QR poster: five steps in English and Cebuano, the live link, the no-signal box", () => {
    const out = sr.posterHtml(sr.LIVE_REPORT, qr.svg(sr.LIVE_REPORT, { px: 272 }), "<div>HEAD</div>");
    assert.equal((out.match(/font-weight:800;font-size:16pt">\d<\/td>/g) || []).length, 5);
    assert.match(out, /corcondev-hr\.netlify\.app\/report/);
    assert.match(out, /Pilia ang imong site ug ang imong ngalan/);
    assert.match(out, /One report from each site, every morning and every afternoon/);
    assert.match(out, /open it from the Home Screen once where there is signal/);
    assert.match(out, /Data Privacy Act of 2012/);
  });
});

describe("2026-12-08l the phone page", () => {
  const src = page.split("<script>")[1].split("</script>")[0];

  it("its script parses and talks to the site-report function without cookies", () => {
    assert.doesNotThrow(() => new vm.Script(src));
    assert.match(src, /var API = "\/\.netlify\/functions\/site-report";/);
    assert.match(src, /credentials: "omit"/);
    assert.match(page, /noindex, nofollow/);
  });

  it("site, name, morning or afternoon, who is here, work and photos", () => {
    assert.match(page, /<span class="n">1<\/span>Your site/);
    assert.match(page, /<span class="n">2<\/span>Your name/);
    assert.match(page, /data-part="am">Morning/);
    assert.match(page, /data-part="pm">Afternoon/);
    assert.match(page, /<span class="n">4<\/span>Who is at the site/);
    assert.match(page, /<span class="n">5<\/span>Work done, photos and files/);
    assert.match(page, /capture="environment"/);
    assert.match(page, /id="pick-file" accept="image\/\*" multiple/);
    assert.match(src, /var MAX_PHOTOS = 8;/);
    assert.match(src, /setPart\(manilaHour\(serverNow\(\)\) < 12 \? "am" : "pm"\)/, "morning before noon");
    assert.match(src, /if \(!photos\.length\) return "Add at least one photo\.";/);
    assert.match(src, /present: was\[p\.id\] != null \? was\[p\.id\] : !!p\.timedIn/, "people who timed in start ticked");
  });

  it("sends what the server checks, and keeps the report on the phone with no signal", () => {
    ["action: \"report\"", "clientId: newClientId()", "site: site", "part: part", "filerId: me.id", "people: crew.map", "photos: photos.map", "clock: clockInfo()", "takenAt: at.toISOString()"].forEach((s) => assert.ok(src.includes(s), s));
    assert.match(src, /body\.sentAt = new Date\(\)\.toISOString\(\);/);
    assert.match(src, /if \(!err\.status\) \{\s*queue\(payload\);/);
    assert.match(src, /memoryQueue\.push\(p\)/, "too big for storage: kept while the page is open");
    assert.match(src, /keep\(START_KEY, \{ sites: sites, people: people/);
    assert.match(src, /all\[want\] = Object\.assign\(\{\}, all\[want\], \{ people:/, "each site's names kept for no signal");
    assert.match(src, /keepExtras\(\);/, "names added in the morning stay for the afternoon");
    assert.match(src, /c\.extraDate === today\(\)/, "only for today");
  });

  it("opens offline from the Home Screen", () => {
    assert.match(page, /<link rel="manifest" href="\/report\.webmanifest">/);
    assert.match(src, /navigator\.serviceWorker\.register\("\/report-sw\.js", \{ scope: "\/report" \}\)/);
    assert.equal(manifest.start_url, "/report");
    assert.equal(manifest.scope, "/report");
    assert.equal(manifest.short_name, "Site Report");
    manifest.icons.forEach((i) => assert.ok(fs.existsSync(path.join(ROOT, "public", i.src)), i.src));
  });

  it("the offline worker keeps /report only, and never answers for the function", async () => {
    const caches = {};
    const handlers = {};
    let up = true;
    const res = (body) => ({ ok: true, status: 200, redirected: false, body, clone() { return res(body); } });
    const sandbox = {
      URL, Promise, setTimeout, clearTimeout,
      caches: {
        async open(n) { caches[n] = caches[n] || {}; const c = caches[n]; return { async addAll(l) { for (const u of l) c[u] = await sandbox.fetch({ url: "https://hr.example" + u }); }, async put(k, v) { c[k] = v; } }; },
        async keys() { return Object.keys(caches); },
        async delete(n) { delete caches[n]; return true; },
        async match(k) { for (const n of Object.keys(caches)) if (caches[n][k]) return caches[n][k]; return undefined; },
      },
      fetch: async (req) => { if (!up) throw new TypeError("offline"); return res("page " + new URL(req.url).pathname); },
      self: { location: { origin: "https://hr.example" }, addEventListener(t, f) { handlers[t] = f; }, skipWaiting: async () => {}, clients: { claim: async () => {} } },
    };
    vm.runInNewContext(swSrc, sandbox);
    const fire = async (t, ev) => { let w = null, a; handlers[t](Object.assign({ waitUntil(p) { w = p; }, respondWith(p) { a = p; } }, ev || {})); if (w) await w; return a === undefined ? undefined : await a; };
    caches["ccd-clock-v1"] = { "/clock": "clock page" };
    await fire("install");
    await fire("activate");
    assert.ok(caches["ccd-clock-v1"], "leaves the time clock's cache alone");
    up = false;
    const off = await fire("fetch", { request: { url: "https://hr.example/report", method: "GET", mode: "navigate" } });
    assert.equal(off.body, "page /report");
    assert.equal(await fire("fetch", { request: { url: "https://hr.example/.netlify/functions/site-report", method: "POST", mode: "cors" } }), undefined);
    assert.equal(await fire("fetch", { request: { url: "https://hr.example/clock", method: "GET", mode: "navigate" } }), undefined);
  });
});

describe("2026-12-08l wiring", () => {
  it("route, function, migration and the companion", () => {
    assert.match(toml, /from = "\/report"\n  to = "\/report\.html"/);
    assert.match(toml, /\[functions\.site-report\]\n  timeout = 26/);
    assert.match(shim, /loadCompanion\("\/hr-sitereport\.js", "data-hr-sitereport"\)/);
    assert.ok(shim.indexOf("/hr-sitereport.js") > shim.indexOf("/hr-timeclock.js"), "after the time clock, so its nav item follows");
    assert.match(sql, /create table if not exists public\.hr_site_reports/);
    assert.match(sql, /enable row level security/);
    assert.match(sql, /revoke all on table public\.hr_site_reports from anon, authenticated/);
    assert.match(sql, /'hr-site-reports', 'hr-site-reports', false/);
    assert.match(sql, /kfflyzprxcidmsdjhuej/);
    assert.doesNotMatch(sql, /\b(drop|delete|truncate|update)\b/i);
  });

  it("is build 2026-12-09h", () => {
    assert.match(html, /const BUILD = "2026-12-18b"/);
  });
});
