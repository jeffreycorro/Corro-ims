"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

process.env.SUPABASE_URL = "https://example.test";
process.env.SUPABASE_ANON_KEY = "anon";
process.env.SUPABASE_SERVICE_ROLE = "service-role-for-tests";
const session = require("../netlify/lib/session");
const view = require("../netlify/lib/claude-view");
const auth = require("../netlify/functions/auth").handler;
const DIR = path.join(__dirname, "../netlify/functions");

function ev(body, cookie, method) { return { httpMethod: method || "POST", headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : null }; }
/* as hr-artifact/netlify/lib/claude-view.js signs it */
function pass(site, exp) { return session.signSession({ kind: "claude-view", site, exp: exp || Date.now() + 60000 }, crypto.createHash("sha256").update("claude-view-pass:service-role-for-tests").digest("hex")); }

test("only a fresh pass for this site signs in", async () => {
  for (const p of ["", "x.y", pass("staff"), pass("motorpool", Date.now() - 1000), session.signSession({ kind: "claude-view", site: "motorpool" })]) assert.equal((await auth(ev({ action: "view-enter", pass: p }))).statusCode, 401);
  assert.equal((await auth(ev({ action: "view-enter", pass: pass("motorpool") }))).statusCode, 200);
});

const READS = { db: ["boot", "get", "list", "listIds", "photoMeta", "photoData", "financeLiq"], photo: [], "vrf-orf": [], "site-vrf": [], "fuel-slip": [], office: ["", "status"], "voucher-match": [""], "hr-leave": [""] };
test("it can look, and every change is refused", async () => {
  const cookie = (await auth(ev({ action: "view-enter", pass: pass("motorpool") }))).headers["set-cookie"].split(";")[0];
  assert.equal(JSON.parse((await auth(ev(null, cookie, "GET"))).body).method, "view");
  assert.throws(() => session.requireSession(ev({}, cookie)), /Authentication required/);
  for (const f of Object.keys(READS)) {
    const src = fs.readFileSync(path.join(DIR, f + ".js"), "utf8");
    const words = new Set([...src.matchAll(/(?:action|op) === "([^"]+)"/g)].map((m) => m[1]).concat("", "anything"));
    for (const w of words) {
      if (READS[f].includes(w)) continue;
      const r = await require(path.join(DIR, f)).handler(ev({ action: w, op: w }, cookie));
      assert.equal(r.statusCode, 403, f + " " + w);
      assert.equal(JSON.parse(r.body).code, "view_only", f + " " + w);
    }
    for (const m of ["PUT", "PATCH", "DELETE"]) assert.equal((await require(path.join(DIR, f)).handler(ev({ op: "list" }, cookie, m))).statusCode, 403, f + " " + m);
  }
  for (const f of ["sample", "transcribe", "tts"]) assert.equal((await require(path.join(DIR, f)).handler(ev({}, cookie))).statusCode, 401, f);
});

test("the Office passcode hash is not sent to it", async () => {
  const cookie = (await auth(ev({ action: "view-enter", pass: pass("motorpool") }))).headers["set-cookie"].split(";")[0];
  const h = view.guard(async () => session.json(200, { data: { pass: "0a1b2c", nextVrf: 7 } }), { key: "op", reads: ["get"] });
  assert.deepEqual(JSON.parse((await h(ev({ op: "get" }, cookie))).body).data, { pass: "hidden", nextVrf: 7 });
  assert.equal(JSON.parse((await h(ev({ op: "get" }))).body).data.pass, "0a1b2c");
});
