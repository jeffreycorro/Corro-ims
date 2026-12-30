"use strict";

/* Paperless hiring links: application form, exam, interview, onboarding.
   All names and numbers here are made up. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeHandler } = require("../netlify/functions/hire");
const page = require("../public/hr-hire.js");

const SECRET = "test-secret-for-hiring-links";
const HR = { email: "hr@example.test", role: "admin", sub: "u1" };
const SIG = "data:image/png;base64," + "A".repeat(800);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]).toString("base64");

function world() {
  const w = { rows: [], files: {}, at: new Date("2026-12-30T01:00:00Z"), who: HR };
  const docs = {
    applicants: { a1: { id: "a1", name: "Reyes, Ana", position: "Mason", roleId: "r1" } },
    employees: { e1: { id: "e1", name: "Cruz, Ben", empNo: "9001", position: "Driver", mobile: "09170000000", docs: {} } },
    exams: {
      x1: { id: "x1", kind: "exam", title: "Aptitude", timeMin: 10, passing: 2, items: [{ q: "1+1", opts: ["1", "2"], a: 1, c: "Math" }, { q: "2+2", opts: ["4", "5"], a: 0, c: "Math" }], written: [{ q: "Why?", model: "SECRET-MODEL", pts: 5 }] },
      x2: { id: "x2", kind: "exam", title: "Paper only" },
      x3: { id: "x3", kind: "exam", title: "Choices only", timeMin: 10, items: [{ q: "1+1", opts: ["1", "2"], a: 1 }] },
      g1: { id: "g1", kind: "guide", title: "Mason interview", items: [{ q: "Tell me", c: "Work" }] },
    },
    resources: {
      d1: { id: "d1", title: "Safety Orientation Manual", version: "1", file: { path: "hire-library/safety.pdf", mime: "application/pdf", sha256: "abc" } },
      d2: { id: "d2", title: "Employee Handbook" },
    },
  };
  const store = {
    doc: async (c, id) => (docs[c] || {})[id] || null,
    byToken: async (h) => structuredClone(w.rows.find((r) => r.token_hash === h)) || null,
    byId: async (id) => structuredClone(w.rows.find((r) => r.id === id)) || null,
    insert: async (r) => { w.rows.push(structuredClone(r)); return r; },
    patch: async (row, p) => { const r = w.rows.find((x) => x.id === row.id); if (!r || r.rev !== row.rev) return null; Object.assign(r, structuredClone(p), { rev: r.rev + 1 }); return structuredClone(r); },
    list: async () => structuredClone(w.rows),
    putFile: async (p, b) => { w.files[p] = b; },
    dropFile: async (p) => { delete w.files[p]; },
    fileUrl: async (p) => "https://files.example.test/" + p,
    readFile: async (p) => ({ bytes: w.files[p] }),
  };
  const handler = makeHandler({ store, now: () => new Date(w.at), session: () => w.who, secret: SECRET });
  w.post = async (body) => { const r = await handler({ httpMethod: "POST", headers: { host: "hr.example.test" }, body: JSON.stringify(body) }); return { status: r.statusCode, body: JSON.parse(r.body || "{}"), raw: r.body }; };
  w.record = (id) => handler({ httpMethod: "GET", headers: {}, queryStringParameters: { record: id } });
  w.make = async (body) => { const r = await w.post({ action: "create", ...body }); assert.equal(r.status, 200, r.raw); return { id: r.body.link.id, token: r.body.link.url.split("#t=")[1] }; };
  w.wait = (min) => { w.at = new Date(w.at.getTime() + min * 60000); };
  return w;
}

test("the answer key and the model answer never reach the applicant", async () => {
  const w = world();
  const l = await w.make({ kind: "exam", refId: "a1", examId: "x1" });
  const before = await w.post({ action: "view", token: l.token });
  assert.equal(before.body.items, undefined, "no questions before Start");
  const started = await w.post({ action: "start", token: l.token });
  assert.equal(started.status, 200, started.raw);
  const seen = await w.post({ action: "view", token: l.token });
  assert.equal(seen.body.items.length, 2);
  for (const r of [before, started, seen]) { assert.doesNotMatch(r.raw, /SECRET-MODEL/); assert.doesNotMatch(r.raw, /"a":/); }
  assert.doesNotMatch(JSON.stringify(w.rows[0].token_cipher), new RegExp(l.token));
});

test("an exam is marked by the server, and typed answers wait for HR", async () => {
  const w = world();
  const l = await w.make({ kind: "exam", refId: "a1", examId: "x1" });
  await w.post({ action: "start", token: l.token });
  w.wait(4);
  const done = await w.post({ action: "submit", token: l.token, draft: { answers: { 0: 1, 1: 1 }, written: { 0: "Because" } } });
  assert.equal(done.status, 200, done.raw);
  assert.doesNotMatch(done.raw, /score/, "the applicant is not told the score");
  let got = (await w.post({ action: "get", id: l.id })).body;
  assert.equal(got.result.right, 1);
  assert.equal(got.result.score, null);
  assert.equal(got.result.minutes, 4);
  assert.equal(got.result.written[0].model, "SECRET-MODEL");
  assert.equal((await w.post({ action: "mark", id: l.id, marks: [6] })).status, 400, "over the points");
  assert.equal((await w.post({ action: "mark", id: l.id, marks: [4] })).status, 200);
  got = (await w.post({ action: "get", id: l.id })).body;
  assert.equal(got.result.score, 5);
  const a = page.fileExam({ id: "a1", stage: "Applied", exams: [] }, got);
  assert.equal(a.stage, "Written Exam");
  assert.equal(a.exams[0].score, 5);
  assert.equal(page.fileExam(a, got).exams.length, 1, "filing twice does not add it twice");
});

test("time up: late answers do not count, and a shut page is marked on what was saved", async () => {
  const w = world();
  const l = await w.make({ kind: "exam", refId: "a1", examId: "x3" });
  await w.post({ action: "start", token: l.token });
  await w.post({ action: "save", token: l.token, draft: { answers: { 0: 1 } } });
  w.wait(20);
  assert.notEqual((await w.post({ action: "save", token: l.token, draft: { answers: { 0: 0 } } })).status, 200);
  await w.post({ action: "list" });
  const got = (await w.post({ action: "get", id: l.id })).body;
  assert.equal(got.result.score, 1);
  assert.equal(got.result.timedOut, true);
});

test("a finished, stopped or expired link does not open again", async () => {
  const w = world();
  const l = await w.make({ kind: "exam", refId: "a1", examId: "x3" });
  await w.post({ action: "start", token: l.token });
  await w.post({ action: "submit", token: l.token, draft: { answers: {} } });
  assert.deepEqual(Object.keys((await w.post({ action: "view", token: l.token })).body).filter((k) => k !== "ok").sort(), ["doneAt", "kind", "status"]);
  assert.equal((await w.post({ action: "submit", token: l.token, draft: {} })).status, 409);
  const s = await w.make({ kind: "apply" });
  await w.post({ action: "stop", id: s.id });
  assert.equal((await w.post({ action: "view", token: s.token })).status, 410);
  const e = await w.make({ kind: "apply" });
  w.wait(60 * 24 * 15);
  assert.equal((await w.post({ action: "view", token: e.token })).status, 410);
  assert.equal((await w.post({ action: "view", token: "x".repeat(32) })).status, 404);
});

test("only HR makes, lists, reads or marks links", async () => {
  const w = world();
  const l = await w.make({ kind: "apply" });
  for (const who of [null, { email: "site@example.test", role: "engineer" }]) {
    w.who = who;
    for (const action of ["create", "list", "get", "stop", "filed", "mark", "library"]) assert.ok([401, 403].includes((await w.post({ action, id: l.id, kind: "apply" })).status), action);
    assert.ok([401, 403].includes((await w.record(l.id)).statusCode));
  }
  assert.equal((await w.post({ action: "view", token: l.token })).status, 200, "the applicant needs no sign-in");
});

test("the application form asks no age or birth date, and needs consent and a signature", async () => {
  const w = world();
  const l = await w.make({ kind: "apply" });
  const form = { lastName: "Lim", firstName: "Cara", mobile: "0917 111 2222", address: "Cebu", position: "Welder", birthdate: "1990-01-01", age: "36" };
  const send = (x) => w.post({ action: "submit", token: l.token, draft: { form }, signedName: "Cara Lim", signature: SIG, agree: true, privacy: true, ...x });
  assert.equal((await send({ privacy: false })).status, 400);
  assert.equal((await send({ signature: "" })).status, 400);
  assert.equal((await send({ draft: { form: { ...form, position: "" } } })).status, 400);
  assert.equal((await w.post({ action: "upload", token: l.token, key: "resume", name: "cv.jpg", data: JPG })).status, 200);
  assert.equal((await w.post({ action: "upload", token: l.token, key: "resume", name: "x.exe", data: Buffer.from("MZ-not-a-photo").toString("base64") })).status, 400);
  assert.equal((await send({})).status, 200);
  const got = (await w.post({ action: "get", id: l.id })).body;
  assert.equal(got.result.form.birthdate, undefined);
  assert.equal(got.result.form.age, undefined);
  const a = page.fileApplication(page.blankApplicant("a_" + l.id, "2026-12-30"), got);
  assert.equal(a.name, "Lim, Cara");
  assert.match(a.resumeLink, /files\?path=hire%2F/);
  assert.equal(page.fileApplication({ name: "Typed by HR" }, got).name, "Typed by HR");
  assert.equal(page.sameAs(a, [{ id: "old", name: "Cara Lim" }]).id, "old");
  assert.equal(page.sameAs(a, [{ id: "old", name: "Someone Else", mobile: "+639171112222" }]).id, "old");
  assert.equal(page.sameAs(a, [{ id: "old", name: "Someone Else", mobile: "" }]), null);
  const paper = await w.record(l.id);
  assert.equal(paper.statusCode, 200);
  assert.match(paper.body, /Lim/);
});

test("the paper shows typed text as text, not as HTML", async () => {
  const w = world();
  const l = await w.make({ kind: "apply" });
  await w.post({ action: "submit", token: l.token, agree: true, privacy: true, signedName: "Cara <b>Lim", signature: SIG, draft: { form: { lastName: "<script>x</script>", firstName: "C", mobile: "1", address: "a", position: "p" } } });
  assert.doesNotMatch((await w.record(l.id)).body, /<script>x|<b>Lim/);
});

test("an interview is rated and signed by the interviewer", async () => {
  const w = world();
  const l = await w.make({ kind: "interview", refId: "a1", guideId: "g1", interviewer: "R. Santos", type: "Technical" });
  const draft = { answers: [{ a: "Ten years", r: "4" }], overall: "4", verdict: "Recommend", notes: "Good" };
  const send = (d) => w.post({ action: "submit", token: l.token, draft: d, signedName: "R. Santos", signature: SIG, agree: true });
  assert.equal((await send({ ...draft, verdict: "" })).status, 400);
  assert.equal((await send(draft)).status, 200);
  const got = (await w.post({ action: "get", id: l.id })).body;
  const a = page.fileInterview({ id: "a1", stage: "Written Exam" }, got);
  assert.equal(a.stage, "Interview");
  assert.equal(a.interviews[0].signed, true);
  assert.equal(page.fileInterview({ id: "a1", stage: "Final Interview" }, got).stage, "Final Interview", "never moved back");
});

test("onboarding: every document is ticked, and the 201 gets the proof", async () => {
  const w = world();
  assert.equal((await w.post({ action: "create", kind: "onboard", refId: "e1", resources: ["d2"] })).status, 409, "a document with no file cannot be signed");
  const l = await w.make({ kind: "onboard", refId: "e1", resources: ["d1"], uploads: ["govid"], ppe: ["1 hard hat"] });
  const form = { birthdate: "1990-01-01", mobile: "09180000000", address: "Cebu", emergName: "Dina Cruz", emergNo: "0919" };
  const send = (x) => w.post({ action: "submit", token: l.token, draft: { form, acks: { d1: true } }, ppe: true, signedName: "Ben Cruz", signature: SIG, agree: true, privacy: true, ...x });
  assert.equal((await send({ draft: { form, acks: {} } })).status, 400);
  assert.equal((await send({ ppe: false })).status, 400);
  await w.post({ action: "upload", token: l.token, key: "govid", name: "id.jpg", data: JPG });
  assert.equal((await send({})).status, 200);
  const got = (await w.post({ action: "get", id: l.id })).body;
  const diff = page.onboardDiff({ mobile: "09170000000" }, got.result.form);
  assert.equal(diff.find((d) => d.k === "mobile").was, "09170000000", "a changed number is shown to HR, not replaced");
  const rows = page.onboardLinks(got, { govid: true }).map((x) => x.row);
  assert.deepEqual(rows, ["govid", "safety", "ppe", "datasheet"]);
  assert.deepEqual(page.onboardLinks(got, {}).map((x) => x.row), ["safety", "ppe", "datasheet"], "a picture HR did not tick is not filed");
});

test("an exam cannot be saved half made", () => {
  const ok = { items: [{ q: "a", opts: ["1", "2"], a: 0 }], written: [], maxScore: 1, passing: 1 };
  assert.equal(page.examProblem(ok), "");
  assert.match(page.examProblem({ ...ok, items: [{ q: "a", opts: ["1", "2"], a: -1 }] }), /correct answer/);
  assert.match(page.examProblem({ ...ok, passing: 5 }), /passing mark/);
  assert.match(page.examProblem({ ...ok, items: [] }), /at least one/);
});

test("the table is closed to everyone but the function, and the page is wired in", () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const sql = read("supabase/migrations/20261230000003_hr_hire_links.sql");
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /revoke all[\s\S]*anon/i);
  assert.match(read("public/claude-shim.js"), /loadCompanion\("\/hr-hire\.js"/);
  assert.match(read("netlify.toml"), /from = "\/hire"/);
  const html = read("public/index.html");
  for (const f of ["applicantPanel", "employeePanel", "examButton", "resourceButton"]) assert.match(html, new RegExp("hrHire\\." + f));
});
