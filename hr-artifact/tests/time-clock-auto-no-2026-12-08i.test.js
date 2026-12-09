"use strict";

/* 2026-12-08i — the phone time clock no longer asks for the employee number.
   Jeffrey, 8 Dec 2026: "make employee number be automatic", meaning "Fill
   from 201, no typing". The worker picks a name and takes a selfie; the
   server takes the number from the 201 file; HR checks the selfie against
   the 201 photo before Accept. A number a phone still sends (the old page,
   or a punch it queued offline) is still checked. */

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

const NOW = new Date("2026-12-07T23:52:30Z");
const JPEG = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20000, 7)]).toString("base64");
const SECRET = "test-secret";
const PID = lib.publicId(SECRET, "e1253");
const SITE = { name: "Tawason Yard 2", lat: 10.3512, lng: 123.9021, radius: 300, status: "Active" };

function emp(extra) {
  return Object.assign({ id: "e1253", name: "Dela Cruz, Juan", empNo: "1253", status: "Project-based", project: "Tawason Yard 2" }, extra || {});
}

function store() {
  const punches = [];
  return {
    punches: punches,
    async employees() { return [emp()]; },
    async tombstones() { return {}; },
    async projects() { return [SITE]; },
    async putPhoto() { return true; },
    async signPhotos() { return {}; },
    async getPunch(id) { return punches.find((r) => r.id === id) || null; },
    async insertPunch(row) { punches.push(Object.assign({}, row)); return row; },
    async listPunches() { return punches; },
    async patchPunches() { return []; },
  };
}

function punchBody(extra) {
  return Object.assign({
    action: "punch",
    clientId: "abcdefghijklmnop1234",
    empId: PID,
    kind: "in",
    photo: JPEG,
    lat: 10.3515,
    lng: 123.9025,
    accuracy: 12,
    takenAt: "2026-12-07T23:52:20Z",
    phoneTime: "2026-12-07T23:52:20Z",
  }, extra || {});
}

async function run(h, body) {
  const res = await h({ httpMethod: "POST", body: JSON.stringify(body), headers: { "x-nf-client-connection-ip": "1.2.3.4", "user-agent": "Phone" } });
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") };
}

describe("2026-12-08i employee number from the 201 file", () => {
  it("a punch with no number is recorded, with the number from the 201 file", async () => {
    const s = store();
    const h = fn.makeHandler({ store: s, now: () => NOW, session: () => null, secret: SECRET });
    const out = await run(h, punchBody());
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(out.body.empNo, "1253", "the phone shows the number it was filed under");
    assert.equal(out.body.name, "Dela Cruz, Juan");
    const row = s.punches[0];
    assert.equal(row.emp_no, "1253");
    assert.equal(row.emp_id, "e1253");
    assert.equal(row.no_check, true, "no number was typed, so none was checked");
  });

  it("a number a phone still sends is checked as before", async () => {
    const h = fn.makeHandler({ store: store(), now: () => NOW, session: () => null, secret: SECRET });
    const wrong = await run(h, punchBody({ empNo: "1254" }));
    assert.equal(wrong.status, 403);
    assert.equal(wrong.body.code, "wrong_emp_no");
    const right = await run(h, punchBody({ empNo: "CCD 01253", clientId: "abcdefghijklmnop5678" }));
    assert.equal(right.status, 200);
    assert.equal(lib.empNoCheck("1253", "").ok, true);
    assert.equal(lib.empNoCheck("1253", "").unchecked, true);
    assert.equal(lib.empNoCheck("1253", "1253").unchecked, false);
  });

  it("the phone list still shows no employee numbers", async () => {
    const h = fn.makeHandler({ store: store(), now: () => NOW, session: () => null, secret: SECRET });
    const out = await run(h, { action: "roster" });
    assert.equal(out.status, 200);
    assert.doesNotMatch(JSON.stringify(out.body), /1253/);
  });
});

