"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

process.env.SUPABASE_URL = "https://example.test";
process.env.SUPABASE_ANON_KEY = "anon";
process.env.SUPABASE_SERVICE_ROLE = "service-role-for-tests";
const KEY = "a-made-up-key-for-the-tests-only";

const session = require("../netlify/lib/session");
const view = require("../netlify/lib/claude-view");
const desk = require("../netlify/lib/desk");
const auth = require("../netlify/functions/auth").handler;
const staffFn = require("../netlify/functions/staff");
const slidesFn = require("../netlify/functions/slides");
const deskFn = require("../netlify/functions/desk");
const DIR = path.join(__dirname, "../netlify/functions");

function ev(body, headers, method) { return { httpMethod: method || "POST", headers: Object.assign({ "x-forwarded-proto": "https" }, headers), body: body ? JSON.stringify(body) : null }; }
const cookieOf = (r) => r.headers["set-cookie"].split(";")[0];
async function signIn() {
  process.env.CLAUDE_VIEW_HASH = view.hashKey(KEY);
  const r = await auth(ev({ action: "view-login" }, { "X-Claude-View": KEY }));
  assert.equal(r.statusCode, 200);
  return cookieOf(r);
}

test("without the setting nothing opens, and setup only gives the hash", async () => {
  delete process.env.CLAUDE_VIEW_HASH;
  assert.equal((await auth(ev({ action: "view-login" }, { "x-claude-view": KEY }))).statusCode, 404);
  assert.equal((await auth(ev({ action: "view-setup" }, { "x-claude-view": "short" }))).statusCode, 400);
  const r = await auth(ev({ action: "view-setup" }, { "x-claude-view": KEY }));
  const hash = JSON.parse(r.body).hash;
  assert.ok(!r.body.includes(KEY) && !r.headers["set-cookie"]);
  assert.ok(view.keyOk(KEY, hash) && !view.keyOk(KEY + "x", hash) && !view.keyOk("", hash));
  process.env.CLAUDE_VIEW_HASH = hash;
  assert.equal((await auth(ev({ action: "view-setup" }, { "x-claude-view": KEY }))).statusCode, 404);
  assert.equal((await auth(ev({ action: "view-login" }, { "x-claude-view": KEY + "x" }))).statusCode, 401);
  assert.equal((await auth(ev({ action: "view-login" }))).statusCode, 401);
});

test("removing or changing the setting ends the session", async () => {
  const cookie = await signIn();
  const status = async () => JSON.parse((await auth(ev(null, { cookie }, "GET"))).body).authenticated;
  assert.equal(await status(), true);
  process.env.CLAUDE_VIEW_HASH = view.hashKey(KEY);
  assert.equal(await status(), false);
  delete process.env.CLAUDE_VIEW_HASH;
  assert.equal(await status(), false);
  let ran = false;
  assert.equal((await view.guard(async () => { ran = true; }, { reads: ["list"] })(ev({ action: "list" }, { cookie }))).statusCode, 401);
  assert.equal(ran, false);
});

test("a function that nobody wrapped does not know the viewer", async () => {
  const cookie = await signIn();
  assert.equal(session.readSession(ev({}, { cookie })), null);
  assert.throws(() => session.requireSession(ev({}, { cookie })), /Authentication required/);
  for (const f of ["contracts", "sample", "transcribe", "tts", "applicants-email"]) {
    const r = await require(path.join(DIR, f)).handler(ev({ op: "prepare", action: "send" }, { cookie }));
    assert.equal(r.statusCode, 401, f);
  }
});

/* Every action word in every wrapped function, minus the reads listed here, is
   refused before the function runs. A new action is refused until added. */
/* The staff side of the message desk needs no sign-in and must not look at one,
   so the guard never sees it (its own test is below). */
