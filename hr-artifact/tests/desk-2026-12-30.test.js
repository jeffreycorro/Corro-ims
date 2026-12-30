"use strict";

/* Message desk. All names and numbers here are made up. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeHandler } = require("../netlify/functions/desk");
const { nextSlot } = require("../netlify/lib/desk");

const HR = { email: "hr@corroconstruction.com", role: "hr", sub: "u1" };
const ADMIN = { email: "someone@corroconstruction.com", role: "admin", sub: "u2" };
const CEO = { email: "jeffreycorro@corroconstruction.com", role: "admin", sub: "u3", name: "Jeffrey" };
const ANON = { action: "send", kind: "complaint", aboutHr: false, named: false, text: "The water at the site is dirty." };

function world() {
  const w = { rows: [], at: new Date("2026-12-30T01:07:13.456Z"), who: null, asked: 0 };
  const store = {
    insert: async (r) => { w.rows.push(structuredClone(r)); },
    byCode: async (h) => structuredClone(w.rows.find((r) => r.code_hash === h)) || null,
    byId: async (id) => structuredClone(w.rows.find((r) => r.id === id)) || null,
    patch: async (row, p) => { const r = w.rows.find((x) => x.id === row.id && x.rev === row.rev); if (!r) return null; Object.assign(r, structuredClone(p), { rev: r.rev + 1 }); return structuredClone(r); },
    list: async () => structuredClone(w.rows), /* unfiltered on purpose: the handler must filter too */
    employeeNo: async (id) => (id === "e1" ? "9001" : ""),
    employeeName: async (no) => (no === "9001" ? "Cruz, Ben Santos" : ""),
  };
  const handler = makeHandler({ store, now: () => new Date(w.at), session: () => { w.asked += 1; return w.who; }, actor: () => ({ ok: true, name: "HR Person" }), pass: (p) => (p === "good" ? { empId: "e1", name: "Cruz, Ben Santos" } : null) });
  w.post = async (body, headers) => { const r = await handler({ httpMethod: "POST", headers: headers || { "x-forwarded-for": "203.0.113.77", "user-agent": "SecretPhone/9", cookie: "hr_session=who-i-am" }, body: JSON.stringify(body) }); return { status: r.statusCode, body: JSON.parse(r.body), raw: r.body }; };
  w.as = async (who, body) => { w.who = who; const r = await w.post(body); w.who = null; return r; };
  w.time = (iso) => { w.at = new Date(iso); };
  return w;
}

test("an anonymous message stores nothing that leads to the sender, even if the page sends it", async () => {
  const w = world();
  const logged = [];
  const real = {};
  ["log", "info", "warn", "error"].forEach((k) => { real[k] = console[k]; console[k] = (...a) => logged.push(a); });
  const out = await w.post({ ...ANON, name: "Cruz, Ben", empNo: "9001", pass: "good" });
  await w.post({ action: "answer", code: out.body.code, text: "Still dirty today." });
  Object.assign(console, real);
  assert.equal(out.status, 200, out.raw);
  const stored = JSON.stringify(w.rows);
  for (const bad of ["Cruz", "9001", "203.0.113.77", "SecretPhone", "who-i-am", out.body.code, out.body.code.replace(/-/g, ""), "01:07"]) assert.ok(!stored.includes(bad), "stored " + bad);
  assert.deepEqual(Object.keys(w.rows[0]).sort(), ["about_hr", "closed_at", "code_hash", "emp_match", "emp_name", "emp_no", "id", "kind", "messages", "named", "rev", "seen_at", "show_at", "signed_in", "topic"]);
  assert.equal(w.asked, 0, "the sign-in is never looked at");
  assert.deepEqual(logged, []);
});

test("an anonymous message waits for the next 8 AM, 12 NN or 5 PM", async () => {
  const slot = (iso) => nextSlot(new Date(iso)).toISOString();
  assert.equal(slot("2026-12-30T01:07:13Z"), "2026-12-30T04:00:00.000Z");
  assert.equal(slot("2026-12-30T03:45:00Z"), "2026-12-30T09:00:00.000Z", "under 30 minutes: the next one");
  assert.equal(slot("2026-12-30T10:00:00Z"), "2026-12-31T00:00:00.000Z");
  assert.equal(slot("2026-12-30T15:45:00Z"), "2026-12-31T00:00:00.000Z", "just before midnight");
  const w = world();
  await w.post(ANON);
  assert.equal((await w.as(CEO, { action: "list" })).body.messages.length, 0);
  w.time("2026-12-30T04:00:00Z");
  assert.equal((await w.as(HR, { action: "list" })).body.messages.length, 1);
});

