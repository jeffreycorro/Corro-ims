"use strict";

/* 2026-12-08n — the phone warns a worker who is far from their site, and
   201 Photos keeps looking past a face it is not sure of.
   Jeffrey, 8 Dec 2026: "what happens if location is far from the allowable
   area, what error or alert do we see" / "yes you can warn them for the
   distance". On the first live Find faces run, real faces scored 0.88-0.97
   and a data sheet's form lines 0.67-0.75. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const lib = require("../netlify/lib/time-clock");
const fn = require("../netlify/functions/time-clock");
const faces = require("../public/hr-201-faces");
const page = fs.readFileSync(path.join(ROOT, "public/clock.html"), "utf8");
const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");

const NOW = new Date("2026-12-08T00:05:00Z");
const SECRET = "test-secret";
const OFFICE = { name: "CORCONDEV Office", lat: 10.329943, lng: 123.902873, radius: 50, status: "Active" };
const YARD = { name: "Tawason Yard 2", lat: 10.3512, lng: 123.9021, radius: 300, status: "Active" };
const NOPIN = { name: "Medellin Lot", status: "Active" };

function emp(extra) {
  return Object.assign({ id: "e1253", name: "Dela Cruz, Juan", empNo: "1253", status: "Project-based", project: "Tawason Yard 2" }, extra || {});
}
function store(o) {
  o = o || {};
  return {
    async employees() { return o.employees || [emp(), emp({ id: "e1300", name: "Reyes, Ana", empNo: "1300", project: "CORCONDEV Office" })]; },
    async tombstones() { return {}; },
    async projects() { return o.projects || [OFFICE, YARD, NOPIN, { name: "Old Job", lat: 10.2, lng: 123.8, status: "Closed" }]; },
    latestDay: o.latestDay,
  };
}
async function roster(s) {
  const h = fn.makeHandler({ store: s, now: () => NOW, session: () => null, secret: SECRET });
  const res = await h({ httpMethod: "POST", headers: {}, body: JSON.stringify({ action: "roster" }) });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

describe("2026-12-08n the name list carries each person's site and the pins", () => {
  it("the site is where Daily Manpower last put them, else their 201 project", () => {
    assert.equal(lib.siteFor(emp(), null), "Tawason Yard 2");
    assert.equal(lib.siteFor(emp(), { site: "CORCONDEV  Office " }), "CORCONDEV Office");
    assert.equal(lib.siteFor(emp(), { site: "" }), "Tawason Yard 2");
    assert.equal(lib.siteFor(emp({ project: "" }), null), "");
    assert.equal(lib.siteKey(" Tawason  YARD 2 "), "tawason yard 2");
  });

  it("only pinned, open projects go to the phone, at about a metre", () => {
    const pins = lib.rosterSites(lib.pinnedSites([OFFICE, YARD, NOPIN, { name: "Old Job", lat: 10.2, lng: 123.8, status: "Closed" }]));
    assert.deepEqual(pins, [
      { name: "CORCONDEV Office", lat: 10.32994, lng: 123.90287, radius: 50 },
      { name: "Tawason Yard 2", lat: 10.3512, lng: 123.9021, radius: 300 },
    ]);
  });

  it("the roster answers with sites and each person's site, still no numbers or 201 ids", async () => {
    const out = await roster(store({ latestDay: async (d) => { assert.equal(d, "2026-12-08"); return { id: "d20261208", rows: { e1253: { site: "CORCONDEV Office" } } }; } }));
    assert.equal(out.status, 200);
    assert.deepEqual(out.body.people.map((p) => [p.name, p.site]), [["Dela Cruz, Juan", "CORCONDEV Office"], ["Reyes, Ana", "CORCONDEV Office"]]);
    assert.equal(out.body.sites.length, 2);
    const text = JSON.stringify(out.body);
    assert.doesNotMatch(text, /1253|1300|e1253|e1300/);
  });

  it("works when Daily Manpower cannot be read, or the store has no such call", async () => {
    const failed = await roster(store({ latestDay: async () => { throw new Error("db down"); } }));
    assert.equal(failed.status, 200);
    assert.equal(failed.body.people[0].site, "Tawason Yard 2");
    const none = await roster(store());
    assert.equal(none.status, 200);
    assert.equal(none.body.people[0].site, "Tawason Yard 2");
  });
});

describe("2026-12-08n the phone's warning", () => {
  const start = page.indexOf("  function siteKey(name)");
  const end = page.indexOf("  function showWhere()");
  const escStart = page.indexOf("  function esc(s)");
  const code = page.slice(escStart, page.indexOf("\n  }\n", escStart) + 4) + page.slice(start, end)
    + "\nthis.whereNow = whereNow; this.whereHtml = whereHtml; this.meters = meters;";
  const ctx = {};
  vm.runInNewContext(code, ctx);
  const pins = lib.rosterSites(lib.pinnedSites([OFFICE, YARD]));
  const at = (lat, lng, acc) => ({ lat: lat, lng: lng, accuracy: acc == null ? 10 : acc });
  /* about 991 m north of the office pin, the punch Jeffrey saw on 8 Dec */
  const far = at(10.329943 + 991 / 111195, 123.902873, 12);

  it("matches the server's distance", () => {
    assert.equal(ctx.meters(far, OFFICE), lib.metersBetween(far, OFFICE));
  });

  it("at the site: a quiet note; far: how far, the allowed area, and that the tap still works", () => {
    const office = { name: "Reyes, Ana", site: "CORCONDEV Office" };
    const ok = ctx.whereNow(at(10.32999, 123.90289), office, pins);
    assert.equal(ok.level, "ok");
    assert.match(ctx.whereHtml(ok), /^<div class="msg ok">At CORCONDEV Office \(\d+ m from the pin\)/);
    const w = ctx.whereNow(far, office, pins);
    assert.equal(w.level, "far");
    assert.ok(Math.abs(w.m - 991) <= 2, String(w.m));
    const out = ctx.whereHtml(w);
    assert.match(out, /<b>You are 99\d m from CORCONDEV Office<\/b>, outside its 50 m area/);
    assert.match(out, /You can still tap; HR will see the distance/);
    assert.match(out, /Layo ka sa CORCONDEV Office/);
    assert.equal(ctx.whereHtml(ctx.whereNow(at(10.36, 123.9021), { site: "Tawason Yard 2" }, pins)).match(/km|m from/) !== null, true);
    assert.match(ctx.whereHtml(ctx.whereNow(at(10.5, 123.9021), { site: "Tawason Yard 2" }, pins)), /You are 16\.\d km from Tawason Yard 2/);
  });

  it("a weak reading that may still be inside says wait, not far", () => {
    /* 2026-12-09a: up to 100 m of GPS error now counts as inside, so this is 170 m (was 120 m) */
    const w = ctx.whereNow(at(10.329943 + 170 / 111195, 123.902873, 150), { site: "CORCONDEV Office" }, pins);
    assert.equal(w.level, "weak");
    assert.match(ctx.whereHtml(w), /not exact yet \(±150 m\), so you may be outside CORCONDEV Office/);
    /* 2026-12-09a: Moran in the office read 56 m at ±16 m — that is at the office */
    assert.equal(ctx.whereNow(at(10.329943 + 56 / 111195, 123.902873, 16), { site: "CORCONDEV Office" }, pins).level, "ok");
    assert.equal(ctx.whereNow(at(10.329943 + 70 / 111195, 123.902873, 10), { site: "CORCONDEV Office" }, pins).level, "far");
  });

  it("inside another pinned site: names both", () => {
    const w = ctx.whereNow(at(10.3512, 123.9021), { site: "CORCONDEV Office" }, pins);
    assert.equal(w.level, "other");
    assert.match(ctx.whereHtml(w), /<b>You are at Tawason Yard 2<\/b>, not CORCONDEV Office \(your site on HR's list\)/);
  });

  it("a site with no pin is not checked, as on HR's screen; nothing before a location", () => {
    assert.equal(ctx.whereNow(far, { site: "Medellin Lot" }, pins), null);
    assert.equal(ctx.whereNow(at(10.3512, 123.9021), { site: "Medellin Lot" }, pins).level, "ok", "standing inside some pin still says where");
    assert.equal(ctx.whereNow(null, { site: "CORCONDEV Office" }, pins), null);
    assert.equal(ctx.whereNow(far, null, pins), null);
    assert.equal(ctx.whereHtml(null), "");
  });

  it("site names are escaped", () => {
    const evil = [{ name: "<img src=x onerror=1>", lat: 10.3, lng: 123.9, radius: 50 }];
    const out = ctx.whereHtml(ctx.whereNow(at(10.4, 123.9), { site: "<img src=x onerror=1>" }, evil));
    assert.doesNotMatch(out, /<img/);
    assert.match(out, /&lt;img src=x onerror=1&gt;/);
  });

  it("sits above the buttons, follows the GPS and the name, is kept for no signal, and shows after the punch", () => {
    assert.ok(page.indexOf('<div id="where" aria-live="polite"></div>') < page.indexOf('<button type="button" class="in" data-kind="in" disabled>Time in</button>'));
    assert.ok(page.indexOf('<div id="where"') > page.indexOf('id="step-punch"'));
    assert.match(page, /showWhere\(\);\n {4}ready\(\);\n {2}\}\n {2}\/\* What to do, for the phone/);
    assert.match(page, /startGps\(\);\n {4}showWhere\(\);\n {4}ready\(\);/);
    assert.match(page, /keep\(ROSTER_KEY, \{ people: people, sites: sites, at: out\.now \|\| "" \}\)/);
    assert.match(page, /sites = Array\.isArray\(saved\.sites\) \? saved\.sites : \[\];/);
    assert.match(page, /'<div class="msg wait">Recorded ' \+ esc\(/);
    assert.doesNotMatch(page.slice(page.indexOf("function doPunch"), page.indexOf("function send(")), /whereNow/, "the warning never stops a punch");
  });
});

