"use strict";

/* The hiring committee's page. All names and numbers here are made up. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { makeHandler } = require("../netlify/functions/committee");
const hireFn = require("../netlify/functions/hire");
const staffFn = require("../netlify/functions/staff");
const staffLib = require("../netlify/lib/staff");
const review = require("../netlify/lib/hire-review");
const lib = require("../netlify/lib/committee");
const page = require("../public/hr-hire.js");

const SECRET = "test-secret-for-the-committee";
const copy = (v) => structuredClone(v);
const talk = (type) => ({ type, interviewer: "HR", date: "2027-01-02", answers: [], overall: 4, verdict: "Recommend", notes: "Good" });

function world() {
  const w = { at: new Date(Date.now()), rows: [], rev: {}, hr: null, pin: 1, asked: 0, clash: 0 };
  w.docs = {
    applicants: {
      a1: { name: "Reyes, Ana", position: "Mason", roleId: "r1", stage: "Applied", appliedOn: w.at.toISOString().slice(0, 10), mobile: "0917 000 0001" },
      a2: { name: "Cruz, Ben", stage: "Applied", appliedOn: "2020-01-01" },
    },
    roles: { r1: { title: "Mason", dept: "Site", rateMin: 777123, purpose: "Lays block" }, r2: { title: "Clerk", dept: "Admin" } },
    exams: {
      x1: { kind: "exam", title: "Aptitude", form: "A", timeMin: 10, passing: 1, items: [{ q: "1+1", opts: ["1", "2"], a: 1 }], written: [{ q: "Why?", model: "M", pts: 5 }] },
      g1: { kind: "guide", title: "Mason interview", items: [{ q: "Tell me" }] },
    },
    /* an old tick for somebody who is not HR opens nothing */
    meta: { hiringCommittee: { ids: ["e2"] } },
  };
  w.employees = [{ id: "e1", name: "Lim, Cora", empNo: "9001", status: "Regular", position: "HR Assistant" }, { id: "e2", name: "Uy, Dan", empNo: "9002", status: "Regular", position: "Engineer" }, { id: "e3", name: "Go, Eva", empNo: "9003", status: "Regular", position: "HR Officer" }];
  const all = (k) => Object.entries(w.docs[k]).map(([id, d]) => ({ ...copy(d), id }));
  const doc = async (k, id) => (w.docs[k] && w.docs[k][id] ? { id, ...copy(w.docs[k][id]) } : null);
  const byId = async (id) => copy(w.rows.find((r) => r.id === id)) || null;
  w.dropped = []; w.there = new Set();
  const hs = { dropFile: async (p) => { if (w.dropFails) throw new Error("storage is away"); w.dropped.push(p); }, doc, byId, byToken: async (h) => copy(w.rows.find((r) => r.token_hash === h)) || null, insert: async (r) => { w.rows.push(copy(r)); }, patch: async (row, p) => { const r = w.rows.find((x) => x.id === row.id); if (!r || r.rev !== row.rev) return null; Object.assign(r, copy(p), { rev: r.rev + 1 }); return copy(r); }, list: async () => copy(w.rows), forPerson: async (ids) => copy(w.rows.filter((r) => ids.includes(r.ref_id))), fileUrl: async (p) => "https://files.example.test/" + p };
  const store = {
    applicants: async () => all("applicants"),
    applicant: async (id) => (w.docs.applicants[id] ? { a: { ...copy(w.docs.applicants[id]), id }, at: String(w.rev[id] || 0) } : null),
    put: async (got, n) => { if (w.clash > 0) { w.clash -= 1; w.rev[n.id] = (w.rev[n.id] || 0) + 1; w.docs.applicants[n.id].notes = "HR typed this"; return false; } if (String(w.rev[n.id] || 0) !== got.at) return false; w.docs.applicants[n.id] = copy(n); w.rev[n.id] = (w.rev[n.id] || 0) + 1; return true; },
    add: async (n) => { if (w.docs.applicants[n.id]) return false; w.docs.applicants[n.id] = copy(n); return true; },
    upload: async (p) => "https://files.example.test/put/" + p, there: async (p) => w.there.has(p),
    doc, roles: async () => all("roles"), exams: async () => all("exams"), links: async () => copy(w.rows).map((r) => ({ ...r, by: r.payload.by, score: (r.result || {}).score })), linksOf: async (id) => copy(w.rows.filter((r) => r.ref_id === id)), link: byId,
    employees: async () => copy(w.employees), tombstones: async () => ({}), access: async () => ({ pin_hash: "x", pin_version: w.pin }), fileUrl: hs.fileUrl,
    driveFile: async (id) => { if (w.driveAway) throw new Error("a secret of Google"); (w.read = w.read || []).push(id); return "JVBERg=="; },
  };
  const askAi = async (input, now) => { w.asked += 1; return review.clean({ verdict: "Recommend", comment: "Fits." }, input, now); };
  const handler = makeHandler({ store, secret: SECRET, askAi, now: () => new Date(w.at), session: () => w.hr, hire: (who) => hireFn.makeHandler({ store: hs, secret: SECRET, now: () => new Date(w.at), session: () => ({ email: who.name, name: who.name, role: "hr" }) }) });
  w.raw = async (body) => { const r = await handler({ httpMethod: "POST", headers: { host: "hr.example.test" }, body: JSON.stringify(body) }); return { status: r.statusCode, body: JSON.parse(r.body || "{}"), raw: r.body }; };
  w.pass = (emp, pv) => lib.newPass("pass", { emp, pv: pv || 1, name: "Lim, Cora" }, w.at, SECRET);
  w.post = (action, body, pass) => w.raw({ pass: pass || w.pass("e1"), action, ...body });
  w.a = (id) => w.docs.applicants[id];
  return w;
}

