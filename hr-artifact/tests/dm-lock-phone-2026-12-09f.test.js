"use strict";

/* 2026-12-09f — Daily Manpower: phone-clock times locked, HR's phone editor by QR,
 * a view-only computer table with "Unlock table".
 * Jeffrey, 9 Dec 2026: "in the daily manpower report, better to lock the times
 * already when the time in via phone was logged and put an edit with reason if
 * ever its clicked." — "better to give HR a QR code to edit the daily manpower
 * to minimize errors in clicking the whole screen" — "Yes, with Unlock". */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const L = require("../public/hr-dm-lock");
const dm = require("../netlify/lib/dm-edit");
const { makeHandler } = require("../netlify/functions/dm-edit");
const { handler: dbHandler } = require("../netlify/functions/db");
const { COOKIE_NAME, signSession } = require("../netlify/lib/session");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const page = fs.readFileSync(path.join(__dirname, "../public/dm.html"), "utf8");
const shim = fs.readFileSync(path.join(__dirname, "../public/claude-shim.js"), "utf8");
const toml = fs.readFileSync(path.join(__dirname, "../netlify.toml"), "utf8");

const T1 = "tp_" + "1".repeat(32);
const T2 = "tp_" + "2".repeat(32);
const T3 = "tp_" + "3".repeat(32);
const clone = (o) => JSON.parse(JSON.stringify(o));

