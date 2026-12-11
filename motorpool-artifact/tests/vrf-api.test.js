"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { createLimiter } = require("../netlify/lib/rate-limit");
const { createHandler } = require("../netlify/functions/vrf-api");
const { createRecordState, issueIntoRecords } = require("../netlify/lib/vrf-issue");
const vrfRequest = require("../public/vrf-request");

const KEY = "test-vrf-api-key";
const HASH = crypto.createHash("sha256").update(KEY, "utf8").digest("hex");
const BUILD = "2026-12-11 a";
const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");

function seed() {
  return {
    app: { nextVrf: 6123, nextReserve: 109 },
    reserves: [
      {
        no: "108",
        vrfNo: "6122",
        vrfs: ["6122"],
        date: "2026-10-07",
        status: "Approved",
        veh: "SV-12",
        work: "REP",
        project: "Yard",
        budget: 1500,
        approvedBudget: 1500,
        approvedBy: "Office",
        approvedAt: "2026-10-07T09:00:00+08:00",
        draftLines: [{ cat: "Belt", item: "Belt", qty: 1, price: 1500, unit: "pc", work: "REP" }],
        draftPurpose: "existing",
        requestedBy: "Ada",
        submissionId: "sub-existing",
      },
    ],
  };
}

function memoryStore(state) {
  state = state || createRecordState(seed());
  let clock = 0;
  const calls = [];

  function stamp() {
    clock += 1;
    return "2026-12-02T01:00:" + String(clock).padStart(2, "0") + ".000Z";
  }

  function view(rec) {
    if (!rec || !rec.data) return null;
    if (!rec.updated_at) rec.updated_at = "2026-12-02T01:00:00.000Z";
    return { reserve: rec.data, updatedAt: rec.updated_at, id: rec.id };
  }

  function reserves() {
    return Object.keys(state.records)
      .map((id) => state.records[id])
      .filter((rec) => rec && rec.kind === "reserve" && rec.data);
  }

  return {
    calls: calls,
    state: state,
    async issue(spec, build) {
      calls.push({ spec: spec, build: build });
      const result = await issueIntoRecords(state, Object.assign({}, spec, { build: spec.build || build }));
      const rec = state.records["reserve:" + result.reserveNo];
      if (rec) rec.updated_at = stamp();
      return {
        result: result,
        reserve: result.reserve,
        vrf: result.vrfNo,
        reserveNo: result.reserveNo,
        updatedAt: rec ? rec.updated_at : null,
      };
    },
    async findReserve(query) {
      const vrf = String(query && query.vrf != null ? query.vrf : "")
        .trim()
        .replace(/^vrf[\s-]*/i, "");
      const reserveNo = String(query && query.reserve != null ? query.reserve : "")
        .trim()
        .replace(/^rsv[\s-]*/i, "");
      if (!vrf && !reserveNo) {
        const err = new Error("Send a vrf number or a reserve number.");
        err.statusCode = 400;
        err.code = "bad_request";
        throw err;
      }
      const hits = reserves().filter((rec) => {
        if (reserveNo) return String(rec.reserve_no) === reserveNo;
        return String(rec.vrf_no) === vrf;
      });
      if (hits.length > 1) {
        const err = new Error("More than one reserve matches that number.");
        err.statusCode = 409;
        err.code = "ambiguous";
        throw err;
      }
      return view(hits[0]);
    },
    async findBySubmission(submissionId) {
      const id = String(submissionId || "").trim();
      const hit = reserves().find((rec) => String(rec.data.submissionId || "") === id);
      return view(hit);
    },
    async listRequested() {
      return reserves()
        .filter((rec) => String(rec.data.status || "").trim().toLowerCase() === "requested")
        .filter((rec) => vrfRequest.editBlock(rec.data) == null)
        .map(view);
    },
    async saveReserve(reserve, expectUpdatedAt) {
      const rec = state.records["reserve:" + reserve.no];
      if (!rec) {
        const err = new Error("That VRF is not on file.");
        err.statusCode = 404;
        err.code = "not_found";
        throw err;
      }
      if (!rec.updated_at) rec.updated_at = "2026-12-02T01:00:00.000Z";
      if (String(rec.updated_at) !== String(expectUpdatedAt)) {
        const err = new Error("This VRF was changed elsewhere. Reload and try again.");
        err.statusCode = 409;
        err.code = "conflict";
        throw err;
      }
      rec.data = reserve;
      rec.vrf_no = String(reserve.vrfNo || "");
      rec.updated_at = stamp();
      return { reserve: rec.data, updatedAt: rec.updated_at };
    },
  };
}

