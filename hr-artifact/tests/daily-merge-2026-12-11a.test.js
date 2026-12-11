"use strict";

/* Daily Manpower was saving the whole sheet. A second screen still showing
 * the old boxes got a live update, render() captured those boxes over the
 * fresh rows, and a dirty save with an empty diff wrote that old sheet back
 * without a change-log line. Statuses (Absent, Half Day, Present/Late) came
 * back as plain Present. These fixtures are synthetic. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("path");
const vm = require("node:vm");

const merge = require("../public/hr-daily-merge");
const { handler: dbHandler } = require("../netlify/functions/db");
const { COOKIE_NAME, signSession } = require("../netlify/lib/session");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");

function extractFunction(src, name) {
  const needle = "function " + name + "(";
  let start = src.indexOf(needle);
  if (start < 0) throw new Error("missing " + name);
  if (src.slice(Math.max(0, start - 6), start) === "async ") start -= 6;
  let i = src.indexOf("{", start);
  let depth = 0;
  for (; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error("unclosed " + name);
}

const DAY = "2026-12-07";
const ID = "d20261207";

function serverDay() {
  return {
    id: ID,
    date: DAY,
    editedOn: "2026-12-11 09:22",
    editedBy: "HR",
    rows: {
      e1288: { s: "Absent", r: "AWOL / no call, no show", rk: "awol", ex: 0, site: "SITE" },
      e200: { s: "Half Day", r: "", rk: "", ex: "", site: "SITE" },
      e300: { s: "Present/Late", r: "traffic", rk: "traffic", ex: 0, in: "8:20 AM", site: "SITE" },
    },
    log: [{
      at: "2026-12-11 09:22",
      by: "HR",
      why: "",
      n: 3,
      ch: [
        { id: "e1288", f: "s", from: "Present", to: "Absent" },
        { id: "e200", f: "s", from: "Present", to: "Half Day" },
        { id: "e300", f: "s", from: "Present", to: "Present/Late" },
      ],
    }],
  };
}

function sheetVm(values) {
  const box = values;
  const attrOf = {
    "data-dms": "s",
    "data-dmr": "r",
    "data-dmrk": "rk",
    "data-dmexpick": "ex",
    "data-dmin": "in",
    "data-dmout": "out",
    "data-dmday": "day",
    "data-dmhol": "hol",
    "data-dmsite": "site",
  };
  const document = {
    querySelector(sel) {
      if (sel === "#view [data-dmdate]") return { getAttribute: () => DAY };
      if (sel === "#view [data-dms]") return { dataset: { dms: "e1288" }, value: box.e1288.s };
      const m = String(sel).match(/\[(data-[\w]+)="([^"]+)"\]/);
      if (!m || !box[m[2]]) return null;
      const key = attrOf[m[1]];
      if (!key) return null;
      return { value: box[m[2]][key] == null ? "" : String(box[m[2]][key]), dataset: { [m[1].replace("data-", "")]: m[2] } };
    },
    getElementById() { return null; },
  };
  const toasts = [];
  const ctx = {
    S: {
      settings: {},
      employees: {
        e1288: { id: "e1288", name: "Sample, Eight" },
        e200: { id: "e200", name: "Sample, Two" },
        e300: { id: "e300", name: "Sample, Three" },
      },
      ui: { dailyDate: DAY, view: "daily" },
      daily: {},
      db: null,
    },
    TODAY: "2026-12-11",
    document,
    DAILY_LOG_MAX: 60,
    FIRST_ADDED: null,
    LAST_SITE_IX: null,
    DAILY_SITES_CACHE: null,
    DAILY_FIELD: {
      s: "status", r: "reason", site: "area", in: "time in", out: "time out",
      ot: "overtime hours", day: "day credit", hol: "holiday premium",
      rk: "reason type", ex: "excused",
    },
    toasts,
    $$(sel) {
      if (sel !== "[data-dms]") return [];
      return Object.keys(box).map((id) => ({ dataset: { dms: id }, value: box[id].s }));
    },
    clone(o) { return JSON.parse(JSON.stringify(o)); },
    slimDailyRecord() { return false; },
    dailySigWeight() { return 0; },
    persistRosterOnDay(rec) { return rec; },
    statusNeedsReason(st) { return st === "Absent" || st === "Present/Late" || st === "Undertime"; },
    reasonByKey(k) {
      if (k === "awol") return { k: "awol", n: "AWOL / no call, no show", excused: false };
      return null;
    },
    holCode() { return 0; },
    nowStamp() { return "2026-12-11 09:30"; },
    whoEdits() { return "HR"; },
    lsSaveSoon() {},
    flipName(n) { return n || ""; },
    toast(msg, kind) { toasts.push({ msg: msg, kind: kind }); },
    syncReasonRow() {},
  };
  ctx.dailyGet = (d) => ctx.S.daily["d" + String(d).replace(/-/g, "")] || null;
  const names = [
    "dailyId", "dailyBlank", "dailySheetDate", "dailyDiff",
    "dailyTouchSlot", "dailyHasTouches", "markDailyTouch", "markDailyRowsOnScreen",
    "clearDailyTouches", "rememberDailyBase", "sameDailyField", "dailyEditsForSave",
    "dailyConflictText", "showDailyConflict", "dailyCollect", "captureDailyForm", "dailySave",
  ];
  const src = "const DAILY_FIELD = " + JSON.stringify(ctx.DAILY_FIELD) + ";\n"
    + names.map((n) => extractFunction(html, n)).join("\n");
  vm.runInNewContext(src, ctx);
  ctx.box = box;
  return ctx;
}

describe("2026-12-11 daily save merges fields and does not replay a stale screen", () => {
  it("is build 2026-12-11a", () => {
    assert.match(html, /const BUILD = "2026-12-11f"/);
    assert.match(extractFunction(html, "captureDailyForm"), /DM_SKIP_CAPTURE/);
    assert.match(extractFunction(html, "dailyCollect"), /dailyTouchSlot/);
    assert.match(extractFunction(html, "flushLiveSnapshots"), /DM_SKIP_CAPTURE/);
    assert.doesNotMatch(extractFunction(html, "queueDailyShrink"), /put\("daily"/);
    assert.doesNotMatch(extractFunction(html, "dailySave"), /if\(before && !ch\.length && !why\)/);
    assert.match(extractFunction(html, "dailySave"), /_dailyPatch/);
  });

  it("a stale tab's redraw and auto-save do not revert another row", async () => {
    const fresh = serverDay();
    const ctx = sheetVm({
      e1288: { s: "Present", r: "", rk: "", ex: "", in: "", out: "", day: "", hol: "0", site: "SITE" },
      e200: { s: "Present", r: "", rk: "", ex: "", in: "", out: "", day: "", hol: "0", site: "SITE" },
      e300: { s: "Present", r: "", rk: "", ex: "", in: "", out: "", day: "", hol: "0", site: "SITE" },
    });
    ctx.S.daily[ID] = ctx.clone(fresh);
    const server = ctx.clone(fresh);
    const writes = [];
    ctx.S.db = {};
    ctx.put = async (coll, id, patch) => {
      writes.push(patch);
      const merged = merge.mergeDailyPatch(server, patch);
      const doc = merge.finalizeDailyLog(server, merged.doc, patch.logEntry);
      Object.assign(server, doc);
      return { ok: true, doc: doc, conflicts: merged.conflicts };
    };

    ctx.DM_SKIP_CAPTURE = 1;
    ctx.captureDailyForm();
    assert.equal(ctx.S.daily[ID].rows.e1288.s, "Absent");
    assert.equal(ctx.S.daily[ID].rows.e200.s, "Half Day");
    assert.equal(ctx.S.daily[ID].rows.e300.s, "Present/Late");
    assert.equal(ctx.S.daily[ID]._dmDirty, undefined);

    ctx.DM_SKIP_CAPTURE = 0;
    ctx.captureDailyForm();
    assert.equal(ctx.S.daily[ID].rows.e1288.s, "Absent", "untouched boxes are not captured over the live sheet");
    assert.equal(ctx.S.daily[ID]._dmDirty, undefined);

    ctx.S.daily[ID]._dmDirty = true;
    const saved = await ctx.dailySave(ctx.S.daily[ID], "");
    assert.equal(writes.length, 0, "a dirty flag with no edit must not write");
    assert.equal(saved.rows.e1288.s, "Absent");
    assert.equal(ctx.S.daily[ID]._dmDirty, undefined);
    assert.equal(server.rows.e1288.s, "Absent");
    assert.equal(server.rows.e200.s, "Half Day");
    assert.equal(server.editedOn, "2026-12-11 09:22");
    assert.equal(server.log.length, 1);

    const rec = ctx.dailyCollect();
    await ctx.dailySave(rec, "");
    assert.equal(writes.length, 0);
    assert.equal(server.rows.e300.s, "Present/Late");
    assert.equal(server.rows.e300.in, "8:20 AM");
  });

  it("a same-row conflict keeps the stored status and warns", async () => {
    const ctx = sheetVm({
      e1288: { s: "Absent", r: "AWOL / no call, no show", rk: "awol", ex: "0", in: "", out: "", day: "", hol: "0", site: "SITE" },
      e200: { s: "Half Day", r: "", rk: "", ex: "", in: "", out: "", day: "", hol: "0", site: "SITE" },
      e300: { s: "Present/Late", r: "traffic", rk: "traffic", ex: "0", in: "8:20 AM", day: "", hol: "0", site: "SITE" },
    });
    ctx.S.daily[ID] = {
      id: ID, date: DAY, editedOn: "2026-12-11 09:00", editedBy: "HR",
      rows: {
        e1288: { s: "Present", r: "", rk: "", ex: "", site: "SITE" },
        e200: { s: "Half Day", r: "", site: "SITE" },
        e300: { s: "Present/Late", r: "traffic", rk: "traffic", ex: 0, in: "8:20 AM", site: "SITE" },
      },
      log: [],
    };
    ctx.markDailyTouch("e1288", ["s", "r", "rk", "ex"]);
    const server = serverDay();
    server.rows.e1288 = { s: "Half Day", r: "left at noon", rk: "other", ex: 1, site: "SITE" };
    ctx.put = async (coll, id, patch) => {
      assert.equal(patch._dailyPatch, 1);
      assert.equal(patch.rows.e1288.s.from, "Present");
      assert.equal(patch.rows.e1288.s.to, "Absent");
      assert.equal(patch.rows.e200, undefined, "the other row was not part of this edit");
      const merged = merge.mergeDailyPatch(server, patch);
      assert.ok(merged.conflicts.some((c) => c.id === "e1288" && c.f === "s"));
      const doc = merge.finalizeDailyLog(server, merged.doc, patch.logEntry);
      assert.equal(doc.rows.e1288.s, "Half Day");
      assert.equal(doc.rows.e1288.r, "left at noon");
      assert.equal(doc.log.length, 1, "the rejected status is not written into the change log");
      assert.equal(doc.editedOn, "2026-12-11 09:22");
      return { ok: true, doc: doc, conflicts: merged.conflicts };
    };
    ctx.S.db = {};
    const doc = await ctx.dailySave(ctx.dailyCollect(), "");
    assert.equal(doc.rows.e1288.s, "Half Day");
    assert.equal(ctx.toasts.length, 1);
    assert.equal(ctx.toasts[0].kind, "err");
    assert.match(ctx.toasts[0].msg, /Sample, Eight/);
    assert.match(ctx.toasts[0].msg, /status stayed Half Day/);
    assert.match(ctx.toasts[0].msg, /Absent/);
    assert.equal(ctx.dailyConflictText([{ id: "e1288", f: "s", server: "Half Day", yours: "Absent", base: "Present" }]),
      "Sample, Eight — status stayed Half Day (this screen had Absent)");
  });

  it("a phone-time patch and a status patch keep both", () => {
    let doc = {
      id: ID, date: DAY, editedOn: "2026-12-11 08:00", editedBy: "HR",
      rows: {
        e1288: { s: "Present", in: "", out: "", site: "SITE" },
        e200: { s: "Present", site: "SITE" },
      },
      log: [],
    };
    const status = merge.mergeDailyPatch(doc, {
      id: ID, date: DAY,
      rows: { e200: { s: { from: "Present", to: "Absent" }, r: { from: "", to: "AWOL / no call, no show" }, rk: { from: "", to: "awol" }, ex: { from: "", to: 0 } } },
      logEntry: { at: "2026-12-11 09:22", by: "HR", why: "", n: 1, ch: [{ id: "e200", f: "s", from: "Present", to: "Absent" }] },
    });
    doc = merge.finalizeDailyLog(doc, status.doc, status.logEntry);
    const punch = merge.mergeDailyPatch(doc, {
      id: ID, date: DAY,
      rows: {
        e1288: {
          in: { from: "", to: "7:52 AM" },
          out: { from: "", to: "5:04 PM" },
          clk: { from: "", to: { in: "tp_" + "a".repeat(32) } },
        },
      },
      logEntry: { at: "2026-12-11 09:40", by: "HR", why: "phone time clock — accepted", n: 2, ch: [] },
    });
    doc = merge.finalizeDailyLog(doc, punch.doc, punch.logEntry);
    assert.equal(punch.conflicts.length, 0);
    assert.equal(doc.rows.e200.s, "Absent");
    assert.equal(doc.rows.e200.rk, "awol");
    assert.equal(doc.rows.e1288.s, "Present");
    assert.equal(doc.rows.e1288.in, "7:52 AM");
    assert.equal(doc.rows.e1288.out, "5:04 PM");
    assert.equal(doc.rows.e1288.clk.in, "tp_" + "a".repeat(32));
    assert.equal(doc.log[0].ch.some((c) => c.id === "e1288" && c.f === "in"), true);
    assert.equal(doc.log[1].ch.some((c) => c.id === "e200" && c.f === "s" && c.to === "Absent"), true);
  });
});

describe("2026-12-11 the database merges a daily patch", () => {
  it("applies one row and leaves the other, and reports a same-field conflict", async () => {
    const prev = {
      url: process.env.SUPABASE_URL,
      role: process.env.SUPABASE_SERVICE_ROLE,
      secret: process.env.HR_SESSION_SECRET,
      fetch: global.fetch,
    };
    process.env.SUPABASE_URL = "https://example.test";
    process.env.SUPABASE_SERVICE_ROLE = "service-role-test";
    process.env.HR_SESSION_SECRET = "daily-merge-test-secret";
    const stored = serverDay();
    stored.rows.e200 = { s: "Present", r: "", rk: "", ex: "", site: "SITE" };
    let written = null;
    global.fetch = async (url, opts) => {
      const method = (opts && opts.method) || "GET";
      if (method === "GET" && /collection=eq\.daily/.test(String(url))) {
        return { ok: true, status: 200, text: async () => JSON.stringify([{ collection: "daily", id: ID, data: stored, updated_at: "2026-12-11T01:22:00Z" }]) };
      }
      if (method === "POST" && /\/rest\/v1\/docs/.test(String(url))) {
        written = JSON.parse(opts.body);
        return { ok: true, status: 201, text: async () => JSON.stringify([written]) };
      }
      return { ok: true, status: 200, text: async () => "[]" };
    };
    try {
      const token = signSession({ sub: "u1", email: "hr@example.test", name: "HR", role: "hr" }, "daily-merge-test-secret");
      const headers = { cookie: COOKIE_NAME + "=" + encodeURIComponent(token) };
      const ok = await dbHandler({
        httpMethod: "POST",
        headers,
        body: JSON.stringify({
          op: "set",
          path: "daily/" + ID,
          data: {
            _dailyPatch: 1,
            id: ID,
            date: DAY,
            rev: "2026-12-11 09:00",
            rows: {
              e200: { s: { from: "Present", to: "Half Day" } },
            },
            logEntry: { at: "2026-12-11 09:22", by: "HR", why: "", n: 1, ch: [{ id: "e200", f: "s", from: "Present", to: "Half Day" }] },
          },
        }),
      });
      assert.equal(ok.statusCode, 200, ok.body);
      const body = JSON.parse(ok.body);
      assert.equal(body.conflicts, undefined);
      assert.equal(written.data.rows.e1288.s, "Absent");
      assert.equal(written.data.rows.e1288.r, "AWOL / no call, no show");
      assert.equal(written.data.rows.e1288.rk, "awol");
      assert.equal(written.data.rows.e200.s, "Half Day");
      assert.equal(written.data.rows.e300.s, "Present/Late");
      assert.equal(written.data._dailyPatch, undefined);
      assert.equal(written.data.log[0].ch.some((c) => c.id === "e200" && c.f === "s" && c.to === "Half Day"), true);
      assert.equal(written.data.log[0].ch.some((c) => c.id === "e1288"), false);
      assert.equal(written.data.editedOn, "2026-12-11 09:22");

      stored.rows = written.data.rows;
      stored.log = written.data.log;
      stored.editedOn = written.data.editedOn;
      const clash = await dbHandler({
        httpMethod: "POST",
        headers,
        body: JSON.stringify({
          op: "set",
          path: "daily/" + ID,
          data: {
            _dailyPatch: 1,
            id: ID,
            date: DAY,
            rev: "2026-12-11 09:00",
            rows: { e1288: { s: { from: "Present", to: "Present" } } },
            logEntry: { at: "2026-12-11 09:40", by: "Other screen", why: "", n: 1, ch: [] },
          },
        }),
      });
      const clashBody = JSON.parse(clash.body);
      assert.equal(clash.statusCode, 200, clash.body);
      assert.equal(clashBody.conflicts.length, 1);
      assert.equal(clashBody.conflicts[0].id, "e1288");
      assert.equal(clashBody.conflicts[0].f, "s");
      assert.equal(clashBody.conflicts[0].server, "Absent");
      assert.equal(written.data.rows.e1288.s, "Absent");
      assert.equal(written.data.rows.e1288.rk, "awol");
      assert.equal(written.data.log[0].at, "2026-12-11 09:22", "a rejected edit does not become the change log");
    } finally {
      process.env.SUPABASE_URL = prev.url;
      process.env.SUPABASE_SERVICE_ROLE = prev.role;
      if (prev.secret == null) delete process.env.HR_SESSION_SECRET;
      else process.env.HR_SESSION_SECRET = prev.secret;
      global.fetch = prev.fetch;
    }
  });
});
