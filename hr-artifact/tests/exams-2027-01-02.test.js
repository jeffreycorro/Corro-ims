"use strict";

/* The IQ tests, the job exams and what their results say. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const bank = require("../netlify/lib/exam-bank");
const hire = require("../netlify/lib/hire");
const lib = require("../netlify/lib/committee");
const exam = require("../netlify/lib/exam-analysis");
const review = require("../netlify/lib/hire-review");
const { recordHtml } = require("../netlify/lib/hire-record");

const AT = new Date("2027-01-02T02:00:00Z");
/* somebody who takes it: pick(item, i) gives the choice */
function take(id, pick, more) {
  const made = hire.createRow({ kind: "exam" }, { applicant: { id: "a1", name: "Reyes, Ana" }, exam: bank.BANK.find((x) => x.id === id) }, { email: "hr@example.test" }, AT, "s");
  const row = Object.assign(made.row, hire.startPatch(made.row, AT, { privacy: true }).patch), m = Object.assign({ min: 30, written: {} }, more), answers = {};
  row.payload.items.forEach((it, i) => { const v = pick(it, i); if (v != null) answers[i] = v; });
  const out = hire.submitPatch(row, { draft: { answers, written: m.written }, timedOut: m.timedOut }, {}, new Date(AT.getTime() + m.min * 60000));
  assert.equal(out.status, 200, JSON.stringify(out));
  return Object.assign(row, out.patch);
}
const right = (it) => it.a, wrong = (it) => (it.a + 1) % it.opts.length;

test("every exam can be sent, has its pictures, and says what each skill means", () => {
  assert.equal(bank.BANK.length, 18);
  for (const x of bank.BANK) {
    const made = hire.examPayload(x);
    assert.ok(!made.error, x.id + ": " + made.error);
    assert.equal(made.payload.max, x.maxScore);
    for (const it of x.items) {
      assert.equal(new Set(it.opts).size, 4, it.q);
      assert.ok(x.about[it.c] && x.about[it.c].use && x.about[it.c].ask && x.about[it.c].train, x.id + " " + it.c);
      if (it.img) assert.ok(fs.existsSync(path.join(__dirname, "..", "public", it.img)), it.img);
    }
    for (const c of Object.keys(x.about)) assert.ok(x.items.filter((i) => i.c === c).length >= 3, x.id + " " + c);
  }
});

test("the keys stay on the server", () => {
  const pub = path.join(__dirname, "..", "public");
  for (const f of fs.readdirSync(pub).filter((n) => /\.(js|json|html)$/.test(n))) assert.ok(!fs.readFileSync(path.join(pub, f), "utf8").includes("ccdx_job_site"), f);
  const row = take("ccdx_iq_1", right);
  Object.assign(row, { status: "Started", result: {} });
  const seen = JSON.stringify(hire.viewOf(row, new Date(AT.getTime() + 60000)));
  assert.doesNotMatch(seen, /"a":\d|"about"|"d":/);
});

test("the exams are added once, and one that HR deleted is not put back", async () => {
  const docs = {}; let ids = [];
  const store = { added: async () => ids, add: async (x) => { docs[x.id] = docs[x.id] || x; }, mark: async (v) => { ids = v; } };
  assert.equal(await bank.ensure(store), true);
  assert.equal(Object.keys(docs).length, 18);
  delete docs.ccdx_iq_2;
  assert.equal(await bank.ensure(store), false);
  assert.equal(docs.ccdx_iq_2, undefined);
  assert.equal(await bank.ensure({ added: async () => { throw new Error("away"); } }), false, "the page still opens");
});

