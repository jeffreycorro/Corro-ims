"use strict";

/* 2026-12-08e — phone time in / time out.
   Jeffrey, 8 Dec 2026: "i want employees can time in time out anywhere on
   their phone using the link to time in and time out and just choose their
   name, take a picture with the geo tag date and time".
   His choices: one link, name + employee number (no PIN); a punch away from
   the site is flagged, never refused, against a pin HR sets per project;
   Accept fills only empty Daily Manpower cells; consent line, no tick box. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const lib = require("../netlify/lib/time-clock");
const fn = require("../netlify/functions/time-clock");
const tc = require("../public/hr-timeclock");
require("../public/hr-dm-lock"); /* 2026-12-09f: Accept stamps each time with its punch */

const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
const shim = fs.readFileSync(path.join(ROOT, "public/claude-shim.js"), "utf8");
const page = fs.readFileSync(path.join(ROOT, "public/clock.html"), "utf8");
const toml = fs.readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261208000002_hr_time_punches.sql"), "utf8");

/* 8 Dec 2026, 7:52 AM in Manila */
const NOW = new Date("2026-12-07T23:52:30Z");
const JPEG = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20000, 7)]).toString("base64");
const SECRET = "test-secret";
const PID = lib.publicId(SECRET, "e1253");
const SITE = { name: "Tawason Yard 2", lat: 10.3512, lng: 123.9021, radius: 300, status: "Active" };

function emp(extra) {
  return Object.assign({ id: "e1253", name: "Dela Cruz, Juan", empNo: "1253", status: "Project-based", project: "Tawason Yard 2" }, extra || {});
}

function event(body, headers) {
  return {
    httpMethod: "POST",
    body: JSON.stringify(body),
    headers: Object.assign({ host: "corcondev-hr.netlify.app", "x-nf-client-connection-ip": "1.2.3.4", "user-agent": "Phone" }, headers || {}),
  };
}

function memoryStore(opts) {
  const o = opts || {};
  const punches = [];
  const photos = {};
  const employees = o.employees || [emp(), emp({ id: "e1300", name: "Santos, Maria", empNo: "1300", status: "Resigned", separatedOn: "2026-11-30" })];
  return {
    punches: punches,
    photos: photos,
    async employees() { return employees; },
    async tombstones() { return o.tombstones || {}; },
    async projects() { return o.projects || [SITE]; },
    async putPhoto(p, bytes) { photos[p] = bytes; return true; },
    async signPhotos(paths) { const out = {}; paths.forEach((p) => { out[p] = "https://signed.example/" + p; }); return out; },
    async getPunch(id) { return punches.find((r) => r.id === id) || null; },
    async insertPunch(row) {
      if (punches.some((r) => r.id === row.id)) return null;
      punches.push(Object.assign({}, row));
      return row;
    },
    async listPunches(from, to) { return punches.filter((r) => r.work_date >= from && r.work_date <= to); },
    async patchPunches(ids, fromStatus, patch) {
      const hit = punches.filter((r) => ids.indexOf(r.id) >= 0 && r.status === fromStatus);
      hit.forEach((r) => Object.assign(r, patch));
      return hit;
    },
  };
}

function punchBody(extra) {
  return Object.assign({
    action: "punch",
    clientId: "abcdefghijklmnop1234",
    empId: PID,
    empNo: "1253",
    kind: "in",
    photo: JPEG,
    lat: 10.3515,
    lng: 123.9025,
    accuracy: 12,
    takenAt: "2026-12-07T23:52:20Z",
    phoneTime: "2026-12-07T23:40:00Z",
  }, extra || {});
}

async function run(handler, body, headers) {
  const res = await handler(event(body, headers));
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") };
}

