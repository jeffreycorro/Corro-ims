"use strict";

/* 2026-12-08j — the phone time clock needs a location, and works at sites
   with no signal. Jeffrey, 8 Dec 2026:
   - "it says location not allowed. how can we always have the location"
     → "Require + fix steps": no location, no punch; the page shows the steps
     for the phone in hand and a Try again button.
   - "what do we do on the location specially for no service areas and they
     only upload time to time?" → "Picture time, checked": a punch that
     reaches the server more than 10 minutes late counts at the time of its
     picture (the phone's clock corrected by the server's clock from the last
     signal); a phone clock that moved is flagged red for HR.
   - "Yes, works offline": /clock opens with no signal after one visit
     (Add to Home Screen), with the name list kept on the phone. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const lib = require("../netlify/lib/time-clock");
const fn = require("../netlify/functions/time-clock");
const tc = require("../public/hr-timeclock");
const qr = require("../public/hr-qr");

const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
const page = fs.readFileSync(path.join(ROOT, "public/clock.html"), "utf8");
const swSrc = fs.readFileSync(path.join(ROOT, "public/clock-sw.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "public/clock.webmanifest"), "utf8"));
const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261208000003_hr_time_punches_offline.sql"), "utf8");

const JPEG = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20000, 7)]).toString("base64");
const SECRET = "test-secret";
const PID = lib.publicId(SECRET, "e1253");
const SITE = { name: "Tawason Yard 2", lat: 10.3512, lng: 123.9021, radius: 300, status: "Active" };

/* Time out at 5:05 PM on 7 Dec at a site with no signal; the phone reaches
   signal and sends it at 7:10 AM on 8 Dec (Manila). */
const TAKEN = "2026-12-07T09:05:00.000Z";
const ARRIVE = new Date("2026-12-07T23:10:00.000Z");
const PHONE_AHEAD_MS = 30 * 1000; /* this phone's clock runs 30 s fast */

function emp(extra) {
  return Object.assign({ id: "e1253", name: "Dela Cruz, Juan", empNo: "1253", status: "Project-based", project: "Tawason Yard 2" }, extra || {});
}

function store(opts) {
  const o = opts || {};
  const punches = [];
  const photos = [];
  return {
    punches: punches,
    photos: photos,
    async employees() { return [emp()]; },
    async tombstones() { return {}; },
    async projects() { return [SITE]; },
    async putPhoto(p) { photos.push(p); return true; },
    async signPhotos() { return {}; },
    async getPunch(id) { return punches.find((r) => r.id === id) || null; },
    async insertPunch(row) {
      const keep = o.oldTable ? lib.withoutOfflineColumns(row) : Object.assign({}, row);
      punches.push(keep);
      return keep;
    },
    async listPunches() { return punches; },
    async patchPunches() { return []; },
  };
}

function iso(ms) { return new Date(ms).toISOString(); }

/* What the 08j page sends for a punch made at `taken` and sent at `arrive`. */
function lateBody(extra) {
  const taken = Date.parse(TAKEN);
  return Object.assign({
    action: "punch",
    clientId: "abcdefghijklmnop1234",
    empId: PID,
    kind: "out",
    photo: JPEG,
    lat: 10.3515,
    lng: 123.9025,
    accuracy: 12,
    gpsError: "",
    takenAt: TAKEN,
    phoneTime: iso(taken + PHONE_AHEAD_MS),
    sentAt: iso(ARRIVE.getTime() + PHONE_AHEAD_MS),
    clock: { synced: true, sameSession: false, phoneElapsed: 9 * 3600 * 1000 },
  }, extra || {});
}

async function run(h, body) {
  const res = await h({ httpMethod: "POST", body: JSON.stringify(body), headers: { "x-nf-client-connection-ip": "1.2.3.4", "user-agent": "Phone" } });
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") };
}