test("only HR staff still at work and with the same PIN get in", async () => {
  const w = world();
  assert.equal((await w.raw({ action: "list" })).status, 401);
  assert.equal((await w.post("list")).status, 200);
  assert.equal((await w.post("list", {}, w.pass("e3"))).status, 200, "another HR officer");
  assert.equal((await w.post("list", {}, w.pass("e2"))).status, 401, "not HR, also with an old tick");
  w.pin = 2;
  assert.equal((await w.post("list")).status, 401, "PIN replaced");
  w.pin = 1; w.employees[0].position = "Engineer";
  assert.equal((await w.post("list")).status, 401, "moved out of HR");
  w.employees[0].position = "HR Assistant"; w.employees[0].status = "Resigned"; w.employees[0].separatedOn = "2020-01-01";
  assert.equal((await w.post("list")).status, 401, "left the company");
});

test("the HR portal's door is for HR, and works once it is changed for a pass", async () => {
  const w = world();
  assert.equal((await w.raw({ action: "door" })).status, 401);
  w.hr = { email: "x@example.test", role: "staff", department: "finance" };
  assert.equal((await w.raw({ action: "door" })).status, 403);
  w.hr = { email: "hr@example.test", role: "hr" };
  const door = (await w.raw({ action: "door" })).body.url.split("#d=")[1];
  assert.equal((await w.raw({ action: "list", pass: door })).status, 401, "a door is not a pass");
  const got = await w.raw({ action: "enter", door });
  assert.equal(got.status, 200);
  assert.equal((await w.raw({ action: "list", pass: got.body.pass })).status, 200);
  w.at = new Date(w.at.getTime() + 3 * 60000);
  assert.equal((await w.raw({ action: "enter", door })).status, 401, "too late");
  assert.equal((await w.raw({ action: "toString", pass: got.body.pass })).status, 400);
});

test("each applicant is on the tile of the next step", () => {
  const now = new Date("2027-01-02T01:00:00Z"), on = "2026-12-30", link = (x) => ({ createdAt: "2027-01-01T00:00:00Z", status: "Open", url: "u", kind: "apply", by: "", id: "h", ...x });
  const at = (a, l) => lib.placeOf({ appliedOn: on, ...a }, l || [], now).tile;
  assert.equal(at({}), "papers");
  assert.equal(at({ noPapers: "HR" }), "send");
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../netlify/functions/committee.js"), "utf8");
  for (const f of ["docs", "noPapers", "resumeLink", "position", "background", "noBackground"]) assert.ok(src.match(/LIST_FIELDS = \[(.*)\]/)[1].includes(`"${f}"`), f + " decides the step, so the list must read it");
  assert.deepEqual(Object.keys(lib.PAPERS).slice(0, 4), ["govid", "license", "prc", "resume"]);
  assert.equal(at({}, [link()]), "answer");
  assert.equal(at({}, [link({ status: "Done", url: "", kind: "exam", toMark: true })]), "answer");
  assert.equal(at({}, [link({ status: "Done", url: "" })]), "interview");
  assert.equal(at({ interviews: [talk("Initial Interview")] }), "rec");
  const ready = { interviews: [talk("Initial Interview")], hrVerdict: "Recommend", stage: "Final Interview" };
  assert.equal(at(ready), "bg");
  assert.equal(at({ ...ready, background: [{ company: "", result: "" }] }), "bg", "an empty row is not a call");
  assert.equal(at({ ...ready, background: [{ company: "ABC", result: "Good" }] }), "final");
  assert.equal(at({ ...ready, noBackground: "First job" }), "final");
  assert.equal(at({ ...ready, interviews: [talk("Final")] }), "decide");
  assert.equal(at({ interviews: [talk("Final")] }), "decide");
  assert.equal(at({ initialInterview: { at: "2027-01-01T09:00", status: "No-show" } }), "follow");
  assert.equal(at({ stage: "Offer" }), "offer");
  const go = { stage: "Hired", hiredEmpId: "e9", hiredOn: "2027-01-01", decision: { how: "hire" } };
  const board = (l) => lib.placeOf(go, l, now).k, paper = (x) => link({ kind: "onboard", refId: "e9", ...x });
  assert.equal(lib.placeOf({ stage: "Offer" }, [], now).k, "make");
  assert.equal(board([]), "start");
  assert.equal(board([paper()]), "sign");
  assert.equal(board([paper({ status: "Done", url: "" })]), "check");
  assert.equal(board([paper({ status: "Done", url: "", filedAt: "x" })]), "none", "onboarded: closed");
  assert.equal(at({ ...go, decision: null }), "closed", "hired before there was a go signal");
  assert.equal(at({ ...go, hiredOn: "2026-10-01" }), "closed", "two months after the 201");
  assert.equal(at({ stage: "On Hold" }), "hold");
  assert.equal(at({ stage: "Archived" }), "closed");
  assert.equal(at({ appliedOn: "2026-08-01" }), "old");
  assert.equal(at({ appliedOn: "2026-08-01" }, [link()]), "answer", "a new link brings an old one back");
});

