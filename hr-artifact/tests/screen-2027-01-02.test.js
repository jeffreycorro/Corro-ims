"use strict";

/* Send to screen. All names here are made up. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const notice = require("../netlify/lib/notice-sign");
const { makeHandler } = require("../netlify/functions/screen");
const lib = require("../netlify/lib/screen");

const MIN = 60000, copy = (v) => structuredClone(v);

function world() {
  const w = { at: new Date("2027-01-04T02:00:00Z"), docs: {}, rev: {}, links: [], hr: { name: "Rhea", role: "hr" }, race: null };
  const rows = () => Object.keys(w.docs).map((id) => ({ id, at: String(w.rev[id] || 0), d: copy(w.docs[id]) }));
  const store = {
    all: async () => rows(),
    byDevice: async (h) => rows().find((r) => r.d.device === h) || null,
    add: async (id, d) => { w.docs[id] = copy(d); },
    put: async (row, d) => { if (w.race) { const f = w.race; w.race = null; f(); } if (!w.docs[row.id] || String(w.rev[row.id] || 0) !== row.at) return false; w.docs[row.id] = copy(d); w.rev[row.id] = (w.rev[row.id] || 0) + 1; return true; },
    drop: async (id) => { delete w.docs[id]; },
    link: async (id) => copy(w.links.find((l) => l.id === id)) || null,
    linksOf: async (ref) => copy(w.links.filter((l) => l.ref_id === ref)),
  };
  w.screens = lib.make({ store, now: () => new Date(w.at), secret: "s" });
  const handler = makeHandler({ screens: w.screens, session: () => w.now });
  w.post = async (who, body, cookie) => { w.now = who; const r = await handler({ httpMethod: "POST", headers: { cookie: cookie || "", "x-forwarded-proto": "https" }, body: JSON.stringify(body) }); return { status: r.statusCode, body: JSON.parse(r.body), cookie: (r.headers["set-cookie"] || "") }; };
  w.as = (action, body) => w.post(w.hr, { action, ...body });
  w.pair = async (name) => { const a = (await w.as("add", { name })).body; const p = await w.post(null, { action: "pair", code: a.code }); return { id: a.id, code: a.code, cookie: p.cookie.split(";")[0], full: p.cookie }; };
  w.ask = async (t, left) => (await w.post(null, { action: "ask", left }, t.cookie)).body;
  w.see = async (id) => (await w.as("views")).body.screens.find((s) => s.id === id);
  w.later = (ms) => { w.at = new Date(+w.at + ms); };
  w.link = (id, kind, more) => w.links.push({ id, kind, ref_id: "a1", person_name: "Reyes, Ana", status: "Open", expires_at: "2027-02-01T00:00:00Z", created_at: "2027-01-04T01:00:00Z", payload: {}, token_cipher: notice.sealToken("tok-" + id, notice.cipherSecret("s")), ...more });
  return w;
}
const A = "h_" + "1".repeat(24), B = "h_" + "2".repeat(24), C = "h_" + "3".repeat(24);
const paper = { ref: "contract:c1", url: "https://corcondev-hr.netlify.app/contract#t=abc", person: "Reyes, Ana", what: "Contract" };

test("a code pairs one tablet once, and only hashes are kept", async () => {
  const w = world(), t = await w.pair("HR iPad");
  assert.match(t.full, /HttpOnly; SameSite=Strict/); assert.match(t.full, /Path=\/\.netlify\/functions\/screen;.*Secure/);
  const kept = JSON.stringify(w.docs);
  assert.ok(!kept.includes(t.code) && !kept.includes(t.cookie.split("=")[1]));
  assert.equal((await w.post(null, { action: "pair", code: t.code })).status, 400, "used once");
  const late = (await w.as("code", { id: t.id })).body.code; w.later(11 * MIN);
  assert.equal((await w.post(null, { action: "pair", code: late })).status, 400, "after 10 minutes");
  assert.equal((await w.ask(t)).state, "waiting", "the old tablet stays until the new code is used");
  assert.equal((await w.post(w.hr, { action: "ask" }, t.cookie)).body.state, "signed-in");
  assert.equal((await w.post(null, { action: "ask" }, "hr_screen=wrong")).body.state, "unpaired");
});

test("only HR can send, and only a page made for the person who signs", async () => {
  const w = world(), t = await w.pair("HR iPad");
  assert.equal((await w.post(null, { action: "send", id: t.id, ...paper }, t.cookie)).status, 401, "the tablet's key opens nothing else");
  assert.equal((await w.post({ name: "X", role: "worker" }, { action: "views" })).status, 403);
  for (const url of ["https://evil.example/contract", "/index.html", "//evil.example/contract", "/contract/../index.html", "javascript:alert(1)", "/contract#a b", "/"]) assert.equal((await w.as("send", { id: t.id, ...paper, url })).status, 400, url);
  for (const url of ["/pad#t=1", "/sign.html#t=1", "/notice?x=1#t=2", "https://corcondev-applicants.netlify.app/ask#t=1"]) { assert.equal((await w.as("send", { id: t.id, ...paper, url })).status, 200, url); await w.as("back", { id: t.id, n: (await w.see(t.id)).now.n }); }
});

test("a paper opens, and leaves when signed, taken back, closed, missed or forgotten", async () => {
  const w = world(), t = await w.pair("HR iPad"), send = () => w.as("send", { id: t.id, ...paper });
  await send();
  assert.equal((await w.see(t.id)).now.opened, false);
  const s = await w.ask(t);
  assert.equal(s.state, "show"); assert.equal(s.url, "/contract#t=abc");
  assert.equal((await w.see(t.id)).now.opened, true);
  assert.equal((await send()).status, 200, "sent twice is one paper"); assert.equal((await w.ask(t)).n, s.n);
  assert.match((await w.as("send", { id: t.id, ...paper, ref: "other" })).body.error, /Reyes, Ana. Take it back first/);
  await w.screens.ended("contract:c1");
  const e = await w.ask(t); assert.equal(e.state, "waiting"); assert.deepEqual(e.last, { n: s.n, how: "signed" });
  await send(); const n = (await w.ask(t)).n; await w.as("back", { id: t.id, n: n - 1 });
  assert.equal((await w.ask(t)).state, "show", "an old Take back does not touch the next paper");
  await w.as("back", { id: t.id, n }); assert.equal((await w.ask(t)).last.how, "back");
  await send(); await w.ask(t); assert.equal((await w.ask(t, n + 1)).last.how, "left");
  await send(); w.later(10 * MIN); assert.equal((await w.see(t.id)).last.how, "missed"); assert.equal((await w.ask(t)).state, "waiting", "never opens late");
  await send(); await w.ask(t); w.later(4 * 60 * MIN); assert.equal((await w.ask(t)).last.how, "left");
  assert.ok(!JSON.stringify(w.docs).includes("t=abc"), "the address is not kept");
});

test("taken back in the same second, it does not open", async () => {
  const w = world(), t = await w.pair("HR iPad"); await w.as("send", { id: t.id, ...paper });
  w.race = () => { const d = w.docs[t.id]; d.last = { n: d.job.n, how: "back", at: w.at.toISOString() }; d.job = null; w.rev[t.id] += 1; };
  assert.equal((await w.ask(t)).state, "waiting");
});

test("one paper is on one tablet, and a removed tablet is unpaired", async () => {
  const w = world(), t = await w.pair("HR iPad"), u = await w.pair("Site tablet");
  assert.equal((await w.as("add", { name: "hr ipad" })).status, 409);
  await w.as("send", { id: t.id, ...paper });
  assert.match((await w.as("send", { id: u.id, ...paper })).body.error, /already on the HR iPad/);
  await w.as("remove", { id: t.id });
  assert.equal((await w.ask(t)).state, "unpaired");
});

test("hiring forms follow one another, and HR's own interview page is refused", async () => {
  const w = world(), t = await w.pair("HR iPad");
  w.link(A, "apply"); w.link(B, "exam"); w.link(C, "interview", { payload: { room: true } });
  assert.equal((await w.as("send", { id: t.id, link: C })).status, 404);
  assert.equal((await w.as("send", { id: t.id, link: A })).status, 200);
  assert.ok(!JSON.stringify(w.docs).includes("tok-"), "the link's key is not copied");
  assert.equal((await w.ask(t)).url, "/hire#p=1&t=tok-" + A);
  w.links[0].status = "Done"; assert.equal((await w.ask(t)).url, "/hire#p=1&t=tok-" + B);
  w.links[1].status = "Done"; assert.equal((await w.ask(t)).last.how, "signed");
  assert.equal((await w.as("send", { id: t.id, link: A })).status, 409);
});

test("the page may sit in a frame on its own site only, and /screen opens", () => {
  const toml = fs.readFileSync(path.join(__dirname, "../netlify.toml"), "utf8");
  assert.match(toml, /from = "\/screen"\n\s+to = "\/screen\.html"/);
  assert.match(fs.readFileSync(path.join(__dirname, "../applicant-site/netlify.toml"), "utf8"), /X-Frame-Options = "DENY"/);
});
