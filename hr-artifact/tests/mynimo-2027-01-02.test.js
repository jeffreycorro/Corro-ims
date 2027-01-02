"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const lib = require("../netlify/lib/mynimo");
const { toMail } = require("../netlify/lib/mynimo-mail");
const { make } = require("../netlify/lib/mynimo-run");
const { makeHandler } = require("../netlify/functions/mynimo");
const page = require("../public/hr-hire.js");
const ui = require("../public/hr-mynimo.js");

const NOW = new Date("2027-01-02T03:00:00Z");
/* The wording of a real Mynimo e-mail, with a made-up person. */
function raw(o) {
  o = Object.assign({ id: "1", from: "applicants@mynimo.com", name: "Ana Santos Reyes", mobile: "09170000001", email: "ana@example.com", date: "Sat, 02 Jan 2027 08:00:00 +0800", file: "Reyes_Resume.pdf", subject: "", position: "Site Engineer" }, o);
  return ["From: \"" + o.name + " via Mynimo\" <" + o.from + ">", "To: hr@example.com", "Subject: " + (o.subject || o.position + " (Corro Construction Development and Trade Corporation): Cebu job applicant from Mynimo : " + o.name), "Date: " + o.date, "Message-ID: <" + o.id + "@mynimo.com>", "MIME-Version: 1.0", "Content-Type: multipart/mixed; boundary=b1", "",
    "--b1", "Content-Type: text/html; charset=utf-8", "", "<p>Resume</p><p>Position: " + o.position + "<br>Your Job Posting Link : https://www.mynimo.com/jobs/view/1</p><p>Applicant's Name: " + o.name + "<br>Mobile Number: " + o.mobile + "<br>Best time to contact: 8AM to 5PM<br>Email Address: <a href=\"mailto:" + o.email + "\">" + o.email + "</a><br>Location: Lahug, Cebu City<br>Expected Monthly Salary: 20,000.00</p><p>When replying to this email, verify that " + o.email + " is reflected in the To field.</p>", ""]
    .concat(o.file ? ["--b1", "Content-Type: application/pdf; name=\"" + o.file + "\"", "Content-Disposition: attachment; filename=\"" + o.file + "\"", "Content-Transfer-Encoding: base64", "", Buffer.from("%PDF-1.4 " + o.name).toString("base64"), ""] : []).concat(["--b1--", ""]).join("\r\n");
}
function person(o) { return Object.assign(page.blankApplicant("a_1", "2026-12-28"), { name: "Reyes, Ana S.", stage: "Interview", mobile: "+63 917 000 0001" }, o); }

function world(people, mails, rows) {
  const w = { docs: {}, rows: rows || {}, files: {}, opened: 0, n: 0 };
  people.forEach(function (p) { w.docs[p.id] = { a: p, at: "t0" }; });
  w.store = {
    async people() { return Object.keys(w.docs).map(function (k) { return w.docs[k].a; }); },
    async roles() { return [{ id: "ro2", title: "Site Engineer", dept: "Technical" }, { id: "ro9", title: "Driver" }]; },
    async applicant(id) { return w.docs[id] ? { a: w.docs[id].a, at: w.docs[id].at } : null; },
    async put(got, next) { if (w.docs[next.id].at !== got.at) return false; w.docs[next.id] = { a: next, at: "t" + (++w.n) }; return true; },
    async add(next) { if (!w.docs[next.id]) w.docs[next.id] = { a: next, at: "t" + (++w.n) }; },
    async row(id) { return w.rows[id] ? JSON.parse(JSON.stringify(w.rows[id])) : null; },
    async save(id, d) { w.rows[id] = JSON.parse(JSON.stringify(d)); },
    async rows() { return Object.keys(w.rows).filter(function (k) { return k !== "state"; }).map(function (k) { return Object.assign({ id: k }, w.rows[k]); }); },
    async file(path, bytes) { w.files[path] = bytes; },
    async drop(path) { delete w.files[path]; },
  };
  w.mails = mails;
  w.api = make({ store: w.store, now: function () { return new Date(NOW.getTime() + (w.slow || 0)); }, settings: function () { return { on: true, user: "hr@example.com", pass: "x", host: "h" }; },
    open: async function () {
      w.opened += 1;
      return { validity: "7", async uids(since, after) { return w.mails.map(function (m, i) { return i + 1; }).filter(function (u) { return u > after; }); }, async mail(u) { w.slow = (w.slow || 0) + (w.each || 0); if (w.look) w.look(w.rows.state); const m = w.mails[u - 1]; if (m instanceof Error) throw m; return toMail(m); }, async close() {} };
    } });
  return w;
}
const app = async function (o) { return lib.readMail(await toMail(raw(o))); };

