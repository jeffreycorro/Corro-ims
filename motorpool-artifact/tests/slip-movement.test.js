"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("path");
const { spawnSync } = require("node:child_process");
const stock = require("../public/stock-fifo.js");
const slipNo = require("../public/slip-number.js");
const paper = require("../public/movement-slip.js");
const { allocSeries } = require("../netlify/lib/slip-number");
const { applyClientMerge } = require("../netlify/lib/doc-merge");
const { approvePendingVrf, createMemoryStore } = require("../netlify/lib/approve-from-hold");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const wsSql = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20261202000001_motorpool_ws_counter.sql"), "utf8");
const slipSql = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20261202000002_motorpool_slip_counter.sql"), "utf8");

function memIo(extra) {
  const store = createMemoryStore({});
  store.slipPriors = extra && extra.slipPriors ? extra.slipPriors : async function () { return { reserve: null, rows: [] }; };
  return store;
}

describe("slip allocator", () => {
  it("gives each series its own sequence and does not touch the WS counter", async () => {
    const io = memIo();
    const [a, b] = await Promise.all([allocSeries(io, "IWS"), allocSeries(io, "IWS")]);
    assert.deepEqual([a, b].sort(), ["IWS-0001", "IWS-0002"]);
    const [rs, frs] = await Promise.all([allocSeries(io, "RS"), allocSeries(io, "FRS")]);
    assert.equal(rs, "RS-0001");
    assert.equal(frs, "FRS-0001");
    const again = await allocSeries(io, "RS");
    assert.equal(again, "RS-0002");
    assert.equal(io._docs["config/iws-counter"].seq, 2);
    assert.equal(io._docs["config/rs-counter"].seq, 2);
    assert.equal(io._docs["config/frs-counter"].seq, 1);
    assert.equal(io._docs["config/ws-counter"], undefined);
    await assert.rejects(() => allocSeries(io, "WS"), /motorpool_alloc_ws_no/);
  });

  it("keeps the existing WS function and locks one row per series", () => {
    assert.match(wsSql, /function public\.motorpool_alloc_ws_no/);
    assert.match(wsSql, /'ws-counter'/);
    assert.doesNotMatch(slipSql, /create or replace function public\.motorpool_alloc_ws_no/i);
    assert.match(slipSql, /function public\.motorpool_alloc_slip_no/);
    assert.match(slipSql, /on conflict \(collection, id\) do update/i);
    assert.match(slipSql, /iws-counter/);
    assert.match(slipSql, /rs-counter/);
    assert.match(slipSql, /frs-counter/);
    assert.match(slipSql, /ws-counter/);
    assert.match(slipSql, /unknown slip series/);
  });
});

describe("receiving lots", () => {
  const key = function (row) { return row.cat + "|" + row.item; };
  const vrfIn = {
    date: "2026-01-01", vrf: "100", veh: "AV", work: "STOCK", cat: "Oil Filter", item: "C-115",
    qty: 10, price: 100, total: 1000, supplier: "Shop", vstatus: "Open", rsNo: "RS-0001"
  };

  it("adds a manual receipt to on-hand and FIFO cost", () => {
    const lines = stock.foldReceipts([], [{
      id: "r1", date: "2026-03-01", cat: "Oil Filter", item: "C-115", qty: 4, unit: "pc",
      price: 50, total: 200, supplier: "Shop", rsNo: "RS-0008", status: "Received"
    }]);
    const rows = stock.inventorySummary(lines, key);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].inQty, 4);
    assert.equal(rows[0].onHand, 4);
    assert.equal(rows[0].onHandValue, 200);
    const quote = stock.quoteStore(lines, key, "Oil Filter|C-115", 1, 0);
    assert.equal(quote.cost, 50);
  });

  it("does not count a receipt twice when the VRF line is already in stock", () => {
    const folded = stock.foldReceipts([vrfIn], [{
      id: "r2", date: "2026-01-02", reference: "VRF 100", cat: "Oil Filter", item: "C-115",
      qty: 10, price: 100, total: 1000, supplier: "Shop", rsNo: "RS-0099", status: "Received"
    }]);
    const rows = stock.inventorySummary(folded, key);
    assert.equal(rows[0].inQty, 10);
    assert.equal(rows[0].onHandValue, 1000);
    assert.equal(folded.length, 1);
  });

  it("voiding a receipt reverses the quantity and keeps the number", () => {
    const live = { id: "r3", date: "2026-04-01", cat: "Belt", item: "Fan belt", qty: 2, price: 80, total: 160, supplier: "Shop", rsNo: "RS-0003", status: "Received" };
    const before = stock.inventorySummary(stock.foldReceipts([], [live]), key);
    assert.equal(before[0].onHand, 2);
    const voided = slipNo.voidReceipt(live, "2026-04-02");
    assert.equal(voided.rsNo, "RS-0003");
    assert.equal(voided.status, "Void");
    const after = stock.inventorySummary(stock.foldReceipts([], [voided]), key);
    assert.equal(after.length, 0);
  });
});