function handlerFor(store, env, extra) {
  const logs = [];
  const handler = createHandler(
    Object.assign(
      {
        store: store,
        env: env || { VRF_API_KEY_SHA256: HASH },
        log: (entry) => logs.push(entry),
      },
      extra || {}
    )
  );
  handler.logs = logs;
  return handler;
}

function call(handler, event) {
  return handler(
    Object.assign(
      {
        httpMethod: "POST",
        headers: { Authorization: "Bearer " + KEY },
        body: "{}",
      },
      event || {}
    )
  );
}

function belt(over) {
  return Object.assign(
    {
      action: "create",
      date: "2026-10-08",
      veh: "DT-09",
      project: "Yard",
      work: "REP",
      purpose: "new belt",
      odo: "2200",
      requestedBy: "Ana Cruz",
      lines: [{ cat: "Belt", item: "Belt", qty: 1, price: 1500, unit: "pc", work: "REP" }],
    },
    over || {}
  );
}

describe("vrf-api auth", () => {
  it("rejects a missing env, a missing key, and a wrong key, and accepts the right key", async () => {
    const store = memoryStore();
    let used = 0;
    const guarded = new Proxy(store, {
      get(target, prop) {
        if (prop === "issue" || prop === "listRequested" || prop === "findReserve" || prop === "saveReserve") {
          used += 1;
        }
        return target[prop];
      },
    });

    const closed = handlerFor(guarded, {});
    const missingEnv = await call(closed, {
      body: JSON.stringify({ action: "list" }),
      headers: { Authorization: "Bearer " + KEY },
    });
    assert.equal(missingEnv.statusCode, 503);
    assert.equal(JSON.parse(missingEnv.body).code, "not_configured");

    const open = handlerFor(guarded, { VRF_API_KEY_SHA256: HASH });
    const missing = await call(open, { headers: {}, body: JSON.stringify({ action: "list" }) });
    assert.equal(missing.statusCode, 401);
    assert.equal(JSON.parse(missing.body).code, "unauthorized");

    const wrong = await call(open, {
      headers: { Authorization: "Bearer not-the-key" },
      body: JSON.stringify({ action: "list" }),
    });
    assert.equal(wrong.statusCode, 401);
    assert.equal(JSON.parse(wrong.body).code, "unauthorized");
    assert.equal(used, 0);

    const ok = await call(open, { body: JSON.stringify({ action: "list" }) });
    assert.equal(ok.statusCode, 200);
    assert.equal(JSON.parse(ok.body).ok, true);
    assert.ok(used > 0);
    const dumped = JSON.stringify(open.logs);
    assert.equal(dumped.includes(KEY), false);
    assert.equal(dumped.includes(HASH), false);
  });

  it("limits repeated calls", async () => {
    const store = memoryStore();
    const handler = handlerFor(store, { VRF_API_KEY_SHA256: HASH }, {
      limiter: createLimiter({ windowMs: 60000, max: 2, message: "Too many requests. Try again in a moment." }),
    });
    const first = await call(handler, { body: JSON.stringify({ action: "list" }) });
    const second = await call(handler, { body: JSON.stringify({ action: "list" }) });
    const third = await call(handler, { body: JSON.stringify({ action: "list" }) });
    assert.equal(first.statusCode, 200);
    assert.equal(second.statusCode, 200);
    assert.equal(third.statusCode, 429);
    assert.equal(JSON.parse(third.body).code, "rate_limited");
  });
});