describe("2026-12-08j no location, no punch", () => {
  it("refuses a punch with no location, and saves no picture", async () => {
    const s = store();
    const h = fn.makeHandler({ store: s, now: () => ARRIVE, session: () => null, secret: SECRET });
    for (const bad of [{ lat: null, lng: null }, { lat: 0, lng: 0 }, { lat: "x", lng: 123.9 }, { lat: 95, lng: 123.9 }]) {
      const out = await run(h, lateBody(Object.assign({ takenAt: ARRIVE.toISOString(), sentAt: undefined }, bad)));
      assert.equal(out.status, 400, JSON.stringify(bad));
      assert.equal(out.body.code, "no_location");
      assert.match(out.body.error, /Turn on Location \(GPS\) and allow it/);
      assert.match(out.body.error, /I-on ang Location/);
    }
    assert.equal(s.punches.length, 0);
    assert.equal(s.photos.length, 0, "the picture is not uploaded either");
  });

  it("a punch with a location is saved with no GPS error", async () => {
    const s = store();
    const h = fn.makeHandler({ store: s, now: () => ARRIVE, session: () => null, secret: SECRET });
    const out = await run(h, lateBody({ takenAt: iso(ARRIVE.getTime() - 5000), phoneTime: iso(ARRIVE.getTime() - 5000), sentAt: iso(ARRIVE.getTime()), gpsError: "not allowed" }));
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(s.punches[0].gps_error, "");
  });
});