test("reads Mynimo's e-mail: the person, the position and the resume", async function () {
  const a = await app({});
  assert.deepEqual([a.name, a.email, a.mobile, a.position, a.location, a.expected, a.on], ["Ana Santos Reyes", "ana@example.com", "09170000001", "Site Engineer", "Lahug, Cebu City", "20,000.00", "2027-01-02"]);
  assert.deepEqual(a.files.map(function (f) { return [f.name, f.doc, f.bytes.toString().slice(0, 8)]; }), [["Reyes_Resume.pdf", "resume", "%PDF-1.4"]]);
});

test("only Mynimo's own e-mail counts, or one our mailbox passed on", async function () {
  const is = async function (o) { return lib.isMynimo(await toMail(raw(o)), "hr@example.com"); };
  assert.equal(await is({}), true);
  assert.equal(await is({ from: "admin@corcondev.com", subject: "Fwd: Driver: Cebu job applicant from Mynimo : Ana" }), true);
  assert.equal(await is({ from: "someone@example.com" }), false);
  assert.equal(await is({ from: "x@notmynimo.com" }), false);
  assert.equal(await is({ subject: "Unemployment Rate Rises" }), false);
  assert.equal(await is({ from: "admin@corcondev.com", subject: "Re: Cebu job applicant from Mynimo : Ana" }), false);
});

test("says what a file is by its name, and resume when it does not say", function () {
  assert.deepEqual(["CV-Ana.pdf", "NBI_Clearance.jpg", "DriversLicense.png", "Valid ID.jpg", "TOR.pdf", "PRC Certificate.pdf", "Ana Reyes.docx"].map(lib.docOf), ["resume", "nbi", "license", "govid", "tor", "certs", "resume"]);
});

test("files by itself only when the e-mail or mobile is the same", async function () {
  const a = await app({}), how = function (list) { return lib.whose(a, list).how; };
  assert.equal(how([person({})]), "on");
  assert.equal(how([person({ mobile: "", email: "ANA@example.com" })]), "on");
  assert.equal(how([person({ mobile: "0918 111 1111" })]), "ask", "same name only");
  assert.equal(how([person({}), person({ id: "a_2", mobile: "", email: "ana@example.com" })]), "ask", "two people fit");
  assert.equal(how([person({ name: "Cruz, Ben" })]), "ask", "a shared number");
  assert.equal(how([person({ stage: "Rejected", appliedOn: "2026-10-01" })]), "ask", "applies again");
  assert.equal(how([person({ stage: "Rejected", appliedOn: "2026-12-28" })]), "on");
  assert.equal(how([person({ hiredEmpId: "e1", stage: "Hired" })]), "hired");
  assert.equal(how([person({ name: "Cruz, Ben", mobile: "0918 111 1111" })]), "new");
});