test("a reader is not told early that an anonymous sender answered", async () => {
  const w = world();
  const code = (await w.post(ANON)).body.code;
  w.time("2026-12-30T04:05:00Z");
  const id = (await w.as(HR, { action: "list" })).body.messages[0].id;
  assert.equal((await w.as(HR, { action: "reply", id, text: "Thank you, we will check.", close: true })).status, 200);
  const before = (await w.as(HR, { action: "list" })).raw;
  assert.equal((await w.post({ action: "answer", code, text: "It is dirty again." })).status, 200);
  assert.equal((await w.as(HR, { action: "list" })).raw, before);
  assert.equal((await w.as(HR, { action: "open", id })).body.message.messages.length, 2);
  w.time("2026-12-30T09:00:00Z");
  const after = (await w.as(HR, { action: "list" })).body.messages[0];
  assert.deepEqual([after.closed, after.isNew, after.waiting, after.messages.length], [false, true, true, 3]);
});

test("a message about HR is read by Jeffrey only", async () => {
  const w = world();
  await w.post({ ...ANON, aboutHr: true });
  w.time("2026-12-30T04:00:00Z");
  const id = w.rows[0].id;
  for (const who of [HR, ADMIN]) {
    assert.deepEqual((await w.as(who, { action: "list" })).body.messages, []);
    for (const action of ["open", "reply", "reopen"]) assert.equal((await w.as(who, { action, id, text: "Hello there" })).status, 404);
  }
  assert.equal((await w.as(CEO, { action: "list" })).body.messages.length, 1);
  assert.equal((await w.as(CEO, { action: "reply", id, text: "I will look into it." })).body.message.messages[1].from, "ceo");
  assert.equal((await w.as(null, { action: "list" })).status, 401);
  assert.equal((await w.as({ email: "x@y.test", role: "staff" }, { action: "list" })).status, 403);
});

test("the sender reads the reply with the code, typed loosely, and a wrong code opens nothing", async () => {
  const w = world();
  const code = (await w.post(ANON)).body.code;
  assert.match(code, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  assert.equal((await w.post({ action: "check", code })).body.message.state, "Sent");
  w.time("2026-12-30T04:01:00Z");
  const id = w.rows[0].id;
  await w.as(HR, { action: "open", id });
  assert.equal((await w.post({ action: "check", code })).body.message.state, "Read");
  await w.as(HR, { action: "reply", id, text: "New filters come Friday." });
  const got = await w.post({ action: "check", code: " " + code.toLowerCase().replace(/-/g, " ") });
  assert.equal(got.body.message.state, "Answered");
  assert.equal(got.body.message.messages[1].by, "HR", "not which HR person");
  assert.ok(!got.raw.includes("HR Person"));
  for (const c of ["", "ABCD", "AAAA-AAAA-AAAA", id]) assert.equal((await w.post({ action: "check", code: c })).status, 404);
});

test("a leave request needs a name, and HR sees if it agrees with the 201", async () => {
  const w = world();
  const ask = { action: "send", kind: "request", topic: "Leave", aboutHr: false, text: "Leave on January 4." };
  assert.equal((await w.post({ ...ask, named: false })).body.code, "need_name");
  assert.equal((await w.post({ ...ask, named: true, name: "Ben Cruz" })).status, 400);
  assert.equal((await w.post({ ...ask, named: true, name: "Ben Cruz", empNo: "9001" })).status, 200);
  assert.equal((await w.post({ ...ask, named: true, name: "Ana Reyes", empNo: "9001" })).status, 200);
  assert.deepEqual((await w.as(HR, { action: "list" })).body.messages.map((m) => m.match), [true, false], "named messages show at once");
  assert.equal((await w.post({ ...ask, topic: "Tools, PPE or supplies", named: false })).status, 200);
});

test("a signed-in name comes from the pass, not from what was typed", async () => {
  const w = world();
  const msg = { ...ANON, named: true, pass: "good", name: "Ana Reyes", empNo: "7777" };
  assert.equal((await w.post(msg)).status, 200);
  assert.deepEqual([w.rows[0].emp_name, w.rows[0].emp_no, w.rows[0].signed_in], ["Cruz, Ben Santos", "9001", true]);
  assert.equal((await w.post({ ...msg, pass: "old" })).status, 401);
  assert.equal(w.rows.length, 1);
});

test("one place cannot flood the desk", async () => {
  const w = world();
  for (let i = 0; i < 20; i += 1) assert.equal((await w.post(ANON)).status, 200);
  assert.equal((await w.post(ANON)).status, 429);
  assert.equal((await w.post(ANON, { "x-forwarded-for": "203.0.113.78" })).status, 200);
});

test("the page sends no cookie, keeps nothing, and is wired on both sites", () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const page = read("public/desk.html");
  assert.match(page, /credentials: "omit"/);
  assert.doesNotMatch(page, /localStorage|sessionStorage|document\.cookie|indexedDB|https?:\/\//);
  assert.equal(page.split('"/.netlify/functions/desk"').length, 2);
  assert.match(read("public/claude-shim.js"), /"\/hr-desk\.js"/);
  for (const t of ["netlify.toml", "applicant-site/netlify.toml"]) assert.match(read(t), /to = "\/desk\.html"/);
  assert.match(read("supabase/migrations/20261230000040_hr_desk.sql"), /check \(named or \(emp_no = '' and emp_name = ''/);
});