describe("2026-12-08n 201 Photos: a face it is not sure of", () => {
  it("is sure at 0.85 and up", () => {
    assert.equal(faces.SURE_SCORE, 0.85);
    assert.equal(faces.isSure(0.88), true);
    assert.equal(faces.isSure(0.75), false);
  });

  it("a sure face is ticked; an unsure one is kept unticked while the other files are tried", () => {
    assert.deepEqual(faces.settle({ preview: "p", score: 0.93, from: "photo slot", title: "x" }, null, 1, 3),
      { preview: "p", score: 0.93, from: "photo slot", title: "x", status: "found", tried: 1, use: true, unsure: false });
    assert.deepEqual(faces.settle(null, { preview: "q", score: 0.71, from: "data sheet", title: "y" }, 4, 4),
      { preview: "q", score: 0.71, from: "data sheet", title: "y", status: "found", tried: 4, use: false, unsure: true });
    assert.deepEqual(faces.settle(null, null, 3, 3), { status: "none", tried: 3 });
    assert.deepEqual(faces.settle(null, null, 0, 0), { status: "nothing", tried: 0 });
  });

  it("the row says not sure, unticked", () => {
    const S = { ui: { view: "faces" }, employees: { e1: { id: "e1", name: "Albura, Gregorio M. JR.", empNo: "1245" } }, settings: {} };
    const host = { __hrS: S, document: { getElementById: () => null, addEventListener() {} }, activeEmps: () => Object.values(S.employees), docFiles: () => [], TODAY: "2026-12-08" };
    faces.viewHtml(host, S);
    S.ui.faces.rows.e1 = faces.settle(null, { preview: "data:image/jpeg;base64,AAAA", score: 0.75, from: "data sheet", title: "1245-EMPLOYEE DATA SHEET.pdf" }, 2, 2);
    const out = faces.viewHtml(host, S);
    assert.match(out, /data-face-use="e1"> use this <span class="pill warn"[^>]*>not sure — check<\/span>/);
    assert.match(out, /Save 0 ticked/);
  });

  it("this is build 2026-12-09a", () => {
    assert.match(html, /const BUILD = "2026-12-09a"/);
  });
});
