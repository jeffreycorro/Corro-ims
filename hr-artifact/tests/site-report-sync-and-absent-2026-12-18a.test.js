"use strict";

/* 2026-12-18a. Afternoon Accept must not flip an already Present worker to
   Absent. Morning Accept must not drop an overtime row that another save
   already stored. A signed OT filing syncs that date immediately, and the
   nightly sync looks back seven days. Synthetic names only. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const sr = require("../public/hr-sitereport");
const daily = require("../netlify/functions/ot-sync-daily");

const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
const swSrc = fs.readFileSync(path.join(ROOT, "public/report-sw.js"), "utf8");
const dailySrc = fs.readFileSync(path.join(ROOT, "netlify/functions/ot-sync-daily.js"), "utf8");
const filingSrc = fs.readFileSync(path.join(ROOT, "public/hr-ot-filing.js"), "utf8");

const AM_ID = "sr_" + "a".repeat(32);
const PM_ID = "sr_" + "b".repeat(32);
const PLAN_ID = "otp_" + PM_ID;
const OT_ID = "otr_" + AM_ID;

function person(empId, name, present) {
  return { empId: empId, name: name, present: present };
}

describe("2026-12-18a payroll audit fixes", () => {
  it("is build 2026-12-18a", () => {
    assert.match(html, /const BUILD = "2026-12-18b"/);
  });

  it("does not auto-flip an already Present worker to Absent, and still marks a blank or not-yet-arrived worker Absent", () => {
    const pm = {
      id: PM_ID,
      work_date: "2026-12-16",
      part: "pm",
      site: "Sample Yard",
      filer_name: "Sample, Ada",
      status: "New",
      counted_at: "2026-12-16T08:00:00.000Z",
      people: [
        person("e1", "Sample, Ada", true),
        person("e2", "Sample, Ben", false),
        person("e3", "Sample, Cara", false),
        person("e4", "Sample, Dan", false),
        person("e5", "Sample, Eve", false),
      ],
    };
    const g = sr.groupReports([pm])[0];
    const dm = {
      e1: { onDay: true, s: "Present", site: "Sample Yard" },
      e2: { onDay: true, s: "Present", site: "Sample Yard" },
      e3: { onDay: true, s: "Has not yet arrived", site: "Sample Yard" },
      e4: { onDay: true, s: "", site: "Sample Yard" },
      e5: { onDay: true, s: "PRESENT", site: "Sample Yard" },
    };
    const plan = sr.planAccept(g, (id) => dm[id]);
    assert.equal(plan.set.e1, undefined, "ticked and already Present is unchanged");
    assert.equal(plan.set.e2, undefined, "unticked Present is not written Absent");
    assert.equal(plan.set.e5, undefined, "PRESENT in any case is not written Absent");
    assert.deepEqual(plan.set.e3, { s: "Absent" }, "Has not yet arrived and unticked becomes Absent");
    assert.deepEqual(plan.set.e4, { s: "Absent" }, "a blank status and unticked becomes Absent");
    assert.deepEqual(
      plan.conflicts.filter((c) => c.empId === "e2").map((c) => [c.have, c.report]),
      [["Present", "Absent"]]
    );
    assert.ok(plan.kept.some((c) => c.empId === "e2" && c.have === "Present"), "the picker keeps Present");
    const picked = sr.planAccept(g, (id) => dm[id], { "e2:s": "report" });
    assert.deepEqual(picked.set.e2, { s: "Absent" }, "HR can choose the report's Absent");
    const kept = sr.planAccept(g, (id) => dm[id], { "e2:s": "keep" });
    assert.equal(kept.set.e2, undefined);
  });
});

function report(id, date, part, people, extra) {
  return Object.assign({
    id: id,
    work_date: date,
    part: part,
    site: "Sample Yard",
    filer_name: "Sample, Ada",
    status: "New",
    counted_at: date + "T0" + (part === "am" ? "0" : "8") + ":00:00.000Z",
    submitted_at: date + "T08:00:00.000Z",
    people: people,
    photo_paths: [],
    files: [],
    work_done: part === "am" ? "Set out" : "Poured",
  }, extra || {});
}

const otRows = [
  { empId: "e1", name: "Sample, Ada", planned: true, did: true, until: "21:00", hours: 3, start: "18:00", noReason: "", noNote: "", notInPlanReason: "" },
  { empId: "e2", name: "Sample, Ben", planned: true, did: true, until: "20:00", hours: 2, start: "18:00", noReason: "", noNote: "", notInPlanReason: "" },
];
const saturday = report(PM_ID, "2026-12-12", "pm", [person("e1", "Sample, Ada", true), person("e2", "Sample, Ben", true)], { status: "Accepted" });
const monday = report(AM_ID, "2026-12-14", "am", [person("e1", "Sample, Ada", true), person("e2", "Sample, Ben", true)], {
  ot: { kind: "confirm", otDate: "2026-12-12", start: "18:00", description: "Poured the slab", planIds: [PLAN_ID], unanswered: [], rows: otRows },
});

function portal() {
  return {
    ui: {
      view: "sitereports",
      sr: {
        date: "2026-12-14",
        rows: [saturday, monday],
        photos: {},
        files: {},
        choice: {},
        show: "waiting",
        loadedFor: "waiting",
        prev: [],
      },
    },
    employees: {
      e1: { id: "e1", empNo: "1", name: "Sample, Ada" },
      e2: { id: "e2", empNo: "2", name: "Sample, Ben" },
    },
    otplans: {
      [PLAN_ID]: {
        id: PLAN_ID,
        site: "Sample Yard",
        rows: [{ empId: "e1", name: "Sample, Ada" }, { empId: "e2", name: "Sample, Ben" }],
      },
    },
    otreps: {},
    db: null,
  };
}

function hostOf(S, puts, notes) {
  return {
    __hrS: S,
    document: { getElementById: () => null, addEventListener() {} },
    dailyGet: () => ({ id: "d20261214", date: "2026-12-14", rows: { e1: { s: "Present" }, e2: { s: "Present" } } }),
    dailyRow: () => ({ s: "Present" }),
    dailySiteOf: () => "Sample Yard",
    toast: (msg) => notes.push(msg),
    render() {},
    renderNav() {},
    whoEdits: () => "Sample HR",
    put: async (coll, id, doc) => {
      puts.push({ coll: coll, id: id, empIds: (doc.rows || []).map((r) => r.empId) });
      return true;
    },
  };
}

describe("2026-12-18a morning Accept merges onto the current OT report", () => {
  it("ignores a second click and keeps a worker already accepted on the server", async () => {
    const S = portal();
    const puts = [];
    const notes = [];
    const gets = [];
    let release;
    S.otreps[OT_ID] = {
      id: OT_ID,
      rows: [{ empId: "e9", name: "Sample, Stale", hours: 9, noOt: false }],
      handled: [],
    };
    S.db = {
      doc(docPath) {
        return {
          get() {
            gets.push(docPath);
            return new Promise((resolve) => { release = resolve; });
          },
        };
      },
    };
    const was = global.fetch;
    const calls = [];
    global.fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push([String(url), body.action || body.op]);
      if (String(url).indexOf("ot-sync") >= 0) return { ok: true, json: async () => ({ rows: [], missing: [] }) };
      return { ok: true, json: async () => ({ ok: true, rows: [{ id: AM_ID, status: "Accepted", applied: body.applied }] }) };
    };
    const h = hostOf(S, puts, notes);
    const key = sr.groupReports([saturday, monday]).filter((g) => g.am)[0].key;
    try {
      const first = sr.acceptMorning(h, key, "e2");
      const second = await sr.acceptMorning(h, key, "e1");
      assert.equal(second, false, "a second Accept while the first save is running does nothing");
      assert.equal(gets.length, 1);
      assert.equal(gets[0], "otreps/" + OT_ID);
      assert.equal(puts.length, 0, "nothing is written before the fresh report is loaded");
      const mid = sr.viewHtml(h, S);
      assert.match(mid, /Saving this morning report/);
      assert.match(mid, /data-sr-emp="e2" disabled/);
      assert.match(mid, /data-sr-emp="e1" disabled/);
      release({
        exists: true,
        data: () => ({
          id: OT_ID,
          planId: PLAN_ID,
          otDate: "2026-12-12",
          site: "Sample Yard",
          rows: [{ empId: "e1", empNo: "1", name: "Sample, Ada", hours: 3, timeFrom: "18:00", timeTo: "21:00", noOt: false, description: "Poured" }],
          handled: ["e1"],
          deptSign: { signed: true, name: "Sample, Ada" },
          hrSign: { signed: true, name: "Sample HR" },
        }),
      });
      assert.equal(await first, true);
      assert.equal(puts.length, 1);
      assert.deepEqual(puts[0].empIds, ["e1", "e2"], "the worker already on the server is not dropped");
      assert.equal(S.otreps[OT_ID].rows[0].hours, 3);
      assert.equal(S.otreps[OT_ID].rows[1].hours, 2);
      assert.equal(S.ui.sr.morningBusy[AM_ID], undefined, "the lock clears after the save");
      assert.equal(gets.length, 1, "the blocked click did not read or write again");
    } finally {
      global.fetch = was;
    }
  });

  it("does not write overtime when the fresh report cannot be loaded", async () => {
    const S = portal();
    const puts = [];
    const notes = [];
    S.otreps[OT_ID] = { id: OT_ID, rows: [{ empId: "e1", hours: 3, noOt: false }], handled: ["e1"] };
    S.db = { doc: () => ({ get: () => Promise.reject(new Error("Could not load the Morning OT Report.")) }) };
    const was = global.fetch;
    global.fetch = async () => { throw new Error("should not be called"); };
    const h = hostOf(S, puts, notes);
    const key = sr.groupReports([saturday, monday]).filter((g) => g.am)[0].key;
    try {
      assert.equal(await sr.acceptMorning(h, key, "e2"), false);
      assert.equal(puts.length, 0);
      assert.equal(S.otreps[OT_ID].rows.length, 1, "the stale copy is left as it was");
      assert.match(notes.join(" "), /Could not load the Morning OT Report/);
      assert.equal(S.ui.sr.morningBusy[AM_ID], undefined);
    } finally {
      global.fetch = was;
    }
  });
});

function loadFiling(fetchImpl) {
  const calls = [];
  const toasts = [];
  const puts = [];
  const ctx = {
    S: {
      employees: {
        e1: { id: "e1", empNo: "10", name: "Sample, Ada" },
        e2: { id: "e2", empNo: "11", name: "Sample, Ben" },
      },
      otplans: {},
      otreps: {},
      settings: {},
      ui: {},
    },
    console: console,
    put: async (coll, id, doc) => { puts.push({ coll: coll, id: id, doc: doc }); return true; },
    toast: (msg, kind) => { toasts.push([msg, kind]); },
    fetch: fetchImpl || (async (url, init) => {
      calls.push([String(url), JSON.parse(init.body)]);
      return { ok: true, json: async () => ({ rows: [], missing: [] }) };
    }),
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(
    [
      fs.readFileSync(path.join(ROOT, "public/hr-ot-forms.js"), "utf8"),
      fs.readFileSync(path.join(ROOT, "public/hr-ot-sync.js"), "utf8"),
      filingSrc,
    ].join("\n"),
    ctx
  );
  return { ctx: ctx, calls: calls, toasts: toasts, puts: puts };
}

function seed(ctx, draft) {
  const ui = ctx.S.ui;
  ui.otFile = ui.otFile || { tab: "edit", error: "" };
  ui.otFile.tab = "edit";
  ui.otFile.draft = draft;
  ui.otFile.error = "";
}

function signedReport(extra) {
  return Object.assign({
    kind: "report",
    id: "otr-sample",
    otDate: "2026-12-13",
    reportDate: "2026-12-16",
    site: "Sample Yard",
    deptHead: "Sample, Lead",
    noPlan: true,
    rows: [{
      empId: "e1",
      hours: 3,
      timeFrom: "18:00",
      timeTo: "21:00",
      description: "Pour",
      notInPlanReason: "Called in after the plan",
    }],
    attachments: [{ url: "https://drive.example/scan.pdf", title: "scan.pdf", on: "2026-12-16" }],
    deptSigned: true,
    deptName: "Sample, Lead",
    hrSigned: true,
    hrName: "Sample, HR",
    by: "Sample, HR",
  }, extra || {});
}

describe("2026-12-18a signed OT filing syncs immediately", () => {
  it("calls ot-sync for a signed Morning OT Report and not for an unsigned one or a plan", async () => {
    const signed = loadFiling();
    seed(signed.ctx, signedReport());
    await signed.ctx.hrOtFiling.saveDraft();
    assert.equal(signed.ctx.S.ui.otFile.error, "", signed.ctx.S.ui.otFile.error);
    assert.equal(signed.puts.length, 1);
    assert.equal(signed.puts[0].coll, "otreps");
    assert.equal(signed.ctx.S.otreps["otr-sample"].otDate, "2026-12-13");
    assert.deepEqual(signed.calls, [["/.netlify/functions/ot-sync", { op: "sync", from: "2026-12-13", to: "2026-12-13" }]]);

    const open = loadFiling();
    seed(open.ctx, signedReport({ hrSigned: false, id: "otr-open" }));
    await open.ctx.hrOtFiling.saveDraft();
    assert.equal(open.ctx.S.ui.otFile.error, "", open.ctx.S.ui.otFile.error);
    assert.equal(open.puts[0].coll, "otreps");
    assert.equal(open.ctx.S.otreps["otr-open"].hrSign.signed, false);
    assert.deepEqual(open.calls, [], "an unsigned filing is not synced");

    const plan = loadFiling();
    seed(plan.ctx, {
      kind: "plan",
      id: "otp-sample",
      otDate: "2026-12-13",
      site: "Sample Yard",
      deptHead: "Sample, Lead",
      rows: [{ empId: "e1", hours: 4, timeFrom: "18:00", timeTo: "22:00", task: "Roof", reason: "Deadline" }],
      deptSigned: true,
      deptName: "Sample, Lead",
      hrSigned: true,
      hrName: "Sample, HR",
    });
    await plan.ctx.hrOtFiling.saveDraft();
    assert.equal(plan.ctx.S.ui.otFile.error, "", plan.ctx.S.ui.otFile.error);
    assert.equal(plan.puts[0].coll, "otplans");
    assert.deepEqual(plan.calls, [], "an afternoon plan is not an OT sync");
  });

  it("keeps the saved report when ot-sync fails", async () => {
    const failed = loadFiling(async () => {
      throw new Error("sync down");
    });
    seed(failed.ctx, signedReport());
    await failed.ctx.hrOtFiling.saveDraft();
    assert.equal(failed.puts.length, 1);
    assert.equal(failed.ctx.S.otreps["otr-sample"].rows[0].empId, "e1");
    assert.match(failed.toasts.map((t) => t[0]).join(" "), /OT sync did not run now \(sync down\)/);
    assert.equal(failed.ctx.S.ui.otFile.error, "");
  });
});

describe("2026-12-18a nightly OT sync and the report cache", () => {
  it("looks back seven days through today", () => {
    assert.deepEqual(daily.datesFor("2026-12-16"), [
      "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12",
      "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16",
    ]);
    assert.match(dailySrc, /datesFor\(today\)/);
    assert.match(dailySrc, /back = 7/);
    assert.doesNotMatch(dailySrc, /addIsoDays\(today, -2\)/);
    assert.match(dailySrc, /0 14 \* \* \*/);
  });

  it("bumps the /report cache and drops the previous one on activate", async () => {
    assert.match(swSrc, /var CACHE = "ccd-report-2026-12-18a"/);
    assert.match(swSrc, /k\.indexOf\("ccd-report-"\) === 0 && k !== CACHE/);
    const caches = {};
    const handlers = {};
    const sandbox = {
      URL: URL,
      Promise: Promise,
      setTimeout: setTimeout,
      clearTimeout: clearTimeout,
      caches: {
        async open(n) {
          caches[n] = caches[n] || {};
          const c = caches[n];
          return {
            async addAll(list) { for (const u of list) c[u] = "kept " + u; },
            async put(k, v) { c[k] = v; },
          };
        },
        async keys() { return Object.keys(caches); },
        async delete(n) { delete caches[n]; return true; },
        async match() { return undefined; },
      },
      fetch: async () => ({ ok: true, status: 200, redirected: false, clone() { return this; } }),
      self: {
        location: { origin: "https://hr.example" },
        addEventListener(t, f) { handlers[t] = f; },
        skipWaiting: async () => {},
        clients: { claim: async () => {} },
      },
    };
    vm.runInNewContext(swSrc, sandbox);
    caches["ccd-report-v1"] = { "/report": "stale page" };
    caches["ccd-clock-v1"] = { "/clock": "clock page" };
    const fire = async (t) => {
      let waited = null;
      handlers[t]({ waitUntil(p) { waited = p; } });
      if (waited) await waited;
    };
    await fire("activate");
    assert.equal(caches["ccd-report-v1"], undefined, "the previous /report cache is deleted");
    assert.ok(caches["ccd-clock-v1"], "the time clock cache stays");
  });
});
