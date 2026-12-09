"use strict";

/* VRF 6521 (2026-12-09): a second liquidation appended a copy of the fuel
   line because the page still looked open and seed mode concatenates. */
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const V = require("../public/vrf-liquidation");
const { mergeLedgerRows } = require("../netlify/lib/doc-merge");

const FIRST_AT = "2026-12-09T02:16:00.000Z";
const SECOND_AT = "2026-12-09T03:40:00.000Z";

function fuelLine(over) {
  return Object.assign(
    {
      month: "2026-12",
      date: "2026-12-09",
      vrf: "6521",
      veh: "SV-12",
      cat: "Fuel — Diesel",
      item: "Fuel",
      qty: 35.91,
      price: 83.8,
      total: 3009.26,
      liters: 35.91,
      unit: "liters",
      reserve: "507",
      vstatus: "Variance pending",
      liq: {
        at: FIRST_AT,
        by: "brinneshiel",
        note: "na full tank na",
        outcome: "bought",
        variancePending: true,
        varianceExplanation: "na full tank na",
        varianceAmount: -290.74,
      },
    },
    over || {}
  );
}

describe("a second liquidation replaces lines instead of appending them", () => {
  it("treats variance pending and closed lines as a liquidation", () => {
    assert.equal(V.rowIsLiquidation(fuelLine()), true);
    assert.equal(V.rowIsLiquidation(fuelLine({ vstatus: "Closed", liq: { at: FIRST_AT, outcome: "bought" } })), true);
    assert.equal(V.rowIsLiquidation({ vrf: "6521", vstatus: "Open", total: 3300 }), false);
    assert.equal(V.rowIsLiquidation({ vrf: "6521", vstatus: "Requested", src: "reserve-hold" }), false);
  });

  it("keeps append for the first lines and for an ordinary extra line", () => {
    assert.equal(V.ledgerLiquidationWriteMode([], [fuelLine()], "append"), "append");
    const open = { vrf: "6521", vstatus: "Open", total: 3300 };
    assert.equal(V.ledgerLiquidationWriteMode([open], [{ vrf: "6521", cat: "Oil", total: 100 }], "append"), "append");
    assert.equal(V.ledgerLiquidationWriteMode([open], [fuelLine()], "replace"), "replace");
  });

  it("replaces when a liquidation arrives for a VRF that already has lines", () => {
    const open = { vrf: "6521", vstatus: "Open", cat: "Fuel — Diesel", total: 3300 };
    assert.equal(V.ledgerLiquidationWriteMode([open], [fuelLine()], "append"), "replace");
    assert.equal(V.ledgerLiquidationWriteMode([fuelLine()], [fuelLine({ liq: { at: SECOND_AT, outcome: "bought", variancePending: true } })], "append"), "replace");
    const closed = fuelLine({ vstatus: "Closed", liq: { at: FIRST_AT, by: "brinneshiel", outcome: "bought" } });
    assert.equal(V.ledgerLiquidationWriteMode([closed], [closed], "append"), "replace");
    const hold = { vrf: "6521", vstatus: "Requested", src: "reserve-hold", total: 3300 };
    assert.equal(V.ledgerLiquidationWriteMode([hold], [fuelLine()], "append"), "replace");
  });

  it("folds a second append into the same VRF and leaves the next VRF alone", () => {
    const other = { vrf: "6520", vstatus: "Open", total: 10 };
    const first = fuelLine();
    const second = fuelLine({ liq: { at: SECOND_AT, by: "brinneshiel", outcome: "bought", variancePending: true } });
    const month = mergeLedgerRows([other, first, fuelLine()], "6521", [second], "append");
    const mine = month.filter((row) => row && row.vrf === "6521");
    assert.equal(mine.length, 1);
    assert.equal(mine[0].liq.at, SECOND_AT);
    assert.equal(month.filter((row) => row && row.vrf === "6520").length, 1);
    const closed = fuelLine({ vstatus: "Closed", liq: { at: FIRST_AT, outcome: "bought" } });
    const again = mergeLedgerRows([closed], "6521", [fuelLine({ vstatus: "Closed", liq: { at: SECOND_AT, outcome: "bought" } })], "append");
    assert.equal(again.length, 1);
    assert.equal(again[0].vstatus, "Closed");
    assert.equal(again[0].liq.at, SECOND_AT);
  });
});

