"use strict";

/* Heads and engineers: salary increase recommendations and evaluations.
   All names and numbers here are made up. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeHandler } = require("../netlify/functions/staff");
const lib = require("../netlify/lib/heads");
const staffLib = require("../netlify/lib/staff");
const raise = require("../public/hr-raise.js");
const approver = require("../public/hr-approver.js");

const { createHandler } = require("../netlify/lib/hr-approve-action");
require("../public/hr-payroll-sheet.js");

const SECRET = "test-secret-for-heads";
const SIG = "data:image/png;base64," + "A".repeat(800);
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
let n = 0;
const ref = () => (++n).toString(16).padStart(24, "0");
const RAISE = { who: "e2", reason: "Works well and trains the new clerks.", add: "50", per: "day" };
const ASK = { supervisor: "e1", ids: ["e2"], from: "2026-01-01", to: "2026-12-31", due: "2027-02-08", note: "" };
const ANSWERS = () => ({ rate: Object.fromEntries(Array.from({ length: lib.RATED }, (x, i) => [i, i === 3 ? 0 : 4])), comments: { 0: "Yes.", 2: "Careful.", 4: "Speed." }, overall: "Very Good", recommend: "For merit increase" });

function world() {
  const w = { rows: [], heads: { e1: true }, forms: [], at: new Date("2027-02-01T01:00:00Z"), hrAs: null };
  const copy = (v) => structuredClone(v);
  const store = {
    employees: async () => [{ id: "e1", name: "Reyes, Ana", empNo: "9001", status: "Regular", position: "Site Engineer" }, { id: "e2", name: "Cruz, Ben", empNo: "9002", status: "Regular", position: "Clerk", dailyRate: 500 }, { id: "e3", name: "Lim, Cora", empNo: "9003", status: "Regular", position: "Clerk" }],
    tombstones: async () => ({}), resources: async () => [], exams: async () => [], records: async () => [], leaves: async () => [], advances: async () => [],
    access: async (id) => ({ emp_id: id, pin_hash: "x", pin_version: 1, rev: 1, can_head: !!w.heads[id] }),
    putAccess: async (id, p) => { if ("can_head" in p) w.heads[id] = p.can_head; return {}; },
    asks: async (id) => copy(w.rows.filter((r) => !id || r.emp_id === id).map(({ signature, ...r }) => r)),
    ask: async (id) => copy(w.rows.find((r) => r.id === id)) || null,
    addAsk: async (row) => { if (w.rows.some((r) => r.id === row.id)) throw Object.assign(new Error("duplicate key"), { statusCode: 409 }); w.rows.push(Object.assign({ note: "", record_no: "", taken_by: "", taken_at: null }, copy(row))); return row; },
    patchAsk: async (row, p) => { const r = w.rows.find((x) => x.id === row.id); if (!r || r.rev !== row.rev) return null; Object.assign(r, copy(p), { rev: r.rev + 1 }); return copy(r); },
    raiseForms: async (ids) => w.forms.filter((f) => ids.includes(f.id)),
  };
  const handler = makeHandler({ store, now: () => new Date(w.at), session: () => w.hrAs, secret: SECRET });
  const send = async (body, cookie) => { const r = await handler({ httpMethod: "POST", headers: { cookie: cookie || "" }, body: JSON.stringify(body) }); return { status: r.statusCode, body: JSON.parse(r.body) }; };
  w.as = (id) => (action, body) => send({ action, ...body }, staffLib.cookieFor({ emp_id: id, pin_version: 1 }, w.at, { headers: {} }, SECRET).split(";")[0]);
  w.hr = async (action, body, email) => { w.hrAs = { email: email || "hr@example.test", role: "hr" }; const r = await send({ action, ...body }); w.hrAs = null; return r; };
  return w;
}

test("only a ticked head or HR recommends, and never sees a rate", async () => {
  const w = world();
  assert.equal((await w.as("e3")("raise", { ref: ref(), form: RAISE })).status, 403);
  assert.deepEqual((await w.as("e3")("heads")).body.people, []);
  assert.equal((await w.as("e1")("raise", { ref: ref(), form: { ...RAISE, who: "e1" } })).status, 400, "not themselves");
  assert.equal((await w.as("e1")("raise", { ref: ref(), form: { ...RAISE, reason: "ok" } })).status, 400);
  assert.equal((await w.as("e1")("raise", { ref: ref(), form: RAISE })).status, 200);
  assert.equal((await w.as("e1")("raise", { ref: ref(), form: RAISE })).body.code, "waiting");
  const page = await w.as("e1")("heads");
  assert.equal(page.body.people.length, 2);
  assert.doesNotMatch(JSON.stringify(page.body), /dailyRate|500|"rate"/);
  for (const a of ["head", "head-list", "head-get", "head-back", "raise-filed", "eval-ask", "eval-drop", "eval-take", "eval-filed"]) assert.equal((await w.as("e1")(a, { id: "e3", on: true })).status, 401, a);
  await w.hr("head", { id: "e3", on: true });
  assert.equal((await w.as("e3")("raise", { ref: ref(), form: RAISE })).status, 200);
});

test("the head follows the recommendation without the amount", async () => {
  const w = world();
  await w.as("e1")("raise", { ref: ref(), form: RAISE });
  const id = w.rows[0].id, state = async () => (await w.as("e1")("heads")).body.raises[0].state;
  assert.deepEqual((await w.hr("ask-list")).body.asks, [], "not among the leave requests");
  assert.deepEqual((await w.as("e1")("asks")).body.asks, []);
  assert.equal((await w.hr("ask-answer", { id, how: "Done" })).status, 404);
  assert.equal((await w.hr("raise-filed", { id, recId: "d_r1", no: "SIR2027-01" })).status, 200);
  assert.equal((await w.hr("raise-filed", { id, recId: "d_r1", no: "SIR2027-01" })).status, 200, "told twice is fine");
  assert.equal((await w.as("e1")("unask", { id })).status, 409);
  w.forms = [{ id: "d_r1", status: "Issued", approver: "For approval" }];
  assert.equal(await state(), "wait");
  w.forms[0].approver = "Approved";
  assert.equal(await state(), "ok");
  w.forms[0].approver = "Rejected";
  assert.equal(await state(), "no");
});

test("an evaluation goes to the supervisor, back, and on file once", async () => {
  const w = world();
  assert.equal((await w.hr("eval-ask", { ...ASK, ids: ["e1"] })).status, 400, "nobody evaluates themselves");
  assert.equal((await w.hr("eval-ask", { ...ASK, due: "2027-01-01" })).status, 400);
  assert.deepEqual([(await w.hr("eval-ask", ASK)).body.made, (await w.hr("eval-ask", ASK)).body.made], [1, 0], "asked once");
  const id = w.rows[0].id;
  assert.equal((await w.as("e2")("eval", { id })).status, 404, "the person rated cannot open it");
  assert.equal((await w.as("e1")("home")).body.home.evals, 1);
  assert.equal((await w.as("e1")("unask", { id })).status, 404);
  await w.as("e1")("eval-save", { id, answers: { rate: { 0: 5, 1: 9 }, overall: "Fun" } });
  assert.deepEqual((await w.as("e1")("eval", { id })).body.draft.rate, { 0: 5 });
  const send = (more) => w.as("e1")("eval-send", { id, answers: ANSWERS(), signature: SIG, agree: true, ...more });
  assert.equal((await send({ answers: { ...ANSWERS(), rate: { 0: 4 } } })).status, 400);
  assert.equal((await send({ answers: { ...ANSWERS(), comments: {} } })).status, 400);
  assert.equal((await send({ signature: "" })).body.code, "no_signature");
  assert.equal((await send({ agree: false })).status, 400);
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 200, "a retry after a lost reply");
  assert.deepEqual(w.rows[0].payload.score, { rated: 12, good: 12, average: 4, passed: true }, "N/A is not counted");
  assert.equal((await w.hr("head-back", { id, note: "" })).status, 400);
  assert.equal((await w.hr("head-back", { id, note: "Explain number 5." })).status, 200);
  assert.equal((await w.as("e1")("heads")).body.evals[0].note, "Explain number 5.");
  await send();
  assert.equal((await w.hr("eval-take", { id })).status, 200);
  assert.equal((await w.hr("eval-take", { id }, "other@example.test")).body.code, "taken");
  assert.equal((await w.hr("eval-filed", { id, no: "PE2027-0001" })).status, 200);
  assert.equal((await send()).status, 409, "a filed one does not change");
  assert.equal(w.rows[0].record_id, "d_" + id.replace("_", ""), "one register entry for each request");
});

test("80% must be Satisfactory or better", () => {
  const s = (list) => lib.scoreOf({ rate: { ...list } }).passed;
  assert.deepEqual([s([3, 3, 3, 3, 2]), s([3, 3, 3, 2, 2]), s([])], [true, false, false]);
});

const DOC = { id: "d_r1", no: "SIR2027-01", seriesKey: "SIR", status: "Issued", approverStatus: "Approved", approvedBy: "The Owner", approvedOn: "2027-02-02", raise: { from: "2027-02-16", lines: [{ empId: "e2", name: "Ben Cruz", no: "9002", rateType: "Daily", old: 500, oldAllowance: 0, rate: 550, allowance: 0, remark: "Good" }] } };

test("an approved rate is added once, and starts on its date", () => {
  const e = { id: "e2", dailyRate: 500, rateType: "Daily", dateHired: "2025-01-01" };
  for (const d of [{ approverStatus: "For approval" }, { approverStatus: "Rejected" }, { status: "Void" }]) assert.equal(raise.applyRaise(e, { ...DOC, ...d }, "2027-02-02"), null);
  const next = raise.applyRaise(e, DOC, "2027-02-02");
  assert.deepEqual(next.rates.map((r) => [r.rate, r.from]), [[500, "2025-01-01"], [550, "2027-02-16"]]);
  assert.equal(next.dailyRate, 500, "not before its date");
  assert.equal(e.rates, undefined, "the record given is not touched");
  assert.equal(raise.applyRaise(next, DOC, "2027-02-02"), null, "never twice");
  assert.equal(raise.startRaise(next, "2027-02-15"), null);
  assert.equal(raise.startRaise(next, "2027-02-16").dailyRate, 550);
  assert.equal(raise.startRaise({ dailyRate: 1, rates: [{ rate: 2, from: "2026-01-01" }] }, "2027-01-01"), null, "older entries are left alone");
  assert.equal(globalThis.hrPaySheet.rateOn(next, "2027-02-16").amount, 550);
});

test("a list with a mistake is not sent", () => {
  const l = DOC.raise.lines[0], d = (more) => raise.problem({ from: "2027-02-16", lines: [{ ...l, ...more }] });
  assert.equal(d({}), "");
  for (const more of [{ rate: "" }, { rate: 500 }, { rate: NaN }, { remark: " " }, { allowance: NaN }]) assert.ok(d(more), JSON.stringify(more));
  assert.ok(raise.problem({ from: "", lines: [l] }));
  assert.ok(raise.problem({ from: "2027-02-16", lines: [] }));
  assert.equal(raise.monthly(l), 1300);
  assert.deepEqual([raise.months("2025-01-31", "2027-02-01"), raise.served(24), raise.served(13)], [24, "2 years", "1 year 1 month"]);
});

test("it waits in the Approver tab and is a form of the portal", () => {
  const rec = { ...DOC, approverStatus: "For approval" };
  assert.equal(approver.queueItems({ docreg: { d_r1: rec }, employees: {} }).length, 1);
  const html = read("public/index.html").replace(/&amp;/g, "&");
  const said = lib.FORM.core.flat().concat(lib.FORM.traits, lib.FORM.overall, lib.FORM.comments, lib.FORM.recommend);
  for (const t of said) assert.ok(html.includes('"' + t + '"'), "the printed form says it the same way: " + t);
  assert.match(html, /key:"SIR"/);
  assert.match(html, /k:"raise"/);
  assert.match(read("public/claude-shim.js"), /hr-asks\.js[\s\S]*hr-raise\.js[\s\S]*hr-evals\.js/);
});

test("approved from the chat, the rates are saved with it, and a dry run saves nothing", async () => {
  const docs = { docreg: { d_r1: { ...DOC, approverStatus: "For approval", approvedBy: "", approvedOn: "", title: "Salary increase" } }, employees: { e2: { id: "e2", name: "Cruz, Ben", dailyRate: 500, rateType: "Daily" } }, meta: { settings: { hrSigs: { president: { data: SIG }, admin: { data: SIG } }, president: "The Owner", adminHead: "The Admin Head" } } };
  const handler = createHandler({
    rest: async (r) => (/hr_bot_secrets/.test(r.path) ? [{ id: "hr-bot-connector", secret_sha256: require("node:crypto").createHash("sha256").update(SECRET).digest("hex") }] : []),
    getDoc: async (c, id) => (docs[c] && docs[c][id] ? { id, data: docs[c][id] } : null),
    setDoc: async (c, id, data) => { docs[c][id] = data; return { id, data }; },
    deleteDoc: async () => {}, listCollection: async (c) => Object.entries(docs[c] || {}).map(([id, data]) => ({ id, data })),
    drive: false, today: "2027-02-20", now: "2027-02-20 09:00",
  });
  const post = async (body) => { const r = await handler({ httpMethod: "POST", headers: { authorization: "Bearer " + SECRET }, body: JSON.stringify(body) }); return { status: r.statusCode, body: JSON.parse(r.body) }; };
  const item = (await post({ kind: "list" })).body.items.find((i) => i.id === "d_r1");
  assert.equal(item.botCanApprove, true);
  assert.match(item.lines[0], /Ben Cruz.*500\.00.*550\.00/);
  await post({ kind: "doc", id: "SIR2027-01", dryRun: true });
  assert.equal(docs.employees.e2.dailyRate, 500);
  const r = await post({ kind: "doc", id: "SIR2027-01" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(docs.employees.e2.dailyRate, 550);
  assert.equal(docs.employees.e2.rates.at(-1).ref, "d_r1");
  assert.equal(docs.docreg.d_r1.raise.appliedOn, "2027-02-20");
});