test("a finished form is filed without the HR portal, and the exam waits for its marks", async () => {
  const w = world();
  assert.equal((await w.post("send", { id: "a1", apply: true })).body.code, "papers_first");
  assert.equal((await w.post("nopapers", { id: "a1" })).status, 200);
  assert.match(w.a("a1").noPapers, /, 20/);
  assert.equal((await w.post("one", { id: "a1" })).body.tile, "send");
  const sent = await w.post("send", { id: "a1", apply: true, examId: "x1", guideId: "g1" });
  assert.deepEqual(sent.body.links.map((l) => l.kind), ["apply", "exam"], "never the interview questions");
  const done = (kind, result) => { const r = w.rows.find((x) => x.kind === kind); Object.assign(r, { status: "Done", done_at: w.at.toISOString(), result }); return r; };
  done("apply", { on: "2027-01-02", form: { lastName: "Reyes", firstName: "Ana", email: "ana@example.test" }, uploads: { photo: [{ path: "hire/p.jpg" }] } });
  const exam = done("exam", { on: "2027-01-02", right: 1, score: null, max: 6, passing: 1, byCat: {}, answers: [1], written: [{ q: "Why?", a: "Because", pts: 5, mark: null }] });
  const one = (await w.post("one", { id: "a1" })).body;
  assert.equal(one.k, "mark");
  assert.equal(w.a("a1").email, "ana@example.test");
  assert.match(one.sheet.photo, /files\.example\.test/);
  assert.doesNotMatch(JSON.stringify(one), /777123|rateMin/, "the pay range of the role stays in the HR portal");
  assert.equal((await w.post("mark", { id: "a2", link: exam.id, marks: [3] })).status, 404, "another person's exam");
  assert.equal((await w.post("mark", { id: "a1", link: exam.id, marks: [3] })).status, 200);
  const next = (await w.post("one", { id: "a1" })).body;
  assert.equal(next.k, "talk");
  assert.equal(w.a("a1").exams[0].score, 4);
  await w.post("one", { id: "a1" });
  assert.equal(w.a("a1").exams.length, 1, "filed once");
  assert.equal((await w.post("review", { id: "a1" })).status, 200);
  assert.equal(w.a("a1").aiReview.comment, "Fits.");
  assert.equal((await w.post("one", { id: "a1" })).body.fresh, true);
});