describe("2026-12-08e who is on the phone list", () => {
  it("lists active people by surname with no employee number", async () => {
    const store = memoryStore();
    const h = fn.makeHandler({ store: store, now: () => NOW, session: () => null, secret: SECRET });
    const out = await run(h, { action: "roster" });
    assert.equal(out.status, 200);
    /* 08n adds each person's site, for the phone's distance warning */
    assert.deepEqual(out.body.people, [{ id: PID, name: "Dela Cruz, Juan", site: "Tawason Yard 2" }]);
    assert.match(PID, /^p_[A-Za-z0-9_-]{22}$/);
    assert.equal(out.body.today, "2026-12-08");
    assert.equal(out.body.now, NOW.toISOString());
    assert.ok(!JSON.stringify(out.body).includes("1253"), "no employee number on the public list, not even inside the 201 id");
  });

  it("follows the portal's rules for leavers, rehires and deleted files", () => {
    const today = "2026-12-08";
    assert.equal(lib.activeOn({ name: "A", status: "Regular" }, null, today), true);
    assert.equal(lib.activeOn({ name: "A", status: "Resigned", separatedOn: "2026-12-08" }, null, today), true, "the last day still works");
    assert.equal(lib.activeOn({ name: "A", status: "Resigned", separatedOn: "2026-12-07" }, null, today), false);
    assert.equal(lib.activeOn({ name: "A", status: "Separated" }, null, today), false);
    assert.equal(lib.activeOn({ name: "A", status: "" }, { separatedOn: "2026-09-01" }, today), false, "static roster backfills a blank status");
    assert.equal(lib.activeOn({ name: "A", status: "Project-based" }, { separatedOn: "2026-09-01" }, today), true, "the 201 status wins");
    assert.equal(lib.activeOn({ name: "A", status: "", rehireDate: "2026-12-01" }, { separatedOn: "2026-09-01" }, today), true);
    const list = lib.rosterOf([emp(), emp({ id: "e9", name: "Gone, Person" })], { tombstones: { e9: { id: "e9" } }, today: today, secret: SECRET });
    assert.deepEqual(list.map((p) => p.empId), ["e1253"]);
    assert.equal(list[0].id, PID);
    assert.equal(lib.rosterName("Juan Dela Cruz"), "Cruz, Juan Dela");
  });
});