describe("movement slips", () => {
  it("prints an inventory withdrawal with the number and the three signature lines", () => {
    const model = paper.slipModel("IWS", {
      vrf: "7001", date: "2026-12-02", status: "Approved", veh: "DT-01", project: "Fixture Project",
      supplier: "MOTORPOOL INVENTORY", iwsNo: "IWS-0001", approvedBy: "Jeffrey",
      receivedBy: "Fixture Receiver",
      rows: [{ cat: "Oil Filter", item: "C-115", qty: 2, unit: "pc", price: 100, total: 200, supplier: "MOTORPOOL INVENTORY", veh: "DT-01" }]
    });
    const doc = paper.slipDocument("IWS", model);
    assert.equal(paper.mayPrint("IWS", { status: "Approved", vrf: "7001", supplier: "MOTORPOOL INVENTORY", rows: model.lines, work: "" }).ok, true);
    assert.equal(paper.mayPrint("IWS", { status: "Requested", vrf: "7001", rows: [{ supplier: "MOTORPOOL INVENTORY", cat: "Oil Filter", item: "C-115", veh: "DT-01" }] }).ok, false);
    const voided = paper.mayPrint("IWS", { status: "Cancelled", vrf: "7001", iwsNo: "IWS-0001", rows: [{ supplier: "MOTORPOOL INVENTORY", cat: "Belt", item: "Fan belt", veh: "DT-01" }] });
    assert.equal(voided.ok, true);
    assert.equal(voided.voided, true);
    assert.match(doc, /CORRO CONST\. DEVELOPMENT AND TRADE CORPORATION/);
    assert.match(doc, /15 First Street, La Guardia, Lahug, Cebu City, Cebu 6000 · \(032\) 324 1790 · 0917 323 4915 · admin@corcondev\.com/);
    assert.match(doc, /<img class="vlogo" src="data:image\/jpeg;base64,/);
    assert.match(doc, /<img class="viso" src="data:image\/jpeg;base64,[^"]+" alt="ISO 9001:2015 certified/);
    assert.match(doc, /data-form-no="R94"/);
    assert.match(doc, /Rev\. No\.<\/span><span class="v">1\.0/);
    assert.match(doc, /Effective<\/span><span class="v">07 Dec 2026/);
    assert.match(doc, /Controlled form · Corro Const\. Development &amp; Trade Corporation · ISO 9001:2015 Cert\. PH1504/);
    assert.match(doc, /Inventory<br>withdrawal slip/);
    assert.match(doc, /Inventory Withdrawal Slip No\./);
    assert.match(doc, /IWS-0001/);
    assert.match(doc, /C-115/);
    assert.match(doc, /Issued by/);
    assert.match(doc, /Received by/);
    assert.match(doc, /Approved by/);
    assert.match(doc, /class="vno"/);
  });

  it("prints a receiving slip with RS at the top right", () => {
    const row = {
      source: "receipt", status: "Received", rsNo: "RS-0001", date: "2026-12-02",
      cat: "Oil Filter", item: "C-115", qty: 4, unit: "pc", price: 50, total: 200,
      supplier: "Fixture Shop", reference: "PO-19", receivedBy: "Fixture Receiver", notes: "Drum 2"
    };
    const doc = paper.slipDocument("RS", row);
    assert.equal(paper.mayPrint("RS", row).ok, true);
    assert.match(doc, /Receiving<br>slip/);
    assert.match(doc, /Receiving Slip No\./);
    assert.match(doc, /RS-0001/);
    assert.match(doc, /Checked by/);
    assert.match(doc, /Fixture Shop/);
    assert.match(doc, /PO-19/);
    const voided = paper.slipInner("RS", Object.assign({}, row, { voided: true, status: "Void" }));
    assert.match(voided, /class="vvoid"/);
    assert.match(voided, /VOID/);
    assert.match(voided, /RS-0001/);
  });

  it("prints a fuel drum delivery as FRS, not RS", () => {
    const entry = {
      vrf: "7100", status: "Approved", date: "2026-12-02", work: "FUEL-BULK", veh: "AV",
      supplier: "Iced Petron", frsNo: "FRS-0001", receivedBy: "Fixture Receiver",
      rows: [{ cat: "Fuel — Diesel", item: "Diesel", work: "FUEL-BULK", veh: "AV", qty: 200, unit: "liters", price: 60, total: 12000, supplier: "Iced Petron" }]
    };
    assert.equal(slipNo.qualifies("FRS", entry), true);
    assert.equal(slipNo.qualifies("RS", entry), false);
    const doc = paper.slipDocument("FRS", entry);
    assert.match(doc, /Fuel receiving<br>slip/);
    assert.match(doc, /Fuel Receiving Slip No\./);
    assert.match(doc, /FRS-0001/);
    assert.equal(paper.mayPrint("FRS", { status: "Requested", vrf: "7100", work: "FUEL-BULK", veh: "AV", rows: entry.rows }).ok, false);
  });
});

