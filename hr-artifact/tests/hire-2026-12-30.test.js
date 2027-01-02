"use strict";

/* Paperless hiring links: application form, exam, interview, onboarding.
   All names and numbers here are made up. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeHandler } = require("../netlify/functions/hire");
const page = require("../public/hr-hire.js");
const review = require("../netlify/lib/hire-review");

const SECRET = "test-secret-for-hiring-links";
const HR = { email: "hr@example.test", role: "admin", sub: "u1" };
const SIG = "data:image/png;base64," + "A".repeat(800);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]).toString("base64");

function world() {
  const w = { rows: [], files: {}, at: new Date("2026-12-30T01:00:00Z"), who: HR };
  const docs = {
    applicants: { a1: { id: "a1", name: "Reyes, Ana", position: "Mason", roleId: "r1", noPapers: "HR One, 2026-12-30" } },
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
  w.docs = docs;
  w.asked = [];
  const askAi = async (input, now) => { w.asked.push(input); return review.clean({ verdict: "Recommend", comment: "Fits the job.", strengths: ["Ten years"], mismatch: [], clarify: ["Which sites?"] }, input, now); };
  const handler = makeHandler({ askAi, store, now: () => new Date(w.at), session: () => w.who, secret: SECRET });
  w.post = async (body) => { const r = await handler({ httpMethod: "POST", headers: { host: "hr.example.test" }, body: JSON.stringify(body) }); return { status: r.statusCode, body: JSON.parse(r.body || "{}"), raw: r.body }; };
  w.record = (id) => handler({ httpMethod: "GET", headers: {}, queryStringParameters: { record: id } });
  w.make = async (body) => { const r = await w.post({ action: "create", ...body }); assert.equal(r.status, 200, r.raw); return { id: r.body.link.id, token: r.body.link.url.split("#t=")[1] }; };
  w.wait = (min) => { w.at = new Date(w.at.getTime() + min * 60000); };
  return w;
}

const photo = (w, l, data) => w.post({ action: "upload", token: l.token, key: "photo", name: "me.jpg", data: data || JPG });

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
    for (const action of ["create", "list", "get", "stop", "filed", "mark", "library", "room", "room-door", "room-save", "room-submit", "packet", "review", "room-review", "room-paper", "room-audio"]) assert.ok([401, 403].includes((await w.post({ action, id: l.id, kind: "apply" })).status), action);
    assert.ok([401, 403].includes((await w.record(l.id)).statusCode));
  }
  assert.equal((await w.post({ action: "view", token: l.token })).status, 200, "the applicant needs no sign-in");
});

test("the bio-data asks no age or birth date, and needs consent and a signature", async () => {
  const w = world();
  const l = await w.make({ kind: "apply" });
  const form = { lastName: "Lim", firstName: "Cara", mobile: "0917 111 2222", address: "Cebu", position: "Welder", birthdate: "1990-01-01", age: "36" };
  const send = (x) => w.post({ action: "submit", token: l.token, draft: { form }, signedName: "Cara Lim", signature: SIG, agree: true, privacy: true, ...x });
  assert.equal((await send({ privacy: false })).status, 400);
  assert.equal((await send({ signature: "" })).status, 400);
  assert.equal((await send({ draft: { form: { ...form, position: "" } } })).status, 400);
  assert.equal((await w.post({ action: "upload", token: l.token, key: "resume", name: "cv.jpg", data: JPG })).status, 400, "applicants do not add papers");
  assert.equal((await w.post({ action: "upload", token: l.token, key: "photo", name: "x.exe", data: Buffer.from("MZ-not-a-photo").toString("base64") })).status, 400);
  assert.match((await send({})).body.error, /photo/, "no bio-data without a photo");
  assert.equal((await photo(w, l, Buffer.from("%PDF-1.4 not a face").toString("base64"))).status, 400);
  assert.equal((await photo(w, l)).status, 200);
  const old = Object.keys(w.files).find((f) => f.includes("/photo-"));
  assert.equal((await photo(w, l)).body.files.photo.length, 1, "a new photo takes the place of the last");
  assert.equal(w.files[old], undefined);
  assert.equal((await send({})).status, 200);
  const got = (await w.post({ action: "get", id: l.id })).body;
  assert.equal(got.result.form.birthdate, undefined);
  assert.equal(got.result.form.age, undefined);
  const a = page.fileApplication(page.blankApplicant("a_" + l.id, "2026-12-30"), got);
  assert.equal(a.name, "Lim, Cara");
  assert.match(a.photoLink, /files\?path=hire%2F.*photo-/);
  assert.equal(page.fileApplication({ name: "Typed by HR" }, got).name, "Typed by HR");
  assert.equal(page.sameAs(a, [{ id: "old", name: "Cara Lim" }]).id, "old");
  assert.equal(page.sameAs(a, [{ id: "old", name: "Someone Else", mobile: "+639171112222" }]).id, "old");
  assert.equal(page.sameAs(a, [{ id: "old", name: "Someone Else", mobile: "" }]), null);
  const paper = await w.record(l.id);
  assert.equal(paper.statusCode, 200);
  assert.match(paper.body, /Lim/);
  assert.match(paper.body, /class="face"[^>]*data:image\/jpeg;base64,/);
});

test("the paper shows typed text as text, not as HTML", async () => {
  const w = world();
  const l = await w.make({ kind: "apply" });
  await photo(w, l);
  await w.post({ action: "submit", token: l.token, agree: true, privacy: true, signedName: "Cara <b>Lim", signature: SIG, draft: { form: { lastName: "<script>x</script>", firstName: "C", mobile: "1", address: "a", position: "p" } } });
  assert.doesNotMatch((await w.record(l.id)).body, /<script>x|<b>Lim/);
});

test("an interview is rated and signed by the interviewer", async () => {
  const w = world();
  const l = await w.make({ kind: "interview", refId: "a1", guideId: "g1", interviewer: "R. Santos", type: "Technical", room: true });
  const draft = { answers: [{ a: "Ten years", r: "4" }], overall: "4", verdict: "Recommend", notes: "Good" };
  const send = (d) => w.post({ action: "room-submit", id: l.id, draft: d, signedName: "R. Santos", signature: SIG, agree: true });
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
  const talk = await w.make({ kind: "interview", refId: "a1", guideId: "g1", room: true });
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
  const l = await w.make({ kind: "interview", refId: "a1", guideId: "g1", room: true });
  const room = await w.post({ action: "room", id: l.id });
  assert.deepEqual([room.body.sheet.exams[0].score, room.body.sheet.exams[0].max], [1, 1]);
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
    assert.match((await w.post({ action: "create", kind: "apply" })).body.link.url, /^https:\/\/corcondev-applicants\.netlify\.app\/hire#t=/);
    const l = await w.make({ kind: "interview", refId: "a1", guideId: "g1", room: true });
    assert.match((await w.post({ action: "room-door", id: l.id })).body.url, /^https:\/\/corcondev-applicants\.netlify\.app\/interview#d=/);
  } finally { if (was == null) delete process.env.URL; else process.env.URL = was; }
});


test("HR adds the papers first; the applicant's page asks for none and uses a photo HR has", async () => {
  const w = world(), a = w.docs.applicants.a1;
  a.noPapers = "";
  for (const b of [{ action: "packet", refId: "a1", apply: true }, { action: "create", kind: "apply", refId: "a1" }]) assert.equal((await w.post(b)).body.code, "papers_first");
  assert.equal(w.rows.length, 0);
  Object.assign(a, { resumeLink: "https://drive.google.com/cv", docs: { tor: { s: "on", links: [{ url: "https://drive.google.com/tor" }] }, govid: { link: "https://drive.google.com/id" } } });
  const l = await w.make({ kind: "apply", refId: "a1" });
  const seen = (await w.post({ action: "view", token: l.token })).body;
  assert.deepEqual(seen.uploads.map((u) => u.k), ["photo"]);
  assert.deepEqual(seen.onFile, { papers: ["Resume or biodata", "TOR or diploma", "Valid ID"], photo: false });
  const send = () => w.post({ action: "submit", token: l.token, draft: { form: { lastName: "Reyes", firstName: "Ana", mobile: "0917", address: "Lahug", position: "Mason" } }, signedName: "Ana Reyes", signature: SIG, agree: true, privacy: true });
  assert.match((await send()).body.error, /photo/);
  a.docs.photo = { link: "/.netlify/functions/files?path=x.jpg" };
  assert.equal((await w.post({ action: "view", token: l.token })).body.onFile.photo, true);
  assert.equal((await send()).status, 200);
});

test("no link shows interview questions, the ones already sent included", async () => {
  const w = world();
  for (const more of [{}, { by: "applicant" }, { interviewer: "R. Santos", type: "Technical" }]) {
    const r = await w.post({ action: "create", kind: "interview", refId: "a1", guideId: "g1", ...more });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /Hiring Committee page/);
  }
  const own = await w.make({ kind: "apply", refId: "a1" });
  const l = await w.make({ kind: "interview", refId: "a1", guideId: "g1", room: true });
  const row = w.rows.find((r) => r.id === l.id);
  for (const by of ["", "applicant"]) {
    row.payload.by = by;
    for (const action of ["view", "start", "save", "upload", "submit"]) {
      const r = await w.post({ action, token: l.token, draft: { answers: [{ a: "x", r: "5" }] }, signedName: "Ana Reyes", signature: SIG, agree: true, privacy: true });
      assert.equal(r.status, 410, action);
      assert.doesNotMatch(r.raw, /Tell me/);
    }
    const mine = await w.post({ action: "view", token: own.token });
    assert.ok(!mine.raw.includes(l.token));
    assert.doesNotMatch(mine.raw, /Tell me|Interview questions/);
  }
  const old = (await w.post({ action: "list" })).body.links.find((x) => x.id === l.id);
  assert.deepEqual([old.status, old.url], ["Stopped", ""], "a question link sent before counts as closed");
  assert.equal((await w.post({ action: "room", id: l.id })).status, 404, "and has no interview view");
});

test("the interview view on the second site opens one interview, for a limited time, without HR's sign-in", async () => {
  const w = world();
  w.at = new Date(); /* the pass is also held to the real clock */
  const l = await w.make({ kind: "interview", refId: "a1", guideId: "g1", room: true });
  const other = await w.make({ kind: "interview", refId: "a1", guideId: "g1", type: "Technical", room: true });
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
  assert.deepEqual(fs.readdirSync(path.join(site, "dist")).sort(), ["_redirects", "ask-poster.html", "ask.html", "committee.html", "desk.html", "doc-view.js", "exam-art", "favicon.svg", "hire.html", "hr-qr.js", "hr-screen.js", "index.html", "mammoth-1.13.1.js", "pdfjs-4.10.38.js", "pdfjs-worker-4.10.38.js", "present.html", "presentations.html", "robots.txt", "slides-draw.js", "slides-mark.png", "slides-room.js", "staff.html"]);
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

