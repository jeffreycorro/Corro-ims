"use strict";

/* One signature taken on the signing tablet (netlify/functions/pad-sign.js). */

const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { makeHandler } = require("../netlify/functions/pad-sign");

const PNG = "data:image/png;base64,iVBORw0KGgo=";
let rows, at, who, closed, call;

describe("signing HR's paper on the tablet", () => {
  beforeEach(() => {
    rows = {}; at = Date.parse("2027-01-02T01:00:00Z"); who = { email: "hr@example.com", role: "admin" }; closed = [];
    const handler = makeHandler({
      now: () => at, session: () => who, ended: async (r) => { closed.push(r); },
      db: {
        getDoc: async (c, id) => (rows[id] ? { id, data: rows[id] } : null),
        setDoc: async (c, id, d) => { rows[id] = d; },
        deleteDoc: async (c, id) => { delete rows[id]; },
        listCollection: async () => Object.keys(rows).map((id) => ({ id, data: rows[id] })),
      },
    });
    call = async (body) => { const r = await handler({ httpMethod: "POST", headers: {}, body: JSON.stringify(body) }); return Object.assign({ status: r.statusCode }, JSON.parse(r.body)); };
  });
  const create = (x) => call(Object.assign({ action: "create", title: "RM2027-001", html: "<p>Hi</p><script>x()</script>", css: "", say: ["I read it"], name: "Ana Sample" }, x));
  const tokenOf = (r) => r.url.split("#t=")[1];

  it("goes to the tablet, comes back once, and leaves nothing behind", async () => {
    const job = await create(), token = tokenOf(job);
    assert.ok(!JSON.stringify(rows).includes(token), "the token is not stored");
    const v = await call({ action: "view", token });
    assert.equal(v.name, "Ana Sample");
    assert.ok(!/script/.test(v.html));
    assert.equal((await call({ action: "result", id: job.id })).state, "waiting");
    assert.equal((await call({ action: "sign", token, png: PNG, agree: true, name: "Somebody Else" })).status, 200);
    assert.deepEqual(closed, ["pad:" + job.id]);
    assert.equal((await call({ action: "sign", token, png: PNG, agree: true })).status, 409);
    const got = await call({ action: "result", id: job.id });
    assert.deepEqual([got.state, got.name, got.png], ["signed", "Ana Sample", PNG]);
    assert.deepEqual(rows, {});
  });

  it("refuses a paper for nobody, and a signature without the tick or the ink", async () => {
    assert.equal((await create({ name: " " })).status, 400);
    const token = tokenOf(await create());
    for (const bad of [{ png: PNG }, { png: "data:text/html,x", agree: true, name: "Ben Test" }]) assert.equal((await call(Object.assign({ action: "sign", token }, bad))).status, 400);
    assert.equal((await call({ action: "sign", token, png: PNG, agree: true, name: "Ben Test" })).status, 200);
  });

  it("only the HR account that sent it collects it, and nobody without a sign-in", async () => {
    const job = await create();
    who = { email: "other@example.com", role: "admin" };
    assert.equal((await call({ action: "result", id: job.id })).state, "gone");
    who = null;
    assert.equal((await call({ action: "result", id: job.id })).status, 401);
    assert.equal((await create()).status, 401);
  });

  it("is gone after an hour or when taken back", async () => {
    const a = await create(), b = await create();
    await call({ action: "cancel", id: a.id });
    assert.equal((await call({ action: "view", token: tokenOf(a) })).status, 410);
    at += 61 * 60000;
    assert.equal((await call({ action: "view", token: tokenOf(b) })).status, 410);
    assert.deepEqual(rows, {});
  });
});