describe("saveLedgerVrf refuses to store a second copy", () => {
  const saved = {};
  let store;
  beforeEach(() => {
    ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE", "SUPABASE_SERVICE_ROLE_KEY"].forEach((k) => {
      saved[k] = process.env[k];
    });
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE = "test-only-not-a-secret";
    saved.fetch = global.fetch;
    store = {};
    global.fetch = async (url, opts) => {
      const u = new URL(String(url));
      const id = decodeURIComponent((u.searchParams.get("id") || "").replace(/^eq\./, ""));
      if (opts.method === "GET") {
        if (u.pathname.endsWith("/motorpool_docs")) {
          return { ok: true, status: 200, text: async () => "[]" };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify(store[id] ? [store[id]] : []) };
      }
      if (opts.method === "PATCH") {
        store[id] = Object.assign({}, store[id], JSON.parse(opts.body), { updated_at: "t2" });
        return { ok: true, status: 200, text: async () => JSON.stringify([store[id]]) };
      }
      const body = JSON.parse(opts.body);
      store[body.id] = Object.assign({ updated_at: "t1" }, body);
      return { ok: true, status: 201, text: async () => "" };
    };
  });
  afterEach(() => {
    global.fetch = saved.fetch;
    Object.keys(saved).forEach((k) => {
      if (k === "fetch") return;
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    });
  });

  function record(rows) {
    store["ledger:6521"] = {
      id: "ledger:6521",
      kind: "ledger",
      reserve_no: "507",
      vrf_no: "6521",
      live: false,
      year: "2026",
      month: "2026-12",
      updated_at: "t1",
      data: { month: "2026-12", vrf: "6521", rev: 1, rows: rows },
    };
  }

  it("replaces a variance-pending line when append brings the same purchase again", async () => {
    const db = require("../netlify/lib/supabase");
    record([fuelLine(), fuelLine()]);
    const second = fuelLine({ liq: { at: SECOND_AT, by: "brinneshiel", outcome: "bought", variancePending: true, varianceExplanation: "na full tank na" } });
    const out = await db.saveLedgerVrf({ vrf: "6521", month: "2026-12", mode: "append", rows: [second] });
    assert.equal(out.mode, "replace");
    assert.equal(out.wrote, true);
    const rows = store["ledger:6521"].data.rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].vstatus, "Variance pending");
    assert.equal(rows[0].liq.at, SECOND_AT);
    assert.ok(Math.abs(rows[0].total - 3009.26) < 0.05);
  });

  it("replaces an already closed liquidation instead of concatenating", async () => {
    const db = require("../netlify/lib/supabase");
    const closed = fuelLine({ vstatus: "Closed", liq: { at: FIRST_AT, by: "brinneshiel", outcome: "bought" } });
    record([closed]);
    const next = fuelLine({
      qty: 30,
      total: 2500,
      price: 83.333333,
      vstatus: "Closed",
      liq: { at: SECOND_AT, by: "brinneshiel", outcome: "bought" },
    });
    const out = await db.saveLedgerVrf({ vrf: "6521", month: "2026-12", mode: "append", rows: [next] });
    assert.equal(out.mode, "replace");
    assert.equal(store["ledger:6521"].data.rows.length, 1);
    assert.equal(store["ledger:6521"].data.rows[0].vstatus, "Closed");
    assert.equal(store["ledger:6521"].data.rows[0].qty, 30);
    assert.equal(store["ledger:6521"].data.rows[0].liq.at, SECOND_AT);
  });

  it("still appends a non-liquidation line onto an open VRF", async () => {
    const db = require("../netlify/lib/supabase");
    record([{ vrf: "6521", vstatus: "Open", cat: "Belt", total: 100, month: "2026-12" }]);
    const out = await db.saveLedgerVrf({
      vrf: "6521",
      month: "2026-12",
      mode: "append",
      rows: [{ vrf: "6521", vstatus: "Open", cat: "Oil", total: 40, month: "2026-12" }],
    });
    assert.equal(out.mode, "append");
    assert.equal(store["ledger:6521"].data.rows.length, 2);
  });

  it("appends the first open line onto an empty ledger", async () => {
    const db = require("../netlify/lib/supabase");
    const out = await db.saveLedgerVrf({
      vrf: "6521",
      month: "2026-12",
      mode: "append",
      rows: [{ vrf: "6521", vstatus: "Open", cat: "Belt", total: 100, month: "2026-12" }],
    });
    assert.equal(out.mode, "append");
    assert.equal(store["ledger:6521"].data.rows.length, 1);
    assert.equal(store["ledger:6521"].data.rows[0].vstatus, "Open");
  });
});

describe("the page asks the shared ledger before seeding a second copy", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");

  it("bumps the build and replaces when the live ledger already has the VRF", () => {
    assert.match(html, /var BUILD = "2026-12-09 e"/);
    assert.match(html, /async function livePostedLedgerCount/);
    assert.match(html, /if\(liveHits>0\) plan="update"/);
    assert.match(html, /ack\.mode==="replace"/);
    assert.match(html, /await appendLedger\(seedMonths\[si\], byMk\[seedMonths\[si\]\]\)/);
    assert.doesNotMatch(html, /mayPrint\s*=/);
  });
});
