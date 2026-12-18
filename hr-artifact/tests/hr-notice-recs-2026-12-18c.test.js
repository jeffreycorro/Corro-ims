"use strict";

/* 2026-12-18c. HR's signed notice: AOTP beside the next morning's MOR,
   Sunday 8:00 AM–5:00 PM is a regular Present day only when someone
   actually worked, and a worker is matched to their own Daily Manpower
   row. Synthetic names only. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const sr = require("../public/hr-sitereport");
const lib = require("../netlify/lib/site-report");
const otf = require("../public/hr-ot-filing");

const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
const page = fs.readFileSync(path.join(ROOT, "public/report.html"), "utf8");
const sw = fs.readFileSync(path.join(ROOT, "public/report-sw.js"), "utf8");

const SUN = "2026-12-13";
const SAT = "2026-12-12";
const MON = "2026-12-14";
const WED = "2026-12-16";

function extractFunction(src, name) {
  const needle = "function " + name + "(";
  const start = src.indexOf(needle);
  if (start < 0) throw new Error("missing " + name);
  let i = src.indexOf("{", start);
  let depth = 0;
  for (; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error("unclosed " + name);
}

function loadPortalPay() {
  const names = ["isSundayIso", "dayCredit", "clockMinutes", "sessionIsHalf", "payDayAmount"];
  const src = 'var STATUS_PENDING = "Has not yet arrived";\nfunction statusTextIsSeparated(){ return false; }\n' + names.map((name) => extractFunction(html, name)).join("\n");
  const ctx = {};
  vm.runInNewContext(src, ctx);
  return ctx;
}

function loadPayroll() {
  const src = fs.readFileSync(path.join(ROOT, "public/hr-payroll.js"), "utf8");
  const root = { console };
  vm.runInNewContext(src, { window: root, globalThis: root, console, Date, Math, JSON, Intl, Number, String, Object, Array, isNaN });
  return root.hrPayroll;
}

function loadAttendance() {
  const src = fs.readFileSync(path.join(ROOT, "public/hr-attendance.js"), "utf8");
  const root = { console, document: undefined };
  root.window = root;
  vm.runInNewContext(src, root);
  return root.hrAttendance;
}

function person(empId, name, present) {
  return { empId: empId, name: name, present: present };
}
function report(id, date, part, people, extra) {
  return Object.assign({
    id: id,
    work_date: date,
    part: part,
    site: "North Yard",
    filer_emp_id: "e1",
    filer_name: "Filer, Ada",
    status: "New",
    counted_at: date + "T0" + (part === "am" ? "0" : "8") + ":00:00.000Z",
    submitted_at: date + "T08:00:00.000Z",
    people: people,
    photo_paths: [],
    files: [],
    work_done: part === "pm" ? "Poured" : "Set out",
  }, extra || {});
}

const P = loadPayroll();
const portal = loadPortalPay();
const att = loadAttendance();

describe("2026-12-18c build stamp", () => {
  it("is build 2026-12-18c and the report cache matches", () => {
    assert.match(html, /const BUILD = "2026-12-18c"/);
    assert.match(sw, /var CACHE = "ccd-report-2026-12-18c"/);
    assert.match(html, /\.sr-aotp-mor\{display:grid;grid-template-columns:1fr 1fr/);
    assert.match(html, /@media\(max-width:720px\)\{\.sr-aotp-mor\{grid-template-columns:1fr\}/);
  });
});

describe("2026-12-18c AOTP beside MOR", () => {
  const satPm = report("sr_" + "a".repeat(32), SAT, "pm", [person("e1", "Crew, Cara", true)], {
    ot: { kind: "plan", start: "18:00", task: "Pour", reason: "Late truck", rows: [{ empId: "e1", name: "Crew, Cara", until: "21:00", hours: 3 }] },
  });
  const sunAm = report("sr_" + "b".repeat(32), SUN, "am", [person("e1", "Crew, Cara", true)], {
    ot: { kind: "confirm", otDate: SAT, planIds: ["otp_" + satPm.id], rows: [] },
  });
  const sunPm = report("sr_" + "c".repeat(32), SUN, "pm", [person("e1", "Crew, Cara", true)]);
  const monAm = report("sr_" + "d".repeat(32), MON, "am", [person("e1", "Crew, Cara", true)], {
    ot: { kind: "confirm", otDate: SUN, planIds: ["otp_" + sunPm.id], rows: [] },
  });
  const rows = [satPm, sunAm, sunPm, monAm];

  it("pairs Saturday afternoon with Sunday morning, and Sunday afternoon with Monday morning", () => {
    const groups = sr.groupReports(rows);
    groups.forEach((g) => { g.prevPm = sr.prevPmFor(g, rows); });
    const sunMorning = groups.find((g) => g.am && g.am.id === sunAm.id);
    const monMorning = groups.find((g) => g.am && g.am.id === monAm.id);
    assert.equal(sunMorning.prevPm.id, satPm.id);
    assert.equal(monMorning.prevPm.id, sunPm.id);
    assert.equal(sr.aotpLabel(SAT), "AOTP - 12.12.2026");
    assert.equal(sr.morLabel(SUN), "MOR - 12.13.2026");
    assert.equal(sr.morLabel(MON), "MOR - 12.14.2026");
  });

  it("renders the labels side by side on Site Reports and on the printed day", () => {
    const groups = sr.groupReports(rows);
    groups.forEach((g) => { g.prevPm = sr.prevPmFor(g, rows); });
    const S = {
      ui: { view: "sitereports", sr: { date: SUN, rows: rows, photos: {}, files: {}, choice: {}, show: "waiting", loadedFor: "waiting", prev: rows } },
      employees: { e1: { id: "e1", empNo: "9103", name: "Crew, Cara" } },
      daily: {},
      otplans: {},
      otreps: {},
    };
    const host = {
      __hrS: S,
      document: { getElementById: () => null, addEventListener() {} },
      dailyGet: () => null,
      toast() {}, render() {}, renderNav() {},
    };
    const out = sr.viewHtml(host, S);
    assert.match(out, /class="sr-aotp-mor"/);
    assert.match(out, /AOTP - 12\.12\.2026/);
    assert.match(out, /MOR - 12\.13\.2026/);
    assert.match(out, /AOTP - 12\.13\.2026/);
    assert.match(out, /MOR - 12\.14\.2026/);
    const aotp = out.indexOf("AOTP - 12.12.2026");
    const mor = out.indexOf("MOR - 12.13.2026");
    assert.ok(aotp >= 0 && mor > aotp, "AOTP is the left panel");
    const cards = sr.pairReports(groups);
    const printed = sr.printHtml(cards, {}, SUN, "");
    assert.match(printed, /AOTP - 12\.12\.2026/);
    assert.match(printed, /MOR - 12\.13\.2026/);
    assert.match(printed, /Afternoon · Sat 12 Dec/);
  });

  it("renders the same labels side by side on OT Filing", () => {
    const ctx = {
      S: {
        employees: { e1: { id: "e1", empNo: "9103", name: "Crew, Cara" } },
        otplans: {
          p1: {
            id: "p1", kind: "plan", otDate: SAT, site: "North Yard", deptHead: "Filer, Ada",
            rows: [{ empId: "e1", name: "Crew, Cara", hours: 3, expectedHours: 3, timeFrom: "18:00", timeTo: "21:00" }],
            deptSign: { signed: true, name: "Filer, Ada" }, hrSign: { signed: true, name: "HR" },
          },
        },
        otreps: {
          r1: {
            id: "r1", kind: "report", otDate: SAT, reportDate: SUN, site: "North Yard", planId: "p1",
            deptHead: "Filer, Ada",
            rows: [{ empId: "e1", name: "Crew, Cara", hours: 2, timeFrom: "18:00", timeTo: "20:00" }],
            attachments: [{ url: "https://example.test/scan.pdf", title: "scan.pdf" }],
            deptSign: { signed: true, name: "Filer, Ada" }, hrSign: { signed: true, name: "HR" },
          },
        },
        daily: {},
        settings: {},
      },
    };
    const pairs = otf.planActual(ctx, { from: SAT, to: MON });
    assert.equal(pairs.length, 1);
    assert.equal(pairs[0].otDate, SAT);
    assert.equal(pairs[0].reports[0].reportDate, SUN);
    assert.equal(pairs[0].people[0].planHours, 3);
    assert.equal(pairs[0].people[0].reportHours, 2);
    const view = otf.pageHtml({
      tab: "summary",
      pairs: pairs,
      summary: { rows: [], from: SAT, to: MON },
      filter: { mode: "range" },
      sites: ["North Yard"],
    });
    assert.match(view, /class="sr-aotp-mor"/);
    assert.match(view, /AOTP - 12\.12\.2026/);
    assert.match(view, /MOR - 12\.13\.2026/);
    assert.ok(view.indexOf("AOTP - 12.12.2026") < view.indexOf("MOR - 12.13.2026"));
    assert.equal(otf.aotpLabel(SAT), "AOTP - 12.12.2026");
    assert.equal(otf.morLabel(SUN), "MOR - 12.13.2026");
  });
});

describe("2026-12-18c Sunday is a regular day only when Present", () => {
  it("counts an explicit Sunday Present as one day and leaves a blank Sunday unpaid", () => {
    assert.equal(portal.isSundayIso(SUN), true);
    assert.equal(portal.isSundayIso(WED), false);
    assert.equal(portal.payDayAmount({ s: "" }, "e1", SUN), 0);
    assert.equal(portal.payDayAmount({}, "e1", SUN), 0);
    assert.equal(portal.payDayAmount({ s: "Present" }, "e1", SUN), 1);
    assert.equal(portal.payDayAmount({ s: "Present", ot: 3 }, "e1", SUN), 1);
    assert.equal(portal.payDayAmount({ s: "" }, "e1", WED), 1, "a blank weekday still starts as Present");
    assert.equal(portal.dayCredit({ s: "" }, SUN), 0);
    assert.equal(portal.dayCredit({ s: "Present" }, SUN), 1);

    const ctx = {
      employees: { e1: { id: "e1", name: "Crew, Cara" }, e2: { id: "e2", name: "Crew, Dan" } },
      holidays: [],
      daily: {
        d20261213: {
          id: "d20261213",
          date: SUN,
          rows: {
            e1: { s: "Present", ot: 3 },
            e2: { s: "" },
          },
        },
      },
    };
    const worked = P.tallyPersonPeriod("e1", SUN, SUN, ctx);
    assert.equal(worked.days, 1);
    assert.equal(worked.ot, 3);
    assert.equal(worked.hol, 0, "Sunday premium is not granted by itself");
    assert.equal(worked.holFactor, 0);
    assert.equal(worked.eligible, 1, "Sunday Present is eligible, not granted");
    const off = P.tallyPersonPeriod("e2", SUN, SUN, ctx);
    assert.equal(off.days, 0);
    assert.equal(off.ot, 0);
    assert.equal(off.hol, 0);
    const absent = P.tallyPersonPeriod("e9", SUN, SUN, ctx);
    assert.equal(absent.days, 0);

    const granted = P.tallyPersonPeriod("e1", SUN, SUN, {
      employees: ctx.employees,
      holidays: [],
      daily: { d20261213: { date: SUN, rows: { e1: { s: "Present", hol: 1 } } } },
    });
    assert.equal(granted.days, 1);
    assert.equal(granted.hol, 1);
    assert.equal(granted.holFactor, 0.3);

    const people = att.personSummaries(["2026-12"], {
      employees: ctx.employees,
      leaves: {},
      daily: ctx.daily,
      today: MON,
    });
    const cara = people.find((p) => p.empId === "e1");
    const dan = people.find((p) => p.empId === "e2");
    assert.equal(cara.present, 1);
    assert.equal(cara.dayCredit, 1);
    assert.equal(cara.otHours, 3);
    assert.equal(dan.present, 0);
    assert.equal(dan.dayCredit, 0);
  });

  it("does not default the Sunday manpower form to Present", () => {
    assert.match(html, /Sunday does not get that default/);
    assert.match(html, /if\(!next\.s && !sunday\) next\.s="Present"/);
    assert.match(html, /<option value=""'\+\(dayStatusOf\(r\)===""\?" selected":""\)\+'>Off<\/option>/);
    assert.match(page, /Sunday 8:00 AM–5:00 PM is regular attendance \(Present\) — only file OT for hours beyond 5:00 PM \(beyond 8h\)/);
    assert.match(page, /sundayRegularOnly\(otPm\.start, otPm\.pick\[ids\[s\]\]\)/);
  });

  it("refuses Sunday 8:00 AM–5:00 PM overtime for someone who is Present, and keeps hours after 5:00 PM", () => {
    const ctx = { byPid: { p1: { empId: "e1", name: "Crew, Cara" } } };
    const people = [{ empId: "e1", name: "Crew, Cara", present: true }];
    const plan = { start: "08:00", task: "Pour the footing", reason: "The truck was late", people: [{ id: "p1", until: "17:00" }] };
    const blocked = lib.otPlanOf(plan, ctx, people, SUN);
    assert.equal(blocked.status, 400);
    assert.match(blocked.error.error, /Sunday 8:00 AM–5:00 PM is regular attendance/);
    const clipped = lib.otPlanOf(Object.assign({}, plan, { people: [{ id: "p1", until: "20:00" }] }), ctx, people, SUN);
    assert.equal(clipped.ot.rows[0].hours, 3);
    assert.equal(clipped.ot.rows[0].start, "17:00");
    assert.equal(clipped.ot.rows[0].until, "20:00");
    const night = lib.otPlanOf({ start: "18:00", task: "Pour", reason: "Late", people: [{ id: "p1", until: "21:00" }] }, ctx, people, SUN);
    assert.equal(night.ot.rows[0].hours, 3);
    assert.equal(night.ot.rows[0].start, undefined);
    const saturday = lib.otPlanOf(plan, ctx, people, SAT);
    assert.equal(saturday.ot.rows[0].hours, 9, "Saturday 8:00 AM–5:00 PM is not the Sunday rule");

    const nightPlan = {
      otDate: SUN, start: "08:00", planIds: ["otp_x"],
      rows: [{ empId: "e1", name: "Crew, Cara", until: "17:00", hours: 9, start: "08:00" }],
    };
    const confirm = {
      description: "Poured",
      people: [{ id: "p1", did: true, until: "17:00" }],
    };
    const refused = lib.otConfirmOf(confirm, Object.assign({ sundayPresent: { e1: true } }, ctx), MON, nightPlan);
    assert.equal(refused.status, 400);
    const open = lib.otConfirmOf(confirm, ctx, MON, nightPlan);
    assert.equal(open.ot.rows[0].hours, 9, "not marked Present: the morning confirmation is not clipped");

    const filing = {
      kind: "plan",
      otDate: SUN,
      site: "North Yard",
      deptHead: "Filer, Ada",
      rows: [{ empId: "e1", name: "Crew, Cara", hours: 12, timeFrom: "08:00", timeTo: "20:00", task: "Pour", reason: "Late" }],
      noOt: false,
    };
    const presentCtx = { S: { employees: { e1: { id: "e1", name: "Crew, Cara" } }, daily: { d20261213: { date: SUN, rows: { e1: { s: "Present" } } } }, otplans: {}, otreps: {}, settings: {} } };
    const clippedFiling = otf.validate(filing, presentCtx);
    assert.equal(clippedFiling.ok, true, clippedFiling.errors.join(" "));
    assert.equal(clippedFiling.doc.rows[0].hours, 3);
    assert.equal(clippedFiling.doc.rows[0].timeFrom, "17:00");
    const inside = otf.validate(Object.assign({}, filing, { rows: [{ empId: "e1", hours: 9, timeFrom: "08:00", timeTo: "17:00", task: "Pour", reason: "Late" }] }), presentCtx);
    assert.equal(inside.ok, false);
    assert.match(inside.errors.join(" "), /regular attendance/);
    const offCtx = { S: { employees: presentCtx.S.employees, daily: { d20261213: { date: SUN, rows: { e1: { s: "" } } } }, otplans: {}, otreps: {}, settings: {} } };
    const notPresent = otf.validate(Object.assign({}, filing, { rows: [{ empId: "e1", hours: 9, timeFrom: "08:00", timeTo: "17:00", task: "Pour", reason: "Late" }] }), offCtx);
    assert.equal(notPresent.ok, true, notPresent.errors.join(" "));
    assert.equal(notPresent.doc.rows[0].hours, 9);
    const note = otf.pageHtml({
      tab: "edit",
      draft: { kind: "plan", otDate: SUN, site: "North Yard", deptHead: "Filer, Ada", rows: [] },
      sites: ["North Yard"],
      planChoices: [],
      ctx: offCtx,
    });
    assert.match(note, /only file OT for hours beyond 5:00 PM/);
  });
});

describe("2026-12-18c a worker stays on their own row and site", () => {
  const cara = { id: "e9103", empNo: "9103", name: "Crew, Cara", project: "South Yard" };
  const dan = { id: "e9104", empNo: "9104", name: "Crew, Dan", project: "South Yard" };
  const known = { e9103: cara, e9104: dan };

  it("uses the employee-number row for the site, and does not guess when two names match", () => {
    const rows = {
      "9103": { s: "Has not yet arrived", site: "North Yard", empNo: "9103" },
      e9104: { s: "Present", site: "South Yard" },
    };
    assert.equal(lib.manpowerKey(rows, cara, known), "9103");
    assert.equal(sr.manpowerKey(rows, cara, known), "9103");
    const list = [
      { id: "p1", empId: "e9103", name: "Crew, Cara" },
      { id: "p2", empId: "e9104", name: "Crew, Dan" },
    ];
    const employees = [cara, dan];
    const day = { rows: rows };
    const north = lib.crewOf({ site: "North Yard", list: list, employees: employees, day: day, punches: [] });
    assert.deepEqual(north.map((p) => p.name), ["Crew, Cara"]);
    const south = lib.crewOf({ site: "South Yard", list: list, employees: employees, day: day, punches: [] });
    assert.deepEqual(south.map((p) => p.name), ["Crew, Dan"]);

    const twins = {
      k1: { s: "Absent", name: "Crew, Ana", site: "North Yard" },
      k2: { s: "Present", name: "Crew, Ana", site: "South Yard" },
    };
    const ana = { id: "e9", empNo: "9999", name: "Crew, Ana", project: "Office Yard" };
    assert.equal(lib.manpowerKey(twins, ana, { e9: ana }), "");
    const crew = lib.crewOf({
      site: "North Yard",
      list: [{ id: "pa", empId: "e9", name: "Crew, Ana" }],
      employees: [ana],
      day: { rows: twins },
      punches: [],
    });
    assert.deepEqual(crew, [], "an ambiguous name is not placed on either site");
  });

  it("writes Accept onto that same row and does not touch another worker", () => {
    const rec = {
      rows: {
        "9103": { s: "Has not yet arrived", site: "Old Yard" },
        e9104: { s: "Present", site: "South Yard" },
      },
    };
    const wrote = sr.applyAcceptRows(rec, { e9103: { s: "Present", site: "North Yard" } }, known);
    assert.deepEqual(wrote, ["9103"]);
    assert.equal(rec.rows["9103"].s, "Present");
    assert.equal(rec.rows["9103"].site, "North Yard");
    assert.equal(rec.rows.e9103, undefined, "no second shell is created under the employee id");
    assert.equal(rec.rows.e9104.s, "Present");
    assert.equal(rec.rows.e9104.site, "South Yard");
  });

  it("sees that employee-number row as on the day, so Accept can mark them Present", () => {
    const pm = report("sr_" + "e".repeat(32), WED, "pm", [person("e9103", "Crew, Cara", true)]);
    const g = sr.groupReports([pm])[0];
    const dm = sr.planAccept(g, (id) => {
      if (id !== "e9103") return { onDay: false };
      const key = sr.manpowerKey({ "9103": { s: "Has not yet arrived", site: "North Yard" } }, cara, known);
      const row = { "9103": { s: "Has not yet arrived", site: "North Yard" } }[key];
      return { onDay: !!row, s: row.s, site: row.site };
    });
    assert.deepEqual(dm.set.e9103.s, "Present");
    assert.equal(dm.set.e9104, undefined);
  });
});
