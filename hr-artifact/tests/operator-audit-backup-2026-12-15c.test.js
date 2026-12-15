"use strict";

/* 2026-12-15c. The shared HR login is one mailbox. Decisions name the person
   at the desk (PIN, hashed), every Daily Manpower edit is appended with no
   cap, and time-clock selfies are copied to a second store. Fixtures are
   synthetic. */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const op = require("../netlify/lib/hr-operator");
const operatorFn = require("../netlify/functions/operator");
const dailyLog = require("../netlify/lib/daily-edit-log");
const backup = require("../netlify/lib/selfie-backup");
const clockFn = require("../netlify/functions/time-clock");
const reportFn = require("../netlify/functions/site-report");
const { signSession, COOKIE_NAME } = require("../netlify/lib/session");

const SECRET = "operator-test-secret";
const NOW = new Date();
const SHARED = { sub: "shared-1", email: "hr@corroconstruction.com", role: "hr", name: "HR mailbox" };
const PERSONAL = { sub: "u-1", email: "cassie@example.test", role: "hr", name: "Sample, Cassie" };
const ADMIN = { sub: "admin-1", email: "jeffreycorro@corroconstruction.com", role: "admin", name: "Sample Admin" };

function cookie(session, operator) {
  const parts = [COOKIE_NAME + "=" + encodeURIComponent(signSession(session, SECRET))];
  if (operator) {
    parts.push(op.COOKIE_NAME + "=" + encodeURIComponent(op.signOperator(operator, NOW, SECRET)));
  }
  return parts.join("; ");
}

function post(handler, body, session, operator) {
  return handler({
    httpMethod: "POST",
    headers: {
      cookie: session ? cookie(session, operator) : "",
      "x-forwarded-proto": "https",
    },
    body: JSON.stringify(body || {}),
  }).then(function (res) {
    return { status: res.statusCode, body: JSON.parse(res.body), headers: res.headers || {} };
  });
}