describe("approval assigns the movement slip and leaves WS alone", () => {
  function seed(hold) {
    return {
      "reserves/index": { years: ["2026"] },
      "reserves/2026": { year: "2026", rows: [hold] },
      "ledger/index": { months: ["2026-12"] },
      "ledger/2026-12": { month: "2026-12", rows: [] },
      "config/app": { nextVrf: 8000, pass: null, fuel: null, varianceTol: 0.1, nextReserve: 80, driveFolder: "" },
      "master/vehicles": { rows: [{ code: "DT-01", desc: "Fixture truck" }, { code: "AV", desc: "Store" }] },
      "master/parts": { rows: [{ cat: "Oil Filter", sub: "Filter" }, { cat: "Fuel — Diesel", sub: "Fuel" }] },
    };
  }

  it("numbers a MOTORPOOL INVENTORY approval IWS and does not take a WS", async () => {
    const hold = {
      no: "80", vrfNo: "7001", date: "2026-12-02", kind: "job", veh: "DT-01", work: "PM",
      supplier: "MOTORPOOL INVENTORY", project: "Yard", budget: 200, requestedBy: "Fixture Receiver",
      status: "Requested", draftLines: [
        { cat: "Oil Filter", item: "C-115", qty: 2, price: 100, unit: "pc", supplier: "MOTORPOOL INVENTORY", work: "PM" }
      ]
    };
    const store = createMemoryStore(seed(hold));
    const out = await approvePendingVrf(store, { vrf: "7001", approvedBy: "Jeffrey James M. Corro" }, { now: "2026-12-02T08:00:00+08:00" });
    assert.equal(out.iwsNo, "IWS-0001");
    assert.equal(out.wsNo, undefined);
    assert.equal(store._docs["config/ws-counter"], undefined);
    assert.equal(store._docs["config/iws-counter"].seq, 1);
    const saved = store._docs["reserves/2026"].rows.find((row) => String(row.vrfNo) === "7001");
    assert.equal(saved.iwsNo, "IWS-0001");
    const again = await approvePendingVrf(store, { vrf: "7001", approvedBy: "Jeffrey James M. Corro" }, { now: "2026-12-02T09:00:00+08:00" });
    assert.equal(again.iwsNo, "IWS-0001");
    assert.equal(store._docs["config/iws-counter"].seq, 1);
  });

  it("numbers a store purchase RS and a drum delivery FRS", async () => {
    const purchase = {
      no: "81", vrfNo: "7002", date: "2026-12-02", kind: "job", veh: "AV", work: "STOCK",
      supplier: "Fixture Shop", project: "Yard", budget: 400, requestedBy: "Fixture Receiver",
      status: "Requested", draftLines: [
        { cat: "Oil Filter", item: "C-115", qty: 4, price: 100, unit: "pc", supplier: "Fixture Shop", work: "STOCK", veh: "AV" }
      ]
    };
    const store = createMemoryStore(seed(purchase));
    const bought = await approvePendingVrf(store, { vrf: "7002", approvedBy: "Jeffrey James M. Corro" }, { now: "2026-12-02T08:00:00+08:00" });
    assert.equal(bought.rsNo, "RS-0001");
    assert.equal(bought.iwsNo, undefined);
    assert.equal(store._docs["config/ws-counter"], undefined);

    const drum = {
      no: "82", vrfNo: "7003", date: "2026-12-02", kind: "fuel-bulk", veh: "AV", work: "FUEL-BULK",
      supplier: "Iced Petron", project: "Yard", budget: 12000, requestedBy: "Fixture Receiver",
      status: "Requested", litres: 200, draftLines: [
        { cat: "Fuel — Diesel", item: "Diesel", qty: 200, price: 60, unit: "liters", liters: 200, supplier: "Iced Petron", work: "FUEL-BULK", veh: "AV" }
      ]
    };
    store._docs["reserves/2026"].rows.push(drum);
    const fuel = await approvePendingVrf(store, { vrf: "7003", approvedBy: "Jeffrey James M. Corro" }, { now: "2026-12-02T08:30:00+08:00" });
    assert.equal(fuel.frsNo, "FRS-0001");
    assert.equal(fuel.wsNo, undefined);
    const lines = [
      { date: "2026-12-02", vrf: "7003", veh: "AV", cat: "Fuel — Diesel", work: "FUEL-BULK", qty: 200, unit: "liters", price: 60, total: 12000, supplier: "Iced Petron", frsNo: "FRS-0001", vstatus: "Approved" }
    ];
    const mov = stock.fuelMovements({ lines: lines });
    assert.equal(mov.lots.length, 1);
    assert.equal(mov.lots[0].liters, 200);
    assert.equal(mov.lots[0].frsNo, "FRS-0001");
    const book = stock.fifoConsume(mov.lots, []);
    assert.equal(book.onHand, 200);
  });
});

