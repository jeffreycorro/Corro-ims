"use strict";

/* Daily Manpower locks at the first print (2026-12-11d).
 * The fixtures are synthetic. Nothing here is a real employee. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");

const printLock = require("../public/hr-print-lock");
const sync = require("../public/hr-ot-sync");
const { handler: dbHandler } = require("../netlify/functions/db");
const { makeHandler } = require("../netlify/functions/dm-edit");
const { COOKIE_NAME, signSession } = require("../netlify/lib/session");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const shim = fs.readFileSync(path.join(__dirname, "../public/claude-shim.js"), "utf8");
const phone = fs.readFileSync(path.join(__dirname, "../public/dm.html"), "utf8");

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

const DAY = "2026-12-11";
const ID = "d20261211";
const AT = "2026-12-11T15:04:05+08:00";

function day() {
  return {
    id: ID,
    date: DAY,
    editedOn: "2026-12-11 09:00",
    editedBy: "HR",
    rows: {
      e1: { s: "Present", r: "", site: "SITE", in: "8:00 AM", out: "5:00 PM", ot: 2, otTouched: true, day: 1 },
      e2: { s: "Absent", r: "no call", rk: "awol", ex: 0, site: "SITE", ot: 0 },
    },
    log: [],
  };
}

function lockedDay() {
  const doc = day();
  const locked = printLock.lockDay(doc, {
    by: "Cassie",
    at: AT,
    byEmail: "cassie@example.test",
    bySub: "cassie-1",
  });
  return locked.doc;
}

describe("2026-12-11d print lock rules", () => {
  it("the first print copies the rows and does not change them", () => {
    const src = day();
    const before = JSON.stringify(src);
    const locked = printLock.lockDay(src, { by: "Cassie", at: AT, byEmail: "cassie@example.test", bySub: "cassie-1" });
    assert.equal(JSON.stringify(src), before, "the stored day is not edited in place");
    assert.equal(locked.created, true);
    assert.equal(locked.doc.printLock.printed_by, "Cassie");
    assert.equal(locked.doc.printLock.printed_at, AT);
    assert.equal(locked.doc.rows.e1.s, "Present");
    assert.equal(locked.doc.rows.e1.ot, 2);
    assert.equal(locked.doc.rows.e1.otTouched, true);
    assert.equal(locked.doc.rows.e2.s, "Absent");
    assert.deepEqual(locked.doc.printLock.rows.e1.ot, 2);
    assert.equal(locked.doc.printLock.rows.e1.otTouched, true);
    assert.deepEqual(locked.doc.rows, src.rows);
  });

  it("a second print keeps the first baseline", () => {
    const first = lockedDay();
    first.rows.e1.s = "Absent";
    first.rows.e1.ot = 9;
    const again = printLock.lockDay(first, { by: "Someone else", at: "2026-12-11T18:00:00+08:00" });
    assert.equal(again.created, false);
    assert.equal(again.doc.printLock.printed_at, AT);
    assert.equal(again.doc.printLock.printed_by, "Cassie");
    assert.equal(again.doc.printLock.rows.e1.s, "Present");
    assert.equal(again.doc.printLock.rows.e1.ot, 2);
    assert.equal(again.doc.rows.e1.s, "Absent", "the live row is whatever it is now");
    assert.equal(again.doc.rows.e1.ot, 9);
  });

  it("a day with no print lock stays unlocked", () => {
    assert.equal(printLock.isLocked(day()), false);
    assert.equal(printLock.isLocked(null), false);
    assert.equal(printLock.reprintSummary(day()), null);
  });

  it("rejects an empty or short reason and ignores an OT-only patch", () => {
    assert.equal(printLock.reasonOk(""), false);
    assert.equal(printLock.reasonOk("   "), false);
    assert.equal(printLock.reasonOk("late"), false);
    assert.equal(printLock.reasonOk("1234567"), false);
    assert.equal(printLock.reasonOk("12345678"), true);
    assert.equal(printLock.reasonOk(" site report was late "), true);
    assert.equal(printLock.patchTouchesRows({ rows: { e1: { ot: { from: 2, to: 3 } } } }), false);
    assert.equal(printLock.patchTouchesRows({ rows: { e1: { s: { from: "Present", to: "Absent" } } } }), true);
    assert.equal(printLock.patchTouchesRows({ add: { e9: { s: "Present" } } }), true);
  });

  it("logs the baseline, the previous value, and the new value, and leaves OT alone", () => {
    const before = lockedDay();
    const after = JSON.parse(JSON.stringify(before));
    after.rows.e1.s = "Absent";
    after.rows.e1.r = "sent home";
    after.rows.e1.ot = 4;
    after.rows.e1.otTouched = false;
    after.log = [{ at: "2026-12-11 16:00", by: "Cassie", why: "sent home sick", n: 1, ch: [{ id: "e1", f: "s", from: "Present", to: "Absent" }] }];
    const logged = printLock.recordEdits(before, after, {
      by: "Cassie",
      at: "2026-12-11T16:02:03+08:00",
      why: "sent home sick",
      byEmail: "cassie@example.test",
      bySub: "cassie-1",
    });
    assert.equal(before.printLock.edits.length, 0, "the baseline log is not mutated");
    assert.equal(before.printLock.rows.e1.s, "Present");
    assert.equal(before.rows.e1.ot, 2);
    const status = logged.printLock.edits.filter((e) => e.f === "s")[0];
    assert.equal(status.base, "Present");
    assert.equal(status.prev, "Present");
    assert.equal(status.to, "Absent");
    assert.equal(status.why, "sent home sick");
    assert.equal(status.by, "Cassie");
    assert.equal(status.at, "2026-12-11T16:02:03+08:00");
    assert.equal(logged.printLock.edits.some((e) => e.f === "ot"), false);
    assert.equal(logged.printLock.rows.e1.s, "Present");
    assert.equal(logged.printLock.rows.e1.ot, 2);
    assert.equal(logged.printLock.printed_at, AT);
    assert.equal(logged.log[0].afterPrint, true);
    assert.equal(logged.log[0].ch[0].base, "Present");
    assert.equal(logged.log[0].ch[0].prev, "Present");
  });

  it("a whole-document save cannot change attendance on a locked day", () => {
    const stored = lockedDay();
    const incoming = JSON.parse(JSON.stringify(stored));
    incoming.rows.e1.s = "Absent";
    incoming.rows.e1.ot = 8;
    incoming.rows.e1.otTouched = false;
    incoming.rows.e9 = { s: "Present", ot: 1 };
    incoming.driveLink = "https://drive.example/day";
    delete incoming.rows.e2;
    const held = printLock.holdAttendance(stored, incoming);
    assert.equal(held.rows.e1.s, "Present");
    assert.equal(held.rows.e1.ot, 8, "OT is not this lock's field");
    assert.equal(held.rows.e1.otTouched, false, "an override flag is not rewritten by the lock");
    assert.equal(held.rows.e2.s, "Absent");
    assert.equal(held.rows.e9, undefined);
    assert.equal(held.driveLink, "https://drive.example/day");
    const kept = printLock.preserve(stored, held);
    assert.equal(kept.printLock.printed_at, AT);
    assert.equal(kept.printLock.rows.e1.s, "Present");
  });

  it("admin sees every edit; HR sees their own", () => {
    const cassie = { by: "Cassie", byEmail: "cassie@example.test", bySub: "cassie-1", why: "sent home sick", id: "e1", f: "s" };
    const rose = { by: "Rose HR", byEmail: "rose@example.test", bySub: "rose-1", why: "traffic", id: "e2", f: "s" };
    const phoneEdit = { by: "Cassie (phone)", byEmail: "cassie@example.test", bySub: "cassie-1", why: "clock was wrong", id: "e1", f: "in" };
    const admin = { role: "admin", email: "jeffrey@example.test", sub: "jeff-1" };
    const hr = { role: "hr", email: "cassie@example.test", sub: "cassie-1", name: "Cassie" };
    assert.equal(printLock.viewerCanSee(rose, admin, "Jeffrey"), true);
    assert.equal(printLock.viewerCanSee(rose, hr, "Cassie"), false);
    assert.equal(printLock.viewerCanSee(cassie, hr, "Someone"), true);
    assert.equal(printLock.viewerCanSee(phoneEdit, hr, "Cassie"), true);
    assert.equal(printLock.viewerCanSee(rose, { method: "password", sub: "gate" }, "Cassie"), false);
    assert.equal(printLock.viewerCanSee(cassie, { method: "password", sub: "gate" }, "Cassie"), true);
    const doc = lockedDay();
    doc.printLock.edits = [cassie, rose];
    const redacted = printLock.redact(doc, hr);
    assert.deepEqual(redacted.printLock.edits.map((e) => e.byEmail), ["cassie@example.test"]);
    assert.equal(doc.printLock.edits.length, 2, "redact does not strip the stored day");
    assert.equal(printLock.redact(doc, admin).printLock.edits.length, 2);
    const marked = printLock.cellDiff(doc, "e1", "s");
    doc.rows.e1.s = "Half Day";
    assert.deepEqual(printLock.cellDiff(doc, "e1", "s"), { base: "Present", to: "Half Day" });
    assert.equal(printLock.cellDiff(doc, "e1", "ot"), null);
    assert.equal(marked, null);
  });

  it("keeps an OT re-sync line and the print-lock baseline side by side", () => {
    const locked = lockedDay();
    delete locked.rows.e1.otTouched;
    const report = {
      id: "otr_edit",
      otDate: DAY,
      site: "SITE",
      deptSign: { signed: true },
      hrSign: { signed: true },
      rows: [{ empId: "e1", name: "Sample One", hours: 5 }],
    };
    const plan = sync.planDaySync(locked, [report], DAY, {}, {}, {
      empIds: ["e1"],
      sourceReport: "otr_edit",
      by: "Sample HR",
      at: "2026-12-11T16:00:00+08:00",
    });
    assert.equal(plan.next.rows.e1.ot, 5);
    assert.equal(plan.next.rows.e1.s, "Present");
    assert.equal(plan.next.printLock.printed_at, AT);
    assert.equal(plan.next.printLock.rows.e1.ot, 2);
    assert.equal(plan.next.printLock.rows.e1.s, "Present");
    assert.equal(plan.next.log[0].why, "OT re-sync from otr_edit");
    assert.equal(plan.next.log[0].sourceReport, "otr_edit");
    assert.equal(plan.next.log[0].ch[0].sourceReport, "otr_edit");
    assert.equal(plan.next.log[0].ch[0].f, "ot");

    const edited = JSON.parse(JSON.stringify(plan.next));
    edited.rows.e1.s = "Absent";
    edited.log = [{
      at: "2026-12-11 16:10",
      by: "Cassie",
      why: "sent home sick",
      n: 1,
      ch: [{ id: "e1", f: "s", from: "Present", to: "Absent" }],
    }].concat(plan.next.log);
    const logged = printLock.recordEdits(plan.next, edited, {
      by: "Cassie",
      at: "2026-12-11T16:10:00+08:00",
      why: "sent home sick",
      byEmail: "cassie@example.test",
      bySub: "cassie-1",
    });
    assert.equal(logged.rows.e1.ot, 5);
    assert.equal(logged.printLock.rows.e1.ot, 2);
    assert.equal(logged.printLock.rows.e1.s, "Present");
    const status = logged.printLock.edits.filter((e) => e.f === "s")[0];
    assert.equal(status.base, "Present");
    assert.equal(status.prev, "Present");
    assert.equal(status.to, "Absent");
    assert.equal(status.why, "sent home sick");
    const otLine = logged.log.filter((L) => L.sourceReport === "otr_edit")[0];
    assert.equal(otLine.why, "OT re-sync from otr_edit");
    assert.equal(otLine.ch[0].f, "ot");
    assert.equal(otLine.ch[0].from, "2");
    assert.equal(otLine.ch[0].to, "5");
    assert.equal(otLine.ch[0].sourceReport, "otr_edit");
    assert.equal(otLine.afterPrint, undefined);
    assert.equal(logged.log[0].afterPrint, true);
    assert.equal(logged.log[0].ch[0].base, "Present");

    const dropped = JSON.parse(JSON.stringify(logged));
    dropped.log = dropped.log.filter((L) => L.sourceReport !== "otr_edit");
    const kept = printLock.keepOtSyncLog(logged, dropped);
    assert.equal(kept.log.filter((L) => L.sourceReport === "otr_edit").length, 1);
    assert.equal(kept.rows.e1.s, "Absent");
    assert.equal(kept.printLock.printed_at, AT);
  });
});

describe("2026-12-11d the database enforces the print lock", () => {
  function withFetch(stored, session, run) {
    const prev = {
      url: process.env.SUPABASE_URL,
      role: process.env.SUPABASE_SERVICE_ROLE,
      secret: process.env.HR_SESSION_SECRET,
      fetch: global.fetch,
    };
    process.env.SUPABASE_URL = "https://example.test";
    process.env.SUPABASE_SERVICE_ROLE = "service-role-test";
    process.env.HR_SESSION_SECRET = "print-lock-test-secret";
    const box = { doc: stored };
    const writes = [];
    global.fetch = async (url, opts) => {
      const method = (opts && opts.method) || "GET";
      if (method === "GET" && /collection=eq\.daily/.test(String(url))) {
        if (!box.doc) return { ok: true, status: 200, text: async () => "[]" };
        return { ok: true, status: 200, text: async () => JSON.stringify([{ collection: "daily", id: ID, data: box.doc, updated_at: "2026-12-11T01:00:00Z" }]) };
      }
      if (method === "POST" && /\/rest\/v1\/docs/.test(String(url))) {
        const body = JSON.parse(opts.body);
        writes.push(body);
        box.doc = body.data;
        return { ok: true, status: 201, text: async () => JSON.stringify([body]) };
      }
      return { ok: true, status: 200, text: async () => "[]" };
    };
    const token = signSession(session, "print-lock-test-secret");
    const headers = { cookie: COOKIE_NAME + "=" + encodeURIComponent(token) };
    return run(headers, writes, box).finally(() => {
      process.env.SUPABASE_URL = prev.url;
      process.env.SUPABASE_SERVICE_ROLE = prev.role;
      if (prev.secret == null) delete process.env.HR_SESSION_SECRET;
      else process.env.HR_SESSION_SECRET = prev.secret;
      global.fetch = prev.fetch;
    });
  }

  function post(headers, data) {
    return dbHandler({
      httpMethod: "POST",
      headers,
      body: JSON.stringify({ op: "set", path: "daily/" + ID, data: data }),
    });
  }

  it("locks on the first print and does not move the baseline on the second", async () => {
    await withFetch(day(), { sub: "cassie-1", email: "cassie@example.test", name: "Cassie", role: "hr" }, async (headers, writes) => {
      const first = await post(headers, { _printLock: 1, id: ID, date: DAY, by: "typed name" });
      assert.equal(first.statusCode, 200, first.body);
      const body = JSON.parse(first.body);
      assert.equal(body.printLockCreated, true);
      assert.match(body.data.printLock.printed_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/);
      assert.equal(body.data.printLock.printed_by, "Cassie");
      assert.equal(body.data.rows.e1.s, "Present");
      assert.equal(body.data.rows.e1.ot, 2);
      assert.equal(body.data.rows.e1.otTouched, true);
      assert.equal(body.data.rows.e2.r, "no call");
      assert.equal(writes[0].data._printLock, undefined);
      const stamped = body.data.printLock.printed_at;
      const rows = JSON.stringify(body.data.printLock.rows);

      const second = await post(headers, { _printLock: 1, id: ID, date: DAY, by: "Someone else" });
      const again = JSON.parse(second.body);
      assert.equal(again.printLockCreated, false);
      assert.equal(again.data.printLock.printed_at, stamped);
      assert.equal(again.data.printLock.printed_by, "Cassie");
      assert.equal(JSON.stringify(again.data.printLock.rows), rows);
      assert.equal(again.data.rows.e1.ot, 2);
      assert.equal(again.data.rows.e1.otTouched, true);
    });
  });

  it("refuses a locked-day patch with no reason or a short reason, and keeps the row", async () => {
    await withFetch(lockedDay(), { sub: "cassie-1", email: "cassie@example.test", name: "Cassie", role: "hr" }, async (headers, writes) => {
      const empty = await post(headers, {
        _dailyPatch: 1,
        id: ID,
        date: DAY,
        rows: { e1: { s: { from: "Present", to: "Absent" } } },
        logEntry: { at: "2026-12-11 16:00", by: "Cassie", why: "", n: 1, ch: [] },
      });
      assert.equal(empty.statusCode, 400);
      assert.equal(JSON.parse(empty.body).code, "print_lock_reason");
      const short = await post(headers, {
        _dailyPatch: 1,
        id: ID,
        date: DAY,
        rows: { e1: { s: { from: "Present", to: "Absent" } } },
        logEntry: { at: "2026-12-11 16:00", by: "Cassie", why: "late", n: 1, ch: [] },
      });
      assert.equal(short.statusCode, 400);
      assert.equal(JSON.parse(short.body).code, "print_lock_reason");
      assert.equal(writes.length, 0);
    });
  });

  it("accepts a reason, logs baseline and previous, and does not change OT or the baseline", async () => {
    const prior = {
      at: "2026-12-11T14:00:00+08:00",
      by: "Rose HR",
      byEmail: "rose@example.test",
      bySub: "rose-1",
      why: "earlier correction",
      id: "e2",
      f: "s",
      base: "Present",
      prev: "Present",
      to: "Absent",
    };
    const stored = lockedDay();
    stored.printLock.edits = [prior];
    await withFetch(stored, { sub: "cassie-1", email: "cassie@example.test", name: "Cassie", role: "hr" }, async (headers, writes) => {
      const ok = await post(headers, {
        _dailyPatch: 1,
        id: ID,
        date: DAY,
        rows: { e1: { s: { from: "Present", to: "Half Day" }, r: { from: "", to: "sent home" } } },
        logEntry: { at: "2026-12-11 16:10", by: "Cassie", why: "sent home sick", n: 2, ch: [] },
      });
      assert.equal(ok.statusCode, 200, ok.body);
      const body = JSON.parse(ok.body);
      const written = writes[0].data;
      assert.equal(written.rows.e1.s, "Half Day");
      assert.equal(written.rows.e1.r, "sent home");
      assert.equal(written.rows.e1.ot, 2);
      assert.equal(written.rows.e1.otTouched, true);
      assert.equal(written.rows.e2.s, "Absent");
      assert.equal(written.printLock.printed_at, AT);
      assert.equal(written.printLock.rows.e1.s, "Present");
      assert.equal(written.printLock.rows.e1.ot, 2);
      const edit = written.printLock.edits.filter((e) => e.id === "e1" && e.f === "s")[0];
      assert.equal(edit.base, "Present");
      assert.equal(edit.prev, "Present");
      assert.equal(edit.to, "Half Day");
      assert.equal(edit.why, "sent home sick");
      assert.equal(edit.by, "Cassie");
      assert.match(edit.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/);
      assert.equal(edit.byEmail, "cassie@example.test");
      assert.equal(written.printLock.edits.some((e) => e.byEmail === "rose@example.test"), true, "the stored log keeps every edit");
      assert.equal(body.data.printLock.edits.some((e) => e.byEmail === "rose@example.test"), false, "HR does not receive someone else's reason");
      assert.equal(body.data.printLock.edits.some((e) => e.byEmail === "cassie@example.test" && e.f === "s"), true);
      assert.equal(written.log[0].ch.find((c) => c.f === "s").base, "Present");
    });
  });

  it("an admin read of the same day includes every reason", async () => {
    const stored = lockedDay();
    stored.printLock.edits = [
      { by: "Cassie", byEmail: "cassie@example.test", bySub: "cassie-1", why: "sent home sick", id: "e1", f: "s", base: "Present", prev: "Present", to: "Half Day" },
      { by: "Rose HR", byEmail: "rose@example.test", bySub: "rose-1", why: "traffic", id: "e2", f: "s", base: "Present", prev: "Present", to: "Absent" },
    ];
    await withFetch(stored, { sub: "jeff-1", email: "jeffrey@example.test", name: "Jeffrey", role: "admin" }, async (headers) => {
      const res = await dbHandler({
        httpMethod: "POST",
        headers,
        body: JSON.stringify({ op: "get", path: "daily/" + ID }),
      });
      const body = JSON.parse(res.body);
      assert.equal(body.data.printLock.edits.length, 2);
      assert.equal(body.data.rows.e1.ot, 2);
    });
  });

  it("a whole-document write cannot change a locked status, and an unlocked day still saves", async () => {
    await withFetch(lockedDay(), { sub: "cassie-1", email: "cassie@example.test", name: "Cassie", role: "hr" }, async (headers, writes) => {
      const full = JSON.parse(JSON.stringify(lockedDay()));
      full.rows.e1.s = "Absent";
      full.rows.e1.ot = 7;
      full.driveLink = "https://drive.example/filed";
      const res = await post(headers, full);
      assert.equal(res.statusCode, 200, res.body);
      const written = writes[0].data;
      assert.equal(written.rows.e1.s, "Present");
      assert.equal(written.rows.e1.ot, 2);
      assert.equal(written.rows.e1.otTouched, true);
      assert.equal(written.driveLink, "https://drive.example/filed");
      assert.equal(written.printLock.printed_at, AT);
      assert.equal(written.printLock.rows.e1.s, "Present");
    });
    await withFetch(day(), { sub: "cassie-1", email: "cassie@example.test", name: "Cassie", role: "hr" }, async (headers, writes) => {
      const res = await post(headers, {
        _dailyPatch: 1,
        id: ID,
        date: DAY,
        rows: { e2: { s: { from: "Absent", to: "Present" } } },
        logEntry: { at: "2026-12-11 10:00", by: "Cassie", why: "", n: 1, ch: [] },
      });
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(writes[0].data.rows.e2.s, "Present");
      assert.equal(writes[0].data.printLock, undefined);
      assert.equal(writes[0].data.rows.e1.ot, 2);
      assert.equal(writes[0].data.rows.e1.otTouched, true);
    });
  });
});

describe("2026-12-11d the phone editor on a locked day", () => {
  function store(doc) {
    const days = { d20261211: doc };
    const links = {};
    return {
      days,
      links,
      async getLink(id) { return links[id] ? JSON.parse(JSON.stringify(links[id])) : null; },
      async setLink(id, data) { links[id] = JSON.parse(JSON.stringify(data)); },
      async listLinks() { return Object.keys(links).map((id) => ({ id, data: JSON.parse(JSON.stringify(links[id])) })); },
      async getDay(id) { return days[id] ? JSON.parse(JSON.stringify(days[id])) : null; },
      async setDay(id, data) { days[id] = JSON.parse(JSON.stringify(data)); },
    };
  }
  const NOW = new Date("2026-12-11T07:00:00Z");
  const VOCAB = {
    statuses: ["Present", "Absent", "Present/Late", "Half Day"],
    needReason: ["Absent", "Present/Late"],
    reasons: [{ k: "awol", n: "AWOL", excused: false, for: ["Absent"] }],
  };
  const ROSTER = [
    { id: "e1", name: "Sample One", no: "1", site: "SITE" },
    { id: "e2", name: "Sample Two", no: "2", site: "SITE" },
  ];

  it("a short reason is refused and a real reason is logged against the baseline", async () => {
    const st = store(lockedDay());
    const h = makeHandler({
      store: st,
      session: () => ({ sub: "cassie-1", email: "cassie@example.test", name: "Cassie", role: "hr" }),
      now: () => NOW,
    });
    const post = (body) => h({
      httpMethod: "POST",
      headers: { host: "corcondev-hr.netlify.app" },
      body: JSON.stringify(body),
    }).then((r) => ({ status: r.statusCode, body: JSON.parse(r.body) }));
    const issued = await post({ action: "issue", date: DAY, vocab: VOCAB, roster: ROSTER });
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    const token = issued.body.url.split("#")[1];
    const loaded = await post({ action: "load", token });
    assert.equal(loaded.body.printLock.printed_at, AT);
    assert.equal(loaded.body.printLock.rows, undefined, "the phone does not need the snapshot");
    const denied = await post({ action: "save", token, empId: "e1", changes: { s: "Half Day" }, why: "late" });
    assert.equal(denied.status, 400);
    assert.equal(denied.body.code, "print_lock_reason");
    assert.equal(st.days.d20261211.rows.e1.s, "Present");
    assert.equal(st.days.d20261211.rows.e1.ot, 2);
    const saved = await post({ action: "save", token, empId: "e1", changes: { s: "Half Day" }, why: "sent home sick" });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(st.days.d20261211.rows.e1.s, "Half Day");
    assert.equal(st.days.d20261211.rows.e1.ot, 2);
    assert.equal(st.days.d20261211.rows.e1.otTouched, true);
    assert.equal(st.days.d20261211.printLock.printed_at, AT);
    assert.equal(st.days.d20261211.printLock.rows.e1.s, "Present");
    const edit = st.days.d20261211.printLock.edits.filter((e) => e.f === "s")[0];
    assert.equal(edit.base, "Present");
    assert.equal(edit.prev, "Present");
    assert.equal(edit.to, "Half Day");
    assert.equal(edit.why, "sent home sick");
    assert.match(edit.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/);
  });
});

describe("2026-12-11d the Daily Manpower screen", () => {
  it("is build 2026-12-11e and locks the Daily Manpower print", () => {
    assert.match(html, /const BUILD = "2026-12-11f"/);
    assert.match(shim, /\/hr-print-lock\.js/);
    const print = extractFunction(html, "printDaily");
    assert.match(print, /blockCompanyPrint\(\["cassie"\]\)/);
    assert.match(print, /printLockReprintHtml\(rec\)/);
    assert.match(print, /lockDailyPrint\(rec\)/);
    assert.match(print, /Edited after first print|printLockReprintHtml/);
    const view = extractFunction(html, "viewDaily");
    assert.match(view, /Locked after first print|printLockNoteHtml/);
    assert.match(view, /printLockLogCard\(rec\)/);
    assert.match(view, /data-dmedited|dmEdited\(/);
    const save = extractFunction(html, "dailySave");
    assert.match(save, /askPrintReason/);
    assert.match(save, /print_lock_reason/);
    assert.match(save, /_dailyPatch/);
    const ask = extractFunction(html, "askPrintReason");
    assert.match(ask, /reasonOk/);
    assert.match(ask, /at least 8 characters/);
    assert.match(ask, /return;/);
    assert.match(phone, /Say why you are changing it\./);
    assert.match(phone, /at least 8 characters/);
  });

  it("the reason dialog stays open when the reason is empty or too short", async () => {
    const elements = {};
    function el(id) {
      if (!elements[id]) {
        elements[id] = { id, value: "", textContent: "", focus() {}, onclick: null };
      }
      return elements[id];
    }
    const root = {
      id: "confirm-root",
      innerHTML: "",
      querySelector(sel) {
        const id = String(sel).replace("#", "");
        return el(id);
      },
    };
    const document = {
      getElementById(id) { return id === "confirm-root" ? root : null; },
      createElement() { return root; },
      addEventListener() {},
      removeEventListener() {},
      body: { appendChild() {} },
    };
    const ctx = {
      document,
      hrPrintLock: printLock,
      esc(v) { return String(v == null ? "" : v); },
      setTimeout,
      clearTimeout,
    };
    vm.createContext(ctx);
    vm.runInContext(extractFunction(html, "askPrintReason"), ctx);
    const pending = ctx.askPrintReason({ printLock: { printed_at: AT, printed_by: "Cassie" } });
    el("pr-why").value = "";
    el("pr-yes").onclick();
    assert.match(el("pr-err").textContent, /at least 8 characters/);
    el("pr-why").value = "late";
    el("pr-yes").onclick();
    assert.match(el("pr-err").textContent, /at least 8 characters/);
    let settled = false;
    pending.then(() => { settled = true; });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(settled, false, "a short reason does not close the dialog");
    el("pr-why").value = "sent home sick";
    el("pr-yes").onclick();
    assert.equal(await pending, "sent home sick");
  });
});