test("the steps: recommend, final interview, opinion, decide", async () => {
  const w = world();
  w.a("a1").interviews = [talk("Initial Interview")];
  assert.equal((await w.post("rec", { id: "a1", verdict: "Do not recommend", rating: "2", why: "No", go: true })).status, 400);
  assert.equal((await w.post("rec", { id: "a1", verdict: "Recommend", rating: "4", why: "Good", go: true })).status, 200);
  assert.equal(w.a("a1").stage, "Final Interview");
  assert.equal(w.a("a1").hrBy, "Lim, Cora");
  const room = await w.post("talk", { id: "a1", type: "Final" });
  assert.match(room.body.url, /\/interview#d=/);
  assert.equal(w.rows[0].payload.type, "Final");
  assert.equal((await w.post("say", { id: "a1", say: "Hire" })).status, 200);
  await w.post("say", { id: "a1", say: "Not sure", note: "Ask more" });
  assert.deepEqual(w.a("a1").committee.map((x) => x.say), ["Not sure"], "one opinion each");
  assert.equal((await w.post("decide", { id: "a1", how: "no" })).status, 400, "needs a reason");
  assert.equal((await w.post("decide", { id: "a1", how: "hire" })).status, 200);
  assert.equal(w.a("a1").stage, "Offer");
  assert.equal(w.a("a1").decision.by, "Lim, Cora");
  w.a("a1").stage = "Hired";
  assert.equal((await w.post("decide", { id: "a1", how: "no", why: "x" })).status, 409);
  assert.equal((await w.post("save", { id: "a1", set: { stage: "Applied" } })).status, 409);
});

test("engineers: both licenses are asked for and neither holds them", async () => {
  const w = world();
  Object.assign(w.a("a1"), { position: "Project / Site Engineer", docs: {}, noPapers: "" });
  let r = (await w.post("one", { id: "a1" })).body;
  assert.deepEqual([r.needs, r.also, r.missing], [["govid"], ["license", "prc"], r.missing.filter((k) => k === "govid")]);
  assert.deepEqual(page.missingPapers({ position: "Site Engineer", docs: { govid: { link: "u" } } }), []);
  assert.deepEqual(page.missingPapers({ position: "Site Engineer", docs: { prc: { link: "u" } } }), [], "a PRC card is a valid ID");
  assert.deepEqual(page.missingPapers({ position: "Driver", docs: { govid: { link: "u" } } }), ["license"]);
  assert.deepEqual(page.askedPapers({ position: "Mason" }).also, []);
});

test("background check: nobody to call needs a reason, and passes the step", async () => {
  const w = world();
  Object.assign(w.a("a1"), { interviews: [talk("Initial Interview")], hrVerdict: "Recommend", stage: "Final Interview", appliedOn: new Date().toISOString().slice(0, 10) });
  assert.equal((await w.post("one", { id: "a1" })).body.k, "bg");
  assert.equal((await w.post("nobackground", { id: "a1", why: "x" })).status, 400);
  assert.equal((await w.post("nobackground", { id: "a1", why: lib.NOBODY[0] })).status, 200);
  const r = (await w.post("one", { id: "a1" })).body;
  assert.equal(r.k, "final"); assert.match(r.nobody, /^First job.*Lim, Cora/);
});

test("boxes: only the listed ones, and a role brings its title", async () => {
  const w = world();
  assert.equal((await w.post("save", { id: "a1", set: { hiredEmpId: "e1" } })).status, 400);
  assert.equal((await w.post("save", { id: "a1", set: { stage: "Hired" } })).status, 400);
  assert.equal((await w.post("save", { id: "a1", set: { constructor: "x" } })).status, 400);
  assert.equal((await w.post("save", { id: "a1", set: { roleId: "r2", expected: "20,000" } })).status, 200);
  assert.equal(w.a("a1").position, "Clerk");
  assert.ok(w.a("a1").desk.log.some((c) => c.f === "roleId" && c.by === "Lim, Cora"));
  w.clash = 1;
  assert.equal((await w.post("save", { id: "a1", set: { expected: "21,000" } })).status, 200);
  assert.equal(w.a("a1").notes, "HR typed this", "a save in between is kept");
  assert.equal(w.a("a1").expected, "21,000");
});

test("adding somebody already on file asks first, and a second press adds nothing", async () => {
  const w = world();
  const who = { key: "c_0123456789abcdef", name: "Ana Reyes", roleId: "r1", mobile: "09170000001" };
  const warn = await w.post("add", who);
  assert.equal(warn.status, 409);
  assert.equal(warn.body.twins[0].id, "a1");
  assert.equal((await w.post("add", { ...who, anyway: true })).status, 200);
  await w.post("add", { ...who, anyway: true });
  assert.equal(Object.keys(w.docs.applicants).length, 3);
});

test("closing takes a person off every list, stops their links, deletes nothing, and can be undone", async () => {
  const w = world(), a = () => w.a("a1");
  a().noPapers = "HR";
  await w.post("send", { id: "a1", apply: true });
  const rows = w.rows.length;
  assert.equal((await w.post("close", { id: "a1" })).status, 400, "needs a reason");
  assert.equal((await w.post("close", { id: "a1", reason: "Other" })).status, 400);
  assert.equal((await w.post("close", { id: "a1", reason: "Withdrew or took another job", note: "Works in Mactan" })).status, 200);
  assert.deepEqual([a().stage, a().decision.was, a().decision.why], ["Archived", "Applied", "Withdrew or took another job. Works in Mactan"]);
  assert.equal(w.rows.length, rows);
  assert.ok(w.rows.filter((r) => r.ref_id === "a1").every((r) => r.status === "Stopped"));
  const one = (await w.post("one", { id: "a1" })).body;
  assert.deepEqual([one.tile, one.close, one.reopen], ["closed", null, true]);
  assert.equal((await w.post("close", { id: "a1", reason: "Did not pass" })).status, 409);
  assert.equal((await w.post("reopen", { id: "a1" })).status, 200);
  assert.deepEqual([a().stage, a().decision], ["Applied", null]);
  assert.equal(lib.reopenPatch({ stage: "Rejected", decision: { was: "Offer" } }).next.stage, "Final Interview", "a go has to be given again");
  assert.equal(lib.closePatch({ stage: "Applied" }, { reason: "Did not pass" }, "x", "y").next.stage, "Rejected");
  assert.equal(lib.closePatch({ stage: "Hired", hiredEmpId: "e" }, { reason: "Did not pass" }, "x", "y").status, 409);
});

test("a new interview date keeps the old one and restarts the step", async () => {
  const w = world();
  w.a("a1").initialInterview = { at: "2026-12-30T09:00", status: "No-show" };
  assert.equal((await w.post("meet", { id: "a1", at: "2020-01-01T09:00" })).status, 400);
  assert.equal((await w.post("meet", { id: "a1", at: "2030-01-01T09:00", reason: "Sick" })).status, 200);
  const iv = w.a("a1").initialInterview;
  assert.deepEqual([iv.status, iv.originalAt, iv.reschedules[0].reason], ["Rescheduled", "2026-12-30T09:00", "Sick"]);
  assert.equal((await w.post("one", { id: "a1" })).body.tile, "papers");
});

test("an HR screen left open cannot undo what the committee did", () => {
  const old = { id: "a1", name: "Ana", stage: "Interview", mobile: "1", exams: [], interviews: [] };
  const t1 = new Date("2027-01-02T01:00:00Z"), t2 = new Date("2027-01-02T02:00:00Z");
  let now = lib.stamp(old, { ...old, stage: "Offer", mobile: "2", interviews: [{ linkId: "h1" }], committee: [{ id: "e1", say: "Hire" }] }, "Cora", t1);
  const kept = lib.keep(now, { ...old, mobile: "3", notes: "typed by HR" });
  assert.deepEqual([kept.stage, kept.mobile, kept.notes, kept.interviews.length, kept.committee.length], ["Offer", "3", "typed by HR", 1, 1]);
  const fresh = lib.keep(now, { ...now, stage: "Interview", interviews: [] });
  assert.deepEqual([fresh.stage, fresh.interviews.length], ["Interview", 0], "HR, having seen it, may change it back");
  now = lib.stamp(now, page.fileReview(now, { at: "2027-01-02T02:00:00Z", comment: "New", verdict: "Recommend" }, "2027-01-02"), "AI review", t2);
  assert.equal(lib.keep(now, old).aiReview.comment, "New");
  assert.equal(lib.keep(null, old), old);
  assert.equal(lib.keep({ id: "a1" }, old), old, "nothing changes for the others");
});

test("only HR staff see hiring on the staff page", async () => {
  const people = [{ id: "e1", name: "Lim, Cora", empNo: "9001", status: "Regular", position: "Engineer" }, { id: "e3", name: "Go, Eva", empNo: "9003", status: "Regular", position: "HR Officer" }];
  const none = async () => [];
  const store = { employees: async () => people, tombstones: async () => ({}), resources: none, exams: none, records: none, asks: none, accessAll: none, access: async () => ({ pin_hash: "x", pin_version: 1 }) };
  const handler = staffFn.makeHandler({ store, secret: SECRET, session: () => null });
  const as = async (id, action) => {
    const cookie = staffLib.cookieFor({ emp_id: id, pin_version: 1 }, new Date(), { headers: {} }, SECRET).split(";")[0];
    const r = await handler({ httpMethod: "POST", headers: { cookie }, body: JSON.stringify({ action }) });
    return { status: r.statusCode, body: JSON.parse(r.body) };
  };
  assert.equal((await as("e1", "home")).body.home.committee, false);
  assert.equal((await as("e1", "committee-pass")).status, 403);
  assert.equal((await as("e3", "home")).body.home.committee, true);
  assert.equal(lib.readPass((await as("e3", "committee-pass")).body.pass, "pass", new Date(), SECRET).emp, "e3");
  const page = require("node:fs").readFileSync(require("node:path").join(__dirname, "../public/staff.html"), "utf8");
  assert.equal(page.split("<h2>Hiring committee</h2>").length, 2);
  assert.match(page, /H\.committee \? '<section class="card"><h2>Hiring committee<\/h2>/);
});

test("a go at the end of the final interview reaches HR, and the process shows up to the signed papers", async () => {
  const w = world(), a = { id: "a1", name: "Reyes, Ana", stage: "Final Interview" };
  const got = (go, type) => ({ id: "h1", info: { type: "Final" }, result: { type: type || "Final", interviewer: "Lim, Cora", on: "2027-01-02", answers: [], overall: "5", verdict: "Recommend", notes: "Good", ...(go ? { go } : {}) } });
  assert.equal(page.fileInterview(a, got()).stage, "Final Interview", "not decided yet");
  const n = page.fileInterview(a, got("hire"));
  assert.equal(n.stage, "Offer");
  assert.deepEqual(n.decision, { how: "hire", why: "Good", by: "Lim, Cora", on: "2027-01-02" });
  assert.equal(page.fileInterview({ ...a, stage: "Hired" }, got("no")).stage, "Hired", "a hired person stays hired");
  assert.equal(page.fileInterview(a, got("no")).stage, "Rejected");
  assert.equal(page.nextStep(n, []).k, "go");

  w.docs.applicants.a1 = { ...w.a("a1"), ...n };
  assert.equal((await w.post("one", { id: "a1" })).body.board, "make");
  Object.assign(w.a("a1"), { stage: "Hired", hiredEmpId: "e2", hiredOn: w.at.toISOString().slice(0, 10) });
  const one = (await w.post("one", { id: "a1" })).body;
  assert.equal(one.tile + one.board, "offerstart");
  assert.equal((await w.post("list")).body.rows.find((r) => r.id === "a1").tile, "offer");
});

test("the final interview takes a decision only when it fits the recommendation", () => {
  const hire = require("../netlify/lib/hire");
  const row = (type) => ({ kind: "interview", status: "Open", rev: 1, expires_at: "2030-01-01T00:00:00Z", person_name: "Reyes, Ana", payload: { type, by: "hr", items: [{ q: "Tell me" }] }, progress: {} });
  const sig = "data:image/png;base64," + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(900, 7)]).toString("base64");
  const send = (type, d) => hire.submitPatch(row(type), { signedName: "Cora Lim", signature: sig, agree: true, draft: { type, answers: [{ a: "Ten years", r: "5" }], overall: "5", verdict: "Recommend", ...d } }, {}, new Date("2027-01-02T01:00:00Z"));
  const ok = send("Final", { go: "hire" });
  assert.equal(ok.status, 200, JSON.stringify(ok));
  assert.equal(ok.patch.result.go, "hire");
  assert.equal(send("Initial Interview", { go: "hire" }).patch.result.go, undefined);
  assert.equal(send("Final", { go: "toString" }).patch.result.go, undefined);
  assert.equal(send("Final", { go: "hire", verdict: "Do not recommend" }).status, 400);
  assert.equal(send("Final", { go: "no" }).status, 400, "needs a reason");
});