describe("receipt save", () => {
  it("assigns RS on save, refuses a second lot for the same VRF line, and voids in place", async () => {
    const io = memIo({
      slipPriors: async function (_reserve, vrf) {
        if (String(vrf) !== "100") return { reserve: null, rows: [] };
        return {
          reserve: { rsNo: "RS-0004", status: "Approved" },
          rows: [{ vrf: "100", veh: "AV", work: "STOCK", cat: "Oil Filter", item: "C-115", qty: 10, price: 100, total: 1000, supplier: "Shop", vstatus: "Open", rsNo: "RS-0004" }]
        };
      }
    });
    const dup = await applyClientMerge({
      kind: "receipt",
      action: "save",
      row: { date: "2026-12-02", cat: "Oil Filter", item: "C-115", qty: 10, unit: "pc", price: 100, supplier: "Shop", reference: "100", receivedBy: "Fixture Receiver" }
    }, io);
    assert.equal(dup.duplicate, true);
    assert.equal(dup.rsNo, "RS-0004");
    assert.equal(dup.wrote, false);
    assert.equal(io._docs["ops/receipts"], undefined);

    const saved = await applyClientMerge({
      kind: "receipt",
      action: "save",
      row: { id: "rcpt-1", date: "2026-12-02", cat: "Belt", item: "Fan belt", qty: 3, unit: "pc", price: 40, supplier: "Shop", reference: "PO-9", receivedBy: "Fixture Receiver" }
    }, io);
    assert.equal(saved.rsNo, "RS-0001");
    assert.equal(saved.wrote, true);
    const again = await applyClientMerge({
      kind: "receipt",
      action: "save",
      row: { id: "rcpt-1", date: "2026-12-02", cat: "Belt", item: "Fan belt", qty: 3, unit: "pc", price: 40, supplier: "Shop", receivedBy: "Fixture Receiver" }
    }, io);
    assert.equal(again.action, "keep");
    assert.equal(again.rsNo, "RS-0001");
    assert.equal(io._docs["config/rs-counter"].seq, 1);
    const voided = await applyClientMerge({ kind: "receipt", action: "void", id: "rcpt-1", at: "2026-12-02T09:00:00+08:00" }, io);
    assert.equal(voided.row.status, "Void");
    assert.equal(voided.row.rsNo, "RS-0001");
    assert.equal(io._docs["ops/receipts"].rows.length, 1);
    const onHand = stock.inventorySummary(stock.foldReceipts([], io._docs["ops/receipts"].rows), function (row) { return row.cat + "|" + row.item; });
    assert.equal(onHand.length, 0);
  });
});