describe("2026-12-15c who is working", () => {
  let env;
  beforeEach(() => {
    env = { ...process.env };
    process.env.HR_SESSION_SECRET = SECRET;
    operatorFn._attempts.clear();
  });
  afterEach(() => { process.env = env; });

  const people = [
    { id: "e1", name: "Sample, HR", dept: "Admin", position: "Human Resource", status: "Regular" },
    { id: "e2", name: "Sample, Mason", dept: "Site", position: "Mason", status: "Project-based" },
    { id: "e3", name: "Sample, Left", dept: "Admin", position: "Admin Staff", status: "Separated" },
  ];

  function pinsStore(seed) {
    const rows = seed ? seed.slice() : [];
    return {
      rows: rows,
      async employees() { return people; },
      async pins() { return rows.map((r) => Object.assign({}, r)); },
      async savePin(row) {
        const i = rows.findIndex((r) => r.emp_id === row.emp_id);
        if (i >= 0) rows[i] = row;
        else rows.push(row);
      },
      async deletePin(empId) {
        const i = rows.findIndex((r) => r.emp_id === empId);
        if (i >= 0) rows.splice(i, 1);
      },
    };
  }

  function handler(store) {
    return operatorFn.makeHandler(Object.assign({
      session: function (event) {
        const raw = event.headers.cookie || "";
        const m = raw.match(new RegExp(COOKIE_NAME + "=([^;]+)"));
        if (!m) return null;
        const { verifySession } = require("../netlify/lib/session");
        return verifySession(decodeURIComponent(m[1]), SECRET);
      },
      now: () => NOW,
      secret: SECRET,
    }, store));
  }

  it("is build 2026-12-15h and the header can switch person", () => {
    const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
    assert.match(html, /const BUILD = "2026-12-15h"/);
    assert.match(html, /id="hr-operator-slot"/);
    const ui = fs.readFileSync(path.join(ROOT, "public/hr-operator.js"), "utf8");
    assert.match(ui, /Who is working\?/);
    assert.match(ui, /Switch person/);
    assert.match(ui, /Older record kept on this day/);
  });

  it("lists HR and admin names, not site crew or separated staff", async () => {
    const res = await post(handler(pinsStore()), { action: "list" }, SHARED);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.people.map((p) => p.empId), ["e1"]);
    assert.equal(res.body.people[0].hasPin, false);
    assert.equal(JSON.stringify(res.body).includes("pin_hash"), false);
  });

  it("stores a scrypt hash, then checks it, and an admin can reset it", async () => {
    const store = pinsStore();
    const h = handler(store);
    const set = await post(h, { action: "confirm", empId: "e1", pin: "2468", pinAgain: "2468" }, SHARED);
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal(set.body.operator.name, "Sample, HR");
    assert.match(set.headers["set-cookie"], new RegExp(op.COOKIE_NAME + "="));
    const saved = store.rows[0];
    assert.match(saved.pin_hash, /^scrypt\$/);
    assert.notEqual(saved.pin_hash, "2468");
    assert.equal(saved.pin_hash.includes("2468"), false);
    assert.equal(op.verifyPin("2468", saved.pin_hash), true);
    assert.equal(op.verifyPin("0000", saved.pin_hash), false);
    const bad = await post(h, { action: "confirm", empId: "e1", pin: "0000" }, SHARED);
    assert.equal(bad.status, 401);
    assert.equal(bad.body.code, "bad_pin");
    const denied = await post(h, { action: "reset", empId: "e1" }, SHARED);
    assert.equal(denied.status, 403);
    const reset = await post(h, { action: "reset", empId: "e1" }, ADMIN);
    assert.equal(reset.status, 200, JSON.stringify(reset.body));
    assert.equal(store.rows.length, 0);
  });

  it("refuses a shared-login decision until the operator cookie is present", async () => {
    const id = "tp_" + "ab".repeat(16);
    const punches = [{ id: id, status: "New", photo_path: "2026/12/15/a.jpg" }];
    const store = {
      punches: punches,
      async patchPunches(ids, from, patch) {
        const rows = [];
        punches.forEach((p) => {
          if (ids.indexOf(p.id) >= 0 && p.status === from) {
            Object.assign(p, patch);
            rows.push(p);
          }
        });
        return rows;
      },
    };
    const clock = clockFn.makeHandler({ store: store, now: () => NOW, secret: "clock" });
    const open = await post(clock, { action: "decide", ids: [id], status: "Accepted" }, SHARED);
    assert.equal(open.status, 401);
    assert.equal(open.body.code, "needs_operator");
    assert.equal(punches[0].status, "New");
    const ok = await post(clock, { action: "decide", ids: [id], status: "Accepted" }, SHARED, {
      empId: "e1", name: "Sample, HR", email: SHARED.email,
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(punches[0].status, "Accepted");
    assert.equal(punches[0].decided_by, SHARED.email);
    assert.equal(punches[0].login_email, SHARED.email);
    assert.equal(punches[0].operator_emp_id, "e1");
    assert.equal(punches[0].operator_name, "Sample, HR");
  });

  it("lets a personal login decide as that account, with no PIN", async () => {
    const id = "sr_" + "cd".repeat(16);
    const reports = [{ id: id, status: "New" }];
    const store = {
      async patchReports(ids, from, patch) {
        const rows = [];
        reports.forEach((r) => {
          if (ids.indexOf(r.id) >= 0 && r.status === from) {
            Object.assign(r, patch);
            rows.push(r);
          }
        });
        return rows;
      },
    };
    const h = reportFn.makeHandler({ store: store, now: () => NOW, secret: "r" });
    const shared = await post(h, { action: "decide", ids: [id], status: "Accepted" }, SHARED);
    assert.equal(shared.status, 401);
    assert.equal(shared.body.code, "needs_operator");
    const ok = await post(h, { action: "decide", ids: [id], status: "Accepted" }, PERSONAL);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(reports[0].decided_by, PERSONAL.email);
    assert.equal(reports[0].login_email, PERSONAL.email);
    assert.equal(reports[0].operator_name, "Sample, Cassie");
  });

  it("asks again after the idle window or the Manila date changes", () => {
    const fresh = { required: true, operator: { name: "Sample, HR", day: "2026-12-15" }, touchedAt: NOW.getTime() };
    assert.equal(op.isSharedLogin(SHARED), true);
    assert.equal(op.isSharedLogin(PERSONAL), false);
    const ui = require("../public/hr-operator");
    fresh.operator.day = ui.manilaDate(NOW);
    assert.equal(ui.due(fresh, NOW), false);
    assert.equal(ui.due(fresh, new Date(NOW.getTime() + 31 * 60 * 1000)), true);
    assert.equal(ui.due({ required: true, operator: { name: "Sample, HR", day: "2026-12-14" }, touchedAt: NOW.getTime() }, NOW), true);
    assert.equal(ui.due({ required: false, operator: null, touchedAt: 0 }, NOW), false);
  });
});

describe("2026-12-15c daily edit log", () => {
  it("appends every field, ignores a device name, and has no cap", () => {
    const before = { date: "2026-12-15", rows: { e1: { s: "Present", in: "" } }, log: [] };
    const after = {
      date: "2026-12-15",
      rows: { e1: { s: "Absent", in: "8:10 AM" } },
      log: [{ at: "2026-12-15 10:00", by: "Typed On Device", why: "phone time clock — accepted", n: 2, ch: [] }],
    };
    const actor = { shared: true, email: "hr@corroconstruction.com", empId: "e9", name: "Sample, HR" };
    const planned = dailyLog.plan(before, after, actor);
    assert.equal(planned.rows.length, 2);
    assert.equal(planned.rows[0].operator_name, "Sample, HR");
    assert.equal(planned.rows[0].login_email, "hr@corroconstruction.com");
    assert.equal(planned.rows[0].source, "time-clock accept");
    assert.equal(JSON.stringify(planned.rows).includes("Typed On Device"), false);
    dailyLog.stampDoc(after, before, actor);
    assert.equal(after.log[0].by, "Sample, HR");
    const many = [];
    for (let i = 0; i < 70; i++) many.push({ id: "e" + i, f: "s", from: "Present", to: "Absent" });
    const rows = dailyLog.rowsFor({
      workDate: "2026-12-15", email: "hr@corroconstruction.com", empId: "e9", name: "Sample, HR",
      reason: "site report — accepted", source: "site report",
    }, many);
    assert.equal(rows.length, 70);
    assert.equal(rows[69].source, "site report");
    assert.equal(dailyLog.sourceOf("HR Bot approved the day"), "bot");
    assert.equal(dailyLog.sourceOf("typed a status"), "manual");
  });

  it("inserts with POST only and the migration blocks update and delete", async () => {
    const calls = [];
    await dailyLog.insertRows(dailyLog.rowsFor({
      workDate: "2026-12-15", email: "a@example.test", empId: "e1", name: "Sample, HR", reason: "fix", source: "manual",
    }, [{ id: "e2", f: "ot", from: "", to: "2" }]), async function (req) {
      calls.push(req.method);
      assert.equal(req.method, "POST");
      assert.equal(req.body[0].from_value, "");
      assert.equal(req.body[0].to_value, "2");
      return null;
    });
    assert.deepEqual(calls, ["POST"]);
    const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261215000001_hr_operator_audit_selfie.sql"), "utf8");
    assert.match(sql, /hr_daily_edit_log is append-only/);
    assert.match(sql, /before update on public\.hr_daily_edit_log/);
    assert.match(sql, /before delete on public\.hr_daily_edit_log/);
    assert.match(sql, /hr_selfie_backups does not delete or rewrite a path/);
    assert.doesNotMatch(sql, /drop table/i);
    assert.doesNotMatch(sql, /delete from/i);
    const page = await dailyLog.listPage({ date: "2026-12-15", offset: 0, limit: 2 }, async function () {
      return [{ id: 3 }, { id: 2 }, { id: 1 }];
    });
    assert.equal(page.rows.length, 2);
    assert.equal(page.hasMore, true);
  });
});

describe("2026-12-15c selfie backup", () => {
  function world(paths) {
    const ledger = new Set();
    const blobs = {};
    const calls = [];
    const rest = async function (req) {
      calls.push(req.method + " " + req.path);
      if (req.method === "DELETE" || req.method === "PATCH") throw new Error("must not " + req.method);
      if (req.path.indexOf("hr_time_punches") >= 0) return paths.map((p) => ({ photo_path: p }));
      if (req.method === "GET" && req.path.indexOf("hr_selfie_backups") >= 0) {
        return Array.from(ledger).map((p) => ({ photo_path: p }));
      }
      if (req.method === "POST" && req.path.indexOf("hr_selfie_backups") >= 0) {
        ledger.add(req.body.photo_path);
        return null;
      }
      if (req.path.indexOf("hr_selfie_backup_runs") >= 0) return null;
      throw new Error(req.method + " " + req.path);
    };
    const store = {
      calls: calls,
      async getMetadata(key) { return blobs[key] ? { etag: "1" } : null; },
      async set(key, bytes, opts) {
        calls.push("blob-set " + key);
        if (opts && opts.onlyIfNew && blobs[key]) return { modified: false };
        blobs[key] = Buffer.from(bytes);
        return { modified: true };
      },
      async delete() { throw new Error("delete"); },
    };
    return { rest: rest, store: store, blobs: blobs, ledger: ledger, calls: calls };
  }

  it("copies each new path once and skips it the next time", async () => {
    const w = world(["2026/12/15/a.jpg", "2026/12/15/b.jpg"]);
    const download = async (p) => Buffer.from("pic-" + p);
    const first = await backup.backupBatch({ rest: w.rest, download: download, blobs: w.store, budgetMs: 5000, batch: 10 });
    assert.equal(first.copied, 2);
    assert.equal(first.degraded, false);
    assert.equal(w.blobs["2026/12/15/a.jpg"].toString(), "pic-2026/12/15/a.jpg");
    assert.equal(w.ledger.size, 2);
    const second = await backup.backupBatch({ rest: w.rest, download: download, blobs: w.store, budgetMs: 5000, batch: 10 });
    assert.equal(second.copied, 0);
    assert.equal(w.calls.filter((c) => c.indexOf("blob-set") === 0).length, 2);
    assert.ok(w.calls.every((c) => c.indexOf("DELETE") < 0 && c.indexOf("PATCH") < 0));
  });

  it("records a path that is already in Blobs without writing it again", async () => {
    const w = world(["2026/12/15/a.jpg"]);
    w.blobs["2026/12/15/a.jpg"] = Buffer.from("kept");
    const download = async () => { throw new Error("should not download"); };
    const result = await backup.backupBatch({ rest: w.rest, download: download, blobs: w.store, budgetMs: 5000, batch: 10 });
    assert.equal(result.copied, 0);
    assert.equal(result.skipped, 1);
    assert.equal(w.blobs["2026/12/15/a.jpg"].toString(), "kept");
    assert.equal(w.ledger.has("2026/12/15/a.jpg"), true);
  });

  it("degrades when Blobs is missing and does not throw", async () => {
    const w = world(["2026/12/15/a.jpg"]);
    const result = await backup.backupBatch({ rest: w.rest, download: async () => Buffer.from("x"), blobs: null });
    assert.equal(result.degraded, true);
    assert.equal(result.copied, 0);
    const toml = fs.readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
    assert.match(toml, /\[functions\.selfie-backup\]\n  schedule = "0 15 \* \* \*"/);
    const src = fs.readFileSync(path.join(ROOT, "netlify/functions/selfie-backup.js"), "utf8");
    assert.match(src, /23:00 Asia\/Manila/);
  });
});