test("HR's Dashboard shows a go signal first, and the staff page has a way in with the HR email", () => {
  const home = require("../public/hr-home.js"), fs = require("node:fs"), path = require("node:path");
  const S = { applicants: {}, employees: {}, leaves: {}, daily: {} };
  const h = { emps: [], active: [], obProgress() {}, compliance() {}, contractState() {}, payPeriod: (k, d) => ({ from: d, to: d }), payRunGet() {}, payRelease: () => "", leaveName: String };
  const html = (go) => home.html(home.build(S, "2027-01-02", { ...h, go }));
  assert.match(html([{ id: "a1", name: "Reyes, Ana", position: "Mason", go: "Go by Lim, Cora", k: "make", t: "Make the 201" }]), /Go signal: start the onboarding[\s\S]*data-hh="board" data-ref="a1"[\s\S]*Go by Lim, Cora/);
  assert.doesNotMatch(html([]), /Go signal/);
  for (const f of ["staff.html", "committee.html"]) assert.match(fs.readFileSync(path.join(__dirname, "../public", f), "utf8"), /corcondev-hr\.netlify\.app\/go\.html\?to=hiring/);
});

test("a recording can be deleted, and the paper says who did it", async () => {
  const w = world();
  w.rows.push({ id: "h_" + "4".repeat(24), rev: 1, kind: "interview", ref_id: "a1", status: "Done", title: "Final", payload: { room: true }, person_name: "Reyes, Ana", done_at: w.at.toISOString(), created_at: w.at.toISOString(), filed_at: w.at.toISOString(), expires_at: w.at.toISOString(), result: { ...talk("Final"), on: "2027-01-02", audio: [{ path: "hire/x/audio-01.webm" }, { path: "hire/x/audio-02.webm" }], recordingAgreed: w.at.toISOString() } });
  const link = w.rows[0].id;
  assert.equal((await w.post("unrecord", { id: "a2", link })).status, 404, "another applicant's");
  w.dropFails = true;
  assert.equal((await w.post("unrecord", { id: "a1", link })).status, 500);
  assert.equal(w.rows[0].result.audio.length, 2, "still listed when a file could not be deleted");
  w.dropFails = false;
  assert.equal((await w.post("unrecord", { id: "a1", link })).status, 200);
  assert.deepEqual([...new Set(w.dropped)], ["hire/x/audio-01.webm", "hire/x/audio-02.webm"]);
  assert.equal(w.rows[0].result.audio, undefined); assert.equal(w.rows[0].result.audioGone.by, "Lim, Cora"); assert.equal(w.rows[0].result.notes, "Good");
  assert.match((await w.post("paper", { id: "a1", paper: link })).body.html, /Deleted by Lim, Cora/);
  assert.equal((await w.post("unrecord", { id: "a1", link })).status, 404);
});