describe("2026-12-08e a punch", () => {
  it("records the server's time, never the phone's, with place and picture", async () => {
    const store = memoryStore();
    const h = fn.makeHandler({ store: store, now: () => NOW, session: () => null, secret: SECRET });
    const out = await run(h, punchBody());
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(out.body.at, NOW.toISOString());
    assert.equal(out.body.clock, "7:52 AM");
    assert.equal(out.body.date, "2026-12-08");
    const row = store.punches[0];
    assert.equal(row.punched_at, NOW.toISOString());
    assert.equal(row.work_date, "2026-12-08");
    assert.equal(row.phone_time, "2026-12-07T23:40:00.000Z", "the phone's clock is kept as evidence only");
    assert.equal(row.kind, "in");
    assert.equal(row.emp_name, "Dela Cruz, Juan");
    assert.equal(row.near_site, "Tawason Yard 2");
    assert.ok(row.near_site_m < 100);
    assert.equal(row.status, "New");
    assert.equal(row.ip, "1.2.3.4");
    assert.match(row.photo_path, /^2026-12-08\/tp_[0-9a-f]{32}\.jpg$/);
    assert.ok(store.photos[row.photo_path].length > 20000);
  });

  it("checks the employee number against the 201 file", async () => {
    const store = memoryStore();
    const h = fn.makeHandler({ store: store, now: () => NOW, session: () => null, secret: SECRET });
    const wrong = await run(h, punchBody({ empNo: "1254" }));
    assert.equal(wrong.status, 403);
    assert.equal(wrong.body.code, "wrong_emp_no");
    assert.equal(store.punches.length, 0);
    const ccd = await run(h, punchBody({ empNo: "CCD 01253" }));
    assert.equal(ccd.status, 200, "CCD1253 and 01253 are the same number");
    assert.equal(lib.empNoCheck("", "77").unchecked, true);
  });

  it("stops guessing numbers after 8 misses", async () => {
    const store = memoryStore();
    const h = fn.makeHandler({ store: store, now: () => NOW, session: () => null, secret: SECRET });
    for (let i = 0; i < 8; i++) assert.equal((await run(h, punchBody({ empNo: String(2000 + i), clientId: "guess" + i + "xxxxxxxxxxxxxx" }))).status, 403);
    const blocked = await run(h, punchBody());
    assert.equal(blocked.status, 429);
  });

  it("refuses a leaver, a missing picture and a bad kind", async () => {
    const store = memoryStore();
    const h = fn.makeHandler({ store: store, now: () => NOW, session: () => null, secret: SECRET });
    assert.equal((await run(h, punchBody({ empId: lib.publicId(SECRET, "e1300"), empNo: "1300" }))).status, 404);
    assert.equal((await run(h, punchBody({ empId: "e1253" }))).status, 404, "the bare 201 id is not accepted");
    assert.equal((await run(h, punchBody({ photo: "data:image/png;base64,AAAA" }))).body.code, "no_photo");
    assert.equal((await run(h, punchBody({ photo: "data:image/jpeg;base64," + Buffer.alloc(50000, 1).toString("base64") }))).body.code, "no_photo", "JPEG bytes only");
    assert.equal((await run(h, punchBody({ kind: "lunch" }))).body.code, "bad_kind");
    assert.equal(store.punches.length, 0);
  });

  /* 2026-12-08j: Jeffrey chose "Require + fix steps" — no location, no punch
     (was: saved and flagged). The no_gps flag stays for rows saved before. */
  it("refuses a punch with no location (2026-12-08j)", async () => {
    const store = memoryStore();
    const h = fn.makeHandler({ store: store, now: () => NOW, session: () => null, secret: SECRET });
    const out = await run(h, punchBody({ lat: null, lng: null, accuracy: null, gpsError: "not allowed" }));
    assert.equal(out.status, 400);
    assert.equal(out.body.code, "no_location");
    assert.match(out.body.error, /Turn on Location/);
    assert.equal(store.punches.length, 0);
  });

  it("a retried punch is not recorded twice", async () => {
    const store = memoryStore();
    const h = fn.makeHandler({ store: store, now: () => NOW, session: () => null, secret: SECRET });
    await run(h, punchBody());
    const again = await run(h, punchBody());
    assert.equal(again.status, 200);
    assert.equal(again.body.repeat, true);
    assert.equal(store.punches.length, 1);
  });

  it("HR list and decide need a session; the phone actions do not", async () => {
    const store = memoryStore();
    const open = fn.makeHandler({ store: store, now: () => NOW, session: () => null, secret: SECRET });
    assert.equal((await run(open, { action: "list" })).status, 401);
    assert.equal((await run(open, { action: "decide", ids: [], status: "Accepted" })).status, 401);
    await run(open, punchBody());
    const hr = fn.makeHandler({ store: store, now: () => NOW, session: () => ({ email: "hr@example.com" }), secret: SECRET });
    const list = await run(hr, { action: "list", from: "2026-12-08", to: "2026-12-08" });
    assert.equal(list.body.rows.length, 1);
    assert.match(list.body.photos[list.body.rows[0].photo_path], /^https:\/\/signed/);
    const id = list.body.rows[0].id;
    const ok = await run(hr, { action: "decide", ids: [id], status: "Accepted", applied: { set: { in: "7:52 AM" } } });
    assert.equal(ok.body.changed, 1);
    assert.equal(store.punches[0].decided_by, "hr@example.com");
    const twice = await run(hr, { action: "decide", ids: [id], status: "Rejected" });
    assert.equal(twice.body.changed, 0, "an accepted punch is not flipped to rejected");
    assert.equal((await run(hr, { action: "list", from: "2026-01-01", to: "2026-12-08" })).body.code, "range_too_long");
  });
});