describe("vrf-api create", () => {
  it("is build 2026-12-11 a and shares the form hold", () => {
    assert.equal(vrfRequest.BUILD, BUILD);
    assert.match(html, /var BUILD = "2026-12-11 a"/);
    assert.match(html, /VrfRequest\.buildHold/);
    assert.match(html, /issueReserveConfirmed\(hold\)/);
    assert.match(html, /status:"Requested"/);
    const fuel = fs.readFileSync(path.join(__dirname, "../public/fuel-audit.js"), "utf8");
    const variance = fs.readFileSync(path.join(__dirname, "../public/liquidation-print.js"), "utf8");
    const apiSrc =
      fs.readFileSync(path.join(__dirname, "../netlify/functions/vrf-api.js"), "utf8") +
      fs.readFileSync(path.join(__dirname, "../netlify/lib/vrf-api.js"), "utf8");
    assert.match(fuel, /function mayPrint/);
    assert.match(variance, /function variancePrintBlocked/);
    assert.doesNotMatch(apiSrc, /variancePrintBlocked\s*\(|approvePendingVrf\s*\(|motorpool_approve_vrf|FuelAudit/);
  });

  it("builds the same hold the New VRF form sends", () => {
    const hold = vrfRequest.buildHold({
      date: "2026-10-08",
      veh: "DT-09",
      work: "REP",
      project: "Yard",
      purpose: "new belt",
      odo: "2200",
      lines: [{ cat: "Belt", item: "Belt", qty: 1, price: 1500, unit: "pc", work: "REP" }],
      summary: "Belt ×1",
      litres: null,
      budget: 1500,
      requestedBy: "Ana Cruz",
      requestedByEmpNo: null,
      submissionId: "sub-1",
      preparedSig: "",
      preparedSigName: "",
    });
    assert.equal(hold.status, "Requested");
    assert.equal(hold.vrfNo, "");
    assert.equal(hold.no, "");
    assert.equal(hold.kind, "job");
    assert.equal(hold.budget, 1500);
    assert.equal(hold.scope, "new belt — Belt ×1");
    assert.equal(hold.draftPurpose, "new belt");
    assert.equal(hold.draftOdo, "2200");
    assert.equal(hold.odoAtRequest, 2200);
    assert.equal(hold.approvedBy, "");
    assert.equal(hold.approvedAt, "");
    assert.equal(hold.approvedBudget, null);
    assert.equal(hold.liquidatedAt, "");
    assert.equal(hold.draftLines[0].cat, "Belt");
    assert.equal(hold.draftLines[0].work, "REP");
    assert.equal(hold.createdVia, undefined);
  });

  it("assigns the same next number as the portal issue path", async () => {
    const formState = createRecordState(seed());
    const apiState = createRecordState(JSON.parse(JSON.stringify(seed())));
    const store = memoryStore(apiState);
    const handler = handlerFor(store);
    const body = belt({ vrfNo: "99999", status: "Approved", approvedBy: "Office", price: 500 });
    const directHold = vrfRequest.buildHold({
      date: body.date,
      veh: body.veh,
      work: body.work,
      project: body.project,
      purpose: body.purpose,
      odo: body.odo,
      lines: body.lines,
      budget: 1500,
      requestedBy: body.requestedBy,
      submissionId: "form-compare",
    });
    const form = await issueIntoRecords(formState, {
      kind: "issue",
      build: BUILD,
      reserve: directHold,
      user: directHold.requestedBy,
    });
    const res = await call(handler, { body: JSON.stringify(body) });
    const json = JSON.parse(res.body);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(json.vrf, form.vrfNo);
    assert.equal(json.reserve, form.reserveNo);
    assert.equal(json.status, "Requested");
    assert.equal(json.createdVia, "api");
    assert.equal(json.record.requestedBy, "Ana Cruz");
    assert.equal(json.record.source, "api");
    assert.equal(json.record.createdVia, "api");
    assert.equal(json.record.approvedBy, undefined);
    assert.notEqual(json.vrf, "99999");
    const spec = store.calls[0].spec;
    assert.equal(spec.kind, "issue");
    assert.equal(spec.reserve.status, "Requested");
    assert.equal(spec.reserve.vrfNo, "");
    assert.equal(spec.reserve.date, "2026-10-08");
    assert.match(spec.reserve.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/);
    assert.equal(spec.reserve.submittedAt, spec.reserve.createdAt);
    assert.equal(spec.reserve.createdBy, "api");
    assert.equal(json.record.createdAt, spec.reserve.createdAt);
    assert.equal(json.record.createdBy, "api");
    assert.equal(json.record.date, "2026-10-08");
    assert.equal(spec.build, BUILD);

    const again = await call(handler, { body: JSON.stringify(belt({ submissionId: json.record.submissionId })) });
    const second = JSON.parse(again.body);
    assert.equal(second.already, true);
    assert.equal(second.vrf, json.vrf);
    assert.equal(store.calls.length, 1);

    const next = await call(handler, { body: JSON.stringify(belt()) });
    assert.equal(JSON.parse(next.body).vrf, String(Number(form.vrfNo) + 1));
  });

  it("sets createdBy from the API caller name, or from source when no name is sent", async () => {
    const store = memoryStore();
    const handler = handlerFor(store);
    const named = await call(handler, { body: JSON.stringify(belt({ by: "Desk Clerk" })) });
    assert.equal(named.statusCode, 200, named.body);
    assert.equal(store.calls[0].spec.reserve.createdBy, "Desk Clerk");
    assert.match(store.calls[0].spec.reserve.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/);
    assert.equal(store.calls[0].spec.reserve.date, "2026-10-08");
    const sourced = await call(handler, {
      body: JSON.stringify(belt({ source: "PSRF", veh: "DT-10", submissionId: "src-stamp" })),
    });
    assert.equal(sourced.statusCode, 200, sourced.body);
    assert.equal(store.calls[1].spec.reserve.createdBy, "PSRF");
    assert.equal(store.calls[1].spec.reserve.date, "2026-10-08");
    assert.equal(JSON.parse(sourced.body).record.createdBy, "PSRF");
  });

  it("keeps a purchase under 1000 Requested", async () => {
    const store = memoryStore();
    const handler = handlerFor(store);
    const res = await call(handler, {
      body: JSON.stringify(
        belt({
          lines: [{ cat: "Belt", item: "Belt", qty: 1, price: 500, unit: "pc", work: "REP" }],
        })
      ),
    });
    const json = JSON.parse(res.body);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(json.status, "Requested");
    assert.equal(json.record.budget, 500);
    assert.equal(json.record.approvedBy, undefined);
    assert.equal(store.state.records["reserve:" + json.reserve].data.status, "Requested");
    assert.equal(store.state.records["reserve:" + json.reserve].data.approvedBy, "");
  });

  it("requires a requester", async () => {
    const handler = handlerFor(memoryStore());
    const res = await call(handler, { body: JSON.stringify(belt({ requestedBy: "" })) });
    assert.equal(res.statusCode, 400);
    assert.equal(JSON.parse(res.body).code, "requester_required");
    const many = await call(handler, { body: JSON.stringify(belt({ requestedBy: "Ada; Bea" })) });
    assert.equal(many.statusCode, 400);
    assert.equal(JSON.parse(many.body).code, "one_requester");
  });
});

describe("vrf-api update", () => {
  async function requested(store, handler) {
    const created = await call(handler, { body: JSON.stringify(belt()) });
    return JSON.parse(created.body);
  }

  it("strips forbidden fields and writes an audit note", async () => {
    const store = memoryStore();
    const handler = handlerFor(store);
    const created = await requested(store, handler);
    const res = await call(handler, {
      body: JSON.stringify({
        action: "update",
        vrf: created.vrf,
        updatedAt: created.updatedAt,
        by: "Bea Cruz",
        purpose: "a different belt",
        status: "Approved",
        approvedBy: "Office",
        approvedAt: "2026-12-02T02:00:00+08:00",
        approvedBudget: 1,
        decisionNote: "no",
        liquidatedAt: "2026-12-02",
        actual: 10,
        printedAt: "2026-12-02",
        mayPrint: true,
        cancelledAt: "2026-12-02",
        cancelOutcome: "cancelled",
      }),
    });
    const json = JSON.parse(res.body);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(json.status, "Requested");
    assert.equal(json.record.draftPurpose, "a different belt");
    assert.equal(json.record.approvedBy, undefined);
    assert.equal(json.record.printedAt, undefined);
    assert.equal(json.record.liquidatedAt, undefined);
    assert.ok(json.ignored.includes("status"));
    assert.ok(json.ignored.includes("approvedBy"));
    assert.ok(json.ignored.includes("mayPrint"));
    assert.ok(json.ignored.includes("liquidatedAt"));
    const saved = store.state.records["reserve:" + created.reserve].data;
    assert.equal(saved.status, "Requested");
    assert.equal(saved.approvedBy, "");
    assert.equal(saved.approvedAt, "");
    assert.equal(saved.mayPrint, undefined);
    assert.equal(saved.printedAt, undefined);
    assert.equal(saved.cancelledAt, undefined);
    const note = saved.audit[saved.audit.length - 1];
    assert.equal(note.field, "purpose");
    assert.equal(note.by, "Bea Cruz");
    assert.equal(note.from, "new belt");
    assert.equal(note.to, "a different belt");
    assert.equal(note.via, "api");
    assert.equal(saved.rev, 1);
  });

  it("blocks Approved, Liquidated, Cancelled, and Not bought", async () => {
    const cases = [
      { status: "Approved", approvedBy: "Office", approvedAt: "2026-12-02T00:00:00+08:00" },
      { status: "Liquidated", liquidatedAt: "2026-12-02T00:00:00+08:00" },
      { status: "Cancelled", cancelledAt: "2026-12-02T00:00:00+08:00" },
      { status: "Not bought", cancelOutcome: "not-bought" },
    ];
    for (const patch of cases) {
      const state = createRecordState(seed());
      const store = memoryStore(state);
      const handler = handlerFor(store);
      const created = await requested(store, handler);
      const rec = state.records["reserve:" + created.reserve];
      Object.assign(rec.data, patch);
      const before = JSON.stringify(rec.data.draftPurpose);
      const res = await call(handler, {
        body: JSON.stringify({
          action: "update",
          vrf: created.vrf,
          updatedAt: created.updatedAt,
          by: "Bea Cruz",
          purpose: "should not stick",
        }),
      });
      const json = JSON.parse(res.body);
      assert.equal(res.statusCode, 409, patch.status + " " + res.body);
      assert.equal(json.code, "not_editable");
      assert.equal(JSON.stringify(rec.data.draftPurpose), before);
      assert.equal(rec.data.draftPurpose, "new belt");
    }
  });

  it("refuses a stale updatedAt and a stale rev", async () => {
    const store = memoryStore();
    const handler = handlerFor(store);
    const created = await requested(store, handler);
    const stale = await call(handler, {
      body: JSON.stringify({
        action: "update",
        vrf: created.vrf,
        updatedAt: "1999-01-01T00:00:00.000Z",
        by: "Bea Cruz",
        purpose: "too late",
      }),
    });
    assert.equal(stale.statusCode, 409);
    assert.equal(JSON.parse(stale.body).code, "conflict");
    assert.equal(store.state.records["reserve:" + created.reserve].data.draftPurpose, "new belt");

    const saved = await call(handler, {
      body: JSON.stringify({
        action: "update",
        vrf: created.vrf,
        updatedAt: created.updatedAt,
        rev: 0,
        by: "Bea Cruz",
        purpose: "in time",
      }),
    });
    const json = JSON.parse(saved.body);
    assert.equal(saved.statusCode, 200, saved.body);
    assert.equal(json.record.draftPurpose, "in time");
    assert.notEqual(json.updatedAt, created.updatedAt);

    const lost = await call(handler, {
      body: JSON.stringify({
        action: "update",
        vrf: created.vrf,
        updatedAt: created.updatedAt,
        by: "Bea Cruz",
        purpose: "clobber",
      }),
    });
    assert.equal(lost.statusCode, 409);
    assert.equal(JSON.parse(lost.body).code, "conflict");
    assert.equal(store.state.records["reserve:" + created.reserve].data.draftPurpose, "in time");

    const badRev = await call(handler, {
      body: JSON.stringify({
        action: "update",
        vrf: created.vrf,
        rev: 0,
        by: "Bea Cruz",
        purpose: "old rev",
      }),
    });
    assert.equal(badRev.statusCode, 409);
    assert.equal(store.state.records["reserve:" + created.reserve].data.draftPurpose, "in time");
  });

  it("lists and gets only the editable fields", async () => {
    const store = memoryStore();
    const handler = handlerFor(store);
    const created = await requested(store, handler);
    store.state.records["reserve:" + created.reserve].data.preparedSig = "x".repeat(200);
    store.state.records["reserve:" + created.reserve].data.approvedBy = "";
    const listed = JSON.parse((await call(handler, { httpMethod: "GET", queryStringParameters: { action: "list" }, body: "" })).body);
    assert.equal(listed.vrfs.length, 1);
    assert.equal(listed.vrfs[0].vrf, created.vrf);
    assert.equal(listed.vrfs[0].editable, true);
    assert.equal(listed.vrfs[0].record.preparedSig, undefined);
    assert.equal(listed.vrfs[0].record.approvedBy, undefined);
    assert.equal(listed.vrfs[0].record.requestedBy, "Ana Cruz");

    const got = JSON.parse(
      (await call(handler, { httpMethod: "GET", queryStringParameters: { action: "get", vrf: "VRF-" + created.vrf }, body: "" })).body
    );
    assert.equal(got.vrf, created.vrf);
    assert.equal(got.record.preparedSig, undefined);
    assert.ok(got.updatedAt);
  });
});
