"use strict";
/* One sign-in with the main portal (31 Dec 2026). Made-up people; no network. */
const { afterEach, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
/* this folder does not install jsdom: the page part runs with NODE_PATH=../motorpool-artifact/node_modules */
let JSDOM = null;
try { ({ JSDOM } = require("jsdom")); } catch {}
Object.assign(process.env, { SUPABASE_URL: "https://db.test", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE: "service-role-for-tests" });
const { handler } = require("../netlify/functions/auth");
const T = "t".repeat(43), real = globalThis.fetch;
let who, profile, asked;
const js = (v, status) => new Response(JSON.stringify(v), { status: status || 200 });
beforeEach(() => {
  asked = [];
  globalThis.fetch = async (u, o) => {
    u = String(u); asked.push(u);
    if (u === "https://corcondev-materials.netlify.app/auth/site-ticket") {
      assert.deepEqual(JSON.parse(o.body), { ticket: T, site: "hr" });
      return who ? js({ ok: true, who }) : js({ ok: false }, 401);
    }
    if (u.includes("/auth/v1/admin/users")) return js({ users: [{ id: "u1", email: "boss@corro.test" }] });
    if (u.includes("/rest/v1/profiles")) return js(profile ? [profile] : []);
    return js({}, 404);
  };
});
afterEach(() => { globalThis.fetch = real; });
const press = async (ticket) => { const r = await handler({ httpMethod: "POST", headers: {}, body: JSON.stringify({ action: "login", ticket }) }); return { code: r.statusCode, ...JSON.parse(r.body), cookie: (r.headers || {})["set-cookie"] }; };
const boss = { name: "Boss", email: "boss@corro.test", roles: ["admin", "mp", "hr"], by: "email" };

it("an email sign-in opens the same account here", async () => {
  who = boss; profile = { id: "u1", full_name: "The Boss", department: "admin", role: "admin" };
  const r = await press(T);
  assert.deepEqual([r.code, r.email, r.name, r.role], [200, "boss@corro.test", "The Boss", "admin"]);
  assert.match(r.cookie, /HttpOnly/);
});
it("a used or made-up ticket opens nothing, and only a real one is asked about", async () => {
  who = null; assert.equal((await press(T)).code, 401);
  asked = []; for (const bad of ["x", "../" + T, { a: 1 }]) { const r = await press(bad); assert.equal(r.code, 401); assert.ok(!r.cookie); }
  assert.deepEqual(asked, []);
});
it("a PIN sign-in never opens HR, nor an account HR does not let in", async () => {
  profile = { id: "u1", full_name: "X", department: "hr", role: "hr" };
  who = { ...boss, by: "pin" }; assert.equal((await press(T)).code, 401);
  who = { ...boss, email: "nobody@corro.test" }; assert.equal((await press(T)).code, 401);
  who = boss; profile = { id: "u1", full_name: "X", department: "finance", role: "staff" };
  const r = await press(T); assert.equal(r.code, 403); assert.ok(!r.cookie);
});
it("the page takes the ticket out of its address, uses it once, and asks for a sign-in when it fails", { skip: !JSDOM && "no jsdom" }, async () => {
  for (const good of [true, false]) {
    const calls = [];
    const dom = new JSDOM("<!doctype html><body></body>", { url: "https://site.test/#ticket=" + T, runScripts: "outside-only", pretendToBeVisual: true });
    dom.window.fetch = async (u, o) => {
      const b = o && o.body ? JSON.parse(o.body) : {}; calls.push([String(u).split("/").pop(), b.ticket || ""]);
      if (String(u).endsWith("/auth")) return b.ticket && good ? js({ authenticated: true, method: "supabase", name: "Boss" }) : b.ticket ? js({ error: "no" }, 401) : js({ authenticated: false, methods: ["supabase"] });
      return js({ docs: [], rows: [] });
    };
    dom.window.eval(fs.readFileSync(path.join(__dirname, "../public/claude-shim.js"), "utf8"));
    const p = dom.window.claude.use("db"); if (p && p.then) p.then((d) => d && d.list && d.list("master"), () => {}); 
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(dom.window.location.hash, "", "address");
    assert.equal(calls.filter((c) => c[1] === T).length, 1, "once");
    assert.equal(calls.some((c) => c[0] === "auth" && !c[1]), !good, "falls back");
    dom.window.close();
  }
});
