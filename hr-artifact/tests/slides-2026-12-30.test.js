"use strict";

/* Presentations: what staff can and cannot see. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeHandler } = require("../netlify/functions/slides");
const lib = require("../netlify/lib/slides");
const page = require("../public/slides-room.js");
const drawing = require("../public/slides-draw.js");

const HR = { email: "hr@example.test", role: "hr" };

function world() {
  const w = { rows: [], who: HR, signed: [] };
  const live = (r) => !r.removed_at;
  const store = {
    byToken: async (h) => structuredClone(w.rows.find((r) => live(r) && r.token_hash === h)) || null,
    byId: async (id) => structuredClone(w.rows.find((r) => live(r) && r.id === id)) || null,
    insert: async (r) => { w.rows.push(structuredClone(r)); return r; },
    patch: async (id, rev, p) => { const r = w.rows.find((x) => x.id === id); if (!r || r.rev !== rev) return null; Object.assign(r, structuredClone(p), { rev: rev + 1 }); return structuredClone(r); },
    list: async () => structuredClone(w.rows.filter(live)),
    uploadUrl: async (p) => "https://files.example.test/put/" + p,
    fileUrl: async (p) => { w.signed.push(p); return "https://files.example.test/" + p; },
  };
  const handler = makeHandler({ store, session: () => w.who, secret: "test-secret" });
  w.post = async (body) => { const r = await handler({ httpMethod: "POST", headers: { host: "hr.example.test" }, body: JSON.stringify(body) }); return { status: r.statusCode, body: JSON.parse(r.body), raw: r.body }; };
  w.make = async (slides) => (await w.post({ action: "save", title: "Test", slides })).body.deck;
  w.link = async (id, set) => (await w.post({ action: "link", id, set: set || "on" })).body.deck;
  w.token = (d) => d.url.split("#t=")[1];
  return w;
}

test("staff get the slides without notes, hidden slides or unfilled lines", async () => {
  const w = world();
  const d = await w.make([
    { kind: "list", title: "Pay", lines: ["Private", "[[payday GAPWORD]]"], notes: "NOTEWORD" },
    { kind: "list", title: "Later", lines: ["HIDDENWORD"], hidden: true },
    { kind: "list", title: "Only gaps", lines: ["[[GAPWORD]]"] },
    { kind: "quiz", title: "Half made", lines: ["A", "[[GAPWORD]]"] },
  ]);
  assert.equal(d.gaps, 3);
  assert.equal(d.url, "", "no link until HR turns it on");
  const on = await w.link(d.id);
  w.who = null;
  const seen = await w.post({ action: "view", token: w.token(on) });
  assert.equal(seen.status, 200, seen.raw);
  assert.deepEqual(seen.body.slides.map((s) => s.title), ["Pay"]);
  assert.deepEqual(seen.body.slides[0].lines, ["Private"]);
  assert.doesNotMatch(seen.raw, /NOTEWORD|HIDDENWORD|GAPWORD/);
});

test("everything except the slides needs an HR sign-in", async () => {
  const w = world();
  const d = await w.link((await w.make([{ title: "A", notes: "NOTEWORD" }])).id);
  for (const who of [null, { role: "staff", department: "finance" }]) {
    w.who = who;
    for (const action of ["list", "get", "save", "link", "remove", "starter", "notes"]) {
      const r = await w.post({ action, id: d.id, token: w.token(d), name: "onboarding" });
      assert.ok(r.status === 401 || r.status === 403, action + " " + r.status);
      assert.doesNotMatch(r.raw, /NOTEWORD/);
    }
  }
  w.who = HR;
  assert.equal((await w.post({ action: "notes", token: w.token(d) })).body.slides[0].notes, "NOTEWORD");
});

test("the slides room opens with its own pass, and with nothing else", async () => {
  const w = world(), now = new Date();
  await w.make([{ title: "A" }]);
  const door = (await w.post({ action: "door" })).body.url.split("#d=")[1];
  w.who = null;
  assert.equal((await w.post({ action: "door" })).status, 401);
  assert.equal((await w.post({ action: "list", pass: door })).status, 401, "a door is not a pass");
  const pass = (await w.post({ action: "enter", door })).body.pass;
  assert.equal((await w.post({ action: "list", pass })).body.decks.length, 1);
  assert.equal((await w.post({ action: "enter", door: pass })).status, 401, "a pass is not a door");
  assert.equal((await w.post({ action: "door", pass })).status, 403, "a pass cannot make a new door");
  await w.post({ action: "save", title: "B", slides: [{ title: "B" }], pass: lib.newPass("staff", "Ana Cruz", now, "test-secret") });
  assert.equal(w.rows[1].created_by, "Ana Cruz");
  const staff = require("../netlify/lib/staff");
  for (const bad of ["x", lib.newPass("staff", "Ana", now, "other-secret"), lib.newPass("staff", "Ana", new Date(now - 11 * 60000), "test-secret"), staff.newPass({ id: "e1", name: "Ana" }, now, "test-secret")]) {
    assert.equal((await w.post({ action: "list", pass: bad })).status, 401);
  }
  assert.equal((await w.post({ action: "upload", size: 99e6, pass })).status, 400);
  const up = (await w.post({ action: "upload", size: 5000, pass })).body;
  assert.equal(lib.safeImg(up.path), up.path);
});

test("a link that is turned off, replaced or deleted stops working", async () => {
  const w = world();
  const d = await w.link((await w.make([{ title: "A" }])).id);
  const view = (t) => w.post({ action: "view", token: t }).then((r) => r.status);
  assert.equal(await view(w.token(d)), 200);
  assert.equal((await w.link(d.id)).url, d.url, "pressing Present again keeps the same link");
  const two = await w.link(d.id, "new");
  assert.equal(await view(w.token(d)), 404);
  assert.equal(await view(w.token(two)), 200);
  await w.link(d.id, "off");
  assert.equal(await view(w.token(two)), 404);
  const three = await w.link(d.id);
  assert.equal((await w.post({ action: "remove", id: d.id })).status, 200);
  assert.equal(await view(w.token(three)), 404);
  assert.equal(await view(""), 404);
});

test("only pictures made for slides are ever opened", async () => {
  const w = world();
  const d = await w.link((await w.make(["contracts/2026/a.pdf", "slides/../hire/x.jpg", "slides/2026-12/ok.jpg"].map((img) => ({ title: "P", img })))).id);
  /* and one put in the table by hand */
  w.rows[0].slides.push({ kind: "list", title: "Q", text: "", lines: [], img: "201-faces/x.jpg", notes: "" });
  await w.post({ action: "view", token: w.token(d) });
  assert.deepEqual(w.signed, ["slides/2026-12/ok.jpg"]);
});

