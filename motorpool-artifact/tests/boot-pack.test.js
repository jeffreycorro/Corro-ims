"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("zlib");

process.env.SUPABASE_URL = "https://example.test";
process.env.SUPABASE_SERVICE_ROLE = "service-role-for-tests";
process.env.SUPABASE_ANON_KEY = "anon";
const session = require("../netlify/lib/session");
const { handler } = require("../netlify/functions/db");
const { fakeFetch, sampleTables } = require("./helpers/fake-supabase");

const cookie = (method) => session.COOKIE_NAME ? session.COOKIE_NAME + "=" + session.signSession({ sub: "u1", method }) : "motorpool_session=" + session.signSession({ sub: "u1", method });
const ask = async (body, who, headers) => handler({ httpMethod: "POST", headers: Object.assign({ cookie: cookie(who || "supabase") }, headers), body: JSON.stringify(body) });

describe("the first load in one answer", () => {
  const real = global.fetch;
  let tables;
  beforeEach(() => { tables = sampleTables(); global.fetch = fakeFetch(tables); });
  afterEach(() => { global.fetch = real; });

  it("holds exactly what the single reads give, for every list and month", async () => {
    const res = await ask({ op: "boot" });
    assert.equal(res.statusCode, 200);
    const { pack } = JSON.parse(res.body);
    const paths = Object.keys(pack.docs);
    assert.ok(paths.length > 50);
    for (const path of paths) {
      const one = JSON.parse((await ask({ op: "get", path })).body);
      assert.deepEqual(pack.docs[path], one.exists ? one.data : null, path);
    }
    for (const c of ["ledger", "reserves"]) assert.deepEqual(pack.ids[c], JSON.parse((await ask({ op: "listIds", collection: c })).body).ids.slice().sort());
    assert.equal(pack.docs["reserves/2026"].rows.length, 571);
    assert.deepEqual(pack.staff, [{ name: "Sample Person", empNo: "9001", position: "Driver" }]);
  });

  it("never reads the 9 MB year document, and asks everything side by side", async () => {
    global.fetch = fakeFetch(tables, { delay: 40 });
    const t = Date.now();
    await ask({ op: "boot" });
    assert.ok(Date.now() - t < 1000);
    global.fetch.calls.filter((c) => c.includes("eq.reserves")).forEach((c) => assert.ok(/select=id$/.test(c) || c.includes("id=eq.index"), c));
  });

  it("keeps reading when a list outgrows the first pages", async () => {
    tables = sampleTables(3);
    global.fetch = fakeFetch(tables);
    const { pack } = JSON.parse((await ask({ op: "boot" })).body);
    assert.equal(pack.docs["reserves/2026"].rows.length, 1713);
    let rows = 0;
    Object.keys(pack.docs).filter((p) => /^ledger\/\d/.test(p)).forEach((p) => { rows += pack.docs[p].rows.length; });
    assert.equal(rows, 2512 * 3 + 33 * 5);
  });

  it("gives no list, instead of one with a hole, when pages come back short", async () => {
    global.fetch = fakeFetch(tables, { maxRows: 300 });
    assert.equal(JSON.parse((await ask({ op: "boot" })).body).pack, null);
  });

  it("gives no list while the records table is empty, so the page reads the old way", async () => {
    tables.motorpool_records = [];
    assert.equal(JSON.parse((await ask({ op: "boot" })).body).pack, null);
  });

  it("is refused without a sign-in, and gives HR's names only to a person signed in by name", async () => {
    assert.equal((await handler({ httpMethod: "POST", headers: {}, body: '{"op":"boot"}' })).statusCode, 401);
    assert.equal(JSON.parse((await ask({ op: "boot" }, "password")).body).pack.staff, null);
  });

  it("is sent zipped, far under the 6 MB limit of a function", async () => {
    const res = await ask({ op: "boot" }, "supabase", { "accept-encoding": "gzip, br" });
    assert.equal(res.isBase64Encoded, true);
    assert.equal(res.headers["content-encoding"], "gzip");
    assert.ok(res.body.length < 2000000);
    assert.ok(JSON.parse(zlib.gunzipSync(Buffer.from(res.body, "base64")).toString()).pack.docs["config/app"]);
  });
});