test("papers are dropped on an applicant, only from that applicant's own folder", async () => {
  const w = world();
  assert.equal((await w.post("upload", { id: "a1", title: "x.exe", size: 5 })).status, 400);
  assert.equal((await w.post("upload", { id: "a1", title: "x.pdf", size: 99e6 })).status, 400);
  assert.equal((await w.post("upload", { id: "zz", title: "x.pdf", size: 5 })).status, 404);
  const up = (await w.post("upload", { id: "a1", title: "NBI.pdf", size: 5 })).body;
  assert.match(up.path, /^hire-a1\/\d{4}-\d{2}\//);
  assert.equal((await w.post("attach", { id: "a1", doc: "nbi", title: "NBI.pdf", path: up.path })).status, 400, "before it arrived");
  w.there.add(up.path); w.there.add("hire-a2/2027-01/x.pdf"); w.there.add("hire-a1/../pay.pdf");
  for (const path of ["hire-a2/2027-01/x.pdf", "hire-a1/../pay.pdf"]) assert.equal((await w.post("attach", { id: "a1", doc: "nbi", path })).status, 400, path);
  assert.equal((await w.post("attach", { id: "a1", doc: "nbi", title: "NBI.pdf", path: up.path })).status, 200);
  const one = (await w.post("one", { id: "a1" })).body;
  assert.ok(one.sheet.docs.some((d) => d.t === "NBI clearance: NBI.pdf" && d.url)); assert.ok(one.papers.nbi);
});

test("each person shows once, and somebody who already has a 201 is not waiting", async () => {
  const w = world(), on = w.docs.applicants.a1.appliedOn, d = (n) => new Date(Date.parse(on) + n * 86400000).toISOString().slice(0, 10);
  w.docs.applicants = {
    p1: { name: "MARIO DELA ROSA", position: "Clerk", stage: "Applied", appliedOn: on, mobile: "0917 111 2222" },
    p2: { name: "Dela Rosa, Mario", position: "Mason", stage: "Final Interview", hrVerdict: "Recommend", appliedOn: on },
    p3: { name: "Mario Dela Rosa", position: "Mason", stage: "Applied", appliedOn: on, mobile: "0999 333 4444" },
    q1: { name: "Josefa Abad Peña", stage: "Final Interview", appliedOn: on }, q2: { name: "Nena Tan Uy", stage: "Final Interview", appliedOn: on, mobile: "0918 555 6666" },
    q4: { name: "NENA TAN UY", stage: "Final Interview", hrVerdict: "Recommend", appliedOn: on },
    q3: { name: "Ramon Sy Go", stage: "Final Interview", appliedOn: on },
  };
  w.employees.push({ id: "e8", name: "Pena, Josefa A.", empNo: "9008", dateHired: d(5) }, { id: "e9", name: "Uy, Nenita T.", empNo: "9009", dateHired: d(9), mobile: "+63 918 555 6666" }, { id: "e10", name: "Go, Ramon S.", empNo: "9010", dateHired: d(-400) });
  const rows = (await w.post("list")).body.rows, by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual(Object.keys(by).sort(), ["p2", "p3", "q1", "q2", "q3"], "a different number is a different person");
  assert.deepEqual(by.p2.also, [{ position: "Clerk", on }]);
  assert.deepEqual([by.q1.tile, by.q1.hired, by.q2.tile, by.q3.tile], ["closed", "Already hired, No. 9008", "closed", "papers"], "hired long before applying means applying again");
  assert.match((await w.post("one", { id: "q2" })).body.next[1], /employee No\. 9009/);
  assert.equal((await w.post("one", { id: "q4" })).body.tile, "closed", "the record without a number follows its twin");
  assert.equal(w.a("q1").stage, "Final Interview", "nothing is changed on file");
  const add = (name, mobile) => w.post("add", { key: "c_abcdefghijkl", name, roleId: "r1", mobile });
  assert.equal((await add("ramon sy go", "")).body.code, "twin");
  const staff = await add("LIM CORA", "");
  assert.match(staff.body.twins[0].stage, /employee No\. 9001/);
});

test("a wrong document moves or comes off, and an old HR screen does not put it back", async () => {
  const w = world(), a = () => w.a("a1"), up = async (doc, title) => { const u = await w.post("upload", { id: "a1", title, size: 9 }); w.there.add(u.body.path); assert.equal((await w.post("attach", { id: "a1", doc, title, path: u.body.path })).status, 200); };
  await up("resume", "scan1.pdf"); await up("resume", "scan2.pdf");
  const old = copy(a()), one = (await w.post("one", { id: "a1" })).body, docs = one.sheet.docs.filter((d) => d.fix);
  assert.equal(docs.length, 2); assert.ok(!JSON.stringify(one.sheet.docs).includes("hire-a1/") || docs.every((d) => !d.path));
  const first = a().docs.resume.links[0].url, ref = lib.fileRef(first);
  assert.equal((await w.post("refile", { id: "a1", ref, doc: "nope" })).status, 400);
  assert.equal((await w.post("refile", { id: "a2", ref, doc: "govid" })).status, 404, "only a file of this applicant");
  w.at = new Date(w.at.getTime() + 5000);
  assert.equal((await w.post("refile", { id: "a1", ref, doc: "govid" })).status, 200);
  assert.equal(a().docs.govid.links[0].url, first); assert.equal(a().docs.resume.links.length, 1); assert.notEqual(a().resumeLink, first); assert.equal(a().docs.resume.link, a().docs.resume.links[0].url);
  old.docs.nbi = { s: "on", links: [] };
  const k = lib.keep(a(), old);
  assert.equal(k.docs.resume.links.length, 1); assert.equal(k.docs.govid.links.length, 1); assert.ok(k.docs.nbi);
  assert.equal((await w.post("refile", { id: "a1", ref, doc: "off" })).status, 200);
  assert.equal(a().docs.govid.links.length, 0); assert.equal(a().docs.govid.link, ""); assert.deepEqual(w.dropped, [], "the file stays in storage");
  assert.deepEqual((await w.post("one", { id: "a1" })).body.missing, ["govid"]);
});

test("dates, opinions still needed and reference calls", async () => {
  const w = world(), next = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10) + "T09:00", row = async (emp) => (await w.post("list", {}, w.pass(emp || "e1"))).body.rows.find((r) => r.id === "a1");
  assert.equal((await w.post("meet", { id: "a1", at: next, final: true })).status, 409);
  Object.assign(w.a("a1"), { stage: "Final Interview", hrVerdict: "Recommend", hrRating: "4", interviews: [talk("Initial Interview")], initialInterview: { at: "2020-01-01T09:00", status: "Done/Passed" }, exams: [{ score: 20, max: 30 }], expected: "18000" });
  assert.equal((await w.post("meet", { id: "a1", at: next, final: true })).status, 200);
  assert.equal(w.a("a1").finalInterview.at, next); assert.equal(w.a("a1").initialInterview.status, "Done/Passed", "the first interview keeps its result"); assert.equal(w.a("a1").stage, "Final Interview");
  let r = await row(); assert.deepEqual([r.meet, r.mine, r.exam, r.rate, r.expected, r.tile], [next, false, "20 / 30", "4", "18000", "bg"]);
  await w.post("say", { id: "a1", say: "Hire" }); r = await row(); assert.deepEqual([r.mine, r.said], [true, [["Hire", 1]]]);
  assert.equal((await w.post("one", { id: "a1" })).body.mySay, "Hire");
  assert.equal((await w.post("background", { id: "a1", company: "ABC" })).status, 400);
  assert.equal((await w.post("background", { id: "a1", company: "ABC", result: "Good worker" })).status, 200); assert.equal(w.a("a1").background[0].company, "ABC");
  assert.ok(!(await w.post("list")).raw.includes("777123") && !(await w.post("one", { id: "a1" })).raw.includes("777123"), "no rate range");
});