const NO_SIGN_IN = { desk: ["send", "check", "answer"] };
const READS = {
  db: ["get", "list"], files: [], "daily-log": [], drive: ["search_files", "read_file_content", "download_file"], "drive-who": [], operator: ["status", "list", "touch", "switch"],
  "time-clock": ["roster", "list", "backup-status"], "site-report": ["start", "crew", "list"], hire: ["list", "get"], "contract-sign": ["status", "file"], "doc-sign": ["status"],
  "notice-sign": ["list", "get"], staff: ["board", "answers", "ask-list", "ask-get", "head-list", "head-get", "faq-list"], slides: ["list", "get", "starter"], desk: ["list"], "ot-sync": [],
};
test("every other action is refused with 403", async () => {
  const cookie = await signIn();
  let refused = 0;
  for (const f of Object.keys(READS)) {
    const src = fs.readFileSync(path.join(DIR, f + ".js"), "utf8");
    const words = new Set([...src.matchAll(/(?:action|op|tool) [!=]== "([^"]+)"/g)].map((m) => m[1]).concat("anything", f === "daily-log" ? [] : ""));
    for (const w of words) {
      if (READS[f].includes(w) || (NO_SIGN_IN[f] || []).includes(w)) continue;
      const r = await require(path.join(DIR, f)).handler(ev({ action: w, op: w, tool: w }, { cookie }));
      assert.equal(r.statusCode, 403, f + " " + w);
      assert.equal(JSON.parse(r.body).code, "view_only", f + " " + w);
      refused += 1;
    }
    for (const m of ["PUT", "PATCH", "DELETE"]) assert.equal((await require(path.join(DIR, f)).handler(ev({ action: "list", op: "list" }, { cookie }, m))).statusCode, 403, f + " " + m);
  }
  assert.ok(refused > 70, String(refused));
  /* a read named beside a write does not carry it in */
  assert.equal((await require(path.join(DIR, "drive")).handler(ev({ op: "search_files", tool: "create_file" }, { cookie }))).statusCode, 403);
});

test("links that sign or change something are hidden, file links are not", () => {
  const out = view.hideLinks(JSON.stringify({ a: "https://x.app/sign#t=AbCdEf123456789", b: "https://x.app/contract#c=c_1234567890ab&t=zzzzzzzzzzzzzzz", c: "https://x.app/dm#AbCdEf123456789", token: "abc", pic: "https://s.co/a.jpg?token=eyJhbGciOi.abc" }));
  assert.ok(!/AbCdEf|zzzz|c_1234|"abc"/.test(out));
  assert.ok(out.includes("?token=eyJhbGciOi.abc"));
});

test("staff site: a pass opens the pages and refuses every action that writes", async () => {
  const cookie = await signIn();
  const pass = JSON.parse((await auth(ev({ action: "view-pass" }, { cookie }))).body);
  assert.equal((await auth(ev({ action: "view-pass" }))).statusCode, 401);
  const wrote = [];
  const store = new Proxy({}, { get: (_, k) => async () => { if (/^(put|patch|insert|add)/.test(String(k))) wrote.push(k); return k === "tombstones" ? {} : k === "access" ? null : k === "resources" ? [{ id: "r1", title: "Handbook", link: "https://example.org/a", staff: { on: true, who: "positions", positions: ["driver"] } }] : []; } });
  const h = staffFn.makeHandler({ store });
  assert.equal((await h(ev({ action: "view-enter", pass: pass.motorpool }))).statusCode, 401);
  assert.equal((await h(ev({ action: "view-enter", pass: "x.y" }))).statusCode, 401);
  const mine = cookieOf(await h(ev({ action: "view-enter", pass: pass.staff })));
  const home = JSON.parse((await h(ev({ action: "home" }, { cookie: mine }))).body).home;
  assert.equal(home.name, "Claude (view only)");
  assert.equal(home.items.length, 1);
  for (const a of ["pass", "read", "ask", "unask", "raise", "eval", "eval-save", "eval-send", "start", "save", "submit", "anything"]) assert.equal((await h(ev({ action: a, id: "r1" }, { cookie: mine }))).statusCode, 403, a);
  for (const a of ["codes", "qr", "board"]) assert.equal((await h(ev({ action: a }, { cookie: mine }))).statusCode, 401, a);
  assert.deepEqual(wrote, []);

  const sp = JSON.parse((await h(ev({ action: "slides-pass" }, { cookie: mine }))).body).pass;
  const s = slidesFn.makeHandler({ store: { list: async () => [] } });
  assert.equal((await s(ev({ action: "list", pass: sp }))).statusCode, 200);
  for (const a of ["save", "link", "remove", "upload", "door", "notes"]) assert.equal((await s(ev({ action: a, pass: sp }))).statusCode, 403, a);
});

test("message desk: only messages sent after staff were told, and only to look", async () => {
  const cookie = await signIn();
  const told = new Date("2026-12-31T02:00:00Z"); /* 10 AM Manila; that hour's slot is 12 NN */
  const row = (id, named, at) => ({ id: "m_" + id.repeat(24), kind: "concern", named, emp_no: "", emp_name: named ? "Made Up" : "", messages: [{ from: "staff", at, text: "text " + id }], show_at: at, seen_at: null, closed_at: null, rev: 1 });
  const rows = [row("a", true, "2026-12-31T01:59:00Z"), row("b", true, "2026-12-31T02:01:00Z"), row("c", false, "2026-12-31T04:00:00.000Z"), row("d", false, "2026-12-31T09:00:00.000Z")];
  const h = view.guard(deskFn.makeHandler({ store: { list: async () => rows }, now: () => new Date("2027-01-02T00:00:00Z") }), { reads: ["list"] });
  delete process.env.CLAUDE_DESK_FROM;
  assert.equal((await h(ev({ action: "list" }, { cookie }))).statusCode, 403);
  process.env.CLAUDE_DESK_FROM = told.toISOString();
  const got = JSON.parse((await h(ev({ action: "list" }, { cookie }))).body).messages.map((m) => m.id[2]);
  assert.deepEqual(got, ["b", "d"]);
  for (const a of ["open", "reply", "reopen"]) assert.equal((await h(ev({ action: a, id: rows[3].id }, { cookie }))).statusCode, 403, a);
  assert.equal(desk.isHelper({ email: "hr@corroconstruction.com", role: "admin" }), false);
  delete process.env.CLAUDE_DESK_FROM;
});

test("message desk: the live function never reads the cookie when staff send, check or answer", async () => {
  const cookie = await signIn();
  const post = async (body) => {
    const seen = [];
    const headers = new Proxy({ cookie, "x-forwarded-for": "203.0.113.9" }, { get: (t, k) => { seen.push(String(k).toLowerCase()); return t[k]; } });
    const out = await deskFn.handler({ httpMethod: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
    return { status: out.statusCode, cookie: seen.includes("cookie") };
  };
  /* none of these reaches the database: the text and the codes are refused first */
  assert.deepEqual(await post({ action: "send", kind: "concern", named: false, text: "" }), { status: 400, cookie: false });
  for (const action of ["check", "answer"]) assert.deepEqual(await post({ action, code: "x", text: "hello" }), { status: 404, cookie: false }, action);
  assert.deepEqual(await post("{"), { status: 400, cookie: false });
  for (const action of ["open", "reply", "reopen", "", "other"]) assert.deepEqual(await post({ action, id: "m_" + "a".repeat(24) }), { status: 403, cookie: true }, action);
});

test("the pages tell staff who reads a message", () => {
  for (const f of ["desk.html", "ask.html", "ask-poster.html", "staff.html"]) {
    const s = fs.readFileSync(path.join(__dirname, "../public", f), "utf8");
    assert.match(s, /AI assistant/, f);
    assert.doesNotMatch(s, /Only Jeffrey Corro (can read|sees)|Only the owner reads|Jeffrey Corro ra ang makabasa/, f);
  }
  const d = fs.readFileSync(path.join(__dirname, "../public/desk.html"), "utf8");
  assert.doesNotMatch(d, /Jeffrey Corro gets it/, "the anonymous note and the sent page name both");
  assert.equal(d.split("Jeffrey Corro and the AI assistant Claude get it").length, 3);
});