test("the resume lands on the applicant, once, and the valid ID is still asked for", async function () {
  const w = world([person({})], [raw({})]);
  assert.deepEqual((await w.api.run()).done, { on: 1, new: 0, ask: 0, old: 0 });
  const a = w.docs.a_1.a, path = Object.keys(w.files)[0];
  assert.match(path, /^hire-a_1\/2027-01\/[a-f0-9]{24}-0-Reyes_Resume\.pdf$/);
  assert.equal(a.resumeLink, "/.netlify/functions/files?path=" + encodeURIComponent(path));
  assert.equal(a.docs.resume.links.length, 1);
  assert.equal(a.stage, "Interview");
  assert.equal(a.name, "Reyes, Ana S.");
  assert.equal(a.email, "ana@example.com");
  assert.equal(page.papersIn(a), false);
  assert.ok(page.papersIn(Object.assign({}, a, { docs: Object.assign({ govid: a.docs.resume, license: a.docs.resume }, a.docs) })));
  assert.ok(a.desk.log.some(function (c) { return c.f === "docs" && c.by === "Mynimo e-mail"; }), "an HR screen left open cannot undo it");
  w.rows.state.last = 0;
  assert.deepEqual((await w.api.run()).done, { on: 0, new: 0, ask: 0, old: 0 });
  assert.equal(w.docs.a_1.a.docs.resume.links.length, 1);
});

test("somebody new is added once, with the role; an older stranger is not", async function () {
  const w = world([], [raw({}), raw({ id: "2", name: "Ben Cruz", mobile: "09180000002", email: "ben@example.com", date: "Tue, 01 Dec 2026 08:00:00 +0800" })]);
  assert.deepEqual((await w.api.run()).done, { on: 0, new: 1, ask: 0, old: 1 });
  const list = Object.values(w.docs).map(function (x) { return x.a; });
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].name, list[0].source, list[0].stage, list[0].roleId, list[0].appliedOn], ["Ana Santos Reyes", "Mynimo", "Applied", "ro2", "2027-01-02"]);
  assert.equal(Object.keys(w.files).length, 1, "nothing is kept of the other");
});

test("HR picks when it is not sure, and the row then holds no details", async function () {
  const w = world([person({ mobile: "0918 111 1111" })], [raw({})]);
  assert.equal((await w.api.run()).done.ask, 1);
  assert.equal(w.docs.a_1.a.resumeLink, "");
  const v = await w.api.view(), x = v.ask[0];
  assert.deepEqual([x.name, x.people.length, x.files.length], ["Ana Santos Reyes", 1, 1]);
  assert.equal((await w.api.pick(x.key, "a_other", "HR")).status, 400);
  assert.equal((await w.api.pick(x.key, "a_1", "Cassie")).status, 200);
  assert.match(w.docs.a_1.a.resumeLink, /hire-mynimo/);
  assert.equal(w.docs.a_1.a.mobile, "0918 111 1111", "what HR typed stays");
  assert.deepEqual(Object.keys(w.rows[x.key]).sort(), ["at", "by", "done"]);
  assert.equal((await w.api.view()).ask.length, 0);
  assert.equal((await w.api.pick(x.key, "new", "HR")).status, 404);
  w.rows.state.last = 0;
  assert.equal((await w.api.run()).done.ask, 0, "not asked again");
});

test("not keeping one deletes its file; a new application is a new person", async function () {
  const w = world([person({ mobile: "0918 111 1111" })], [raw({}), raw({ id: "3" })]);
  await w.api.run();
  const keys = (await w.api.view()).ask.map(function (x) { return x.key; });
  await w.api.pick(keys[0], "skip", "HR");
  assert.equal(Object.keys(w.files).length, 1);
  await w.api.pick(keys[1], "new", "HR");
  assert.equal(Object.keys(w.docs).length, 2);
});

test("one bad e-mail does not stop the others, and HR is told after three tries", async function () {
  const w = world([person({})], [new Error("cut off"), raw({})]);
  assert.equal((await w.api.run()).done.on, 1);
  await w.api.run(); await w.api.run();
  assert.equal(w.rows.state.failed.length, 1);
  assert.deepEqual(w.rows.state.retry, {});
});