describe("2026-12-08j the time that counts", () => {
  it("online: the server's arrival time, as before", () => {
    const c = lib.countedTime(ARRIVE, { takenAt: iso(ARRIVE.getTime() - 20 * 1000) });
    assert.equal(c.at.toISOString(), ARRIVE.toISOString());
    assert.equal(c.offline, false);
    assert.equal(c.check, "");
    const edge = lib.countedTime(ARRIVE, { takenAt: iso(ARRIVE.getTime() - lib.LATE_MS) });
    assert.equal(edge.offline, false, "10 minutes late is still online");
    assert.equal(lib.countedTime(ARRIVE, {}).at.toISOString(), ARRIVE.toISOString(), "no picture time: the arrival");
  });

  it("no signal: the picture time counts when the phone's clock held steady", () => {
    const c = lib.countedTime(ARRIVE, lateBody());
    assert.equal(c.at.toISOString(), TAKEN);
    assert.equal(c.offline, true);
    assert.equal(c.check, "");
  });

  it("flags a phone clock changed between the punch and sending it", () => {
    /* the worker set the phone back an hour before the signal came back */
    const body = lateBody({ sentAt: iso(ARRIVE.getTime() + PHONE_AHEAD_MS - 3600 * 1000) });
    const c = lib.countedTime(ARRIVE, body);
    assert.equal(c.offline, true);
    assert.equal(c.check, "changed");
    assert.equal(lib.clockCheck(ARRIVE, lateBody({ sentAt: iso(ARRIVE.getTime() + PHONE_AHEAD_MS + 60 * 1000) })), "", "a minute of drift is not a change");
  });

  it("flags a clock moved back while the page stayed open", () => {
    const body = lateBody({ sentAt: undefined, clock: { synced: true, sameSession: true, perfElapsed: 3600 * 1000, phoneElapsed: 3000 * 1000 } });
    assert.equal(lib.countedTime(ARRIVE, body).check, "moved_back");
    const steady = lateBody({ sentAt: undefined, clock: { synced: true, sameSession: true, perfElapsed: 3600 * 1000, phoneElapsed: 3600 * 1000 + 500 } });
    assert.equal(lib.countedTime(ARRIVE, steady).check, "");
  });

  it("warns when the phone never reached the server before the punch", () => {
    const c = lib.countedTime(ARRIVE, lateBody({ clock: { synced: false } }));
    assert.equal(c.at.toISOString(), TAKEN, "the phone's own clock is all there is");
    assert.equal(c.check, "no_sync");
  });

  it("a picture time ahead of the server is flagged; one over 7 days old uses the arrival", () => {
    const ahead = lib.countedTime(ARRIVE, { takenAt: iso(ARRIVE.getTime() + 5 * 60 * 1000) });
    assert.equal(ahead.at.toISOString(), ARRIVE.toISOString());
    assert.equal(ahead.check, "future");
    const old = lib.countedTime(ARRIVE, { takenAt: iso(ARRIVE.getTime() - 8 * 86400 * 1000) });
    assert.equal(old.at.toISOString(), ARRIVE.toISOString());
    assert.equal(old.offline, true);
    assert.equal(old.check, "too_old");
  });

  it("the server records it on the day of the picture, and the phone shows both times", async () => {
    const s = store();
    const h = fn.makeHandler({ store: s, now: () => ARRIVE, session: () => null, secret: SECRET });
    const out = await run(h, lateBody());
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const row = s.punches[0];
    assert.equal(row.counted_at, TAKEN);
    assert.equal(row.punched_at, ARRIVE.toISOString(), "punched_at stays the arrival");
    assert.equal(row.work_date, "2026-12-07", "the day of the picture, not of the upload");
    assert.equal(row.offline, true);
    assert.equal(row.clock_check, "");
    assert.equal(row.sent_phone_time, iso(ARRIVE.getTime() + PHONE_AHEAD_MS));
    assert.match(row.photo_path, /^2026-12-07\//);
    assert.equal(out.body.at, TAKEN);
    assert.equal(out.body.clock, "5:05 PM");
    assert.equal(out.body.arrivedClock, "7:10 AM");
    assert.equal(out.body.offline, true);
    assert.equal(out.body.date, "2026-12-07");
    assert.equal(out.body.now, ARRIVE.toISOString(), "every answer carries the server's clock");
    const again = await run(h, lateBody());
    assert.equal(again.body.repeat, true);
    assert.equal(again.body.at, TAKEN);
    assert.equal(again.body.now, ARRIVE.toISOString());
  });

  it("the name list carries the server's clock for the phone to keep", async () => {
    const h = fn.makeHandler({ store: store(), now: () => ARRIVE, session: () => null, secret: SECRET });
    const out = await run(h, { action: "roster" });
    assert.equal(out.body.now, ARRIVE.toISOString());
  });

  it("before the migration runs, the receipt still shows the picture time", async () => {
    const s = store({ oldTable: true });
    const h = fn.makeHandler({ store: s, now: () => ARRIVE, session: () => null, secret: SECRET });
    const out = await run(h, lateBody());
    assert.equal(out.status, 200);
    assert.equal(s.punches[0].counted_at, undefined);
    assert.equal(s.punches[0].work_date, "2026-12-07");
    assert.equal(out.body.at, TAKEN);
  });
});

describe("2026-12-08j the table without the new columns", () => {
  async function withFetch(answer, body) {
    const env = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE };
    const was = global.fetch;
    const calls = [];
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE = "test-service-role";
    global.fetch = async (url, init) => {
      const call = { url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : null };
      calls.push(call);
      const a = answer(call);
      return { ok: a.status < 400, status: a.status, text: async () => JSON.stringify(a.json) };
    };
    try {
      return { out: await body(fn.defaultStore()), calls: calls };
    } finally {
      global.fetch = was;
      if (env.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = env.url;
      if (env.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE; else process.env.SUPABASE_SERVICE_ROLE = env.key;
    }
  }

  it("saves the punch without them instead of failing", async () => {
    const row = { id: "tp_x", work_date: "2026-12-07", counted_at: TAKEN, offline: true, sent_phone_time: null, clock_check: "" };
    const r = await withFetch((c) => (c.body && "counted_at" in c.body
      ? { status: 400, json: { code: "PGRST204", message: "Could not find the 'counted_at' column of 'hr_time_punches' in the schema cache" } }
      : { status: 201, json: [c.body] }), (st) => st.insertPunch(row));
    assert.equal(r.calls.length, 2);
    assert.deepEqual(r.out, { id: "tp_x", work_date: "2026-12-07" });
  });

  it("any other database error still stops the punch", async () => {
    await assert.rejects(withFetch(() => ({ status: 500, json: { code: "XX000", message: "boom" } }), (st) => st.insertPunch({ id: "tp_x", counted_at: TAKEN })), /boom/);
  });

  it("HR's list falls back to the old columns", async () => {
    const r = await withFetch((c) => (/counted_at/.test(c.url)
      ? { status: 400, json: { code: "42703", message: "column hr_time_punches.counted_at does not exist" } }
      : { status: 200, json: [{ id: "tp_x" }] }), (st) => st.listPunches("2026-12-07", "2026-12-08"));
    assert.equal(r.calls.length, 2);
    assert.doesNotMatch(r.calls[1].url, /counted_at|clock_check/);
    assert.deepEqual(r.out, [{ id: "tp_x" }]);
  });

  it("knows a missing column when it sees one", () => {
    assert.equal(lib.missingColumn({ details: { code: "PGRST204" } }), true);
    assert.equal(lib.missingColumn({ details: { code: "42703" } }), true);
    assert.equal(lib.missingColumn({ message: "column hr_time_punches.offline does not exist" }), true);
    assert.equal(lib.missingColumn({ details: { code: "23505", message: "duplicate key" } }), false);
    assert.equal(lib.missingColumn(null), false);
  });

  it("the migration adds the four columns and touches nothing else", () => {
    assert.match(sql, /add column if not exists counted_at timestamptz/);
    assert.match(sql, /add column if not exists offline boolean not null default false/);
    assert.match(sql, /add column if not exists sent_phone_time timestamptz/);
    assert.match(sql, /add column if not exists clock_check text not null default ''/);
    assert.match(sql, /notify pgrst, 'reload schema'/);
    assert.match(sql, /kfflyzprxcidmsdjhuej/);
    assert.doesNotMatch(sql, /\b(drop|delete|truncate|update)\b/i);
    lib.OFFLINE_COLUMNS.forEach((c) => assert.match(sql, new RegExp("add column if not exists " + c + " ")));
  });
});

describe("2026-12-08j HR review", () => {
  const late = { id: "tp_" + "c".repeat(32), emp_id: "e1253", emp_name: "Dela Cruz, Juan", emp_no: "1253", kind: "out", work_date: "2026-12-07", punched_at: ARRIVE.toISOString(), taken_at: TAKEN, counted_at: TAKEN, offline: true, clock_check: "", lat: 10.3515, lng: 123.9025, accuracy_m: 12, status: "New" };
  const inRow = { id: "tp_" + "a".repeat(32), emp_id: "e1253", emp_name: "Dela Cruz, Juan", emp_no: "1253", kind: "in", work_date: "2026-12-07", punched_at: "2026-12-06T23:52:30Z", taken_at: "2026-12-06T23:52:20Z", counted_at: "2026-12-06T23:52:30Z", offline: false, clock_check: "", lat: 10.3515, lng: 123.9025, accuracy_m: 12, status: "New" };
  const ctx = { pin: SITE, site: "Tawason Yard 2", dm: { exists: true, onDay: true, s: "Present" }, today: "2026-12-08", emp: emp(), photo201: true };

  it("works out the time that counts, also for rows saved before the migration", () => {
    assert.equal(tc.isOffline(late), true);
    assert.equal(tc.timeOf(late), TAKEN);
    assert.equal(tc.isOffline(inRow), false);
    assert.equal(tc.timeOf(inRow), "2026-12-06T23:52:30Z");
    const oldLate = { punched_at: ARRIVE.toISOString(), taken_at: TAKEN };
    assert.equal(tc.isOffline(oldLate), true);
    assert.equal(tc.timeOf(oldLate), TAKEN);
    const oldOnline = { punched_at: "2026-12-06T23:52:30Z", taken_at: "2026-12-06T23:52:20Z" };
    assert.equal(tc.isOffline(oldOnline), false);
    assert.equal(tc.timeOf(oldOnline), "2026-12-06T23:52:30Z");
    assert.equal(tc.isOffline({ punched_at: ARRIVE.toISOString(), taken_at: iso(ARRIVE.getTime() - 9 * 86400 * 1000) }), false, "over 7 days late: the arrival");
  });

  it("Accept writes the picture time, and the day follows it", () => {
    const g = tc.groupPunches([late, inRow])[0];
    assert.equal(g.date, "2026-12-07");
    assert.equal(tc.planAccept(g, { in: "", out: "" }).set.out, "5:05 PM");
    const noDate = tc.groupPunches([Object.assign({}, late, { work_date: "" })])[0];
    assert.equal(noDate.date, "2026-12-07");
  });

  it("says the punch was made with no signal, and when it arrived", () => {
    const g = tc.groupPunches([late, inRow])[0];
    const flags = tc.flagsFor(g, ctx);
    const f = flags.filter((x) => x.k === "offline")[0];
    assert.ok(f, JSON.stringify(flags));
    assert.equal(f.level, "info");
    assert.equal(f.text, "Time out: no signal — picture 5:05 PM, sent 2026-12-08 7:10 AM; the picture time counts");
    assert.equal(flags.some((x) => x.k === "late_upload"), false);
    assert.equal(flags.some((x) => /^clock_/.test(x.k)), false);
  });

  it("flags a phone clock that moved in red, and an unchecked one in amber", () => {
    const want = { changed: ["clock_changed", "bad"], moved_back: ["clock_changed", "bad"], future: ["clock_changed", "bad"], no_sync: ["clock_unchecked", "warn"], too_old: ["clock_unchecked", "warn"] };
    Object.keys(want).forEach((chk) => {
      const g = tc.groupPunches([Object.assign({}, late, { clock_check: chk }), inRow])[0];
      const f = tc.flagsFor(g, ctx).filter((x) => /^clock_/.test(x.k));
      assert.equal(f.length, 1, chk);
      assert.equal(f[0].k, want[chk][0], chk);
      assert.equal(f[0].level, want[chk][1], chk);
    });
  });

  it("the screen shows the picture time with 'no signal' and the arrival", () => {
    const S = { ui: { view: "timeclock", tc: { date: "2026-12-07", loadedFor: "2026-12-07", rows: [late, inRow], photos: {}, choice: {}, show: "all", site: "" } }, employees: { e1253: emp() }, projects: {} };
    const out = tc.viewHtml({ hrQr: qr }, S);
    assert.match(out, /<b style="font-size:15px">5:05 PM<\/b><br><span class="lbl"[^>]*>no signal · sent 7:10 AM<\/span>/);
    assert.match(out, /A punch needs a location\. With no signal it waits on the phone and counts at the time of the picture/);
  });

  it("the poster asks for location and tells no-signal sites what to do", () => {
    const out = tc.posterHtml(tc.LIVE_CLOCK, qr.svg(tc.LIVE_CLOCK, { px: 397 }), "", "");
    assert.equal((out.match(/font-weight:800;font-size:16pt">\d<\/td>/g) || []).length, 5);
    assert.match(out, /Allow location and camera when the phone asks\./);
    assert.match(out, /Tugoti ang location ug camera kung mangutana ang phone\./);
    assert.match(out, /No signal at the site\?<\/b> Add this page to your Home Screen, then open it from the Home Screen once where there is signal\./);
    assert.match(out, /The time of your picture is what counts\./);
  });
});

describe("2026-12-08j the phone page", () => {
  const src = page.split("<script>")[1].split("</script>")[0];

  it("its script parses", () => {
    assert.doesNotThrow(() => new vm.Script(src));
  });

  it("Time in and Time out wait for a location, and say so", () => {
    assert.match(src, /var ok = !!me && !!shot && !!fix && !busy;/);
    assert.match(src, /if \(busy \|\| !me \|\| !shot \|\| !fix\) return;/);
    assert.match(page, /id="punch-need"[^>]*>The buttons open when your location is found\./); /* 15h: four buttons */
    assert.match(src, /gpsError: "",/);
  });

  it("shows fix steps for the phone in hand, and a Try again button", () => {
    assert.match(src, /if \(IN_APP\)/, "Messenger and Facebook's browser block location");
    assert.match(src, /aA<\/b> \(left of the address\) → <b>Website Settings<\/b> → <b>Location<\/b> → <b>Allow<\/b>/);
    assert.match(src, /Settings → Privacy &amp; Security → Location Services/);
    assert.match(src, /Settings → Apps → Chrome → Permissions → Location/);
    assert.match(src, /No signal is fine: the location comes from the satellites\./);
    assert.match(src, /id="gps-retry">Try again<\/button>/);
    assert.match(src, /closest\("#gps-retry"\)\) retryGps\(\)/);
    assert.match(src, /startGps\(\); \/\* GPS needs no signal/, "location is asked for as soon as the page opens");
  });

  it("keeps the server's clock and the name list for opening with no signal", () => {
    assert.match(src, /if \(j\.now\) setSync\(Date\.parse\(j\.now\), t0, t1\)/);
    assert.match(src, /keep\(SYNC_KEY, \{ offset: offset, server: serverMs, phone: mid \}\)/);
    /* 08n keeps the site pins with the names */
    assert.match(src, /keep\(ROSTER_KEY, \{ people: people, sites: sites, at: out\.now \|\| "" \}\)/);
    assert.match(src, /var saved = store\(ROSTER_KEY, null\);/);
    assert.match(src, /clock: clockInfo\(\),/);
    assert.match(src, /body\.sentAt = new Date\(\)\.toISOString\(\);/);
  });

  it("is an app on the Home Screen that opens offline", () => {
    assert.match(page, /<link rel="manifest" href="\/clock\.webmanifest">/);
    assert.match(page, /<meta name="apple-mobile-web-app-capable" content="yes">/);
    assert.match(src, /navigator\.serviceWorker\.register\("\/clock-sw\.js", \{ scope: "\/clock" \}\)/);
    assert.match(page, /then open it from the Home Screen once where there is signal\./);
    assert.equal(manifest.start_url, "/clock");
    assert.equal(manifest.scope, "/clock");
    assert.equal(manifest.display, "standalone");
    manifest.icons.forEach((i) => assert.ok(fs.existsSync(path.join(ROOT, "public", i.src)), i.src));
  });
});

describe("2026-12-08j the offline worker", () => {
  /* Runs public/clock-sw.js against a fake browser: a cache, a network that
     can be cut, and fetch events. */
  function boot() {
    const caches = {};
    const handlers = {};
    const net = { up: true, page: "<html>page v1</html>", seen: [] };
    function res(body, status) { return { ok: (status || 200) < 400, status: status || 200, redirected: false, body: body, clone() { return res(body, status); } }; }
    const cacheApi = {
      async open(name) {
        caches[name] = caches[name] || {};
        const c = caches[name];
        return {
          async addAll(list) { for (const u of list) { c[u] = await sandbox.fetch({ url: "https://hr.example" + u, method: "GET" }); } },
          async put(k, v) { c[typeof k === "string" ? k : new URL(k.url).pathname] = v; },
        };
      },
      async keys() { return Object.keys(caches); },
      async delete(name) { delete caches[name]; return true; },
      async match(k) { for (const n of Object.keys(caches)) if (caches[n][k]) return caches[n][k]; return undefined; },
    };
    const sandbox = {
      self: null,
      caches: cacheApi,
      URL: URL,
      Promise: Promise,
      setTimeout: setTimeout,
      clearTimeout: clearTimeout,
      fetch: async (req) => {
        net.seen.push(req.url);
        if (!net.up) throw new TypeError("Failed to fetch");
        return res(/\/clock(\.html)?$/.test(new URL(req.url).pathname) ? net.page : "asset");
      },
    };
    sandbox.self = {
      location: { origin: "https://hr.example" },
      addEventListener(type, f) { handlers[type] = f; },
      skipWaiting() { return Promise.resolve(); },
      clients: { claim() { return Promise.resolve(); } },
    };
    vm.runInNewContext(swSrc, sandbox);
    async function fire(type, ev) {
      let waited = null;
      let answer;
      const e = Object.assign({ waitUntil(p) { waited = p; }, respondWith(p) { answer = p; } }, ev || {});
      handlers[type](e);
      if (waited) await waited;
      return answer === undefined ? undefined : await answer;
    }
    return { caches, net, fire };
  }

  it("keeps the page on install and serves it when there is no signal", async () => {
    const w = boot();
    w.caches["ccd-clock-v0"] = { "/clock": "old" };
    w.caches["ccd-hr-static"] = { "/x.css": "portal" };
    await w.fire("install");
    await w.fire("activate");
    assert.deepEqual(Object.keys(w.caches).sort(), ["ccd-clock-v1", "ccd-hr-static"], "drops only its own old caches");
    assert.equal(w.caches["ccd-clock-v1"]["/clock"].body, "<html>page v1</html>");
    w.net.page = "<html>page v2</html>";
    const online = await w.fire("fetch", { request: { url: "https://hr.example/clock", method: "GET", mode: "navigate" } });
    assert.equal(online.body, "<html>page v2</html>", "with signal: the newest page");
    w.net.up = false;
    const offline = await w.fire("fetch", { request: { url: "https://hr.example/clock", method: "GET", mode: "navigate" } });
    assert.equal(offline.body, "<html>page v2</html>", "no signal: the page kept from the last visit");
    const icon = await w.fire("fetch", { request: { url: "https://hr.example/icon-192.png", method: "GET", mode: "no-cors" } });
    assert.equal(icon.body, "asset");
  });

  it("never answers for the punch function, other pages or other sites", async () => {
    const w = boot();
    for (const req of [
      { url: "https://hr.example/.netlify/functions/time-clock", method: "POST", mode: "cors" },
      { url: "https://hr.example/.netlify/functions/time-clock", method: "GET", mode: "cors" },
      { url: "https://hr.example/", method: "GET", mode: "navigate" },
      { url: "https://other.example/clock", method: "GET", mode: "navigate" },
    ]) {
      assert.equal(await w.fire("fetch", { request: req }), undefined, req.url);
    }
  });
});

describe("2026-12-08j build", () => {
  it("is build 2026-12-09j", () => {
    assert.match(html, /const BUILD = "2026-12-15h"/);
  });
});