describe("2026-12-08i the phone page", () => {
  it("asks only for the name and the picture", () => {
    assert.doesNotMatch(page, /id="empno"/);
    assert.doesNotMatch(page, /id="step-no"/);
    assert.doesNotMatch(page, /Your employee number/);
    assert.doesNotMatch(page, /empNo:/, "the payload carries no number");
    assert.match(page, /<span class="n">2<\/span>Your picture/);
    assert.match(page, /<span class="n">3<\/span>Tap one/);
    assert.match(page, /var ok = !!me && !!shot && !!fix && !busy;/, "and, since 2026-12-08j, a location");
    assert.match(page, /No\. ' \+ esc\(out\.empNo\)/, "the receipt shows the number from the 201 file");
  });

  it("the page's script parses and has no leftover number box", () => {
    const src = page.split("<script>")[1].split("</script>")[0];
    assert.doesNotThrow(() => new vm.Script(src));
    assert.doesNotMatch(src, /\$\("empno"\)|\$\("step-no"\)/);
  });
});

describe("2026-12-08i HR review", () => {
  const g = { date: "2026-12-08", ins: [{ kind: "in", lat: 10.3515, lng: 123.9025, accuracy_m: 10, punched_at: "2026-12-07T23:52:30Z", taken_at: "2026-12-07T23:52:20Z", no_check: true, status: "New" }], outs: [] };
  g.punches = g.ins;

  it("no longer flags every punch for the missing number", () => {
    const flags = tc.flagsFor(g, { pin: SITE, site: "Tawason Yard 2", dm: { exists: true, onDay: true, s: "Present" }, today: "2026-12-08", emp: emp(), photo201: true });
    assert.equal(flags.some((f) => f.k === "no_check"), false);
    assert.equal(flags.some((f) => f.k === "no_201_photo"), false);
  });

  it("warns when there is no 201 photo to compare the selfie with", () => {
    const flags = tc.flagsFor(g, { pin: SITE, site: "Tawason Yard 2", dm: { exists: true, onDay: true, s: "Present" }, today: "2026-12-08", emp: emp(), photo201: false });
    const f = flags.filter((x) => x.k === "no_201_photo")[0];
    assert.ok(f);
    assert.match(f.text, /No 201 photo/);
  });

  it("the screen tells HR to check the selfie, and shows the flag", () => {
    const S = { ui: { view: "timeclock", tc: { date: "2026-12-08", loadedFor: "2026-12-08", rows: [
      { id: "tp_" + "a".repeat(32), emp_id: "e1253", emp_no: "1253", emp_name: "Dela Cruz, Juan", kind: "in", work_date: "2026-12-08", punched_at: "2026-12-07T23:52:30Z", lat: 10.3515, lng: 123.9025, status: "New", no_check: true },
    ], photos: {}, choice: {}, show: "all", site: "" } }, employees: { e1253: emp() }, projects: {} };
    const out = tc.viewHtml({ hrQr: qr }, S);
    assert.match(out, /check each selfie against the 201 photo/);
    assert.doesNotMatch(out, /type their employee number/);
    assert.match(out, /No 201 photo to compare the selfie with/);
    assert.doesNotMatch(out, /could not check it/);
  });

  it("the poster's steps (five since 2026-12-08j) never ask for the number", () => {
    const out = tc.posterHtml(tc.LIVE_CLOCK, qr.svg(tc.LIVE_CLOCK, { px: 397 }), "", "");
    assert.doesNotMatch(out, /employee number/i);
    assert.equal((out.match(/font-weight:800;font-size:16pt">\d<\/td>/g) || []).length, 5);
    assert.match(out, /Pilia ang imong ngalan/);
    assert.match(out, /Kuhai og litrato ang imong nawong/);
  });

  it("is build 2026-12-09j", () => {
    assert.match(html, /const BUILD = "2026-12-09j"/);
  });
});
