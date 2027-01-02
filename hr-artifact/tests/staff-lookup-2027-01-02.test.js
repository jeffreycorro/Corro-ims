"use strict";

/* Questions and answers, documents to look up, and practice exams on the staff site. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { makeHandler } = require("../netlify/functions/staff");
const lib = require("../netlify/lib/staff");
const faq = require("../netlify/lib/staff-faq");
const practice = require("../netlify/lib/staff-practice");
const hrPage = require("../public/hr-staff.js");

const SECRET = "test-secret-for-the-lookup";
const ev = (body, cookie) => ({ httpMethod: "POST", headers: { host: "x.test", cookie: cookie || "" }, body: JSON.stringify(body) });
function world() {
  const w = { who: { email: "hr@example.test", role: "hr" }, saved: {} };
  const store = { faq: async () => structuredClone(w.saved), putFaq: async (d) => { w.saved = structuredClone(d); }, employees: async () => [], tombstones: async () => ({}), resources: async () => [], exams: async () => [], records: async () => [], asks: async () => [] };
  const h = makeHandler({ store, session: () => w.who, secret: SECRET });
  w.post = async (body, cookie) => { const r = await h(ev(body, cookie)); return { status: r.statusCode, body: JSON.parse(r.body), cookie: String((r.headers || {})["set-cookie"] || "").split(";")[0] }; };
  w.staff = async () => { const door = (await w.post({ action: "look-door" })).body.url.split("#look=")[1]; return (await w.post({ action: "look", door })).cookie; };
  return w;
}
const shown = (r) => r.body.groups.flatMap((g) => g.items);

test("staff read the answers only after signing in, and not who wrote them or what is open", async () => {
  const w = world();
  for (const a of ["lookup", "practice"]) assert.equal((await w.post({ action: a })).status, 401, a);
  const mine = await w.staff();
  const r = await w.post({ action: "lookup" }, mine);
  assert.equal(shown(r).length, faq.BUILT.length);
  assert.ok(!JSON.stringify(r.body).includes(faq.GAPS[0].why));
  w.who = null;
  for (const a of ["faq-list", "faq-save", "faq-drop", "faq-hide"]) assert.equal((await w.post({ action: a }, mine)).status, 401, a);
  w.who = { email: "f@example.test", role: "staff", department: "finance" };
  assert.equal((await w.post({ action: "faq-save", q: "A question?", a: "An answer" })).status, 403);
});

test("HR answers an open question, changes one, hides one, and takes its words back", async () => {
  const w = world(), mine = await w.staff();
  const look = async () => Object.fromEntries(shown(await w.post({ action: "lookup" }, mine)).map((x) => [x.id, x]));
  assert.equal((await look())["gap-late"], undefined);
  await w.post({ action: "faq-save", id: "gap-late", g: "time", q: faq.GAPS[1].q, a: "After 8:15 AM.\nAsk HR." });
  await w.post({ action: "faq-save", id: "pay-day", g: "pay", q: "When is pay day?", a: "New words" });
  await w.post({ action: "faq-hide", id: "coe", on: true });
  let now = await look();
  assert.equal(now["gap-late"].a, "After 8:15 AM.\nAsk HR.");
  assert.equal(now["gap-late"].by, undefined);
  assert.equal(now["pay-day"].a, "New words");
  assert.ok(now["pay-day"].c);
  assert.equal(now.coe, undefined);
  const own = (await w.post({ action: "faq-save", g: "nowhere", q: "Where do we park?", a: "Behind the office." })).body.items.at(-1);
  assert.equal(own.g, "other");
  assert.equal(own.by, "hr@example.test");
  await w.post({ action: "faq-hide", id: "coe", on: false });
  for (const id of ["gap-late", "pay-day", own.id]) assert.equal((await w.post({ action: "faq-drop", id })).status, 200);
  now = await look();
  assert.equal(now["gap-late"], undefined);
  assert.notEqual(now["pay-day"].a, "New words");
  assert.ok(now.coe);
  assert.equal(now[own.id], undefined);
  assert.equal((await w.post({ action: "faq-save", id: "f_none", q: "A question?", a: "An answer" })).status, 404);
  assert.equal((await w.post({ action: "faq-hide", id: "constructor", on: true })).status, 404);
  assert.equal((await w.post({ action: "faq-save", q: "A question?", a: " " })).status, 400);
});

test("a document only to look up asks for nothing and is not counted", () => {
  const now = new Date("2027-02-01T01:00:00Z"), e = { id: "e1", name: "Reyes, Ana", status: "Regular" };
  const doc = { id: "r1", title: "Handbook", link: "https://example.test/a", staff: { on: true, who: "all", ref: true, sign: true, quiz: "gone", due: "2027-01-01" } };
  const items = lib.itemsOf([doc], []);
  const row = lib.homeOf(e, {}, items, [], now).items[0];
  assert.deepEqual([row.ref, row.sign, row.quiz, row.state], [true, false, false, "To do"]);
  assert.deepEqual(lib.boardOf([e], [], items, [], now)[0].cells, {});
  assert.equal(lib.moduleView(items[0], []).ref, true);
});

test("shipped answers and practice questions are well formed", () => {
  const ids = faq.BUILT.concat(faq.GAPS).map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const x of faq.BUILT.concat(faq.GAPS)) assert.ok(faq.GROUPS.some((g) => g.id === x.g) && (x.a || x.why), x.id);
  let longest = 0, all = 0;
  for (const s of practice.SETS) for (const [q, opts, why] of s.items) {
    assert.equal(new Set(opts).size, 4, q);
    assert.ok(why, q);
    all += 1;
    if (opts.slice(1).every((o) => o.length < opts[0].length)) longest += 1;
  }
  assert.ok(longest / all < 0.4, longest + " of " + all + " right answers are the longest choice");
  for (const [pos, id] of [["Material Officer", "mc"], ["MEPF Engineer", "eng"], ["Technical Project Manager", "pm"], ["Purchase Officer", "buy"], ["HR OFFICER (STAFF)", "hr"], ["ADMIN STAFF / FINANCE", "fin"], ["Quantity Surveyor", "qs"], ["Motorpool Staff", "mp"], ["Logistics Officer", "log"], ["Operations Manager", "ops"]]) assert.ok(practice.own(pos).includes(id), pos);
});

test("HR's page lists what staff will ask", () => {
  Object.assign(hrPage.state, { board: { people: [], items: [], records: [], problems: [] }, tab: "faq", faq: faq.forHr({}) });
  assert.match(hrPage.viewHtml(), /What time do we finish on Saturday\?[\s\S]*Answer<[\s\S]*Add a question/);
});