describe("2026-12-08e HR review: pins, flags and Accept", () => {
  it("reads a pin from numbers or a Google Maps link", () => {
    assert.deepEqual(tc.parsePin("10.3512, 123.9021"), { lat: 10.3512, lng: 123.9021 });
    assert.deepEqual(tc.parsePin("https://www.google.com/maps/place/Tawason/@10.35,123.90,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d10.3512345!4d123.9021234"), { lat: 10.351235, lng: 123.902123 });
    assert.deepEqual(tc.parsePin("https://maps.google.com/?q=10.3512,123.9021"), { lat: 10.3512, lng: 123.9021 });
    assert.deepEqual(tc.parsePin("https://www.google.com/maps/@10.3512,123.9021,18z"), { lat: 10.3512, lng: 123.9021 });
    assert.equal(tc.parsePin("Barili, Cebu"), null);
    assert.equal(tc.parsePin("0, 0"), null);
    assert.match(tc.pinError("https://maps.app.goo.gl/abc"), /short Google Maps link/);
  });

  function rows() {
    return [
      { id: "tp_" + "a".repeat(32), emp_id: "e1253", emp_name: "Dela Cruz, Juan", emp_no: "1253", kind: "in", work_date: "2026-12-08", punched_at: "2026-12-07T23:52:30Z", taken_at: "2026-12-07T23:52:20Z", lat: 10.3515, lng: 123.9025, accuracy_m: 12, status: "New" },
      { id: "tp_" + "b".repeat(32), emp_id: "e1253", emp_name: "Dela Cruz, Juan", emp_no: "1253", kind: "in", work_date: "2026-12-08", punched_at: "2026-12-07T23:55:00Z", lat: 10.3515, lng: 123.9025, accuracy_m: 12, status: "New" },
      { id: "tp_" + "c".repeat(32), emp_id: "e1253", emp_name: "Dela Cruz, Juan", emp_no: "1253", kind: "out", work_date: "2026-12-08", punched_at: "2026-12-08T09:05:00Z", taken_at: "2026-12-08T08:40:00Z", lat: 10.40, lng: 123.95, accuracy_m: 250, status: "New" },
    ];
  }

  it("one line per person per day: first in, last out", () => {
    const g = tc.groupPunches(rows())[0];
    assert.equal(g.firstIn.id, "tp_" + "a".repeat(32));
    assert.equal(g.lastOut.id, "tp_" + "c".repeat(32));
    assert.equal(g.status, "New");
    assert.equal(tc.clockOf(g.firstIn.punched_at), "7:52 AM");
    assert.equal(tc.clockOf(g.lastOut.punched_at), "5:05 PM");
  });

  /* 2026-12-08j: the out below reached the server 25 minutes after it was
     made, so it is a no-signal punch and its picture time (4:40 PM) counts. */
  it("flags outside the radius, weak GPS, no signal, repeats, out without in", () => {
    const g = tc.groupPunches(rows())[0];
    const flags = tc.flagsFor(g, { pin: SITE, site: "Tawason Yard 2", dm: { exists: true, onDay: true, in: "", out: "", s: "Present" }, today: "2026-12-08" });
    const keys = flags.map((f) => f.k);
    assert.ok(keys.includes("outside"), JSON.stringify(flags));
    assert.ok(keys.includes("weak_gps"));
    assert.ok(keys.includes("offline"));
    assert.ok(!keys.includes("late_upload"));
    assert.ok(keys.includes("repeat"));
    assert.ok(!keys.includes("out_without_in"));
    const outOnly = tc.groupPunches(rows().slice(2))[0];
    assert.ok(tc.flagsFor(outOnly, { pin: SITE, dm: { exists: true, onDay: true } }).some((f) => f.k === "out_without_in"));
    const noGps = tc.groupPunches([Object.assign(rows()[0], { lat: null, lng: null, gps_error: "not allowed" })])[0];
    assert.ok(tc.flagsFor(noGps, { pin: SITE, dm: { exists: true, onDay: true } }).some((f) => f.k === "no_gps"));
    assert.ok(tc.flagsFor(noGps, { pin: null, site: "X", dm: { exists: true, onDay: true } }).some((f) => f.k === "no_pin"));
    assert.ok(tc.flagsFor(g, { pin: SITE, dm: { exists: true, onDay: true, s: "Absent" } }).some((f) => f.k === "dm_status"));
  });

  it("Accept fills only empty cells; a typed time stays unless HR picks the phone's", () => {
    const g = tc.groupPunches(rows())[0];
    /* 2026-12-09b: the exact phone time again (09a's 8:00 rounding undone) */
    const empty = tc.planAccept(g, { in: "", out: "" });
    assert.deepEqual(empty.set, { in: "7:52 AM", out: "4:40 PM" }, "the out's picture time (no signal, 2026-12-08j)");
    const typed = tc.planAccept(g, { in: "8:00 AM", out: "4:40 pm" });
    assert.deepEqual(typed.set, {}, "4:40 pm is the same time; 8:00 AM is kept");
    assert.deepEqual(typed.kept, { in: "8:00 AM" });
    assert.equal(typed.conflicts.length, 1);
    const chosen = tc.planAccept(g, { in: "8:00 AM", out: "" }, { in: "phone" });
    assert.deepEqual(chosen.set, { in: "7:52 AM", out: "4:40 PM" });
  });

  it("Accept writes through dailySave only on a started day with the person on it", async () => {
    const saved = [];
    const day = { id: "d20261208", date: "2026-12-08", rows: { e1253: { s: "Present", in: "", out: "", site: "Tawason Yard 2" } } };
    const S = { ui: { view: "timeclock" }, employees: { e1253: emp() }, projects: { p1: Object.assign({ id: "p1" }, SITE) }, daily: { d20261208: day } };
    const host = {
      __hrS: S,
      document: { getElementById: () => null, addEventListener() {} },
      dailyGet: (d) => S.daily["d" + d.replace(/-/g, "")] || null,
      dailyBlank: (d) => ({ id: "d" + d.replace(/-/g, ""), date: d, rows: {} }),
      dailySiteOf: (rec, e) => (rec.rows[e.id] && rec.rows[e.id].site) || e.project,
      clone: (x) => JSON.parse(JSON.stringify(x)),
      persistRosterOnDay: () => {},
      dailySave: async (rec, why) => { saved.push({ rec, why }); S.daily[rec.id] = rec; return rec; },
      toast() {},
      render() {},
      renderNav() {},
    };
    const calls = [];
    global.fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      return { ok: true, json: async () => ({ ok: true, rows: body.ids.map((id) => ({ id, status: body.status })) }) };
    };
    try {
      S.ui.tc = { date: "2026-12-08", loadedFor: "2026-12-08", rows: rows(), photos: {}, choice: {}, show: "waiting", site: "" };
      const key = "2026-12-08|e1253";
      tc.attach; /* the screen's own Accept is not exported; drive it the way a click does */
      const api = tc;
      assert.equal(typeof api.viewHtml, "function");
      const out = api.viewHtml(host, S);
      assert.match(out, /data-tc-accept="2026-12-08\|e1253"/);
      assert.match(out, /Nothing here reaches Daily Manpower or payroll until you press Accept/);

      /* the click path */
      const listeners = {};
      host.document = { getElementById: () => null, addEventListener: (t, f) => { listeners[t] = f; } };
      host.__hrTimeClockClicks = false;
      host.__hrTimeClockAttached = false;
      tc.attach(host);
      const btn = { disabled: false, hasAttribute: (a) => a === "data-tc-accept", getAttribute: () => key };
      listeners.click({ target: { closest: () => btn } });
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(saved.length, 1);
      assert.equal(saved[0].rec.rows.e1253.in, "7:52 AM", "the exact phone time (2026-12-09b)");
      assert.equal(saved[0].rec.rows.e1253.out, "4:40 PM");
      assert.equal(saved[0].rec.rows.e1253.s, "Present", "status is left to HR");
      assert.deepEqual(saved[0].rec.rows.e1253.clk, { in: "tp_" + "a".repeat(32), out: "tp_" + "c".repeat(32) }, "2026-12-09f: each time keeps its punch, so Daily Manpower locks it");
      assert.match(saved[0].why, /phone time clock/);
      assert.equal(calls[0].action, "decide");
      assert.equal(calls[0].status, "Accepted");
      assert.equal(calls[0].ids.length, 3);

      /* a day Daily Manpower has not started is refused, nothing written */
      S.ui.tc.rows = rows().map((r) => Object.assign({}, r, { work_date: "2026-12-07" }));
      S.ui.tc.loadedFor = S.ui.tc.date = "2026-12-07";
      const btn2 = { disabled: false, hasAttribute: (a) => a === "data-tc-accept", getAttribute: () => "2026-12-07|e1253" };
      let msg = "";
      host.toast = (m) => { msg = m; };
      listeners.click({ target: { closest: () => btn2 } });
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(saved.length, 1);
      assert.match(msg, /not started yet/);
      assert.equal(calls.length, 1, "no decision is sent when nothing could be written");
    } finally {
      delete global.fetch;
    }
  });
});

