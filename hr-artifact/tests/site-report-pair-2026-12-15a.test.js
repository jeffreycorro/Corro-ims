"use strict";

/* 2026-12-15a. Jeffrey, 15 Dec 2026: the morning report on the right matches
   the afternoon report filed the day before (Monday with Saturday's). Morning
   Accept adds overtime only, person by person, and does not change Present
   or Absent. A morning cannot be accepted until that afternoon exists. The
   screen and the printed day list only the people ticked present. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const sr = require("../public/hr-sitereport");
const lib = require("../netlify/lib/site-report");
const fn = require("../netlify/functions/site-report");
const otSync = require("../public/hr-ot-sync");

const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
const page = fs.readFileSync(path.join(ROOT, "public/report.html"), "utf8");

const P = (empId, name, present) => ({ empId, name, present });
const AM_ID = "sr_" + "a".repeat(32);
const PM_ID = "sr_" + "b".repeat(32);
const LONE_ID = "sr_" + "c".repeat(32);
const PLAN_ID = "otp_" + PM_ID;

function report(id, date, part, people, extra) {
  return Object.assign({
    id: id, work_date: date, part: part, site: "Tawason Yard 2", filer_name: "Dela Cruz, Juan",
    status: "New", counted_at: date + "T0" + (part === "am" ? "0" : "8") + ":00:00.000Z",
    submitted_at: date + "T08:00:00.000Z", people: people, photo_paths: [], files: [],
    work_done: part === "am" ? "Set out" : "Poured",
  }, extra || {});
}

const satPeople = [P("e1", "Person 1", true), P("e2", "Person 2", true), P("e9", "Absent, Guy", false)];
const monPeople = [P("e1", "Person 1", true), P("e3", "Person 3", false)];
const monOt = {
  kind: "confirm", otDate: "2026-12-12", start: "18:00", description: "Poured the slab", planIds: [PLAN_ID], unanswered: [],
  rows: [
    { empId: "e1", name: "Person 1", planned: true, did: true, until: "21:00", hours: 3, start: "18:00", noReason: "", noNote: "", notInPlanReason: "" },
    { empId: "e2", name: "Person 2", planned: true, did: true, until: "20:00", hours: 2, start: "18:00", noReason: "", noNote: "", notInPlanReason: "" },
  ],
};
const saturday = report(PM_ID, "2026-12-12", "pm", satPeople);
const monday = report(AM_ID, "2026-12-14", "am", monPeople, { ot: monOt });
const lone = report(LONE_ID, "2026-12-09", "am", [P("e1", "Person 1", true), P("e9", "Absent, Guy", false)]);

function host(S) {
  return {
    __hrS: S,
    document: { getElementById: () => null, addEventListener() {} },
    dailyGet: (d) => S.daily["d" + String(d).replace(/-/g, "")] || null,
    dailyRow: (rec, e) => Object.assign({ s: "Present" }, rec.rows[e.id]),
    dailySiteOf: (rec, e) => (rec.rows[e.id] && rec.rows[e.id].site) || "",
    toast() {}, render() {}, renderNav() {},
    whoEdits: () => "Maria HR",
  };
}
function day(date, rows) {
  return { id: "d" + date.replace(/-/g, ""), date: date, rows: rows };
}
function portal(rows, extra) {
  const dm = {
    e1: { s: "Present", site: "Tawason Yard 2" },
    e2: { s: "Present", site: "Tawason Yard 2" },
    e3: { s: "Has not yet arrived", site: "Tawason Yard 2" },
    e9: { s: "Present", site: "Tawason Yard 2" },
  };
  return {
    ui: { view: "sitereports", sr: Object.assign({ date: "2026-12-14", rows: rows, photos: {}, files: {}, choice: {}, show: "waiting", loadedFor: "waiting", prev: [] }, extra || {}) },
    employees: {
      e1: { id: "e1", empNo: "1", name: "Person 1" },
      e2: { id: "e2", empNo: "2", name: "Person 2" },
      e3: { id: "e3", empNo: "3", name: "Person 3" },
      e9: { id: "e9", empNo: "9", name: "Absent, Guy" },
      eRoster: { id: "eRoster", empNo: "99", name: "Roster, Whole" },
    },
    otplans: {},
    otreps: {},
    daily: {
      d20261209: day("2026-12-09", dm),
      d20261212: day("2026-12-12", dm),
      d20261214: day("2026-12-14", dm),
    },
  };
}
function groupsOf(rows) {
  const S = portal(rows);
  return sr.groupReports(rows).map(function (g) {
    g.prevPm = sr.prevPmFor(g, rows);
    g.plan = sr.planAccept(g, (id) => ({ onDay: true, s: "Present", site: "Tawason Yard 2" }));
    g.dmExists = true;
    g.flags = sr.flagsFor(g, { today: "2026-12-15", hour: 9, prevPm: g.prevPm });
    return g;
  });
}

describe("2026-12-15a morning follows the previous afternoon", () => {
  it("is build 2026-12-15a", () => {
    assert.match(html, /const BUILD = "2026-12-18c"/);
  });

  it("pairs Monday's morning with Saturday's afternoon, oldest afternoon first", () => {
    const later = report("sr_" + "d".repeat(32), "2026-12-15", "pm", [P("e1", "Person 1", true)], { site: "Balaga" });
    const cards = sr.pairReports(groupsOf([monday, later, saturday, lone]));
    assert.equal(cards[0].noAfternoon, true, "Dec 9 morning has no afternoon in the 3 days before");
    assert.equal(cards[0].amGroup.date, "2026-12-09");
    const pair = cards.filter((c) => c.amGroup && c.amGroup.date === "2026-12-14")[0];
    assert.equal(pair.pmReport.id, PM_ID);
    assert.equal(strDate(pair.pmReport), "2026-12-12");
    assert.ok(cards.findIndex((c) => c.pmReport && c.pmReport.id === PM_ID) < cards.findIndex((c) => c.site === "Balaga"), "Saturday's afternoon (and its morning) before Dec 15");
  });

  it("the screen labels both dates, lists only people ticked present, and blocks a morning with no afternoon", () => {
    const S = portal([saturday, monday, lone]);
    const out = sr.viewHtml(host(S), S);
    assert.match(out, /Afternoon · Sat 12 Dec/);
    assert.match(out, /Morning after · Mon 14 Dec/);
    assert.match(out, /Person 1 — 3 hrs OT \(until 9:00 PM\)/);
    assert.match(out, /No afternoon report from the day before/);
    assert.match(out, /data-sr-ot="2026-12-14\|tawason yard 2\|name:dela cruz, juan"/);
    assert.match(out, /data-sr-ot-all="2026-12-14\|tawason yard 2\|name:dela cruz, juan"/);
    assert.match(out, /disabled/);
    assert.ok(out.indexOf("Saturday, December 12, 2026") < out.indexOf("Tuesday, December 15, 2026") || !/December 15/.test(out));
    assert.doesNotMatch(out, /Absent, Guy/);
    assert.doesNotMatch(out, /Roster, Whole/);
    assert.doesNotMatch(out, /not on report/i);
    assert.doesNotMatch(out, /not here/);
    const sat = out.slice(out.indexOf("Afternoon · Sat 12 Dec"), out.indexOf("Morning after · Mon 14 Dec"));
    assert.match(sat, /Person 1/);
    assert.match(sat, /Person 2/);
    assert.doesNotMatch(sat, /Person 3/);
  });

  it("the printed day uses the same pairing and the same present-only names", () => {
    const cards = sr.pairReports(groupsOf([saturday, monday, lone])).filter((c) => c.date === "2026-12-12" || (c.amGroup && c.amGroup.date === "2026-12-14"));
    const out = sr.printHtml(cards, {}, "2026-12-14", "");
    assert.match(out, /Afternoon · Sat 12 Dec/);
    assert.match(out, /Morning after · Mon 14 Dec/);
    assert.match(out, /Person 1/);
    assert.match(out, /Person 2/);
    assert.doesNotMatch(out, /Absent, Guy/);
    assert.doesNotMatch(out, /Not here/);
    assert.doesNotMatch(out, /not on report/i);
  });

  it("morning Accept changes no attendance; afternoon Accept still does", () => {
    const am = sr.groupReports([monday])[0];
    const dm = {
      e1: { onDay: true, s: "Present", site: "Tawason Yard 2" },
      e2: { onDay: true, s: "Present", site: "Tawason Yard 2" },
      e3: { onDay: true, s: "Present", site: "Tawason Yard 2" },
      e9: { onDay: true, s: "Present", site: "Tawason Yard 2" },
    };
    const morning = sr.planAccept(am, (id) => dm[id]);
    assert.deepEqual(morning.set, {}, "a morning report writes no status and no site");
    assert.deepEqual(morning.conflicts, []);
    assert.equal(morning.set.e3, undefined, "unticked on the morning: not marked Absent");
    assert.equal(morning.set.e1, undefined, "Present stays Present");

    const pm = sr.groupReports([saturday])[0];
    const afternoon = sr.planAccept(pm, (id) => dm[id]);
    assert.equal(afternoon.set.e9, undefined, "already Present and unticked: not flipped to Absent");
    assert.deepEqual(afternoon.conflicts.filter((c) => c.empId === "e9").map((c) => [c.have, c.report]), [["Present", "Absent"]]);
    const chosen = sr.planAccept(pm, (id) => dm[id], { "e9:s": "report" });
    assert.deepEqual(chosen.set.e9, { s: "Absent" }, "HR can still pick the report's Absent");
    assert.equal(afternoon.set.e1, undefined, "ticked and already Present: no rewrite");
    const ours = sr.groupReports([Object.assign({}, saturday, { people: [P("e9", "Absent, Guy", true)] })])[0];
    ours.reports = [{ status: "Accepted", applied: { set: { e9: { s: "Absent" } } } }];
    const undone = sr.planAccept(ours, (id) => Object.assign({}, dm[id], id === "e9" ? { s: "Absent" } : {}));
    assert.deepEqual(undone.set.e9, { s: "Present" }, "an Absent the portal wrote is undone when the afternoon ticks them");
    const kept = sr.planAccept(ours, (id) => Object.assign({}, dm[id], id === "e9" ? { s: "Absent" } : {}));
    ours.reports = [];
    const hrAbsent = sr.planAccept(sr.groupReports([Object.assign({}, saturday, { people: [P("e9", "Absent, Guy", true)] })])[0], (id) => Object.assign({}, dm[id], { s: "Absent" }));
    assert.equal(hrAbsent.set.e9, undefined, "HR's own Absent is not overwritten");
    assert.deepEqual(hrAbsent.conflicts.map((c) => [c.name, c.have, c.report]), [["Absent, Guy", "Absent", "Present"]]);
    assert.equal(kept.set.e9.s, "Present");
  });

  it("Accept is refused until the previous afternoon exists", () => {
    const g = sr.groupReports([lone])[0];
    g.prevPm = null;
    assert.match(sr.morningBlock(g), /No afternoon report from the day before/);
    const blocked = sr.morningOtFor(null, { otplans: {}, otreps: {} }, g, ["e1"]);
    assert.match(blocked.error, /cannot be accepted until it is filed/);
    assert.equal(blocked.doc, undefined);
    g.prevPm = saturday;
    assert.equal(sr.morningBlock(g), "");
  });

  it("accepting one person adds only that person's hours, and accepting again does not double them", () => {
    const g = sr.groupReports([monday])[0];
    g.prevPm = saturday;
    const S = {
      employees: { e1: { id: "e1", empNo: "1", name: "Person 1" }, e2: { id: "e2", empNo: "2", name: "Person 2" } },
      otplans: { [PLAN_ID]: { id: PLAN_ID, site: "Tawason Yard 2", rows: [{ empId: "e1", name: "Person 1" }, { empId: "e2", name: "Person 2" }] } },
      otreps: {},
    };
    const host0 = { whoEdits: () => "Maria HR" };
    const first = sr.morningOtFor(host0, S, g, ["e1"]);
    assert.equal(first.error, "", first.error);
    assert.equal(first.writeDoc, true);
    assert.equal(first.doc.rows.length, 1);
    assert.equal(first.doc.rows[0].empId, "e1");
    assert.equal(first.doc.rows[0].hours, 3);
    assert.deepEqual(first.doc.rows.map((r) => r.empId), ["e1"]);
    S.otreps[first.doc.id] = first.doc;
    const again = sr.morningOtFor(host0, S, g, ["e1"]);
    assert.equal(again.writeDoc, false, "the second accept does not write another row");
    assert.deepEqual(again.addedEmpIds, []);
    assert.equal(S.otreps[first.doc.id].rows.length, 1);
    assert.equal(S.otreps[first.doc.id].rows[0].hours, 3);
    const daily = { id: "d20261212", date: "2026-12-12", rows: { e1: { s: "Present", site: "Tawason Yard 2" }, e2: { s: "Present", site: "Tawason Yard 2" } } };
    assert.equal(otSync.planDaySync(daily, [S.otreps[first.doc.id]], "2026-12-12", S.employees, {}).next.rows.e1.ot, 3);
    const second = sr.morningOtFor(host0, S, g, ["e2"]);
    assert.equal(second.writeDoc, true);
    assert.deepEqual(second.doc.rows.map((r) => r.empId), ["e1", "e2"]);
    assert.equal(second.doc.rows[1].hours, 2);
    S.otreps[second.doc.id] = second.doc;
    const both = otSync.planDaySync(daily, [second.doc], "2026-12-12", S.employees, {});
    assert.equal(both.next.rows.e1.ot, 3, "Person 1 is still 3 hours, not 6");
    assert.equal(both.next.rows.e2.ot, 2);
    const all = sr.morningOtFor(host0, S, g, null);
    assert.equal(all.writeDoc, false, "Accept all after both people does not add them again");
  });

  it("the phone warns that the afternoon must be filed first, and still lets the morning be sent", () => {
    const src = page.split("<script>")[1].split("</script>")[0];
    assert.match(src, /The afternoon report must be filed first\. You can still send this morning report, but HR cannot accept it until that afternoon report is filed\./);
    assert.match(src, /function seedMorningFromAfternoon\(\)/);
    assert.match(src, /if \(part === "am"\) seedMorningFromAfternoon\(\);/);
    assert.doesNotMatch(src, /if \(part === "am" && !prevPm\) return/);
  });

  it("Accept on a person writes overtime only, and the morning report is accepted when every person is handled", async () => {
    const S = portal([saturday, monday]);
    S.otplans[PLAN_ID] = { id: PLAN_ID, site: "Tawason Yard 2", rows: [{ empId: "e1", name: "Person 1" }, { empId: "e2", name: "Person 2" }] };
    const saved = [];
    const calls = [];
    const was = global.fetch;
    global.fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push([String(url), body.action || body.op, body]);
      if (String(url).indexOf("ot-sync") >= 0) {
        return { ok: true, json: async () => ({ rows: [{ empId: "e1", syncedHours: 3, effectiveHours: 3 }], missing: [] }) };
      }
      if (body.action === "decide") return { ok: true, json: async () => ({ ok: true, rows: body.ids.map((id) => ({ id: id, status: "Accepted", applied: body.applied })) }) };
      return { ok: true, json: async () => ({ ok: true, row: { id: body.id, applied: { handled: body.empIds } } }) };
    };
    const listeners = [];
    const h = host(S);
    h.dailySave = async (rec) => { saved.push(rec); return rec; };
    h.put = async () => true;
    h.document = { getElementById: () => null, addEventListener: (t, f) => listeners.push([t, f]) };
    sr.attach(h);
    const click = (attr, value, emp) => {
      const button = {
        disabled: false,
        hasAttribute: (a) => a === attr,
        getAttribute: (a) => (a === "data-sr-emp" ? emp : value),
      };
      listeners.find((x) => x[0] === "click")[1]({ target: { closest: () => button } });
    };
    try {
      click("data-sr-ot", "2026-12-14|tawason yard 2|name:dela cruz, juan", "e1");
      for (let i = 0; i < 20 && !calls.length; i++) await new Promise((r) => setTimeout(r, 5));
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(saved.length, 0, "morning Accept does not write Daily Manpower attendance");
      assert.equal(S.otreps["otr_" + AM_ID].rows.length, 1);
      assert.equal(S.otreps["otr_" + AM_ID].rows[0].hours, 3);
      assert.equal(S.ui.sr.rows.find((r) => r.id === AM_ID).status, "New", "Person 2 is still open");
      const before = calls.length;
      click("data-sr-ot", "2026-12-14|tawason yard 2|name:dela cruz, juan", "e1");
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(calls.length, before, "accepting Person 1 again does not save or sync");
      assert.equal(S.otreps["otr_" + AM_ID].rows.length, 1);
      click("data-sr-ot", "2026-12-14|tawason yard 2|name:dela cruz, juan", "e2");
      for (let i = 0; i < 20 && !calls.some((c) => c[1] === "decide"); i++) await new Promise((r) => setTimeout(r, 5));
      await new Promise((r) => setTimeout(r, 20));
      const decided = calls.filter((c) => c[1] === "decide").pop();
      assert.ok(decided, "the morning report is accepted once every person is handled");
      assert.deepEqual(decided[2].ids, [AM_ID]);
      assert.deepEqual(decided[2].applied.set, {});
      assert.equal(S.otreps["otr_" + AM_ID].rows.length, 2);
      assert.deepEqual(S.otreps["otr_" + AM_ID].rows.map((r) => r.hours), [3, 2]);
      assert.equal(saved.length, 0);
    } finally {
      global.fetch = was;
    }
  });

  it("handled people are remembered on the report while it is still waiting", () => {
    const row = Object.assign({}, monday, { applied: {} });
    const first = lib.handledOf(row, ["e1"]);
    assert.equal(first.status, 200);
    assert.deepEqual(first.patch.applied.handled, ["e1"]);
    const second = lib.handledOf(Object.assign({}, row, first.patch), ["e1", "e2"]);
    assert.deepEqual(second.patch.applied.handled, ["e1", "e2"], "accepting e1 again does not list them twice");
    assert.equal(lib.handledOf(Object.assign({}, row, { status: "Accepted" }), ["e1"]).status, 400);
  });
});

function strDate(r) {
  return String((r && (r.work_date || r.date)) || "").slice(0, 10);
}

describe("2026-12-15a the handled action", () => {
  it("merges the accepted people and leaves the report waiting", async () => {
    const row = Object.assign({}, monday, { applied: { handled: ["e1"] } });
    const store = {
      async getReport(id) { return id === row.id ? row : null; },
      async patchReport(id, patch) {
        if (id !== row.id || row.status !== "New") return [];
        Object.assign(row, patch);
        return [Object.assign({}, row)];
      },
    };
    const h = fn.makeHandler({ store: store, now: () => new Date("2026-12-15T01:00:00Z"), session: () => ({ email: "hr@example.test" }), secret: "s" });
    const res = await h({ httpMethod: "POST", headers: {}, body: JSON.stringify({ action: "handled", id: row.id, empIds: ["e2", "e1"] }) });
    const body = JSON.parse(res.body);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(body.row.applied.handled, ["e1", "e2"]);
    assert.equal(body.row.status, "New");
  });
});