test("a resume in Google Drive is read for the preview only when it is on this applicant", async () => {
  const w = world(), id = "1AbCdEfGhIjKlMnOpQrStUvWx", url = "https://drive.google.com/file/d/" + id + "/view";
  w.a("a1").resumeLink = url; w.a("a2").resumeLink = "https://drive.google.com/file/d/2AbCdEfGhIjKlMnOpQrStUvWx/view";
  const of = async (a) => (await w.post("one", { id: a })).body.sheet.docs.find((d) => d.drive), mine = await of("a1"), other = await of("a2");
  assert.ok(mine && mine.url === url && other);
  const got = await w.post("drive", { id: "a1", ref: mine.drive });
  assert.deepEqual([got.status, got.body.data, w.read], [200, "JVBERg==", [id]]);
  assert.equal((await w.post("drive", { id: "a1", ref: other.drive })).status, 404);
  assert.equal((await w.post("drive", { id: "a1", ref: id })).status, 404);
  w.driveAway = true;
  const no = await w.post("drive", { id: "a1", ref: mine.drive }); assert.equal(no.status, 502); assert.ok(!no.raw.includes("secret"));
  assert.equal((await w.raw({ action: "drive", id: "a1", ref: mine.drive })).status, 401, "nobody reads it without signing in");
});