const bio = { lastName: "Reyes", firstName: "Ana", mobile: "0917", address: "Lahug", position: "Mason", skills: "Tiles" };
const opened = (l) => ({ id: l.id, token: l.url.split("#t=")[1] });

test("an exam added later rides on the bio-data link already sent", async () => {
  const w = world();
  const [b] = (await w.post({ action: "packet", refId: "a1", apply: true })).body.links;
  const both = (await w.post({ action: "packet", refId: "a1", apply: true, examId: "x3" })).body.links;
  assert.deepEqual(both.map((l) => l.kind), ["apply", "exam"]);
  assert.equal(both[0].url, b.url, "the link they already have");
  const steps = (await w.post({ action: "view", token: opened(b).token })).body.steps;
  assert.ok(steps.some((s) => s.url && s.url.split("#t=")[1] === opened(both[1]).token));
});

test("one link leads from the bio-data to the exam, never to the questions, and is not made twice", async () => {
  const w = world();
  assert.equal((await w.post({ action: "packet", refId: "a1" })).status, 400);
  assert.equal((await w.post({ action: "packet", refId: "a1", apply: true, examId: "x2" })).status, 409);
  assert.equal(w.rows.length, 0, "nothing is made when one part cannot be");
  const all = { action: "packet", refId: "a1", apply: true, examId: "x3", guideId: "g1" };
  const made = (await w.post(all)).body.links;
  assert.deepEqual(made.map((l) => [l.kind, l.by]), [["apply", ""], ["exam", ""]]);
  const [b, x] = made.map(opened);
  assert.deepEqual((await w.post(all)).body.links.map((l) => l.id), made.map((l) => l.id), "pressed again, the same link");
  await photo(w, b);
  assert.equal((await w.post({ action: "submit", token: b.token, draft: { form: bio }, signedName: "Ana Reyes", signature: SIG, agree: true, privacy: true })).status, 200);
  const next = async (l) => (await w.post({ action: "view", token: l.token })).body.steps.filter((s) => s.url).map((s) => s.url.split("#t=")[1]);
  assert.deepEqual(await next(b), [x.token]);
  await w.post({ action: "start", token: x.token, privacy: true });
  await w.post({ action: "submit", token: x.token, draft: { answers: { 0: 1 } } });
  assert.deepEqual(await next(x), []);

  /* and the final interview has all of it in one view */
  const talk = { type: "Initial Interview", answers: [{ a: "Steady", r: "4" }], overall: "4", verdict: "Recommend", notes: "Calm" };
  const first = await w.make({ kind: "interview", refId: "a1", guideId: "g1", room: true });
  assert.equal((await w.make({ kind: "interview", refId: "a1", guideId: "g1", room: true })).id, first.id, "an interview already open goes on");
  const early = (await w.post({ action: "room-review", id: first.id })).body.review;
  assert.deepEqual(early.clarify, ["Which sites?"]);
  assert.equal(early.verdict ?? early.comment, undefined, "before the final, the interviewer is not shown the AI's opinion");
  await w.post({ action: "room-submit", id: first.id, draft: talk, signedName: "HR One", signature: SIG, agree: true });
  Object.assign(w.docs.applicants.a1, { hrVerdict: "Recommend", hrRating: "4", hrNotes: "SECRET-HR-VIEW", hrBy: "HR One", resumeLink: "https://drive.google.com/file/d/abc/view", docs: { iqtest: { links: [{ url: "javascript:alert(1)" }, { url: "https://drive.google.com/iq", title: "IQ paper" }] } } });
  const fin = await w.make({ kind: "interview", refId: "a1", guideId: "final", type: "Final", room: true });
  const room = (await w.post({ action: "room", id: fin.id })).body;
  assert.equal(room.items.length, 6);
  assert.match(room.sheet.photo, /^https:\/\/files\.example\.test\/hire\//);
  assert.equal(room.sheet.hr.notes, "SECRET-HR-VIEW");
  assert.equal(room.sheet.interviews[0].answers[0].a, "Steady", "also before the portal filed it");
  assert.deepEqual(room.sheet.docs.map((d) => d.t), ["Bio-data, signed", "Exam: Choices only", "Initial Interview by HR One", "Photo", "CV or resume", "IQ paper"]);
  assert.ok(room.sheet.docs.every((d) => d.path === undefined && (d.id || /^https:/.test(d.url))));
  const paper = (await w.post({ action: "room-paper", id: fin.id, paper: room.sheet.docs[0].id })).body.html;
  assert.match(paper, /Lahug/);
  assert.doesNotMatch(paper, /href=/);
  const other = await w.make({ kind: "apply" });
  await photo(w, other);
  await w.post({ action: "submit", token: other.token, draft: { form: bio }, signedName: "Ana Reyes", signature: SIG, agree: true, privacy: true });
  assert.equal((await w.post({ action: "room-paper", id: fin.id, paper: other.id })).status, 404, "only this person's papers");

  assert.deepEqual(room.review, { whole: true, fresh: false });
  const r = (await w.post({ action: "room-review", id: fin.id })).body.review;
  assert.equal(r.verdict, "Recommend");
  assert.equal((await w.post({ action: "room", id: fin.id })).body.review.fresh, true, "kept with the interview");
  const read = w.asked.at(-1);
  for (const t of ["Choices only: 1/1", "Steady", "Tiles"]) assert.ok(read.includes(t), t);
  for (const t of ["SECRET-HR-VIEW", "Reyes", "0917", "HR One"]) assert.ok(!read.includes(t), t);
});

test("the AI review is asked once for the same answers, and never replaces a summary somebody typed", async () => {
  const w = world();
  assert.equal((await w.post({ action: "review", refId: "a1" })).status, 409, "nothing to read yet");
  const x = await w.make({ kind: "exam", refId: "a1", examId: "x3" });
  await w.post({ action: "start", token: x.token, privacy: true });
  await w.post({ action: "submit", token: x.token, draft: { answers: { 0: 1 } } });
  const r = (await w.post({ action: "review", refId: "a1" })).body.review;
  const a = page.fileReview({ id: "a1" }, r, "2027-01-02");
  assert.equal(a.aiVerdict, "Recommend");
  assert.match(a.aiSummary, /Which sites\?/);
  assert.equal(page.fileReview({ aiSummary: "Mine", aiVerdict: "Keep on file" }, r, "x").aiVerdict, "Keep on file");
  w.docs.applicants.a1.aiReview = r;
  assert.equal((await w.post({ action: "review", refId: "a1" })).body.same, true);
  assert.equal(w.asked.length, 1);
  assert.throws(() => review.clean({ verdict: "Recommend" }, "x", new Date()), /not come back complete/);
  assert.equal(review.clean({ verdict: "Hire now", comment: "ok" }, "x", new Date()).verdict, "", "only the four verdicts");
  assert.match(review.promptFor("a</file>b"), /<file>\nab\n<\/file>/);
});

test("a recording is kept only when the applicant agreed, and goes with the interview", async () => {
  const w = world();
  const l = await w.make({ kind: "interview", refId: "a1", guideId: "g1", room: true });
  const sound = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(60, 1)]).toString("base64");
  assert.equal((await w.post({ action: "room-audio", id: l.id, data: sound })).body.code, "no_consent");
  assert.equal((await w.post({ action: "room-audio", id: l.id, agreed: true, data: JPG })).status, 400);
  assert.equal((await w.post({ action: "room-audio", id: l.id, agreed: true, data: sound })).body.parts, 1);
  assert.equal((await w.post({ action: "room-audio", id: l.id, agreed: true, data: sound })).body.parts, 2);
  const draft = { answers: [{ a: "Ten years", r: "4" }], overall: "4", verdict: "Recommend" };
  await w.post({ action: "room-save", id: l.id, draft });
  assert.equal((await w.post({ action: "room-submit", id: l.id, draft, signedName: "HR One", signature: SIG, agree: true })).status, 200);
  assert.match((await w.record(l.id)).body, /2 parts\. The applicant agreed to be recorded/);
  const fin = await w.make({ kind: "interview", refId: "a1", guideId: "final", type: "Final", room: true });
  assert.equal((await w.post({ action: "room", id: fin.id })).body.sheet.docs.filter((d) => d.audio).length, 2);
});