function extractFunction(src, name) {
  const needle = "function " + name + "(";
  const start = src.indexOf(needle);
  if (start < 0) throw new Error("missing " + name);
  let i = src.indexOf("{", start);
  let depth = 0;
  for (; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") { depth -= 1; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error("unclosed " + name);
}

function day() {
  return {
    id: "d20261209", date: "2026-12-09",
    rows: {
      e1: { s: "Present", in: "7:52 AM", out: "", site: "ADMINS", clk: { in: T1 } },
      e2: { s: "Present/Late", in: "8:21 AM", out: "5:00 PM", site: "ADMINS", r: "traffic", rk: "traffic", ex: 0 },
      e3: { s: "Absent", in: "", out: "", site: "Tawason", rk: "awol", ex: 0, ot: 0 },
    },
    log: [],
  };
}

describe("2026-12-09f the lock rule (hr-dm-lock.js)", () => {
  it("reads a typed time the way the day runs", () => {
    assert.equal(L.normTime("5:00", "out"), "5:00 PM");
    assert.equal(L.normTime("8", "in"), "8:00 AM");
    assert.equal(L.normTime("1:00", "in"), "1:00 PM");
    assert.equal(L.normTime("7:45 am", "in"), "7:45 AM");
    assert.equal(L.normTime("", "in"), "");
    assert.equal(L.normTime("eight", "in"), null);
  });

  it("a save without a reason keeps the phone time", () => {
    const stored = day();
    const next = clone(stored);
    next.rows.e1.in = "8:00 AM";
    delete next.rows.e1.clk;
    const report = {};
    L.preserveDailyClock(stored, next, { report });
    assert.equal(next.rows.e1.in, "7:52 AM");
    assert.deepEqual(next.rows.e1.clk, { in: T1 }, "a save that dropped the stamp gets it back");
    assert.deepEqual(report.reverted, [{ id: "e1", f: "in", kept: "7:52 AM", tried: "8:00 AM" }]);
  });

  it("a reasoned edit goes through, filed under the signed-in name", () => {
    const stored = day();
    const ed = L.applyEdit(stored.rows.e1, "in", "8:00", "clock link was new on the 8th", "Domingo", "2026-12-09 18:00");
    assert.equal(ed.ok, true);
    assert.equal(ed.row.in, "8:00 AM");
    const next = clone(stored);
    next.rows.e1 = ed.row;
    L.preserveDailyClock(stored, next, { by: "Jeffrey Corro" });
    assert.equal(next.rows.e1.in, "8:00 AM");
    assert.equal(next.rows.e1.clkEdit.length, 1);
    assert.equal(next.rows.e1.clkEdit[0].by, "Jeffrey Corro");
    assert.equal(next.rows.e1.clkEdit[0].from, "7:52 AM");
    assert.deepEqual(next.rows.e1.clk, { in: T1 }, "still locked after the edit");
  });

  it("an edit has to match the change and carry a reason", () => {
    const row = day().rows.e1;
    assert.equal(L.applyEdit(row, "in", "8:00", "", "HR", "x").ok, false);
    assert.equal(L.applyEdit(row, "in", "nonsense", "late link", "HR", "x").ok, false);
    assert.equal(L.applyEdit(row, "in", "7:52", "late link", "HR", "x").ok, false, "same time is no change");
    const stored = day();
    const ed = L.applyEdit(stored.rows.e1, "in", "8:00", "late link", "HR", "x");
    const next = clone(stored);
    next.rows.e1 = Object.assign({}, ed.row, { in: "9:00 AM" });
    L.preserveDailyClock(stored, next);
    assert.equal(next.rows.e1.in, "7:52 AM", "a reason for 8:00 does not cover 9:00");
    assert.equal(next.rows.e1.clkEdit, undefined);
  });

  it("a newer phone punch replaces the stamp; typed (unstamped) times stay free", () => {
    const stored = day();
    const next = clone(stored);
    next.rows.e1.in = "7:40 AM";
    next.rows.e1.clk = { in: T2 };
    next.rows.e2.in = "8:30 AM";
    L.preserveDailyClock(stored, next);
    assert.equal(next.rows.e1.in, "7:40 AM");
    assert.deepEqual(next.rows.e1.clk, { in: T2 });
    assert.equal(next.rows.e2.in, "8:30 AM");
  });

  it("a computer copy older than a phone edit cannot undo it (row.pv)", () => {
    const stored = day();
    stored.rows.e3 = Object.assign({}, stored.rows.e3, { s: "Present", rk: "", ex: "", pv: 2 });
    const stale = clone(stored);
    stale.rows.e3 = Object.assign({}, stale.rows.e3, { s: "Absent", rk: "awol", ex: 0, pv: 1 });
    stale.rows.e3.hol = 1;
    const report = {};
    L.preserveDailyPhoneEdits(stored, stale, { report });
    assert.equal(stale.rows.e3.s, "Present");
    assert.equal(stale.rows.e3.rk, "");
    assert.equal(stale.rows.e3.pv, 2);
    assert.equal(stale.rows.e3.hol, 1, "fields the phone does not edit still come from the computer");
    assert.deepEqual(report.phoneKept, ["e3"]);
    const fresh = clone(stored);
    fresh.rows.e3.s = "Absent";
    L.preserveDailyPhoneEdits(stored, fresh);
    assert.equal(fresh.rows.e3.s, "Absent", "a copy that has the phone edit may change it");
  });

  it("Accept stamps what it writes; past days can be stamped from their punches", () => {
    const row = L.stampRow({ s: "Present", in: "" }, { in: "7:52 AM", out: "5:04 PM" }, { in: T1, out: "nope" });
    assert.deepEqual(row.clk, { in: T1 });
    assert.equal(row.out, "5:04 PM");
    const rec = day();
    delete rec.rows.e1.clk;
    const made = L.backfillStamps(rec, [
      { id: T1, status: "Accepted", kind: "in", applied: { date: "2026-12-09", empId: "e1", set: { in: "7:52 AM" } } },
      { id: T2, status: "Accepted", kind: "in", applied: { date: "2026-12-09", empId: "e2", set: { in: "8:19 AM" } } },
      { id: T3, status: "Rejected", kind: "in", applied: { date: "2026-12-09", empId: "e3", set: { in: "8:00 AM" } } },
    ]);
    assert.deepEqual(made.map((m) => m.empId), ["e1"], "e2's time was changed since, e3 was rejected");
    assert.deepEqual(rec.rows.e1.clk, { in: T1 });
  });
});

describe("2026-12-09f the server keeps the lock on every Daily Manpower save (db.js)", () => {
  it("a whole-day save without a reason keeps the stored phone time", async () => {
    const prev = { url: process.env.SUPABASE_URL, role: process.env.SUPABASE_SERVICE_ROLE, secret: process.env.HR_SESSION_SECRET, fetch: global.fetch };
    process.env.SUPABASE_URL = "https://example.test";
    process.env.SUPABASE_SERVICE_ROLE = "service-role-test";
    process.env.HR_SESSION_SECRET = "dm-lock-test-secret";
    const stored = day();
    let written = null;
    global.fetch = async (url, opts) => {
      const method = (opts && opts.method) || "GET";
      if (method === "GET" && /collection=eq\.daily/.test(String(url))) {
        return { ok: true, status: 200, text: async () => JSON.stringify([{ collection: "daily", id: "d20261209", data: stored, updated_at: null }]) };
      }
      if (method === "POST" && /\/rest\/v1\/docs/.test(String(url))) {
        written = JSON.parse(opts.body);
        return { ok: true, status: 201, text: async () => JSON.stringify([written]) };
      }
      return { ok: true, status: 200, text: async () => "[]" };
    };
    try {
      const token = signSession({ sub: "u1", email: "hr@example.test", name: "Domingo HR", role: "hr" }, "dm-lock-test-secret");
      const next = clone(stored);
      next.rows.e1.in = "8:00 AM";
      delete next.rows.e1.clk;
      const res = await dbHandler({
        httpMethod: "POST",
        headers: { cookie: COOKIE_NAME + "=" + encodeURIComponent(token) },
        body: JSON.stringify({ op: "set", path: "daily/d20261209", data: next }),
      });
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(written.data.rows.e1.in, "7:52 AM");
      assert.deepEqual(written.data.rows.e1.clk, { in: T1 });

      const ed = L.applyEdit(stored.rows.e1, "in", "8:00 AM", "link was new", "typed name", "2026-12-09 18:00");
      const next2 = clone(stored);
      next2.rows.e1 = ed.row;
      await dbHandler({
        httpMethod: "POST",
        headers: { cookie: COOKIE_NAME + "=" + encodeURIComponent(token) },
        body: JSON.stringify({ op: "set", path: "daily/d20261209", data: next2 }),
      });
      assert.equal(written.data.rows.e1.in, "8:00 AM");
      assert.equal(written.data.rows.e1.clkEdit[0].by, "Domingo HR", "the session's name, not what the screen typed");
    } finally {
      process.env.SUPABASE_URL = prev.url;
      process.env.SUPABASE_SERVICE_ROLE = prev.role;
      if (prev.secret == null) delete process.env.HR_SESSION_SECRET; else process.env.HR_SESSION_SECRET = prev.secret;
      global.fetch = prev.fetch;
    }
  });
});

const VOCAB = {
  statuses: ["Present", "Has not yet arrived", "Present/Late", "Undertime", "Absent", "Leave", "Rest Day", "Half Day"],
  needReason: ["Absent", "Present/Late", "Undertime"],
  reasons: [
    { k: "sick", n: "Sick / medical", excused: true, for: ["Absent", "Present/Late", "Undertime"] },
    { k: "awol", n: "AWOL / no call, no show", excused: false, for: ["Absent"] },
    { k: "other", n: "Other", excused: false, for: ["Absent", "Present/Late", "Undertime"], other: true },
  ],
};
const ROSTER = [
  { id: "e1", name: "Juan Dela Cruz", no: "1253", site: "ADMINS" },
  { id: "e2", name: "Ana Reyes", no: "1300", site: "ADMINS" },
  { id: "e3", name: "Pedro Santos", no: "1401", site: "Tawason" },
];
const NOW = new Date("2026-12-09T10:00:00Z");

describe("2026-12-09f the phone editor's rules (lib/dm-edit.js)", () => {
  function link() {
    const made = dm.makeLink({ date: "2026-12-09", vocab: VOCAB, roster: ROSTER, by: "Domingo" }, { sub: "gate", method: "password" }, NOW);
    assert.equal(made.error, undefined);
    return made;
  }

  it("a link is for one day, 30 minutes, and stores only the token's hash", () => {
    const made = link();
    assert.match(made.token, /^[A-Za-z0-9_-]{32}$/);
    assert.equal(made.id, dm.idForToken(made.token));
    assert.notEqual(made.id, made.token);
    assert.equal(made.doc.date, "2026-12-09");
    assert.equal(made.doc.by, "Domingo", "the shared password names nobody, so the screen's name is used");
    assert.equal(Date.parse(made.doc.expiresAt) - NOW.getTime(), 30 * 60 * 1000);
    assert.equal(dm.makeLink({ date: "2026-12-09", vocab: VOCAB, roster: ROSTER }, { sub: "u1", name: "Rose HR" }, NOW).doc.by, "Rose HR");
    assert.ok(dm.makeLink({ date: "9 Dec", vocab: VOCAB, roster: ROSTER }, {}, NOW).error);
    assert.ok(dm.makeLink({ date: "2026-12-09", vocab: VOCAB, roster: [] }, {}, NOW).error);
    assert.equal(dm.linkState(made.doc, NOW).ok, true);
    assert.equal(dm.linkState(made.doc, new Date(NOW.getTime() + 31 * 60000)).code, "expired");
    assert.equal(dm.linkState(Object.assign({}, made.doc, { revoked: true }), NOW).code, "revoked");
    assert.equal(dm.linkState(null, NOW).code, "not_found");
  });

  it("loads the day person by person, with locks", () => {
    const v = dm.loadView(link().doc, day());
    assert.equal(v.people.length, 3);
    assert.deepEqual(v.people[0].locked, { in: true, out: false });
    assert.equal(v.people[2].s, "Absent");
  });

  it("a save changes one person, needs a reason, logs it and bumps the phone version", () => {
    const doc = link().doc;
    const rec = day();
    assert.equal(dm.applySave(doc, rec, { empId: "e3", changes: { s: "Present" }, why: "" }, NOW).error.code, "why");
    const out = dm.applySave(doc, rec, { empId: "e3", changes: { s: "Present", in: "8:05" }, why: "site report came late" }, NOW);
    assert.equal(out.error, undefined);
    const row = out.rec.rows.e3;
    assert.equal(row.s, "Present");
    assert.equal(row.in, "8:05 AM");
    assert.equal(row.rk, "", "Present needs no reason type");
    assert.equal(row.ex, "");
    assert.equal(row.pv, 1);
    assert.equal(row.ot, 0, "fields the phone does not touch stay");
    assert.equal(out.rec.log[0].by, "Domingo (phone)");
    assert.match(out.rec.log[0].why, /phone editor — Pedro Santos: status Absent → Present, time in blank → 8:05 AM, .*reason: site report came late/);
    assert.equal(out.rec.editedOn, "2026-12-09 18:00", "Manila time");
    assert.equal(rec.rows.e3.s, "Absent", "the stored copy is not changed in place");
  });

  it("a phone-clock time changes from the phone only with the edit trail", () => {
    const out = dm.applySave(link().doc, day(), { empId: "e1", changes: { in: "8:00" }, why: "first day of the clock" }, NOW);
    const row = out.rec.rows.e1;
    assert.equal(row.in, "8:00 AM");
    assert.equal(row.clkEdit[0].from, "7:52 AM");
    assert.equal(row.clkEdit[0].by, "Domingo (phone)");
    const stored = day();
    const payload = L.preserveDailyClock(stored, clone(out.rec));
    assert.equal(payload.rows.e1.in, "8:00 AM", "the server guard accepts it");
  });

  it("reason types follow the status, as on the computer", () => {
    const doc = link().doc;
    let out = dm.applySave(doc, day(), { empId: "e2", changes: { s: "Absent", rk: "sick" }, why: "called in sick" }, NOW);
    assert.equal(out.rec.rows.e2.rk, "sick");
    assert.equal(out.rec.rows.e2.ex, 1);
    out = dm.applySave(doc, day(), { empId: "e2", changes: { rk: "other", ex: 1, r: "brownout at home" }, why: "HR checked" }, NOW);
    assert.equal(out.rec.rows.e2.ex, 1);
    assert.equal(out.rec.rows.e2.r, "brownout at home");
    assert.equal(dm.applySave(doc, day(), { empId: "e2", changes: { rk: "made-up" }, why: "x y z" }, NOW).error.code, "reason");
    assert.equal(dm.applySave(doc, day(), { empId: "e2", changes: { s: "Partying" }, why: "x y z" }, NOW).error.code, "status");
    assert.equal(dm.applySave(doc, day(), { empId: "e2", changes: { day: "2" }, why: "x y z" }, NOW).error.code, "day");
    assert.equal(dm.applySave(doc, day(), { empId: "e2", changes: { s: "Present/Late" }, why: "x y z" }, NOW).error.code, "no_change");
    assert.equal(dm.applySave(doc, day(), { empId: "e9", changes: { s: "Present" }, why: "x y z" }, NOW).error.code, "not_on_day");
  });
});

describe("2026-12-09f the phone editor's function (functions/dm-edit.js)", () => {
  function store() {
    const links = {};
    const days = { d20261209: day() };
    return {
      links, days,
      async getLink(id) { return links[id] ? clone(links[id]) : null; },
      async setLink(id, data) { links[id] = clone(data); },
      async listLinks() { return Object.keys(links).map((id) => ({ id, data: clone(links[id]) })); },
      async getDay(id) { return days[id] ? clone(days[id]) : null; },
      async setDay(id, data) { days[id] = clone(data); },
    };
  }
  const post = (h, body, who) => h({ httpMethod: "POST", headers: { host: "corcondev-hr.netlify.app" }, body: JSON.stringify(body) }).then((r) => ({ status: r.statusCode, body: JSON.parse(r.body) }));

  it("issue needs a signed-in session; load and save work from the link only", async () => {
    const st = store();
    let who = null;
    let t = NOW.getTime();
    const h = makeHandler({ store: st, session: () => who, now: () => new Date(t) });
    assert.equal((await post(h, { action: "issue", date: "2026-12-09", vocab: VOCAB, roster: ROSTER })).status, 401);
    who = { sub: "u1", name: "Rose HR", role: "hr" };
    const issued = await post(h, { action: "issue", date: "2026-12-09", vocab: VOCAB, roster: ROSTER, by: "typed" });
    assert.equal(issued.status, 200);
    assert.match(issued.body.url, /^https:\/\/corcondev-hr\.netlify\.app\/dm#[A-Za-z0-9_-]{32}$/);
    const token = issued.body.url.split("#")[1];
    assert.equal(Object.keys(st.links).length, 1);
    assert.ok(!JSON.stringify(st.links).includes(token), "the token itself is never stored");

    who = null;
    const loaded = await post(h, { action: "load", token });
    assert.equal(loaded.status, 200);
    assert.equal(loaded.body.people.length, 3);
    assert.equal(loaded.body.by, "Rose HR");

    const saved = await post(h, { action: "save", token, empId: "e1", changes: { in: "8:00" }, why: "first day of the clock" });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(st.days.d20261209.rows.e1.in, "8:00 AM");
    assert.equal(st.days.d20261209.rows.e1.clkEdit[0].by, "Rose HR (phone)");
    assert.equal(saved.body.person.in, "8:00 AM");

    assert.equal((await post(h, { action: "load", token: "x" })).status, 404);
    t += 31 * 60000;
    assert.equal((await post(h, { action: "save", token, empId: "e2", changes: { s: "Present" }, why: "late" })).status, 410);
  });

  it("Done on the computer closes the day's open links", async () => {
    const st = store();
    const h = makeHandler({ store: st, session: () => ({ sub: "u1", name: "Rose HR" }), now: () => NOW });
    const a = await post(h, { action: "issue", date: "2026-12-09", vocab: VOCAB, roster: ROSTER });
    const closed = await post(h, { action: "close", date: "2026-12-09" });
    assert.equal(closed.body.closed, 1);
    const token = a.body.url.split("#")[1];
    const res = await post(h, { action: "load", token });
    assert.equal(res.status, 410);
    assert.equal(res.body.code, "revoked");
  });

  it("a day not saved yet says so", async () => {
    const st = store();
    delete st.days.d20261209;
    const h = makeHandler({ store: st, session: () => ({ sub: "u1", name: "Rose HR" }), now: () => NOW });
    const a = await post(h, { action: "issue", date: "2026-12-09", vocab: VOCAB, roster: ROSTER });
    const res = await post(h, { action: "load", token: a.body.url.split("#")[1] });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "not_saved");
  });
});

describe("2026-12-09f the computer screen (index.html)", () => {
  function ctx(extra) {
    const c = Object.assign({
      hrDmLock: L,
      esc: (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch])),
      hrActor: () => ({ role: "hr" }),
      dailyInOutLocked: () => false,
      dailyInOutInputAttr: () => "",
      S: { ui: {}, daily: {} },
      Date,
    }, extra || {});
    vm.createContext(c);
    vm.runInContext(["dailyClockLocked", "dailyClockCell", "dmTableLocked"].map((n) => extractFunction(html, n)).join("\n")
      + "\nconst DM_UNLOCK_MIN = 30;", c);
    return c;
  }

  it("a phone time shows read-only with Edit; a typed time stays a box", () => {
    const c = ctx();
    const locked = c.dailyClockCell("e1", day().rows.e1, "in", "width:100%");
    assert.match(locked, /data-dmin="e1" value="7:52 AM" readonly tabindex="-1" data-dmlocked="1"/);
    assert.match(locked, /data-dmclk="e1\|in"/);
    assert.match(locked, /phone · locked/);
    const free = c.dailyClockCell("e2", day().rows.e2, "in", "width:100%");
    assert.doesNotMatch(free, /readonly|data-dmclk/);
    const edited = clone(day().rows.e1);
    edited.in = "8:00 AM";
    edited.clkEdit = [{ f: "in", from: "7:52 AM", to: "8:00 AM", why: "first day", by: "Rose", at: "2026-12-09 18:00" }];
    assert.match(c.dailyClockCell("e1", edited, "in", ""), /edited · first day/);
    const noEdit = ctx({ dailyInOutLocked: () => true });
    assert.doesNotMatch(noEdit.dailyClockCell("e1", day().rows.e1, "in", ""), /data-dmclk/, "no Edit for an account that may not change times");
  });

  it("a saved day is view-only until unlocked; a day not saved yet is not", () => {
    const c = ctx({ dailyGet: (d) => (d === "2026-12-09" ? day() : null) });
    assert.equal(c.dmTableLocked("2026-12-09"), true);
    assert.equal(c.dmTableLocked("2026-12-10"), false);
    c.S.ui.dmUnlock = { date: "2026-12-09", until: Date.now() + 60000 };
    assert.equal(c.dmTableLocked("2026-12-09"), false);
    c.S.ui.dmUnlock = { date: "2026-12-09", until: Date.now() - 1 };
    assert.equal(c.dmTableLocked("2026-12-09"), true, "30 minutes and it locks again");
  });

  it("the screen keeps stamps and phone versions, reads no boxes on a locked day, and has the buttons", () => {
    const collect = extractFunction(html, "dailyCollect");
    assert.match(collect, /"clk","clkEdit","pv"/);
    assert.match(collect, /if\(tableLocked && rec\.rows\[id\]\) return;/);
    assert.match(collect, /dailyClockLocked\(prevRow,"in"\)/);
    const view = extractFunction(html, "viewDaily");
    assert.match(view, /id="dm-phone"/);
    assert.match(view, /id="dm-unlock"/);
    assert.match(view, /id="dm-relock"/);
    assert.match(view, /dailyLockNote\(d\)/);
    assert.match(extractFunction(html, "dailyLockInputs"), /#dm-allpresent/);
    assert.match(extractFunction(html, "dailyUnlock"), /table unlocked on the computer — reason: /);
    assert.match(extractFunction(html, "dailyPhoneLink"), /hrQr\.svg\(j\.url/);
    assert.match(extractFunction(html, "dailyPhoneLink"), /action:"close"/);
    assert.match(html, /on\("\[data-dmclk\]","click"/);
    assert.match(html, /rec\.rows\[id\]\.hol=code/, "Give all +30% still works on a view-only day");
  });

  it("a newer phone edit wins when the shared copy is merged in", () => {
    const c = { Object, String, Number };
    vm.createContext(c);
    vm.runInContext(extractFunction(html, "mergeDailyRowKeep"), c);
    const out = c.mergeDailyRowKeep({ s: "Absent", r: "awol", out: "5:00 PM", pv: 1 }, { s: "Present", r: "", out: "", pv: 2 }, {});
    assert.equal(out.s, "Present");
    assert.equal(out.r, "", "a cleared reason stays cleared");
    assert.equal(out.out, "");
  });

  it("is build 2026-12-09h and loads the lock before the time clock", () => {
    assert.match(html, /const BUILD = "2026-12-10a";/);
    const a = shim.indexOf('"/hr-dm-lock.js"'), b = shim.indexOf('"/hr-timeclock.js"');
    assert.ok(a > 0 && a < b);
  });
});

describe("2026-12-09f the phone page and its route", () => {
  it("/dm is routed and the function has its own timeout", () => {
    assert.match(toml, /from = "\/dm"\s+to = "\/dm\.html"\s+status = 200/);
    assert.match(toml, /\[functions\.dm-edit\]\s+timeout = 20/);
  });
  it("the page reads the token from the #fragment and asks why before saving", () => {
    assert.match(page, /location\.hash/);
    assert.match(page, /\/\.netlify\/functions\/dm-edit/);
    assert.match(page, /Why this change/);
    assert.match(page, /Say why you are changing it\./);
    assert.match(page, /This link has closed \(30 minutes\)/);
    assert.match(page, /noindex, nofollow/);
  });
});
