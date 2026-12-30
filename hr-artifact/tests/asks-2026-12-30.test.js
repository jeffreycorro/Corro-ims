"use strict";

/* Requests staff file on the staff site: leave, cash advance, others.
   All names and numbers here are made up. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeHandler } = require("../netlify/functions/staff");
const lib = require("../netlify/lib/asks");
const staffLib = require("../netlify/lib/staff");
const screen = require("../public/hr-asks.js");

const SECRET = "test-secret-for-requests";
const SIG = "data:image/png;base64," + "A".repeat(800);
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
let n = 0;
const ref = () => (++n).toString(16).padStart(24, "0");
const LEAVE = { type: "SL", from: "2027-02-03", to: "2027-02-04", reason: "Fever" };
const CASH = { amount: "₱5,000", purpose: "Medical / emergency", particulars: "Hospital bill", neededOn: "2027-02-05", per: "500", every: "Semi-monthly", start: "2027-02-15" };

function world() {
  const w = { asks: [], leaves: [], advances: [], at: new Date("2027-02-01T01:00:00Z"), hrAs: null };
  const copy = (v) => structuredClone(v);
  const access = { emp_id: "e1", pin_hash: "x", pin_version: 1, rev: 1 };
  const store = {
    employees: async () => [{ id: "e1", name: "Reyes, Ana", empNo: "9001", status: "Project-based", position: "Mason", project: "Site A" }, { id: "e2", name: "Cruz, Ben", empNo: "9002", status: "Regular", position: "Clerk" }],
    tombstones: async () => ({}), resources: async () => [], exams: async () => [], records: async () => [],
    access: async (id) => Object.assign({}, access, { emp_id: id }),
    asks: async (id) => copy(w.asks.filter((r) => !id || r.emp_id === id).map(({ signature, ...r }) => r)),
    ask: async (id) => copy(w.asks.find((r) => r.id === id)) || null,
    addAsk: async (row) => { if (w.asks.some((r) => r.id === row.id)) throw Object.assign(new Error("duplicate key"), { statusCode: 409 }); w.asks.push(Object.assign({ note: "", record_no: "", taken_by: "", taken_at: null }, copy(row))); return row; },
    patchAsk: async (row, p) => { const r = w.asks.find((x) => x.id === row.id); if (!r || r.rev !== row.rev) return null; Object.assign(r, copy(p), { rev: r.rev + 1 }); return copy(r); },
    leaves: async (id) => copy(w.leaves.filter((l) => l.empId === id)), advances: async (id) => copy(w.advances.filter((l) => l.empId === id)),
  };
  const handler = makeHandler({ store, now: () => new Date(w.at), session: () => w.hrAs, secret: SECRET });
  const send = async (body, cookie) => { const r = await handler({ httpMethod: "POST", headers: { cookie: cookie || "" }, body: JSON.stringify(body) }); return { status: r.statusCode, body: JSON.parse(r.body) }; };
  w.as = (id) => (action, body) => send({ action, ...body }, staffLib.cookieFor({ emp_id: id, pin_version: 1 }, w.at, { headers: {} }, SECRET).split(";")[0]);
  w.file = (id, kind, form, more) => w.as(id)("ask", { ref: ref(), kind, form, agree: true, signature: SIG, ...more });
  w.hr = async (action, body, email) => { w.hrAs = { email: email || "hr@example.test", role: "hr" }; const r = await send({ action, ...body }); w.hrAs = null; return r; };
  w.nobody = send;
  return w;
}

test("a request needs a sign-in, a signature and the ticked box", async () => {
  const w = world();
  for (const action of ["asks", "ask", "unask"]) assert.equal((await w.nobody({ action })).status, 401);
  for (const action of ["ask-list", "ask-get", "ask-take", "ask-filed", "ask-answer"]) assert.equal((await w.as("e1")(action, {})).status, 401, "the staff cookie opens nothing of HR");
  assert.equal((await w.file("e1", "leave", LEAVE, { signature: "" })).body.code, "no_signature");
  assert.equal((await w.file("e1", "leave", LEAVE, { agree: false })).status, 400);
  assert.equal(w.asks.length, 0);
  assert.equal((await w.file("e1", "leave", LEAVE)).status, 200);
  assert.deepEqual([w.asks[0].emp_id, w.asks[0].payload.days, w.asks[0].payload.project, w.asks[0].payload.sentOn], ["e1", 2, "Site A", "2027-02-01"]);
});

test("wrong dates and amounts are refused in plain words", () => {
  const c = (k, d) => lib.clean(k, d, "2027-02-01", [], []);
  for (const d of [{ type: "XX" }, { type: "toString" }, { from: "2027-02-30" }, { to: "2027-02-01" }, { from: "2020-01-01" }, { half: true }, { reason: " " }]) assert.ok(c("leave", { ...LEAVE, ...d }).error, JSON.stringify(d));
  for (const d of [{ amount: "abc" }, { amount: -1 }, { amount: 9e9 }, { purpose: "Fun" }, { particulars: "" }, { neededOn: "2027-01-31" }, { per: "6000" }, { per: "x" }, { start: "2026-01-01" }]) assert.ok(c("ca", { ...CASH, ...d }).error, JSON.stringify(d));
  assert.deepEqual([c("ca", CASH).value.amount, c("ca", CASH).value.per], [5000, 500]);
  assert.equal(c("leave", { ...LEAVE, to: LEAVE.from, half: true }).value.days, 0.5);
  assert.ok(c("other", { what: "Complaint", details: "x" }).error);
});

test("nothing is filed twice", async () => {
  const w = world(), one = ref();
  const same = () => w.as("e1")("ask", { ref: one, kind: "leave", form: LEAVE, agree: true, signature: SIG });
  await same();
  assert.equal((await same()).status, 200, "a second tap is the same request");
  assert.equal(w.asks.length, 1);
  assert.equal((await w.file("e1", "leave", { ...LEAVE, from: "2027-02-04", to: "2027-02-06" })).body.code, "overlap");
  w.leaves.push({ id: "lv1", empId: "e2", no: "LRF2027-0001", status: "For approval", from: "2027-02-03", to: "2027-02-03" });
  const paper = await w.file("e2", "leave", LEAVE);
  assert.equal(paper.body.code, "overlap");
  assert.match(paper.body.error, /LRF2027-0001/, "a leave already on paper counts too");
  w.leaves[0].status = "Disapproved";
  assert.equal((await w.file("e2", "leave", LEAVE)).status, 200);
  assert.equal((await w.file("e1", "ca", CASH)).status, 200);
  assert.equal((await w.file("e1", "ca", CASH)).body.code, "waiting");
});

test("each person sees and cancels only their own", async () => {
  const w = world();
  await w.file("e1", "leave", LEAVE);
  assert.deepEqual((await w.as("e2")("asks")).body.asks, []);
  assert.equal((await w.as("e2")("unask", { id: w.asks[0].id })).status, 404);
  const mine = (await w.as("e1")("asks")).body.asks[0];
  assert.equal(mine.signature, undefined);
  assert.equal(mine.canCancel, true);
  assert.equal((await w.as("e1")("unask", { id: mine.id })).status, 200);
  assert.equal(w.asks[0].status, "Cancelled");
  assert.equal((await w.hr("ask-take", { id: mine.id })).status, 409);
});

test("one HR screen accepts, and a broken one can be continued", async () => {
  const w = world();
  await w.file("e1", "ca", CASH);
  const id = w.asks[0].id;
  assert.equal((await w.hr("ask-list")).body.asks[0].signature, undefined);
  const got = await w.hr("ask-take", { id });
  assert.equal(got.body.ask.signature, SIG);
  assert.equal((await w.hr("ask-take", { id }, "other@example.test")).body.code, "taken");
  assert.equal((await w.hr("ask-answer", { id, how: "Returned", note: "x" }, "other@example.test")).status, 409);
  w.advances.push({ id: w.asks[0].record_id, empId: "e1", status: "Requested" });
  assert.equal((await w.hr("ask-answer", { id, how: "Returned", note: "x" })).status, 409, "its record exists, so it can only go on");
  w.advances.pop();
  assert.equal((await w.as("e1")("unask", { id })).status, 409);
  assert.equal((await w.hr("ask-take", { id })).status, 200, "the same person continues at once");
  w.at = new Date(w.at.getTime() + 4 * 60000);
  assert.equal((await w.hr("ask-take", { id }, "other@example.test")).status, 200, "someone else after three minutes");
  assert.equal((await w.hr("ask-filed", { id, no: "CAF2027-0001" })).status, 409);
  assert.equal((await w.hr("ask-filed", { id, no: "CAF2027-0001" }, "other@example.test")).status, 200);
  assert.equal((await w.hr("ask-take", { id })).status, 409);
});

test("the person sees where it is, from the record itself", async () => {
  const w = world();
  await w.file("e1", "ca", CASH);
  const id = w.asks[0].id, see = async () => (await w.as("e1")("asks")).body.asks[0];
  await w.hr("ask-take", { id });
  await w.hr("ask-filed", { id, no: "CAF2027-0001" });
  assert.match((await see()).stateText, /removed/);
  const rec = { id: w.asks[0].record_id, empId: "e1", no: "CAF2027-0001", status: "For approval", approverNote: "private" };
  w.advances.push(rec);
  assert.match((await see()).stateText, /Waiting for final approval/);
  assert.equal((await see()).no, "CAF2027-0001");
  for (const [s, t] of [["Approved", /^Approved/], ["Released", /released/], ["Disapproved", /Not approved/]]) { rec.status = s; assert.match((await see()).stateText, t); }
  assert.ok(!JSON.stringify(await see()).includes("private"), "the approver's note is for HR");
});

test("HR sends back with a reason, and finishes other requests", async () => {
  const w = world();
  await w.file("e1", "leave", LEAVE);
  await w.file("e1", "other", { what: "Certificate of Employment", details: "For a loan" }, { signature: "", agree: false });
  const [leave, other] = w.asks.map((a) => a.id);
  assert.equal((await w.hr("ask-answer", { id: leave, how: "Returned", note: " " })).status, 400);
  assert.equal((await w.hr("ask-answer", { id: leave, how: "Done", note: "" })).status, 400);
  await w.hr("ask-take", { id: leave });
  assert.equal((await w.hr("ask-answer", { id: leave, how: "Returned", note: "Wrong dates" })).status, 200, "accepting failed before a record was made");
  assert.equal((await w.hr("ask-take", { id: other })).status, 400);
  assert.equal((await w.hr("ask-answer", { id: other, how: "Done", note: "Ready at the office" })).status, 200);
  assert.deepEqual((await w.as("e1")("asks")).body.asks.map((a) => a.note), ["Wrong dates", "Ready at the office"]);
  assert.equal((await w.file("e1", "leave", LEAVE)).status, 200, "it can be filed again after that");
});

test("the record HR gets matches the ones made in the portal", () => {
  const row = (kind, form) => Object.assign(lib.newRow({ id: "e1", name: "Reyes, Ana", project: "Site A" }, { ref: ref(), kind, form, agree: true, signature: SIG }, {}, new Date("2027-02-01T01:00:00Z"), [], []).row);
  const l = screen.leaveOf(row("leave", LEAVE)), a = screen.advanceOf(row("ca", CASH), "Reyes, Ana", () => ({ until: "2027-07-01" }));
  assert.deepEqual([l.status, l.type, l.days, l.filedOn, l.signedLink], ["Filed", "SL", 2, "2027-02-01", ""]);
  assert.deepEqual([a.status, a.amount, a.deductPerPeriod, a.planEvery, a.liquidateBy, a.chargeTo], ["Requested", 5000, 500, "Semi-monthly", "2027-07-01", "Project cost"]);
  const html = read("public/index.html");
  const keys = (from, to, rx) => { const cut = html.slice(html.indexOf(from)); return [...cut.slice(0, cut.indexOf(to)).matchAll(rx)].map((m) => m[1]).sort(); };
  assert.deepEqual(keys("const LEAVE_TYPES=[", "];", /\{k:"(\w+)"/g), Object.keys(lib.LEAVES).sort());
  assert.deepEqual(keys("const CA_PURPOSE=[", "];", /"([^"]+)"/g), [...lib.PURPOSES].sort());
  assert.deepEqual(keys("const CA_EVERY=[", "];", /k:"([^"]+)"/g), [...lib.EVERY].sort());
  assert.match(read("public/claude-shim.js"), /hr-asks\.js/);
});

test("HR is warned of a leave on the same dates and an open cash advance", () => {
  const S = { leaves: { x: { id: "x", empId: "e1", no: "LRF1", from: "2027-02-04", to: "2027-02-04", status: "Approved" } }, advances: { y: { id: "y", empId: "e1", no: "CAF1", amount: 1000, deducted: 400, status: "Released" }, z: { id: "z", empId: "e1", amount: 9, status: "Liquidated" } } };
  assert.match(screen.warnings({ kind: "leave", emp_id: "e1", record_id: "q", payload: { from: "2027-02-03", to: "2027-02-05" } }, S)[0], /LRF1/);
  const w = screen.warnings({ kind: "ca", emp_id: "e1", record_id: "q", payload: {} }, S);
  assert.equal(w.length, 1);
  assert.match(w[0], /CAF1.*600\.00 left/);
  assert.deepEqual(screen.warnings({ kind: "leave", emp_id: "e2", record_id: "q", payload: { from: "2027-02-03", to: "2027-02-05" } }, S), []);
});

test("the QR page keeps no trace of who chose which button", () => {
  const html = read("public/ask.html").replace(/<!--[\s\S]*?-->/g, "");
  assert.doesNotMatch(html, /<script|onclick|<img|<form|https?:/i);
  assert.match(html, /href="\/desk" rel="noreferrer"/);
  assert.match(html, /href="\/staff#requests"/);
  assert.match(read("applicant-site/netlify.toml"), /from = "\/ask"\s+to = "\/ask\.html"/);
  const sql = read("supabase/migrations/20261230000050_hr_staff_requests.sql");
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on table public\.hr_staff_requests from public, anon, authenticated/);
});

test("a leave number is locked in a place the server allows", () => {
  const { parsePath } = require("../netlify/lib/collections");
  const lock = /S\.db\.doc\("([a-z]+)\/" \+ LV\)/.exec(read("public/hr-leave-numbers.js"));
  assert.equal(parsePath(lock[1] + "/LV").collection, "series");
});
