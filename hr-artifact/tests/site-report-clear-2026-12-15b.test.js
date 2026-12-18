"use strict";

/* 2026-12-15b. Jeffrey looked at the paired Site Reports screen and said
   "I dont understand this", then "Also before accepting we should edit
   morning report time with reason". The morning lists only people who
   reported overtime, each side's buttons sit in that side, and HR can
   change the overtime time (a reason is required) before Accept. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const sr = require("../public/hr-sitereport");
const lib = require("../netlify/lib/site-report");
const fn = require("../netlify/functions/site-report");

const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");

const P = (empId, name, present) => ({ empId, name, present });
const AM_ID = "sr_" + "a".repeat(32);
const PM_ID = "sr_" + "b".repeat(32);
const PLAN_ID = "otp_" + PM_ID;
const WHEN = new Date("2026-12-15T01:00:00.000Z");
const WHO = { email: "hr@example.com" };

function report(id, date, part, people, extra) {
  return Object.assign({
    id: id, work_date: date, part: part, site: "North Yard", filer_name: "Sample, Filer",
    status: "New", counted_at: date + "T0" + (part === "am" ? "0" : "8") + ":00:00.000Z",
    submitted_at: date + "T08:00:00.000Z", people: people, photo_paths: [], files: [],
    work_done: part === "am" ? "Set out" : "Poured",
  }, extra || {});
}

const otRow = (empId, name, extra) => Object.assign({
  empId: empId, name: name, planned: true, did: true, until: "21:00", hours: 3, start: "18:00",
  noReason: "", noNote: "", notInPlanReason: "",
}, extra || {});

function morningOt(rows) {
  return {
    kind: "confirm", otDate: "2026-12-12", start: "18:00", description: "Poured the slab",
    planIds: [PLAN_ID], unanswered: [], rows: rows,
  };
}

const afternoon = report(PM_ID, "2026-12-12", "pm", [
  P("e1", "Person 1", true), P("e5", "Person 5", true),
]);
const morning = report(AM_ID, "2026-12-14", "am", [
  P("e1", "Person 1", true), P("e2", "Person 2", true), P("e3", "Person 3", true), P("e4", "Person 4", false),
], {
  ot: morningOt([
    otRow("e1", "Person 1"),
    otRow("e3", "Person 3", { did: false, until: "", hours: 0, noReason: "Weather" }),
    otRow("e4", "Person 4", { planned: false, until: "20:00", hours: 2, notInPlanReason: "Called in" }),
  ]),
});

function host(S) {
  return {
    __hrS: S,
    document: { getElementById: () => null, addEventListener() {} },
    dailyGet: (d) => S.daily["d" + String(d).replace(/-/g, "")] || null,
    dailyRow: (rec, e) => Object.assign({ s: "Present" }, rec.rows[e.id]),
    dailySiteOf: (rec, e) => (rec.rows[e.id] && rec.rows[e.id].site) || "",
    toast() {}, render() {}, renderNav() {},
    whoEdits: () => "Sample HR",
  };
}
function day(date, rows) {
  return { id: "d" + date.replace(/-/g, ""), date: date, rows: rows };
}
function portal(rows, extra) {
  const dm = {
    e1: { s: "Present", site: "Other Yard" },
    e2: { s: "Present", site: "North Yard" },
    e3: { s: "Present", site: "North Yard" },
    e4: { s: "Present", site: "North Yard" },
    e5: { s: "Sick Leave", site: "North Yard" },
  };
  return {
    ui: { view: "sitereports", sr: Object.assign({ date: "2026-12-14", rows: rows, photos: {}, files: {}, choice: {}, show: "waiting", loadedFor: "waiting", prev: [] }, extra || {}) },
    employees: {
      e1: { id: "e1", empNo: "1", name: "Person 1" },
      e2: { id: "e2", empNo: "2", name: "Person 2" },
      e3: { id: "e3", empNo: "3", name: "Person 3" },
      e4: { id: "e4", empNo: "4", name: "Person 4" },
      e5: { id: "e5", empNo: "5", name: "Person 5" },
    },
    otplans: { [PLAN_ID]: { id: PLAN_ID, site: "North Yard", rows: [{ empId: "e1", name: "Person 1" }] } },
    otreps: {},
    daily: { d20261212: day("2026-12-12", dm), d20261214: day("2026-12-14", dm) },
  };
}
function freshMorning() {
  return JSON.parse(JSON.stringify(morning));
}

describe("2026-12-15b the Site Reports screen is easier to read", () => {
  it("is build 2026-12-15i", () => {
    assert.match(html, /const BUILD = "2026-12-18a"/);
  });

  it("puts each side's help and buttons in that column, and lists only overtime on the morning", () => {
    const out = sr.viewHtml(host(portal([afternoon, morning])), portal([afternoon, morning]));
    const leftAt = out.indexOf("Sets who was present today. Accept fills Daily Manpower.");
    const rightAt = out.indexOf("Confirms last night's overtime. Accept adds the hours; attendance is not changed.");
    assert.ok(leftAt > 0 && rightAt > leftAt, "each side has its own help line");
    const left = out.slice(leftAt, rightAt);
    const right = out.slice(rightAt);
    assert.match(left, /Accept afternoon \(fills Daily Manpower\)/);
    assert.match(left, /Edit afternoon/);
    assert.match(left, /Reject afternoon/);
    assert.doesNotMatch(left, /Edit morning/);
    assert.doesNotMatch(left, /Reject morning/);
    assert.match(left, /These people are on another site in Daily Manpower — pick which site to keep/);
    assert.ok(left.indexOf("Keep Sick Leave") < left.indexOf("These people are on another site"), "a status question stays with the person");
    assert.ok(left.indexOf("These people are on another site") < left.indexOf("Keep site Other Yard"));
    assert.match(right, /Edit morning/);
    assert.match(right, /Reject morning/);
    assert.doesNotMatch(right, /Accept afternoon/);
    assert.match(right, /<b>3<\/b> present this morning/);
    const names = right.slice(right.indexOf("present this morning"), right.indexOf("Accept all overtime"));
    assert.match(names, /Person 1/);
    assert.match(names, /Person 2/);
    assert.match(names, /Person 3/);
    assert.doesNotMatch(names, /Person 4/);
    assert.match(right, /Person 1 — 3 hrs OT \(until 9:00 PM\)/);
    assert.match(right, /Person 4 — 2 hrs OT \(until 8:00 PM\)/);
    assert.match(right, /not on the plan: Called in/);
    assert.match(right, /Accept all overtime/);
    assert.match(right, /data-sr-emp="e1"/);
    assert.match(right, /data-sr-emp="e4"/);
    assert.match(right, /data-sr-ot-start="e1"/);
    assert.match(right, /data-sr-ot-until="e1"/);
    assert.match(right, /data-sr-ot-reason="e1"/);
    assert.match(right, /data-sr-ot-save="/);
    assert.doesNotMatch(out, /data-sr-emp="e2"/);
    assert.doesNotMatch(out, /data-sr-emp="e3"/);
    assert.doesNotMatch(out, /no overtime reported/);
    assert.doesNotMatch(out, /value="19:10"/);
    assert.match(right, /value="19:30"/);
  });

  it("shows No overtime last night and one Mark morning done button when nobody did overtime", () => {
    const quiet = report(AM_ID, "2026-12-14", "am", [P("e1", "Person 1", true), P("e2", "Person 2", true)], {
      ot: morningOt([]),
    });
    const out = sr.viewHtml(host(portal([afternoon, quiet])), portal([afternoon, quiet]));
    const right = out.slice(out.indexOf("Confirms last night's overtime"));
    assert.match(right, /<b>2<\/b> present this morning/);
    assert.match(right, /No overtime last night/);
    assert.match(right, /Mark morning done/);
    assert.doesNotMatch(right, /data-sr-emp=/);
    assert.doesNotMatch(right, /Accept all overtime/);
    assert.doesNotMatch(right, /disabled/);
  });
});

describe("2026-12-15b edit the morning overtime time before Accept", () => {
  it("refuses an empty reason and a time that is not a half hour", () => {
    const row = freshMorning();
    assert.equal(lib.editOtTime(row, { empId: "e1", until: "19:30", reason: "   " }, WHO, WHEN).error.code, "ot_reason");
    assert.equal(lib.editOtTime(row, { empId: "e1", until: "19:30", reason: "" }, WHO, WHEN).error.code, "ot_reason");
    assert.equal(lib.editOtTime(row, { empId: "e1", until: "19:10", reason: "Not a step" }, WHO, WHEN).error.code, "bad_ot");
    assert.equal(lib.editOtTime(row, { empId: "e1", start: "06:00", until: "20:30", reason: "Too long" }, WHO, WHEN).error.code, "bad_ot");
    assert.equal(row.ot.rows[0].hours, 3, "a refused edit does not change the report");
  });

  it("recalculates the hours and keeps the time the phone reported", () => {
    const row = freshMorning();
    const edited = lib.editOtTime(row, { empId: "e1", start: "18:00", until: "19:30", reason: "Left early" }, WHO, WHEN);
    assert.equal(edited.status, 200, JSON.stringify(edited));
    const person = edited.patch.ot.rows.filter((r) => r.empId === "e1")[0];
    assert.equal(person.hours, 1.5);
    assert.equal(person.until, "19:30");
    assert.equal(person.reportedUntil, "21:00");
    assert.equal(person.reportedHours, 3);
    assert.equal(person.timeEdit.reason, "Left early");
    assert.equal(person.timeEdit.by, "hr@example.com");
    const log = edited.patch.edits[0];
    assert.equal(log.kind, "ot-time");
    assert.equal(log.reason, "Left early");
    assert.deepEqual(log.before, { start: "18:00", until: "21:00", hours: 3 });
    assert.deepEqual(log.after, { start: "18:00", until: "19:30", hours: 1.5 });
    const again = lib.editOtTime(Object.assign({}, row, edited.patch), { empId: "e1", start: "17:30", until: "20:00", reason: "Started earlier" }, WHO, WHEN);
    const next = again.patch.ot.rows.filter((r) => r.empId === "e1")[0];
    assert.equal(next.hours, 2.5, "17:30 to 20:00");
    assert.equal(next.reportedUntil, "21:00", "the phone's until time stays");
    assert.equal(next.start, "17:30");
    assert.equal(again.patch.edits.filter((e) => e.kind === "ot-time").length, 2);
  });

  it("Accept writes the edited hours, and Accept all uses an edit where one was saved", () => {
    const row = freshMorning();
    const edited = lib.editOtTime(row, { empId: "e1", until: "19:30", reason: "Left early" }, WHO, WHEN);
    const saved = Object.assign({}, row, edited.patch);
    const g = sr.groupReports([saved])[0];
    g.prevPm = afternoon;
    const S = {
      employees: { e1: { id: "e1", empNo: "1", name: "Person 1" }, e4: { id: "e4", empNo: "4", name: "Person 4" } },
      otplans: { [PLAN_ID]: { id: PLAN_ID, site: "North Yard", rows: [{ empId: "e1", name: "Person 1" }] } },
      otreps: {},
    };
    const one = sr.morningOtFor({ whoEdits: () => "Sample HR" }, S, g, ["e1"]);
    assert.equal(one.error, "", one.error);
    assert.equal(one.writeDoc, true);
    assert.equal(one.doc.rows.length, 1);
    assert.equal(one.doc.rows[0].hours, 1.5);
    assert.equal(one.doc.rows[0].timeTo, "19:30");
    assert.equal(one.doc.rows[0].timeFrom, "18:00");
    const all = sr.morningOtFor({ whoEdits: () => "Sample HR" }, S, g, null);
    const hours = {};
    all.doc.rows.forEach((r) => { hours[r.empId] = r.hours; });
    assert.equal(hours.e1, 1.5, "Accept all uses the edited hours");
    assert.equal(hours.e4, 2, "Person 4 keeps the hours the phone sent");
    assert.equal(hours.e3, undefined, "a person who did no overtime is not written");
    S.otreps[one.doc.id] = one.doc;
    const second = sr.morningOtFor({ whoEdits: () => "Sample HR" }, S, g, ["e1"]);
    assert.equal(second.writeDoc, false);
    assert.equal(S.otreps[one.doc.id].rows[0].hours, 1.5, "accepting again does not add the hours");
  });

  it("locks the row after that person is accepted, and the whole report after it is accepted", () => {
    const row = freshMorning();
    const edited = lib.editOtTime(row, { empId: "e1", until: "19:30", reason: "Left early" }, WHO, WHEN);
    const open = Object.assign({}, row, edited.patch, { applied: { handled: ["e1"] } });
    const locked = lib.editOtTime(open, { empId: "e1", until: "20:00", reason: "Changed my mind" }, WHO, WHEN);
    assert.equal(locked.error.code, "ot_locked");
    const other = lib.editOtTime(open, { empId: "e4", until: "19:00", reason: "Left with Person 1" }, WHO, WHEN);
    assert.equal(other.status, 200, "Person 4 is still open");
    assert.equal(other.patch.ot.rows.filter((r) => r.empId === "e4")[0].hours, 1);
    const done = Object.assign({}, row, { status: "Accepted" });
    assert.equal(lib.editOtTime(done, { empId: "e4", until: "19:00", reason: "Too late" }, WHO, WHEN).error.code, "not_waiting");
  });

  it("shows the reported time and the edit, and hides the time fields once that person is accepted", () => {
    const row = freshMorning();
    const edited = lib.editOtTime(row, { empId: "e1", until: "19:30", reason: "Left early" }, WHO, WHEN);
    const saved = Object.assign({}, row, edited.patch, { applied: { handled: ["e1"] } });
    const out = sr.viewHtml(host(portal([afternoon, saved])), portal([afternoon, saved]));
    assert.match(out, /Person 1 — 1\.5 hrs OT \(until 7:30 PM\)/);
    assert.match(out, /reported 9:00 PM/);
    assert.match(out, /edited to 7:30 PM — reason Left early \(hr@example.com, Tue 15 Dec 9:00 AM\)/);
    assert.doesNotMatch(out, /data-sr-ot-save="[^"]*" data-sr-emp="e1"/);
    assert.match(out, /data-sr-ot-save="[^"]*" data-sr-emp="e4"/);
    const closed = Object.assign({}, saved, { status: "Accepted" });
    const after = sr.viewHtml(host(portal([afternoon, closed])), portal([afternoon, closed]));
    assert.doesNotMatch(after, /data-sr-ot-save=/);
    assert.doesNotMatch(after, /data-sr-ot=/);
  });

  it("the edit-ot action saves the new hours and refuses a blank reason", async () => {
    const row = freshMorning();
    const store = {
      async getReport(id) { return id === row.id ? row : null; },
      async patchReport(id, patch) {
        if (id !== row.id || row.status !== "New") return [];
        Object.assign(row, patch);
        return [Object.assign({}, row)];
      },
    };
    const h = fn.makeHandler({ store: store, now: () => WHEN, session: () => ({ email: "hr@example.com" }), secret: "s" });
    const call = async (body) => {
      const res = await h({ httpMethod: "POST", headers: {}, body: JSON.stringify(body) });
      return { status: res.statusCode, body: JSON.parse(res.body) };
    };
    const blank = await call({ action: "edit-ot", id: row.id, empId: "e1", until: "19:30", reason: " " });
    assert.equal(blank.status, 400);
    assert.equal(blank.body.code, "ot_reason");
    assert.equal(row.ot.rows[0].hours, 3);
    const ok = await call({ action: "edit-ot", id: row.id, empId: "e1", start: "18:00", until: "19:30", reason: "Left early" });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.row.ot.rows.filter((r) => r.empId === "e1")[0].hours, 1.5);
    assert.equal(ok.body.row.edits[0].kind, "ot-time");
  });
});

describe("2026-12-15b Mark morning done and a reason before the time is saved", () => {
  it("Mark morning done closes the report and does not write attendance or overtime", async () => {
    const quiet = report(AM_ID, "2026-12-14", "am", [P("e1", "Person 1", true)], { ot: morningOt([]) });
    const S = portal([afternoon, quiet]);
    const calls = [];
    const saved = [];
    const was = global.fetch;
    global.fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      return { ok: true, json: async () => ({ ok: true, rows: [{ id: AM_ID, status: "Accepted", applied: body.applied }] }) };
    };
    const listeners = [];
    const h = host(S);
    h.dailySave = async (rec) => { saved.push(rec); return rec; };
    h.put = async () => { throw new Error("no overtime to save"); };
    h.document = { getElementById: () => null, addEventListener: (t, f) => listeners.push([t, f]) };
    sr.attach(h);
    const button = {
      disabled: false,
      hasAttribute: (a) => a === "data-sr-ot-all",
      getAttribute: () => "2026-12-14|north yard|name:sample, filer",
    };
    try {
      listeners.find((x) => x[0] === "click")[1]({ target: { closest: () => button } });
      for (let i = 0; i < 20 && !calls.length; i++) await new Promise((r) => setTimeout(r, 5));
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(calls.length, 1);
      assert.equal(calls[0].action, "decide");
      assert.deepEqual(calls[0].applied.set, {});
      assert.deepEqual(calls[0].ids, [AM_ID]);
      assert.equal(saved.length, 0);
      assert.equal(Object.keys(S.otreps).length, 0);
    } finally {
      global.fetch = was;
    }
  });

  it("a blank reason is refused in the browser before anything is saved", async () => {
    const S = portal([afternoon, morning]);
    const calls = [];
    const notes = [];
    const was = global.fetch;
    global.fetch = async () => { calls.push(1); return { ok: true, json: async () => ({}) }; };
    const listeners = [];
    const h = host(S);
    h.toast = (msg, kind) => notes.push([msg, kind]);
    h.document = { getElementById: () => null, addEventListener: (t, f) => listeners.push([t, f]) };
    sr.attach(h);
    const button = {
      disabled: false,
      hasAttribute: (a) => a === "data-sr-ot-save",
      getAttribute: (a) => (a === "data-sr-emp" ? "e1" : AM_ID),
      closest: () => ({
        querySelector: (sel) => (String(sel).indexOf("reason") >= 0 ? { value: "   " } : { value: "19:30" }),
      }),
    };
    try {
      listeners.find((x) => x[0] === "click")[1]({ target: { closest: () => button } });
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(calls.length, 0);
      assert.match(notes.map((n) => n[0]).join(" "), /Write a reason for the new overtime time/);
    } finally {
      global.fetch = was;
    }
  });
});