test("the mailbox's own error is not shown, and nothing runs when it is not connected", async function () {
  const w = world([], []);
  const bad = make({ store: w.store, now: function () { return NOW; }, settings: function () { return { on: true, user: "u", pass: "p" }; }, open: async function () { throw Object.assign(new Error("secret detail"), { authenticationFailed: true }); } });
  assert.equal((await bad.run()).error, "The mailbox refused the app password.");
  assert.doesNotMatch(JSON.stringify(w.rows), /secret detail/);
  assert.deepEqual(await make({ store: w.store, settings: function () { return { on: false }; } }).run(), { on: false });
});

test("only HR opens it, and the page escapes what an applicant typed", async function () {
  const w = world([person({ mobile: "0918 111 1111" })], [raw({ position: "<img src=x onerror=alert(1)>" })]);
  await w.api.run();
  const go = async function (who, body) { const r = await makeHandler({ api: w.api, session: function () { return who; } })({ httpMethod: "POST", body: JSON.stringify(body) }); return r.statusCode; };
  assert.equal(await go(null, { action: "view" }), 401);
  assert.equal(await go({ role: "staff" }, { action: "view" }), 403);
  assert.equal(await go({ role: "hr" }, { action: "view" }), 200);
  const v = await w.api.view();
  v.ask[0].position = "<img src=x>";
  assert.doesNotMatch(ui.bodyHtml(v), /<img/);
});

test("a second call while the first is still working does nothing", async function () {
  const w = world([], [raw({})]);
  const both = await Promise.all([w.api.run(), new Promise(function (r) { setImmediate(r); }).then(w.api.run)]);
  assert.equal(both[0].done.new + both[1].done.new, 1);
  assert.equal(Object.keys(w.docs).length, 1);
});

test("a long list goes on in the background, and only this site can start it", async function () {
  const old = { k: process.env.SUPABASE_SERVICE_ROLE_KEY, u: process.env.URL };
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key"; process.env.URL = "https://hr.test";
  try {
    const sync = require("../netlify/functions/mynimo-sync"), fill = require("../netlify/functions/mynimo-fill-background"), calls = [], ran = [];
    const timer = function (left) { return sync.makeHandler({ api: { run: async function () { return { on: true, done: {}, left: left, error: "" }; } }, fetch: async function (u, o) { calls.push([u, o]); return { status: 202 }; } }); };
    await timer(0)();
    assert.equal(calls.length, 0);
    await timer(5)();
    assert.equal(calls[0][0], "https://hr.test/.netlify/functions/mynimo-fill-background");
    const go = fill.makeHandler({ api: { run: async function (ms) { ran.push(ms); return { done: {}, left: 0 }; } } });
    assert.equal((await go({ headers: {} })).statusCode, 403);
    assert.equal((await go({ headers: { "x-mynimo-fill": "x".repeat(64) } })).statusCode, 403);
    assert.equal(ran.length, 0);
    assert.equal((await go({ headers: calls[0][1].headers })).statusCode, 200);
    assert.equal(ran.length, 1);
  } finally {
    ["SUPABASE_SERVICE_ROLE_KEY", "URL"].forEach(function (n, i) { const v = i ? old.u : old.k; if (v === undefined) delete process.env[n]; else process.env[n] = v; });
  }
});

test("a long look keeps its place, its count and its turn while it works", async function () {
  const list = [1, 2, 3, 4, 5].map(function (n) { return raw({ id: String(n), name: "Ana Reyes" + "abcde"[n - 1], mobile: "0917000000" + n, email: "p" + n + "@example.com" }); });
  const w = world([], list), seen = [];
  w.each = 16000;
  w.look = function (s) { seen.push([s.last || 0, s.n_new || 0, NOW.getTime() + w.slow - s.busy < 60000]); };
  const out = await w.api.run(70000);
  assert.deepEqual(seen, [[0, 0, true], [1, 1, true], [2, 2, true], [3, 3, true], [4, 4, true]]);
  assert.equal(out.left, 0);
  assert.equal(w.rows.state.n_new, 5);
  assert.equal(w.rows.state.busy, 0);
});
