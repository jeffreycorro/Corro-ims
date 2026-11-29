"use strict";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { createHandler } = require("../netlify/functions/site-vrf");

function fakeFetch(answer, seen) {
  return async (url, opt) => { seen.push({ url, body: JSON.parse(opt.body) }); return { json: async () => answer }; };
}

test("lists the queue as the signed-in person, signed with the shared key", async () => {
  const seen = [];
  const h = createHandler({ session: { name: "Sophie Batas" }, key: "k".repeat(64), url: "https://webapp", fetch: fakeFetch({ ok: true, result: { psrfs: [] } }, seen) });
  const r = await h({ httpMethod: "GET", queryStringParameters: { view: "queue", project: "Tawason Yard 2" } });
  assert.strictEqual(r.statusCode, 200);
  const sent = seen[0].body, p = JSON.parse(sent.p);
  assert.strictEqual(sent.src, "motorpool");
  assert.strictEqual(p.fn, "mp_queue");
  assert.deepStrictEqual(p.args, ["Tawason Yard 2"]);
  assert.strictEqual(p.by, "Sophie Batas");
  assert.strictEqual(sent.sig, crypto.createHmac("sha256", "k".repeat(64)).update(sent.p, "utf8").digest("hex"));
});

test("a decision needs a named account", async () => {
  const h = createHandler({ session: { sub: "gate", method: "password" }, key: "k".repeat(64), fetch: fakeFetch({ ok: true }, []) });
  const r = await h({ httpMethod: "POST", body: JSON.stringify({ action: "decide", rows: [5], decision: "Approved" }) });
  assert.strictEqual(r.statusCode, 403);
});

test("decide passes rows, decision, quantities and route", async () => {
  const seen = [];
  const h = createHandler({ session: { name: "Brinneshiel Bernadez" }, key: "k".repeat(64), fetch: fakeFetch({ ok: true, result: { count: 1 } }, seen) });
  const r = await h({ httpMethod: "POST", body: JSON.stringify({ action: "decide", rows: ["3717", 1, "x"], decision: "Approved", qtys: ["100"], route: { payBy: "Fuel reserve" } }) });
  assert.strictEqual(r.statusCode, 200);
  const p = JSON.parse(seen[0].body.p);
  assert.strictEqual(p.fn, "mp_decide");
  assert.deepStrictEqual(p.args, [[3717], "Approved", ["100"], { payBy: "Fuel reserve" }, ""]);
});

test("the web app's refusal comes back as a 400 with its words", async () => {
  const h = createHandler({ session: { name: "Sophie Batas" }, key: "k".repeat(64), fetch: fakeFetch({ ok: false, error: "Paid by P.O.: name the supplier." }, []) });
  const r = await h({ httpMethod: "POST", body: JSON.stringify({ action: "decide", rows: [9], decision: "Approved", route: { payBy: "P.O." } }) });
  assert.strictEqual(r.statusCode, 400);
  assert.match(JSON.parse(r.body).error, /name the supplier/);
});

test("not set up answers 503", async () => {
  const h = createHandler({ session: { name: "Sophie Batas" }, key: "", fetch: fakeFetch({ ok: true }, []) });
  const r = await h({ httpMethod: "GET", queryStringParameters: {} });
  assert.strictEqual(r.statusCode, 503);
});
