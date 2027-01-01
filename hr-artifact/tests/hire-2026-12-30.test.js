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
    forPerson: async (ids) => structuredClone(w.rows.filter((r) => ids.includes(r.ref_id))),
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
  const started = await w.post({ action: "start", token: l.token, privacy: true });
  assert.equal(started.status, 200, started.raw);
  const seen = await w.post({ action: "view", token: l.token });
  assert.equal(seen.body.items.length, 2);
  for (const r of [before, started, seen]) { assert.doesNotMatch(r.raw, /SECRET-MODEL/); assert.doesNotMatch(r.raw, /"a":/); }
  assert.doesNotMatch(JSON.stringify(w.rows[0].token_cipher), new RegExp(l.token));
});

test("an exam is marked by the server, and typed answers wait for HR", async () => {
  const w = world();
  const l = await w.make({ kind: "exam", refId: "a1", examId: "x1" });
  await w.post({ action: "start", token: l.token, privacy: true });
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
  await w.post({ action: "start", token: l.token, privacy: true });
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
  await w.post({ action: "start", token: l.token, privacy: true });
  await w.post({ action: "submit", token: l.token, draft: { answers: {} } });
  assert.deepEqual(Object.keys((await w.post({ action: "view", token: l.token })).body).filter((k) => k !== "ok").sort(), ["doneAt", "kind", "status", "steps"]);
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
    for (const action of ["create", "list", "get", "stop", "filed", "mark", "library", "room", "room-door", "room-save", "room-submit"]) assert.ok([401, 403].includes((await w.post({ action, id: l.id, kind: "apply" })).status), action);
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

test("an exam does not start before the privacy notice is accepted, and the record keeps it", async () => {
  const w = world();
  const l = await w.make({ kind: "exam", refId: "a1", examId: "x3" });
  assert.match((await w.post({ action: "view", token: l.token })).body.notice.text, /10173/);
  assert.equal((await w.post({ action: "start", token: l.token })).body.code, "no_consent");
  assert.equal((await w.post({ action: "start", token: l.token, privacy: true })).status, 200);
  await w.post({ action: "submit", token: l.token, draft: { answers: { 0: 1 } } });
  assert.match((await w.post({ action: "get", id: l.id })).body.result.privacy.text, /10173/);
});

test("an applicant sees their own next steps, and no score, remark or other person", async () => {
  const w = world();
  const first = await w.make({ kind: "exam", refId: "a1", examId: "x3" });
  await w.post({ action: "start", token: first.token, privacy: true });
  await w.post({ action: "submit", token: first.token, draft: { answers: { 0: 1 } } });
  const next = await w.make({ kind: "exam", refId: "a1", examId: "x1" });
  const talk = await w.make({ kind: "interview", refId: "a1", guideId: "g1" });
  const other = await w.make({ kind: "onboard", refId: "e1", resources: [] });
  const seen = await w.post({ action: "view", token: first.token });
  const steps = seen.body.steps;
  assert.deepEqual(steps.map((s) => [s.kind, s.status]), [["exam", "Done"], ["exam", "Open"], ["interview", "Later"]]);
  assert.ok(steps[1].url.endsWith(next.token), "the next step opens from the finished one");
  assert.equal(steps[2].url, "", "the interviewer's page is never offered");
  for (const t of [talk.token, other.token, "score"]) assert.ok(!seen.raw.includes(t), t);
  await w.post({ action: "stop", id: next.id });
  assert.ok(!(await w.post({ action: "view", token: first.token })).raw.includes(next.token), "a stopped step is gone");
});

test("the interview view: HR signed in sees the scores, and the result is filed with who signed in", async () => {
  const w = world();
  const x = await w.make({ kind: "exam", refId: "a1", examId: "x3" });
  await w.post({ action: "start", token: x.token, privacy: true });
  await w.post({ action: "submit", token: x.token, draft: { answers: { 0: 1 } } });
  const l = await w.make({ kind: "interview", refId: "a1", guideId: "g1" });
  const room = await w.post({ action: "room", id: l.id });
  assert.deepEqual([room.body.sheet.exams[0].score, room.body.sheet.exams[0].max], [1, 1]);
  assert.equal((await w.post({ action: "view", token: l.token })).body.sheet, undefined, "a link without sign-in shows no scores");
  assert.equal((await w.post({ action: "room", id: x.id })).status, 404, "only an interview opens this way");
  const draft = { type: "Final", answers: [{ a: "Ten years", r: "4" }], overall: "4", verdict: "Recommend" };
  assert.equal((await w.post({ action: "room-save", id: l.id, draft })).status, 200);
  assert.equal((await w.post({ action: "room", id: l.id })).body.draft.overall, "4", "saved as they go");
  assert.equal((await w.post({ action: "room-submit", id: l.id, draft, signedName: "R. Santos", signature: SIG, agree: true })).status, 200);
  const got = (await w.post({ action: "get", id: l.id })).body;
  assert.equal(got.result.signedInAs, HR.email);
  assert.equal(page.fileInterview({ id: "a1" }, got).interviews[0].type, "Final");
  assert.match((await w.record(l.id)).body, /hr@example\.test/);
  assert.equal((await w.post({ action: "room-submit", id: l.id, draft, signedName: "X Y Z", signature: SIG, agree: true })).status, 409, "finished stays finished");
});

test("live links all open on the second HR site, the interviews too", async () => {
  const was = process.env.URL;
  process.env.URL = "https://corcondev-hr.netlify.app";
  try {
    const w = world();
    for (const b of [{ kind: "apply" }, { kind: "interview", refId: "a1", guideId: "g1" }, { kind: "interview", by: "applicant", refId: "a1", guideId: "g1" }]) {
      const r = await w.post({ action: "create", ...b });
      assert.match(r.body.link.url, /^https:\/\/corcondev-applicants\.netlify\.app\/hire#t=/);
      if (b.guideId && !b.by) assert.match((await w.post({ action: "room-door", id: r.body.link.id })).body.url, /^https:\/\/corcondev-applicants\.netlify\.app\/interview#d=/);
    }
  } finally { if (was == null) delete process.env.URL; else process.env.URL = was; }
});

const ask = { kind: "interview", by: "applicant", refId: "a1", guideId: "g1" };
const typed = (w, l, x) => w.post({ action: "submit", token: l.token, draft: { answers: [{ a: "Ten years in Lahug" }] }, signedName: "Ana Reyes", signature: SIG, agree: true, privacy: true, ...x });

test("the applicant reads the questions and types the answers, and sees no rating or interviewer", async () => {
  const w = world();
  const l = await w.make({ ...ask, interviewer: "R. Santos", type: "Final" });
  const seen = await w.post({ action: "view", token: l.token });
  assert.deepEqual(seen.body.items, [{ q: "Tell me" }]);
  assert.equal(seen.body.written, true);
  assert.match(seen.body.notice.text, /10173/);
  assert.doesNotMatch(seen.raw, /verdict|Recommend|Santos|types|sheet/);
  assert.deepEqual(seen.body.steps.map((s) => [s.title, s.status]), [["Exam", "Later"], ["Interview questions", "Open"], ["Interview", "Later"]]);
  assert.equal((await w.post({ action: "save", token: l.token, draft: { answers: [{ a: "Ten", r: "5" }], overall: "5", verdict: "Recommend" } })).status, 200);
  assert.deepEqual((await w.post({ action: "view", token: l.token })).body.draft, { answers: [{ q: "Tell me", a: "Ten" }] }, "a rating sent from this page is not kept");
  assert.equal((await typed(w, l, { privacy: false })).status, 400);
  assert.equal((await typed(w, l, { signature: "" })).status, 400);
  assert.equal((await typed(w, l, { draft: { answers: [{ a: " " }] } })).status, 400);
  assert.equal((await typed(w, l)).status, 200);
  assert.equal((await typed(w, l)).status, 409, "sent once");
  const got = (await w.post({ action: "get", id: l.id })).body;
  const a = page.fileWritten({ id: "a1", stage: "Applied", interviews: [] }, got);
  assert.equal(a.written[0].answers[0].a, "Ten years in Lahug");
  assert.equal(a.interviews.length, 0, "typed answers are not counted as an interview");
  assert.equal(page.fileWritten(a, got).written.length, 1, "filing twice does not add it twice");
  assert.match((await w.record(l.id)).body, /answered by the applicant[\s\S]*Ten years in Lahug/);
});

test("what the applicant typed shows beside the interviewer's question", async () => {
  const w = world();
  const l = await w.make(ask);
  const mine = { kind: "interview", refId: "a1", guideId: "g1" };
  const before = await w.make(mine);
  await typed(w, l);
  const room = (await w.post({ action: "room", id: before.id })).body;
  assert.equal(room.typed.beside[0], "Ten years in Lahug", "also for an interview made before they answered");
  const head = await w.post({ action: "view", token: before.token });
  assert.equal(head.body.typed.beside[0], "Ten years in Lahug");
  assert.equal(head.body.sheet, undefined);
  for (const action of ["room", "room-door", "room-save"]) assert.equal((await w.post({ action, id: l.id })).status, 404, "the applicant's page has no interviewer's view");
});

test("the interview view on the second site opens one interview, for a limited time, without HR's sign-in", async () => {
  const w = world();
  w.at = new Date(); /* the pass is also held to the real clock */
  const l = await w.make({ kind: "interview", refId: "a1", guideId: "g1" });
  const other = await w.make({ kind: "interview", refId: "a1", guideId: "g1" });
  const door = (await w.post({ action: "room-door", id: l.id })).body.url.split("#d=")[1];
  w.who = null;
  assert.equal((await w.post({ action: "room-door", id: l.id })).status, 401, "only HR signed in opens a door");
  assert.equal((await w.post({ action: "room", id: l.id, pass: door })).status, 401, "a door is not a pass");
  const { pass, id } = (await w.post({ action: "room-enter", door })).body;
  assert.equal(id, l.id);
  assert.equal((await w.post({ action: "room-enter", door: pass })).status, 401);
  assert.ok((await w.post({ action: "room", pass })).body.sheet);
  const draft = { type: "Final", answers: [{ a: "Ten years", r: "4" }], overall: "4", verdict: "Recommend" };
  assert.equal((await w.post({ action: "room-save", id: other.id, pass, draft })).status, 200);
  assert.deepEqual(w.rows.find((r) => r.id === other.id).progress, {}, "a pass never reaches another interview");
  for (const action of ["list", "get", "create", "stop", "mark", "library", "room-door"]) assert.ok([401, 403].includes((await w.post({ action, id: l.id, pass })).status), action);
  assert.equal((await w.post({ action: "room-submit", pass, draft, signedName: "R. Santos", signature: SIG, agree: true })).status, 200);
  assert.equal(w.rows.find((r) => r.id === l.id).result.signedInAs, HR.email);
  w.wait(3);
  assert.equal((await w.post({ action: "room-enter", door })).status, 401, "a door is good for two minutes");
  w.wait(8 * 60);
  assert.equal((await w.post({ action: "room", pass })).status, 401);
});

test("the second site holds only its own pages and pictures", () => {
  const site = path.join(__dirname, "../applicant-site");
  require("node:child_process").execFileSync(process.execPath, [path.join(site, "build.js")]);
  assert.deepEqual(fs.readdirSync(path.join(site, "dist")).sort(), ["_redirects", "ask-poster.html", "ask.html", "desk.html", "exam-art", "favicon.svg", "hire.html", "hr-qr.js", "index.html", "present.html", "presentations.html", "robots.txt", "slides-draw.js", "slides-mark.png", "slides-room.js", "staff.html"]);
  const html = fs.readFileSync(path.join(site, "dist/hire.html"), "utf8");
  assert.match(html, /fetch\("\/api\/hire"/);
  assert.match(fs.readFileSync(path.join(site, "netlify.toml"), "utf8"), /from = "\/api\/hire"\s+to = "https:\/\/corcondev-hr\.netlify\.app\/\.netlify\/functions\/hire"/);
});

test("each position finds its interview questions", () => {
  const g = ["Admin Staff", "Human Resource", "Material Controller", "Motorpool Staff", "Purchasing Officer", "Site / Project Engineer", "Office Engineer", "Driver / Equipment Operator", "Site Worker (labor, mason, carpenter, painter)"].map((t, i) => ({ id: "g" + i, title: t + " — initial interview" }));
  const of = (position, role) => (g.find((x) => x.id === page.guideFor({ position }, role, g)) || {}).title || "";
  assert.match(of("Administrative Staff"), /Admin Staff/);
  assert.match(of("HR / Admin Assistant"), /Human Resource/);
  assert.match(of("ADMIN STAFF- MOTORPOOL"), /Motorpool/);
  assert.match(of("Procurement Officer"), /Purchasing/);
  assert.match(of("Site Engineer"), /Site \/ Project/);
  assert.match(of("Office Engineer"), /Office Engineer/);
  assert.match(of("Backhoe Operator"), /Operator/);
  assert.match(of("LABOR"), /Site Worker/);
  assert.equal(of("Bookkeeper"), "", "no guess when nothing fits");
  assert.match(of("Bookkeeper", { guideId: "g0" }), /Admin Staff/, "the script set on the role comes first");
});

test("the paper exams in the SQL can be sent, and every picture is there", () => {
  const sql = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20261230000010_hr_exam_papers.sql"), "utf8");
  const lib = require("../netlify/lib/hire");
  const blocks = [...sql.matchAll(/\$j\$([\s\S]*?)\$j\$::jsonb/g)].map((m) => JSON.parse(m[1]));
  const exams = [0, 2, 4].map((i) => ({ kind: "exam", title: "t", timeMin: 45, items: blocks[i], written: blocks[i + 1] }));
  assert.deepEqual(exams.map((x) => lib.createRow({ kind: "exam" }, { applicant: { id: "a" }, exam: x }, HR, new Date(), SECRET).row.payload.max), [20, 20, 9]);
  const pics = sql.match(/exam-art\/[a-z0-9-]+\.svg/g);
  assert.ok(pics.length >= 7);
  for (const p of pics) assert.ok(fs.existsSync(path.join(__dirname, "../public", p)), p);
});