describe("2026-12-08e 201 photo and the QR poster", () => {
  const qr = require("../public/hr-qr");

  it("picks the 201 photo HR can compare with the selfie", () => {
    assert.equal(tc.photo201(null), null);
    assert.equal(tc.photo201({ photo: "data:image/jpeg;base64,AAAA" }).src, "data:image/jpeg;base64,AAAA");
    const file = tc.photo201({ photoLink: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view" }, [{ url: "/.netlify/functions/files?path=201%2F1253%2Fphoto.jpg" }]);
    assert.equal(file.src, "/.netlify/functions/files?path=201%2F1253%2Fphoto.jpg", "a file on the checklist Photo row comes first");
    const drive = tc.photo201({ photoLink: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing" });
    assert.equal(drive.src, "https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOp&sz=w240");
    assert.equal(drive.href, "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing");
    assert.deepEqual(tc.photo201({ photoLink: "https://example.com/me" }), { src: "", href: "https://example.com/me" });
    assert.equal(tc.photo201({}, [{ url: "/.netlify/functions/files?path=201%2Fscan.pdf" }]), null, "a PDF is not a picture");
  });

  it("the poster points at the live site, in English and Cebuano", () => {
    assert.equal(tc.clockLink({ location: { origin: "http://localhost:8899" } }), "https://corcondev-hr.netlify.app/clock");
    assert.equal(tc.clockLink({ location: { origin: "https://corcondev-hr.netlify.app" } }), "https://corcondev-hr.netlify.app/clock");
    const svg = qr.svg(tc.LIVE_CLOCK, { px: 397 });
    const out = tc.posterHtml(tc.LIVE_CLOCK, svg, "Tawason Yard 2", "<div>HEAD</div>");
    assert.match(out, /^<div>HEAD<\/div>/);
    assert.match(out, /TIME IN \/ TIME OUT/);
    assert.match(out, /Tawason Yard 2/);
    assert.match(out, /corcondev-hr\.netlify\.app\/clock/);
    assert.match(out, /Pilia ang imong ngalan/);
    assert.match(out, /Data Privacy Act of 2012/);
    assert.ok(out.includes(svg));
    assert.equal(qr.encode(tc.LIVE_CLOCK).size >= 21, true);
  });

  it("the review screen shows the 201 photo column and the poster button", () => {
    const S = { ui: { view: "timeclock", tc: { date: "2026-12-08", loadedFor: "2026-12-08", rows: [
      { id: "tp_" + "a".repeat(32), emp_id: "e1253", emp_name: "Dela Cruz, Juan", kind: "in", work_date: "2026-12-08", punched_at: "2026-12-07T23:52:30Z", status: "New" },
    ], photos: {}, choice: {}, show: "all", site: "" } }, employees: { e1253: emp({ photoLink: "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp" }) }, projects: {} };
    const out = tc.viewHtml({ hrQr: qr }, S);
    assert.match(out, /<th>201 photo<\/th>/);
    assert.match(out, /drive\.google\.com\/thumbnail\?id=1AbCdEfGhIjKlMnOp/);
    assert.match(out, /data-tc-poster>Print the QR poster/);
    assert.match(out, /<svg xmlns/);
  });
});

describe("2026-12-08e wiring", () => {
  it("is build 2026-12-08l and loads the time clock companion", () => {
    assert.match(html, /const BUILD = "2026-12-17a"/);
    assert.match(shim, /loadCompanion\("\/hr-timeclock\.js", "data-hr-timeclock"\)/);
    assert.match(shim, /loadCompanion\("\/hr-qr\.js", "data-hr-qr"\)/);
  });

  it("Settings → Projects takes a pin and a radius", () => {
    assert.match(html, /data-proj-pin="/);
    assert.match(html, /data-proj-radius="/);
    assert.match(html, /on\("\[data-proj-pin\]","change"/);
    assert.match(html, /c\.lat=pin\.lat; c\.lng=pin\.lng/);
  });

  it("the phone page: server time, high-accuracy GPS, stamped picture, consent line", () => {
    assert.match(page, /enableHighAccuracy: true/);
    assert.match(page, /facingMode: "user"/);
    assert.match(page, /if \(j\.now\) setSync\(Date\.parse\(j\.now\), t0, t1\)/, "server clock from each answer (2026-12-08j)");
    assert.match(page, /TARGET_BYTES = 100 \* 1024/);
    assert.match(page, /Data Privacy Act of 2012/);
    assert.match(page, /Sa pag-tap sa Time in, Time out, OT in o OT out, mouyon ko/);
    assert.doesNotMatch(page, /type="checkbox"/, "no tick box, by Jeffrey's choice");
    assert.match(page, /credentials: "omit"/);
    assert.match(page, /noindex, nofollow/);
  });

  it("the page's script parses", () => {
    const src = page.split("<script>")[1].split("</script>")[0];
    assert.doesNotThrow(() => new vm.Script(src));
  });

  it("route, function and migration", () => {
    assert.match(toml, /from = "\/clock"\n  to = "\/clock\.html"/);
    assert.match(toml, /\[functions\.time-clock\]\n  timeout = 20/);
    assert.match(sql, /create table if not exists public\.hr_time_punches/);
    assert.match(sql, /enable row level security/);
    assert.match(sql, /Photos are kept: nothing deletes a punch or its picture automatically/);
    assert.match(sql, /revoke all on table public\.hr_time_punches from anon, authenticated/);
    assert.match(sql, /'hr-time-punches', 'hr-time-punches', false/);
    assert.doesNotMatch(sql, /\bdaily\b.*update|update .*docs/i, "the migration does not touch attendance");
  });

  it("the function never writes Daily Manpower or payroll", () => {
    const src = fs.readFileSync(path.join(ROOT, "netlify/functions/time-clock.js"), "utf8");
    assert.doesNotMatch(src, /setDoc|payruns/);
    /* 08n reads (never writes) the latest Daily Manpower day for each person's site */
    const daily = src.split("\n").filter((l) => /collection=eq\.daily/.test(l));
    assert.equal(daily.length, 1);
    assert.match(daily[0], /method: "GET"/);
    assert.match(src, /method: "PATCH", path: TABLE/);
  });
});
