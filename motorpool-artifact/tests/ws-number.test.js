"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const ws = require("../public/ws-number.js");
const slip = require("../public/withdrawal-slip.js");
const { allocNext, assignSlipOnSpec, stampHold } = require("../netlify/lib/ws-number");
const { approvePendingVrf, createMemoryStore } = require("../netlify/lib/approve-from-hold");

function fuelHold(over) {
  return Object.assign(
    {
      no: "40",
      vrfNo: "6453",
      date: "2026-12-01",
      kind: "fuel-issue",
      veh: "BH-08",
      work: "FUEL-RES",
      supplier: "FUEL RESERVE",
      project: "Yard",
      budget: 4800,
      requestedBy: "Fixture Driver",
      status: "Requested",
      approvedBudget: null,
      approvedBy: "",
      approvedAt: "",
      decisionNote: "",
      vrfs: [],
      draftLines: [
        {
          cat: "Fuel — Diesel",
          item: "Diesel",
          qty: 80,
          price: 60,
          unit: "liters",
          liters: 80,
          supplier: "FUEL RESERVE",
          work: "FUEL-RES",
        },
      ],
      draftPurpose: "drum dispense",
      draftOdo: "1250",
    },
    over || {}
  );
}

function seed(holds, ledgerRows) {
  const list = holds || [fuelHold()];
  return {
    "reserves/index": { years: ["2026"] },
    "reserves/2026": { year: "2026", rows: list },
    "ledger/index": { months: ["2026-12"] },
    "ledger/2026-12": { month: "2026-12", rows: ledgerRows || [] },
    "config/app": {
      nextVrf: 7000,
      pass: null,
      fuel: null,
      varianceTol: 0.1,
      nextReserve: 50,
      driveFolder: "",
    },
    "master/vehicles": { rows: [{ code: "BH-08", desc: "Fixture backhoe" }] },
    "master/parts": { rows: [{ cat: "Fuel — Diesel", sub: "Fuel" }] },
  };
}

async function approve(store, vrf) {
  return approvePendingVrf(
    store,
    { vrf: vrf, approvedBy: "Jeffrey James M. Corro" },
    { now: "2026-12-02T08:00:00+08:00" }
  );
}

