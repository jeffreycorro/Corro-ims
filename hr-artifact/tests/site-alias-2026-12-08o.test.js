"use strict";

/* 2026-12-08o — old site names meet their project's pin.
   On the live roster after 08n, office staff were "ADMINS" (24) and
   "Admins 2" (6), and sites read "Tawason", "CTU Barili", "Tagba-o", "Danlag".
   The project list (and its pins) uses the names Jeffrey set on 4 Dec 2026
   ("ADMINS" → CORCONDEV Office, "Tawason" → Tawason Yard 2, …). So the phone
   warning, HR's off-site flag and the site report's crew found no match.
   Jeffrey, 8 Dec 2026: "admin is for corcondev office". */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const pay = require("../public/hr-project-pay");
const clock = require("../netlify/lib/time-clock");
const sr = require("../netlify/lib/site-report");
const fn = require("../netlify/functions/time-clock");
const tc = require("../public/hr-timeclock");
const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");

describe("2026-12-08o the name a site is filed under → the project with the pin", () => {
  it("every name on the live roster of 8 Dec resolves to a project on the list", () => {
    const live = {
      ADMINS: "CORCONDEV Office",
      "Admins 2": "CORCONDEV Office",
      "UP She Shelter": "UP She Shelter",
      "Tawason Yard 2": "Tawason Yard 2",
      Tawason: "Tawason Yard 2",
      "CTU Barili": "CTU Barili Dormitory P2",
      "CTU Mandaue": "CTU Mandaue MPB P1",
      Danlag: "Danlag Yard",
      "Labangon Chapel": "24HH0142 Labangon Chapel (Package B)",
      "CTU Dumanjug (HM P2)": "CTU Dumanjug HM P3",
      "Danao SPLPA": "Danao Guinacot",
      "Tagba-o": "26HH0078 Tagbao FMR P3",
    };
    Object.keys(live).forEach((n) => assert.equal(pay.paySiteForPin(n), live[n], n));
    assert.equal(pay.paySiteForPin("  admins  "), "CORCONDEV Office", "case and spaces");
    assert.equal(pay.paySiteForPin("Someplace New"), "Someplace New", "an unknown name stays as written");
    assert.equal(pay.paySiteForPin(""), "");
  });

  it("the browser copy is untouched: no module there, the same functions as before", () => {
    const src = fs.readFileSync(path.join(ROOT, "public/hr-project-pay.js"), "utf8");
    assert.match(src, /if \(typeof module === "object" && module && module\.exports && typeof window === "undefined"\)/);
    assert.match(html, /<script src="\/hr-project-pay\.js"><\/script>/);
  });
});

describe("2026-12-08o the phone's list, the site report crew, HR's flag", () => {
  it("the phone gets the project name, so the office warning fires for ADMINS staff", async () => {
    assert.equal(clock.siteFor({ project: "ADMINS" }, null), "CORCONDEV Office");
    assert.equal(clock.siteFor({ project: "UP She Shelter" }, { site: "Tawason" }), "Tawason Yard 2");
    const store = {
      async employees() { return [{ id: "e1", name: "Abapo, Jean C.", empNo: "1242", status: "Regular", project: "ADMINS" }]; },
      async tombstones() { return {}; },
      async projects() { return [{ name: "CORCONDEV Office", lat: 10.329943, lng: 123.902873, radius: 50, status: "Active" }]; },
      async latestDay() { return { id: "d20261208", rows: { e1: { site: "Admins 2" } } }; },
    };
    const h = fn.makeHandler({ store: store, now: () => new Date("2026-12-08T00:05:00Z"), session: () => null, secret: "s" });
    const res = await h({ httpMethod: "POST", headers: {}, body: JSON.stringify({ action: "roster" }) });
    const body = JSON.parse(res.body);
    assert.equal(body.people[0].site, "CORCONDEV Office");
    assert.equal(body.sites[0].name, "CORCONDEV Office");
  });

  it("the CORCONDEV Office report lists ADMINS and Admins 2 people; Tawason people are on Tawason Yard 2", () => {
    const list = [{ id: "p1", empId: "e1", name: "A" }, { id: "p2", empId: "e2", name: "B" }, { id: "p3", empId: "e3", name: "C" }, { id: "p4", empId: "e4", name: "D" }];
    const employees = [{ id: "e1", project: "ADMINS" }, { id: "e2", project: "UP She Shelter" }, { id: "e3", project: "Tawason" }, { id: "e4", project: "UP She Shelter" }];
    const day = { rows: { e2: { site: "Admins 2" } } };
    const office = sr.crewOf({ site: "CORCONDEV Office", list: list, employees: employees, day: day, punches: [] });
    assert.deepEqual(office.map((p) => p.name), ["A", "B"]);
    const yard = sr.crewOf({ site: "Tawason Yard 2", list: list, employees: employees, day: day, punches: [] });
    assert.deepEqual(yard.map((p) => p.name), ["C"]);
    const shelter = sr.crewOf({ site: "UP She Shelter", list: list, employees: employees, day: day, punches: [] });
    assert.deepEqual(shelter.map((p) => p.name), ["D"], "Daily Manpower moved B to the office");
  });

  it("HR's Phone Time Clock finds the office pin for an ADMINS punch and flags 991 m", () => {
    const office = { id: "p1", name: "CORCONDEV Office", lat: 10.329943, lng: 123.902873, radius: 50 };
    const S = { ui: { view: "timeclock" }, employees: { e1: { id: "e1", name: "Abapo, Jean C.", project: "ADMINS" } }, projects: { p1: office }, daily: {} };
    const host = { __hrS: S, paySiteForPin: pay.paySiteForPin, dailyGet: () => null, dailySiteOf: (rec, e) => e.project };
    const ctx = tc.contextFor ? tc.contextFor(host, S, { empId: "e1", date: "2026-12-08", project: "ADMINS" }, "2026-12-08") : null;
    assert.ok(ctx, "contextFor is exported");
    assert.equal(ctx.site, "ADMINS");
    assert.deepEqual(ctx.pin, { lat: 10.329943, lng: 123.902873, radius: 50 });
    const far = { kind: "in", lat: 10.329943 + 991 / 111195, lng: 123.902873, accuracy_m: 12, near_site: "", punched_at: "2026-12-08T00:05:00Z", status: "New" };
    const flags = tc.flagsFor({ ins: [far], outs: [], date: "2026-12-08" }, Object.assign({}, ctx, { today: "2026-12-08" }));
    const out = flags.filter((f) => f.k === "outside");
    assert.equal(out.length, 1);
    assert.match(out[0].text, /^Time in: 99\d m from ADMINS \(radius 50 m\)/);
    assert.equal(flags.filter((f) => f.k === "no_pin").length, 0);
  });

  it("this is build 2026-12-09h", () => {
    assert.match(html, /const BUILD = "2026-12-09j"/);
  });
});