test("HR is told one next step at a time", () => {
  const k = (a, links) => page.nextStep(a, links || []).k;
  const done = (kind, by) => ({ kind, by, status: "Done" });
  assert.equal(k({ stage: "Applied" }), "papers");
  const on = (...keys) => ({ docs: Object.fromEntries(keys.map((x) => [x, { links: [{ url: "u" }] }])) });
  for (const a of [{ resumeLink: "u" }, on("tor", "initint"), { docs: { govid: { s: "on", links: [] } } }, { position: "Driver", ...on("govid") }]) assert.equal(k({ stage: "Applied", ...a }), "papers");
  for (const a of [{ noPapers: "HR" }, on("govid"), on("license"), { position: "Backhoe Operator", ...on("license") }]) assert.equal(k({ stage: "Applied", ...a }), "send");
  assert.equal(k({ stage: "Applied", initialInterview: { status: "Scheduled" } }, [{ kind: "apply", status: "Open", url: "u", id: "h" }]), "wait");
  assert.equal(k({ stage: "Applied" }, [{ ...done("exam"), toMark: true, id: "h" }]), "mark");
  assert.equal(k({ stage: "Applied" }, [done("apply")]), "talk");
  assert.equal(k({ stage: "Interview", interviews: [{ type: "Initial Interview" }] }), "rec");
  assert.equal(k({ stage: "Final Interview", hrVerdict: "Recommend", interviews: [{}] }), "final");
  assert.equal(k({ stage: "Final Interview", hrVerdict: "Recommend", interviews: [{ type: "Final" }] }), "decide");
  assert.equal(k({ stage: "Rejected" }), "none");
  assert.equal(k({ stage: "Interview", initialInterview: { status: "Failed" } }), "decide");
  assert.equal(k({ stage: "Interview", initialInterview: { status: "No-show" } }), "decide");
  assert.equal(k({ stage: "Interview", initialInterview: { status: "Rescheduled" }, noPapers: "HR" }), "send");
});

test("an exam filed on the applicant counts once, also when its link id was lost; a retake still shows", () => {
  const { sheetOf } = require("../netlify/lib/hire");
  const row = (id, score) => ({ id, kind: "exam", status: "Done", title: "QS", done_at: id, payload: { examId: "q" }, result: { score, max: 2, on: "2027-01-02" } });
  const exams = (list, rows) => sheetOf({ exams: list }, rows).exams.length;
  const filed = { examId: "q", title: "QS", score: 2, takenOn: "2027-01-02" };
  assert.equal(exams([filed], [row("1", 2)]), 1);
  assert.equal(exams([{ ...filed, linkId: "1" }], [row("1", 2)]), 1);
  assert.equal(exams([filed, filed], [row("1", 2), row("2", 1)]), 2);
  assert.equal(exams([filed, { ...filed, takenOn: "2026-11-02" }], [row("1", 2)]), 2);
  const src = fs.readFileSync(path.join(__dirname, "../public/hr-recruit.js"), "utf8");
  assert.match(src, /"linkId", "answers"/);
});