test("two people editing: the second save is refused, not written over", async () => {
  const w = world();
  const d = await w.make([{ title: "A" }]);
  assert.equal((await w.post({ action: "save", id: d.id, rev: d.rev, title: "T", slides: [{ title: "Mine" }] })).status, 200);
  assert.equal((await w.post({ action: "save", id: d.id, rev: d.rev, title: "T", slides: [{ title: "Theirs" }] })).status, 409);
  assert.equal(w.rows[0].slides[0].title, "Mine");
});

test("the ready-made presentations are complete, and hold no open legal point as a fact", () => {
  const { starter } = require("../netlify/lib/slides-onboarding");
  for (const name of ["onboarding", "safety"]) {
    const raw = starter(name).slides, clean = lib.cleanSlides(raw), shown = lib.forShow(clean);
    raw.forEach((s, i) => assert.deepEqual(clean[i].lines, s.lines, s.title + " lost a line"));
    clean.filter((s) => s.kind === "quiz").forEach((s) => assert.ok(s.lines.length > 1));
    assert.ok(lib.gapCount(clean) > 0);
    assert.doesNotMatch(JSON.stringify(shown), /\[\[|declin|3 months|3 days/i);
  }
  assert.equal(starter("nope"), null);
});

test("pasted words become slides", () => {
  const s = page.fromText("New uniform rule\n- Starts February 1\n- Wear it on client days\n\nHow to ask\n1. Tell HR\n2. Sign\n\nThank you");
  assert.deepEqual(s.map((x) => [x.kind, x.title, x.lines.length]), [["list", "New uniform rule", 2], ["steps", "How to ask", 2], ["section", "Thank you", 0]]);
  assert.equal(s[0].lines[0], "Starts February 1");
  assert.deepEqual(page.fromText("Many\n" + Array.from({ length: 14 }, (_, i) => "point " + i).join("\n")).map((x) => x.lines.length), [6, 6, 2]);
  assert.deepEqual(page.fromText(" \n "), []);
});

test("typed words cannot become code on the slide", () => {
  const h = drawing.html({ kind: "list", title: "<img src=x onerror=1>", text: "", lines: ["<b>a</b>"], picture: '"><script>', alt: '"x' }, {});
  assert.doesNotMatch(h, /<script|<img src=x|<b>a<\/b>/);
  assert.deepEqual(drawing.split("Office opens at 8:00"), ["Office opens at 8:00", ""]);
});

test("the table is closed, and the page is wired in without the portal's scripts", () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const sql = read("supabase/migrations/20261230000020_hr_slides.sql");
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /revoke all[\s\S]*anon/i);
  assert.doesNotMatch(read("public/claude-shim.js"), /slides-/, "not in the main HR portal");
  assert.match(read("public/hr-staff.js"), /stepOver\("\/.netlify\/functions\/slides", "door"/);
  assert.match(read("applicant-site/netlify.toml"), /from = "\/presentations"/);
  assert.match(read("netlify.toml"), /from = "\/present"/);
  const html = read("public/present.html");
  assert.deepEqual([...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]), ["/slides-draw.js"]);
});
