"use strict";

/* The staff site: signing in, reading and signing, exams, and HR's side.
   All names and numbers here are made up. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeHandler } = require("../netlify/functions/staff");
const lib = require("../netlify/lib/staff");
const { readSession, signSession } = require("../netlify/lib/session");
const page = require("../public/hr-staff.js");

const SECRET = "test-secret-for-the-staff-site";
const HR = { email: "hr@example.test", role: "hr" };
const SIG = "data:image/png;base64," + "A".repeat(800);
const PIN = "480913";
const FILE = (n) => ({ path: "hire-library/" + n + ".pdf", mime: "application/pdf", sha256: n.repeat(32) });

function world() {
  const w = { access: {}, rows: [], at: new Date("2027-02-01T01:00:00Z"), who: null, cookie: "", signed: [] };
  w.employees = [
    { id: "e1", name: "Reyes, Ana", empNo: "9001", status: "Regular", dept: "Finance", position: "Finance Officer" },
    { id: "e2", name: "Cruz, Ben", empNo: "9002", status: "Project-based", dept: "Site", position: "Mason" },
    { id: "e3", name: "Lim, Cora", empNo: "9003", status: "Regular", dept: "Admin", position: "HR OFFICER" },
    { id: "e4", name: "Gone, Dan", empNo: "9004", status: "Resigned", separatedOn: "2026-10-01", dept: "Admin", position: "Clerk" },
  ];
  w.resources = [
    { id: "r1", title: "Employee Handbook", type: "Handbook", version: "2", order: 1, file: FILE("ab"), staff: { on: true, who: "all", round: "2027", sign: true, quiz: "q1" } },
    { id: "r2", title: "Portal basics", type: "Presentation", order: 2, link: "https://claude.ai/artifact/abc", staff: { on: true, who: "office", round: "2027", due: "2027-01-31" } },
    { id: "r3", title: "Not given", link: "https://example.test/x" },
    { id: "r4", title: "Signed but only a link", link: "https://example.test/x", staff: { on: true, who: "all", sign: true } },
  ];
  w.exams = [
    { id: "q1", kind: "exam", title: "Handbook quiz", passing: 2, items: [{ q: "A?", opts: ["no", "yes"], a: 1 }, { q: "B?", opts: ["yes", "no"], a: 0, why: "KEYWORD" }] },
    { id: "x1", kind: "exam", title: "Finance work", timeMin: 10, passing: 2, shuffle: false, items: [{ q: "1+1", opts: ["1", "2"], a: 1, c: "Math", why: "KEYWORD" }, { q: "2+2", opts: ["4", "5"], a: 0, c: "Math" }], written: [{ q: "Why?", model: "KEYWORD", pts: 2 }], staff: { on: true, who: "positions", positions: ["FINANCE OFFICER"], round: "2027" } },
  ];
  const copy = (v) => structuredClone(v);
  const store = {
    employees: async () => copy(w.employees), tombstones: async () => ({}), resources: async () => copy(w.resources), exams: async () => copy(w.exams), asks: async () => [],
    access: async (id) => copy(w.access[id]) || null,
    accessBySetup: async (h) => copy(Object.values(w.access).find((a) => a.setup_hash === h)) || null,
    accessAll: async () => copy(Object.values(w.access)),
    putAccess: async (id, p) => copy(Object.assign(w.access[id] = w.access[id] || { emp_id: id, pin_version: 0, fails: 0, can_qr: false, rev: 1 }, p)),
    patchAccess: async (row, p) => { const r = w.access[row.emp_id]; if (r.rev !== row.rev) return null; Object.assign(r, copy(p), { rev: r.rev + 1 }); return copy(r); },
    records: async (id) => copy(w.rows.filter((r) => !id || r.emp_id === id)),
    record: async (id) => copy(w.rows.find((r) => r.id === id)) || null,
    insert: async (row) => { if (w.rows.some((r) => !r.retake && r.emp_id === row.emp_id && r.kind === row.kind && r.ref_id === row.ref_id && r.round === row.round)) throw Object.assign(new Error("duplicate key"), { statusCode: 409 }); w.rows.push(copy(row)); return row; },
    patch: async (row, p) => { const r = w.rows.find((x) => x.id === row.id); if (!r || r.rev !== row.rev) return null; Object.assign(r, copy(p), { rev: r.rev + 1 }); return copy(r); },
    fileUrl: async (p) => { w.signed.push(p); return "https://files.example.test/" + p; },
  };
  const handler = makeHandler({ store, now: () => new Date(w.at), session: () => w.who, secret: SECRET });
  w.post = async (action, body) => {
    const r = await handler({ httpMethod: "POST", headers: { host: "staff.example.test", cookie: w.cookie }, body: JSON.stringify({ action, ...body }) });
    if (r.headers["set-cookie"]) w.cookie = r.headers["set-cookie"].split(";")[0];
    return { status: r.statusCode, body: JSON.parse(r.body), raw: r.body, set: r.headers["set-cookie"] || "" };
  };
  w.get = (id) => handler({ httpMethod: "GET", headers: {}, queryStringParameters: { record: id } });
  w.hr = async (action, body) => { const was = w.who; w.who = HR; const r = await w.post(action, body); w.who = was; return r; };
  w.code = async (id) => (await w.hr("codes", { ids: [id] })).body.codes[0].url.split("#k=")[1];
  w.enter = async (id) => { w.cookie = ""; const r = await w.post("claim", { token: await w.code(id), pin: PIN }); assert.equal(r.status, 200, r.raw); return r.body.home; };
  w.item = async (id) => (await w.post("home")).body.home.items.find((i) => i.id === id);
  return w;
}

test("a card works once, and the PIN opens the page after that", async () => {
  const w = world();
  const token = await w.code("e1");
  assert.equal((await w.post("code", { token })).body.name, "Reyes, Ana");
  assert.equal((await w.post("claim", { token, pin: "111111" })).status, 400);
  assert.equal((await w.post("claim", { token, pin: "123456" })).status, 400);
  const first = await w.post("claim", { token, pin: PIN });
  assert.equal(first.status, 200, first.raw);
  assert.match(first.set, /^hr_staff=.*Path=\/api\/staff; HttpOnly; SameSite=Strict/);
  assert.equal((await w.post("claim", { token, pin: PIN })).status, 410);
  w.cookie = "";
  assert.equal((await w.post("home")).status, 401);
  assert.equal((await w.post("login", { empNo: "CCD9001", pin: PIN })).status, 200);
  assert.equal((await w.post("home")).body.home.name, "Reyes, Ana");
  assert.doesNotMatch(JSON.stringify(w.access), new RegExp(PIN + "|" + token));
});

test("five wrong PINs lock the number, also when sent at once", async () => {
  const w = world();
  await w.enter("e1");
  const tries = await Promise.all([1, 2, 3].map(() => w.post("login", { empNo: "9001", pin: "000000" })));
  assert.ok(tries.every((r) => r.status === 401));
  assert.equal(w.access.e1.fails, 3);
  await w.post("login", { empNo: "9001", pin: "000000" });
  await w.post("login", { empNo: "9001", pin: "000000" });
  assert.equal((await w.post("login", { empNo: "9001", pin: PIN })).status, 429);
  w.at = new Date(w.at.getTime() + 16 * 60000);
  assert.equal((await w.post("login", { empNo: "9001", pin: PIN })).status, 200);
});

test("somebody who left, or whose PIN was replaced, is signed out", async () => {
  const w = world();
  await w.enter("e1");
  const old = w.cookie;
  await w.enter("e1");
  w.cookie = old;
  assert.equal((await w.post("home")).status, 401);
  await w.enter("e1");
  w.employees[0].status = "Resigned";
  w.employees[0].separatedOn = "2027-01-15";
  assert.equal((await w.post("home")).status, 401);
  assert.deepEqual((await w.hr("codes", { ids: ["e4"] })).body.codes, []);
});

test("a staff sign-in is never an HR sign-in", async () => {
  const was = process.env.HR_SESSION_SECRET;
  process.env.HR_SESSION_SECRET = SECRET;
  try {
    const w = world();
    await w.enter("e1");
    const token = w.cookie.split("=")[1];
    assert.equal(readSession({ headers: { cookie: "hr_session=" + token } }), null);
    const hr = signSession({ role: "hr", kind: "staff", empId: "e1", pv: 1 });
    w.cookie = "hr_staff=" + hr;
    assert.equal((await w.post("home")).status, 401);
    for (const a of ["board", "codes", "qr", "retake", "answers", "mark", "filed"]) assert.equal((await w.post(a, { id: "x", ids: ["e1"] })).status, 401, a);
    w.who = { role: "staff", department: "finance" };
    assert.equal((await w.post("board")).status, 403);
  } finally { if (was === undefined) delete process.env.HR_SESSION_SECRET; else process.env.HR_SESSION_SECRET = was; }
});

test("each person gets only what is given to them", async () => {
  const w = world();
  const ana = await w.enter("e1");
  assert.deepEqual(ana.items.map((i) => i.id + " " + i.state), ["r1 To do", "r2 Late", "x1 To do"]);
  assert.equal(ana.qr, false);
  assert.equal((await w.post("module", { id: "r3" })).status, 404);
  const ben = await w.enter("e2");
  assert.deepEqual(ben.items.map((i) => i.id), ["r1"]);
  assert.equal((await w.post("start", { id: "x1", privacy: true })).status, 404);
  assert.equal((await w.enter("e3")).qr, true, "HR staff open the QR codes");
  await w.hr("qr", { id: "e2", on: true });
  assert.equal((await w.enter("e2")).qr, true);
  const b = (await w.hr("board")).body;
  assert.deepEqual(b.problems.map((p) => p.key), ["read:r4"]);
});

test("the handbook is signed only after the quiz, and a new file asks again", async () => {
  const w = world();
  await w.enter("e1");
  const m = (await w.post("module", { id: "r1" }));
  assert.doesNotMatch(m.raw, /KEYWORD|"a":/);
  const send = (o) => w.post("read", { id: "r1", stamp: m.body.stamp, answers: { 0: 1, 1: 0 }, agree: true, signedName: "Ana Reyes", signature: SIG, ...o });
  const wrong = await send({ answers: { 0: 1, 1: 1 } });
  assert.equal(wrong.body.code, "quiz");
  assert.deepEqual(wrong.body.wrong, [1]);
  assert.equal((await send({ answers: { 0: 1 } })).body.code, "quiz");
  assert.equal((await send({ agree: false })).status, 400);
  assert.equal((await send({ signature: "" })).status, 400);
  assert.equal((await send({ stamp: "1|old" })).body.code, "changed");
  assert.equal(w.rows.length, 0);
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 200, "a second tap");
  assert.equal(w.rows.length, 1);
  assert.equal(w.rows[0].payload.row, "handbook");
  assert.equal((await w.item("r1")).state, "Done");
  assert.equal((await w.get(w.rows[0].id)).statusCode, 401);
  w.who = HR;
  const html = (await w.get(w.rows[0].id)).body;
  assert.match(html, /Read and signed[\s\S]*Employee Handbook[\s\S]*2 of 2 right[\s\S]*signed in on the staff site/);
  w.who = null;
  w.resources[0].file = FILE("cd");
  assert.equal((await w.item("r1")).state, "To do");
  const again = await w.post("module", { id: "r1" });
  assert.equal((await send({ stamp: again.body.stamp })).status, 200);
  assert.deepEqual(w.rows.map((r) => r.retake), [true, false]);
});

test("an exam is timed and marked here, and its key stays here", async () => {
  const w = world();
  await w.enter("e1");
  assert.equal((await w.post("exam", { id: "x1" })).body.items, undefined);
  assert.equal((await w.post("start", { id: "x1" })).status, 400);
  const go = await w.post("start", { id: "x1", privacy: true });
  assert.equal(go.body.items.length, 2);
  assert.doesNotMatch(go.raw, /KEYWORD|"a":/);
  assert.equal((await w.post("save", { id: "x1", draft: { answers: { 0: 1 }, written: {} } })).status, 200);
  assert.deepEqual((await w.post("exam", { id: "x1" })).body.draft.answers, { 0: 1 });
  const end = await w.post("submit", { id: "x1", draft: { answers: { 0: 1, 1: 0 }, written: { 0: "Because" } } });
  assert.equal(end.body.score, null);
  assert.doesNotMatch(end.raw, /KEYWORD|answers/);
  const id = w.rows[0].id;
  assert.equal((await w.hr("answers", { id })).body.written[0].model, "KEYWORD");
  assert.equal((await w.hr("mark", { id, marks: [1.5] })).status, 200);
  const done = await w.post("exam", { id: "x1" });
  assert.equal(done.body.score, 3.5);
  assert.deepEqual(done.body.topics, [{ name: "Math", right: 2, total: 2 }]);
  assert.equal((await w.post("start", { id: "x1", privacy: true })).body.status, "Done", "one try");
  await w.hr("retake", { id });
  assert.equal((await w.post("start", { id: "x1", privacy: true })).body.status, "Started");
  assert.equal(w.rows.length, 2);
});

test("an exam left open is marked on what was saved, and a new batch asks again", async () => {
  const w = world();
  await w.enter("e1");
  await w.post("start", { id: "x1", privacy: true });
  await w.post("save", { id: "x1", draft: { answers: { 0: 1 } } });
  w.at = new Date(w.at.getTime() + 30 * 60000);
  const late = await w.post("exam", { id: "x1" });
  assert.equal(late.body.status, "Done");
  assert.equal(late.body.score, 1);
  assert.equal(late.body.timedOut, true);
  w.exams[1].staff.round = "2028";
  assert.equal((await w.item("x1")).state, "To do");
});

test("the pass proves a name to another function and nothing else", async () => {
  const w = world();
  await w.enter("e1");
  const p = (await w.post("pass")).body.pass;
  assert.deepEqual(lib.readPass(p, SECRET), { empId: "e1", name: "Reyes, Ana" });
  assert.equal(lib.readPass(w.cookie.split("=")[1], SECRET), null);
  w.cookie = "hr_staff=" + p;
  assert.equal((await w.post("home")).status, 401);
});

test("links staff can open", () => {
  assert.equal(lib.staffLink("https://corcondev-hr.netlify.app/present#t=" + "a".repeat(32)), "/present#t=" + "a".repeat(32));
  assert.equal(lib.staffLink("https://corcondev-hr.netlify.app/.netlify/functions/files?path=x"), "");
  assert.equal(lib.staffLink("javascript:alert(1)"), "");
  assert.equal(lib.staffLink("/.netlify/functions/files?path=x"), "");
});

test("a signed handbook goes on the 201 without losing what is there", () => {
  const e = { id: "e1", name: "Reyes, Ana", docs: { handbook: { s: "miss", filed: "" }, nbi: { s: "on" } } };
  const n = page.fileOn(e, { id: "t_1", row: "handbook", title: "Employee Handbook", on: "2027-02-01" }, (v, url, title, on) => { v.files = [{ url, title, on }]; });
  assert.equal(n.docs.handbook.s, "on");
  assert.match(n.docs.handbook.files[0].url, /staff\?record=t_1/);
  assert.equal(n.docs.nbi.s, "on");
  assert.equal(e.docs.handbook.s, "miss");
});

test("the second site is built with the staff page and its own addresses", () => {
  require("node:child_process").execFileSync(process.execPath, [path.join(__dirname, "../applicant-site/build.js")]);
  const dist = path.join(__dirname, "../applicant-site/dist");
  for (const f of ["staff.html", "hr-qr.js", "present.html", "slides-draw.js", "slides-mark.png", "hire.html"]) assert.ok(fs.existsSync(path.join(dist, f)), f);
  assert.match(fs.readFileSync(path.join(dist, "present.html"), "utf8"), /"\/api\/slides"/);
  const toml = fs.readFileSync(path.join(__dirname, "../applicant-site/netlify.toml"), "utf8");
  for (const u of ["/staff", "/api/staff", "/present", "/api/slides"]) assert.ok(toml.includes('from = "' + u + '"'), u);
  assert.match(fs.readFileSync(path.join(__dirname, "../public/claude-shim.js"), "utf8"), /hr-staff\.js/);
});

test("a staff exam waits for its check, and finds the 201's own spelling of a role", () => {
  const x = { id: "s", kind: "exam", title: "T", audience: "staff", ready: false, timeMin: 5, passing: 1, items: [{ q: "A?", opts: ["a", "b"], a: 0 }], staff: { on: true, who: "all" } };
  assert.equal(lib.itemsOf([], [x]).length, 0);
  assert.equal(lib.itemsOf([], [Object.assign({}, x, { ready: true })]).length, 1);
  assert.deepEqual(page.positionsFor(["Material Officer", "Bookkeeper"], [{ position: "MATERIAL  OFFICER" }, { position: "Mason" }]), ["MATERIAL OFFICER"]);
});

test("a draft in the library is never shown to staff, even when it is switched on", () => {
  const r = { id: "d", title: "Handbook", link: "https://drive.google.com/file/d/x/view", draft: true, staff: { on: true, who: "all" } };
  assert.match(lib.problem("read", r, []), /still a draft/);
  assert.equal(lib.itemsOf([r], []).length, 0);
  assert.equal(lib.itemsOf([Object.assign({}, r, { draft: false })], []).length, 1);
});