describe("IWS backfill", () => {
  it("numbers approved unliquidated inventory issues in approval order and skips receipts", () => {
    const plan = slipNo.planIwsBackfill([
      { vrf: "20", status: "Approved", approvedAt: "2026-12-02T10:00:00+08:00", supplier: "MOTORPOOL INVENTORY", veh: "DT-02", rows: [{ cat: "Belt", item: "Fan belt", supplier: "MOTORPOOL INVENTORY", veh: "DT-02" }] },
      { vrf: "10", status: "Approved", approvedAt: "2026-12-01T08:00:00+08:00", supplier: "MOTORPOOL INVENTORY", veh: "DT-01", rows: [{ cat: "Oil Filter", item: "C-115", supplier: "MOTORPOOL INVENTORY", veh: "DT-01" }] },
      { vrf: "11", status: "Closed", liquidatedAt: "2026-12-03", approvedAt: "2026-12-01T09:00:00+08:00", supplier: "MOTORPOOL INVENTORY", veh: "DT-01", rows: [{ supplier: "MOTORPOOL INVENTORY", cat: "Belt", item: "Fan belt", veh: "DT-01" }] },
      { vrf: "12", status: "Approved", approvedAt: "2026-12-01T07:00:00+08:00", supplier: "Shop", veh: "AV", work: "STOCK", rows: [{ cat: "Oil Filter", item: "C-115", veh: "AV", work: "STOCK", supplier: "Shop" }] },
    ], { seq: 0 });
    assert.deepEqual(plan.changes.map((row) => row.vrf + " " + row.iwsNo), ["10 IWS-0001", "20 IWS-0002"]);
    assert.equal(plan.counterAfter, 2);
    assert.equal(plan.notes.find((note) => note.vrf === "11").action, "skip");
    assert.equal(plan.notes.find((note) => note.vrf === "12").action, "skip");
    const stamped = [
      { vrf: "10", status: "Approved", approvedAt: "2026-12-01T08:00:00+08:00", iwsNo: "IWS-0001", supplier: "MOTORPOOL INVENTORY", veh: "DT-01", rows: [{ supplier: "MOTORPOOL INVENTORY", cat: "Oil Filter", item: "C-115", veh: "DT-01" }] },
      { vrf: "20", status: "Approved", approvedAt: "2026-12-02T10:00:00+08:00", iwsNo: "IWS-0002", supplier: "MOTORPOOL INVENTORY", veh: "DT-02", rows: [{ supplier: "MOTORPOOL INVENTORY", cat: "Belt", item: "Fan belt", veh: "DT-02" }] },
    ];
    const again = slipNo.planIwsBackfill(stamped, { seq: 2 });
    assert.equal(again.changes.length, 0);
    assert.equal(again.counterAfter, 2);
  });

  it("the backfill script stays dry, skips receipts, and has no secret", () => {
    const file = fs.readFileSync(path.join(__dirname, "../scripts/backfill-iws-numbers.mjs"), "utf8");
    assert.match(file, /--apply/);
    assert.match(file, /iws-counter/);
    assert.match(file, /Receipts are not/);
    assert.doesNotMatch(file, /eyJ[A-Za-z0-9_-]{20,}/);
    assert.doesNotMatch(file, /supabase\.co/);
    const env = Object.assign({}, process.env);
    delete env.SUPABASE_URL;
    delete env.NEXT_PUBLIC_SUPABASE_URL;
    delete env.SUPABASE_SERVICE_ROLE_KEY;
    delete env.SUPABASE_SERVICE_ROLE;
    const dry = spawnSync(process.execPath, ["scripts/backfill-iws-numbers.mjs"], {
      cwd: path.join(__dirname, ".."),
      env: env,
      encoding: "utf8",
    });
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /Nothing was read or written/);
    const apply = spawnSync(process.execPath, ["scripts/backfill-iws-numbers.mjs", "--apply"], {
      cwd: path.join(__dirname, ".."),
      env: env,
      encoding: "utf8",
    });
    assert.equal(apply.status, 2);
  });
});

describe("the page", () => {
  it("is build 2026-12-09 a and offers Receive items (IN) plus the slip scripts", () => {
    assert.match(html, /var BUILD = "2026-12-09 a"/);
    assert.match(html, /<script src="\/slip-number\.js"><\/script>/);
    assert.match(html, /<script src="\/movement-slip\.js"><\/script>/);
    assert.match(html, /data-receive-in/);
    assert.match(html, /Receive items \(IN\)/);
    assert.match(html, /function openStockCard/);
    assert.match(html, /function foldReceipts|storeLines\(\)/);
    assert.match(html, /data-movement-slip/);
    assert.match(html, /Export stock CSV/);
    assert.match(html, /Fuel receiving slip/);
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "../public/fuel-audit.js"), "utf8"), /movement-slip|Receive items/);
  });
});