describe("withdrawal slip numbers", () => {
  it("pads to four digits and grows past 9999", () => {
    assert.equal(ws.formatWsNo(1), "WS-0001");
    assert.equal(ws.formatWsNo(4), "WS-0004");
    assert.equal(ws.formatWsNo(10000), "WS-10000");
    assert.equal(ws.parseWsSeq("ws-0007"), 7);
    assert.equal(ws.canonicalWsNo("WS-7"), "WS-0007");
  });

  it("assigns the next number when a fuel-reserve VRF is approved and keeps it", async () => {
    const store = createMemoryStore(seed());
    const first = await approve(store, "6453");
    assert.equal(first.wsNo, "WS-0001");
    const year = store._docs["reserves/2026"];
    const hold = year.rows.find((row) => String(row.vrfNo) === "6453");
    assert.equal(hold.wsNo, "WS-0001");
    assert.equal(hold.status, "Approved");
    const lines = store._docs["ledger/2026-12"].rows.filter((row) => String(row.vrf) === "6453");
    assert.ok(lines.length > 0);
    assert.ok(lines.every((row) => row.wsNo === "WS-0001"));
    const again = await approve(store, "6453");
    assert.equal(again.wsNo, "WS-0001");
    assert.equal(store._docs["config/ws-counter"].seq, 1);
    const holdAgain = store._docs["reserves/2026"].rows.find((row) => String(row.vrfNo) === "6453");
    assert.equal(holdAgain.wsNo, "WS-0001");
  });

  it("does not number a parts VRF, and numbers an already-approved fuel reserve that has no slip", async () => {
    const job = fuelHold({
      no: "12",
      vrfNo: "5812",
      kind: "job",
      work: "PM",
      supplier: "315",
      draftLines: [{ cat: "FILTER — Oil", item: "Oil filter", qty: 1, price: 12500, unit: "pc", supplier: "315", work: "PM" }],
    });
    const store = createMemoryStore(seed([job]));
    const out = await approve(store, "5812");
    assert.equal(out.wsNo, undefined);
    assert.equal(store._docs["config/ws-counter"], undefined);

    const old = fuelHold({ no: "41", vrfNo: "6400", status: "Approved", approvedBy: "Jeffrey James M. Corro", approvedAt: "2026-11-01T00:00:00+08:00" });
    const healed = createMemoryStore(seed([old]));
    const heal = await approve(healed, "6400");
    assert.equal(heal.healed, true);
    assert.equal(heal.wsNo, "WS-0001");
    assert.equal(healed._docs["config/ws-counter"].seq, 1);
    const saved = healed._docs["reserves/2026"].rows.find((row) => String(row.vrfNo) === "6400");
    assert.equal(saved.wsNo, "WS-0001");
    const healedLines = healed._docs["ledger/2026-12"].rows.filter((row) => String(row.vrf) === "6400");
    assert.ok(healedLines.length > 0);
    assert.ok(healedLines.every((row) => row.wsNo === "WS-0001"));
    const healAgain = await approve(healed, "6400");
    assert.equal(healAgain.wsNo, "WS-0001");
    assert.equal(healed._docs["config/ws-counter"].seq, 1);
  });

  it("numbers an approved fuel-reserve save that has no slip and keeps one that is already stored", async () => {
    let calls = 0;
    const io = {
      async allocWsRpc() {
        calls += 1;
        return { seq: calls, from: calls, to: calls };
      },
      async slipPriors() {
        return {
          reserve: {
            no: "480",
            vrfNo: "6494",
            status: "Approved",
            work: "FUEL-RES",
            supplier: "FUEL RESERVE",
            kind: "fuel-issue",
          },
          rows: [],
        };
      },
    };
    const spec = {
      kind: "reserve",
      year: "2026",
      vrf: "6494",
      reserve: {
        no: "480",
        vrfNo: "6494",
        status: "Approved",
        wsNo: "WS-0099",
        work: "FUEL-RES",
        supplier: "FUEL RESERVE",
        kind: "fuel-issue",
      },
      rows: [{ vrf: "6494", work: "FUEL-RES", supplier: "FUEL RESERVE" }],
    };
    const wsNo = await assignSlipOnSpec(spec, io);
    assert.equal(calls, 1);
    assert.equal(wsNo, "WS-0001");
    assert.equal(spec.reserve.wsNo, "WS-0001");
    assert.equal(spec.rows[0].wsNo, "WS-0001");

    let again = 0;
    const keptIo = {
      async allocWsRpc() {
        again += 1;
        throw new Error("must not allocate");
      },
      async slipPriors() {
        return {
          reserve: { no: "480", status: "Approved", wsNo: "WS-0004", work: "FUEL-RES", supplier: "FUEL RESERVE" },
          rows: [{ vrf: "6494", wsNo: "WS-0004", work: "FUEL-RES", supplier: "FUEL RESERVE" }],
        };
      },
    };
    const bundle = {
      kind: "bundle",
      vrf: "6494",
      reserve: { no: "480", status: "Approved", wsNo: "WS-0099", work: "FUEL-RES", supplier: "FUEL RESERVE" },
      rows: [{ vrf: "6494", wsNo: "WS-0099", work: "FUEL-RES", supplier: "FUEL RESERVE" }],
    };
    const kept = await assignSlipOnSpec(bundle, keptIo);
    assert.equal(again, 0);
    assert.equal(kept, "WS-0004");
    assert.equal(bundle.reserve.wsNo, "WS-0004");
    assert.equal(bundle.rows[0].wsNo, "WS-0004");

    const viewing = ws.planSlip({
      assign: false,
      prior: { status: "Approved", work: "FUEL-RES", supplier: "FUEL RESERVE" },
      hold: { status: "Approved", work: "FUEL-RES", supplier: "FUEL RESERVE" },
      rows: [],
    });
    assert.equal(viewing.allocate, false);
    assert.equal(viewing.wsNo, "");
    const parts = ws.planSlip({
      assign: true,
      prior: { status: "Approved", work: "PM", supplier: "315" },
      hold: { status: "Approved", work: "PM", supplier: "315" },
      rows: [{ work: "PM", supplier: "315" }],
    });
    assert.equal(parts.allocate, false);
  });

  it("gives concurrent approvals different numbers", async () => {
    let seq = 0;
    const gate = { chain: Promise.resolve() };
    const io = {
      async allocWsRpc() {
        const wait = gate.chain;
        let release;
        gate.chain = new Promise((resolve) => {
          release = resolve;
        });
        await wait;
        seq += 1;
        const n = seq;
        release();
        return { seq: n, from: n, to: n };
      },
    };
    const holds = [1, 2, 3, 4, 5, 6, 7, 8].map((n) =>
      fuelHold({ no: String(40 + n), vrfNo: String(6500 + n), status: "Approved" })
    );
    const numbers = await Promise.all(
      holds.map((hold) => stampHold(hold, [], { io: io, assign: true, prior: { status: "Requested" } }))
    );
    assert.equal(new Set(numbers).size, numbers.length);
    assert.deepEqual(numbers.slice().sort(), ["WS-0001", "WS-0002", "WS-0003", "WS-0004", "WS-0005", "WS-0006", "WS-0007", "WS-0008"]);
  });

  it("retries a compare-and-swap counter instead of handing out one number twice", async () => {
    const doc = { data: { seq: 0 }, updated_at: "t0" };
    let conflicts = 0;
    const io = {
      async getRecord() {
        return { data: Object.assign({}, doc.data), updated_at: doc.updated_at };
      },
      async cas(collection, id, data, updatedAt) {
        if (updatedAt !== doc.updated_at) {
          const err = new Error("conflict");
          err.code = "conflict";
          err.statusCode = 409;
          throw err;
        }
        if (conflicts < 1) {
          conflicts += 1;
          const err = new Error("conflict");
          err.code = "conflict";
          err.statusCode = 409;
          throw err;
        }
        doc.data = data;
        doc.updated_at = "t" + (Number(String(doc.updated_at).replace(/\D/g, "")) + 1);
        return { updated_at: doc.updated_at };
      },
      async set() {
        throw new Error("set must not bypass the compare-and-swap");
      },
    };
    const a = allocNext(io);
    const b = allocNext(io);
    const got = (await Promise.all([a, b])).slice().sort();
    assert.deepEqual(got, ["WS-0001", "WS-0002"]);
    assert.equal(doc.data.seq, 2);
  });

  it("keeps the number when the VRF is cancelled and prints VOID", async () => {
    const store = createMemoryStore(seed());
    await approve(store, "6453");
    const hold = store._docs["reserves/2026"].rows.find((row) => String(row.vrfNo) === "6453");
    hold.status = "Cancelled";
    hold.cancelledAt = "2026-12-02T09:00:00+08:00";
    const kept = await stampHold(hold, store._docs["ledger/2026-12"].rows, { io: store, assign: true, prior: hold });
    assert.equal(kept, "WS-0001");
    assert.equal(hold.wsNo, "WS-0001");
    assert.equal(store._docs["config/ws-counter"].seq, 1);
    const model = slip.slipModel(Object.assign({}, hold, { vrf: "6453", status: "Cancelled", wsNo: "WS-0001", rows: hold.draftLines }));
    const html = slip.slipInner(model);
    assert.equal(model.voided, true);
    assert.equal(model.wsText, "WS-0001");
    assert.match(html, /Withdrawal Slip No\./);
    assert.match(html, /WS-0001/);
    assert.match(html, /class="vvoid"/);
    assert.match(html, /VOID/);
    const missing = slip.slipModel({
      vrf: "6400",
      status: "Approved",
      work: "FUEL-RES",
      supplier: "FUEL RESERVE",
      rows: [{ cat: "Fuel — Diesel", supplier: "FUEL RESERVE", work: "FUEL-RES", qty: 40, unit: "liters", price: 60 }],
    });
    assert.equal(missing.wsText, "No slip no.");
    assert.equal(missing.wsNo, "");
    assert.match(slip.slipInner(missing), /No slip no\./);
    assert.equal(ws.slipInfo({ vrf: "6400", status: "Approved", work: "FUEL-RES", supplier: "FUEL RESERVE" }).text, "No slip no.");
    assert.equal(ws.slipInfo({ vrf: "6400", status: "Requested", work: "FUEL-RES", supplier: "FUEL RESERVE" }).text, "");
  });

  it("does not renumber when a number is already stored", () => {
    const plan = ws.planSlip({
      assign: true,
      prior: { status: "Approved", wsNo: "WS-0004", work: "FUEL-RES", supplier: "FUEL RESERVE" },
      hold: { status: "Approved", wsNo: "WS-0099", work: "FUEL-RES", supplier: "FUEL RESERVE" },
      rows: [{ wsNo: "WS-0099", supplier: "FUEL RESERVE", work: "FUEL-RES" }],
    });
    assert.equal(plan.allocate, false);
    assert.equal(plan.wsNo, "WS-0004");
    const fresh = ws.planSlip({
      assign: true,
      prior: { status: "Requested", work: "FUEL-RES", supplier: "FUEL RESERVE" },
      hold: { status: "Approved", wsNo: "WS-0099", work: "FUEL-RES", supplier: "FUEL RESERVE" },
      rows: [],
    });
    assert.equal(fresh.allocate, true);
    assert.equal(fresh.wsNo, "");
  });

  it("backfill numbers the four open reserves in approval order and is idempotent", () => {
    const records = [
      { vrf: "6476", status: "Approved", approvedAt: "2026-12-02T10:00:00+08:00" },
      { vrf: "6453", status: "Approved", approvedAt: "2026-12-01T08:00:00+08:00" },
      { vrf: "6469", status: "Approved", approvedAt: "2026-12-01T12:00:00+08:00" },
      { vrf: "6473", status: "Approved", approvedAt: "2026-12-02T09:00:00+08:00" },
      { vrf: "9999", status: "Approved", approvedAt: "2026-12-01T01:00:00+08:00" },
    ];
    const plan = ws.planBackfill(records, { seq: 0 });
    assert.deepEqual(
      plan.changes.map((row) => row.vrf + " " + row.wsNo),
      ["6453 WS-0001", "6469 WS-0002", "6473 WS-0003", "6476 WS-0004"]
    );
    assert.equal(plan.counterBefore, 0);
    assert.equal(plan.counterAfter, 4);
    const stamped = records.map((row) => {
      const change = plan.changes.find((item) => item.vrf === row.vrf);
      return Object.assign({}, row, change ? { wsNo: change.wsNo } : {});
    });
    const again = ws.planBackfill(stamped, { seq: plan.counterAfter });
    assert.equal(again.changes.length, 0);
    assert.equal(again.counterAfter, 4);
    assert.equal(again.counterChanges, false);
    assert.ok(again.notes.every((note) => note.action === "keep"));

    const closed = ws.planBackfill(
      [
        { vrf: "6453", status: "Closed", approvedAt: "2026-12-01T08:00:00+08:00", liquidatedAt: "2026-12-03" },
        { vrf: "6469", status: "Approved", approvedAt: "2026-12-01T12:00:00+08:00" },
        { vrf: "6473", status: "Approved", approvedAt: "2026-12-02T09:00:00+08:00", wsNo: "WS-0002" },
        { vrf: "6476", status: "Approved", approvedAt: "2026-12-02T10:00:00+08:00" },
      ],
      { seq: 0 }
    );
    assert.equal(closed.notes.find((note) => note.vrf === "6453").action, "skip");
    assert.equal(closed.notes.find((note) => note.vrf === "6473").action, "keep");
    assert.equal(closed.notes.find((note) => note.vrf === "6473").wsNo, "WS-0002");
    const assigned = closed.changes.map((row) => row.wsNo);
    assert.ok(!assigned.includes("WS-0002"));
    assert.deepEqual(assigned, ["WS-0001", "WS-0003"]);
  });

  it("the backfill script stays dry and does not embed a secret", () => {
    const file = fs.readFileSync(path.join(__dirname, "../scripts/backfill-ws-numbers.mjs"), "utf8");
    assert.match(file, /--apply/);
    assert.match(file, /6453/);
    assert.doesNotMatch(file, /eyJ[A-Za-z0-9_-]{20,}/);
    assert.doesNotMatch(file, /supabase\.co/);
    const sql = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20261202000001_motorpool_ws_counter.sql"), "utf8");
    assert.match(sql, /on conflict \(collection, id\) do update/i);
    assert.match(sql, /ws-counter/);
    assert.match(sql, /motorpool_docs/);
    const env = Object.assign({}, process.env);
    delete env.SUPABASE_URL;
    delete env.NEXT_PUBLIC_SUPABASE_URL;
    delete env.SUPABASE_SERVICE_ROLE_KEY;
    delete env.SUPABASE_SERVICE_ROLE;
    const dry = spawnSync(process.execPath, ["scripts/backfill-ws-numbers.mjs"], {
      cwd: path.join(__dirname, ".."),
      env: env,
      encoding: "utf8",
    });
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /Nothing was read or written/);
    const apply = spawnSync(process.execPath, ["scripts/backfill-ws-numbers.mjs", "--apply"], {
      cwd: path.join(__dirname, ".."),
      env: env,
      encoding: "utf8",
    });
    assert.equal(apply.status, 2);
    assert.match(apply.stdout, /Nothing was read or written/);
  });

  it("shows the slip number on the log, the VRF sheet, and the reserve withdrawals", () => {
    const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
    assert.match(html, /<script src="\/ws-number\.js"><\/script>/);
    assert.match(html, /slipInfoFor\(v\)/);
    assert.match(html, /data-slip-no/);
    assert.match(html, /Export CSV/);
    assert.match(html, /ack\.wsNo/);
    const log = html.slice(html.indexOf("function vrfLogView()"), html.indexOf("function partsView()"));
    assert.match(log, /slipInfoFor\(v\)/);
    const reserve = html.slice(html.indexOf("function openReserve(no,asApprover)"), html.indexOf("function approveView()"));
    assert.match(reserve, /Slip/);
    assert.match(reserve, /slipInfoFor\(r\)/);
    const fuel = html.slice(html.indexOf("function fuelView()"), html.indexOf("function downView()"));
    assert.match(fuel, /Slip/);
  });
});