test("each position gets its own exam, and a retake gets another IQ test", () => {
  const job = (position, title) => lib.choicesFor({ id: "a1", position }, { title: title || "", dept: "Site" }, bank.BANK);
  for (const [p, id] of [["Urgent! Project / Site Engineer", "site"], ["Admin Staff", "admin"], ["ADMIN STAFF / FINANCE", "finance"], ["ADMIN STAFF- MOTORPOOL", "logistics"], ["ADMIN STAFF/ DOC CONTROLLER", "admin"], ["HR / Admin Assistant", "hr"], ["HR OFFICER (STAFF)", "hr"], ["Purchase Officer", "purchasing"],
    ["Quantity Surveyor", "qs"], ["Logistics Officer", "logistics"], ["Backhoe Operator", "driver"], ["MASON/TIMEKEEPER", "timekeeper"], ["MEPF Engineer", "mepf"], ["Electrical Engineer", "mepf"], ["Technical Project Manager", "pm"], ["Operations Manager", "pm"], ["Office Engineer", "office_eng"],
    ["Project Documentation & Compliance Engineer", "office_eng"], ["Material Control Encoder", "material"], ["Warehouseman", "material"], ["Safety Officer", "safety"], ["Foreman", "foreman"], ["Bookkeeper", "finance"]]) assert.equal(job(p).job, "ccdx_job_" + id, p);
  assert.equal(job("Painter").job, "");
  assert.equal(job("Painter").tickIq, false);
  assert.deepEqual([job("Backhoe Operator").tickJob, job("Backhoe Operator").tickIq], [true, false], "a driver takes the job exam alone");
  const first = job("Site Engineer");
  assert.deepEqual([first.tickIq, first.tickJob], [true, true]);
  const again = lib.choicesFor({ id: "a1", position: "Site Engineer", exams: [{ examId: first.iq }] }, { title: "", dept: "Site" }, bank.BANK);
  assert.ok(again.iq && again.iq !== first.iq);
  assert.equal(again.tickIq, false);
  const own = lib.choicesFor({ id: "a1", position: "Site Engineer" }, { examIds: ["ccdx_job_qs"] }, bank.BANK);
  assert.equal(own.job, "ccdx_job_qs", "HR's own choice on the role wins");
  assert.equal(lib.choicesFor({ id: "a1", position: "Site Engineer", examWaived: true }, { title: "" }, bank.BANK).tickJob, false);
});

test("the analysis: skills, what to ask, and how the test was taken", () => {
  const good = exam.analyse(take("ccdx_iq_1", right, { min: 45 }));
  assert.equal(good.pct, 100);
  assert.equal(good.pass, true);
  assert.deepEqual(good.areas.map((a) => a.total), [8, 8, 8, 8, 8]);
  const weak = exam.analyse(take("ccdx_job_timekeeper", (it) => (/Honesty|Checking/.test(it.c) ? wrong(it) : it.a), { min: 20 }));
  assert.equal(weak.areas.find((a) => /Honesty/.test(a.name)).level, "Weak");
  assert.match(weak.watch.join(" "), /honesty and behavior/);
  assert.ok(weak.ask.some((q) => /foreman/.test(q.q)));
  assert.equal(weak.missed.length, 10);
  const easy = exam.analyse(take("ccdx_iq_2", (it) => (it.d === 1 ? wrong(it) : it.a), { min: 40 }));
  assert.match(easy.watch.join(" "), /hurry or carelessness/);
  const fast = exam.analyse(take("ccdx_iq_3", wrong, { min: 5 }));
  assert.match(fast.watch.join(" "), /guessed or hurried/);
  assert.match(exam.analyse(take("ccdx_iq_3", (it, i) => (i < 20 ? it.a : null), { min: 50, timedOut: true })).how.join(" "), /Ran out of time with 20 questions/);
  assert.match(exam.together([good, exam.analyse(take("ccdx_job_qs", wrong))]), /^Thinks well but does not know this work/);
  assert.equal(exam.together([]), "");
  assert.equal(exam.analyse({ kind: "exam", status: "Open", payload: {}, result: {} }), null);
});

test("a typed answer waits for its mark, then counts as a skill of its own", () => {
  const row = take("ccdx_job_site", right, { written: { 0: "I stop the pour <b>now</b>." } });
  const before = exam.analyse(row);
  assert.equal(before.waiting, true);
  assert.equal(before.pass, null);
  assert.match(before.how.join(" "), /not marked yet/);
  row.result = hire.markPatch(row, { marks: [3] }, { name: "HR One" }).patch.result;
  const x = exam.analyse(row);
  assert.deepEqual([x.pct, x.areas.at(-1).right, x.areas.at(-1).total], [92, 3, 5]);
  const html = recordHtml(row);
  assert.match(html, /Initial analysis/);
  assert.match(html, /Plans and quantities/);
  assert.doesNotMatch(html, /<b>now<\/b>/);
  const input = review.inputOf({ id: "a1", position: "Site Engineer" }, [row], null);
  assert.match(input, /Reading: Knows this work well/);
  assert.match(input, /They wrote \(marked 3 of 5\): I stop the pour/);
  assert.doesNotMatch(input, /Reyes/);
});

test("an older exam without the new details still gets its analysis", () => {
  const row = { kind: "exam", status: "Done", title: "General Aptitude Test", payload: { examTitle: "General Aptitude Test", minutes: 45, items: [{ q: "1+1", opts: ["1", "2"], a: 1, c: "Math" }] }, result: { answers: { 0: 1 }, score: 1, max: 1, passing: 1, minutes: 20 } };
  const x = exam.analyse(row);
  assert.deepEqual([x.kind, x.pct, x.ask.length], ["reason", 100, 0]);
});
