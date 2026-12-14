"use strict";

/* 12 and 14 Dec 2026: Grok approved VRF 6544 and 6545 by sending its own save
   (status Approved, no ledger lines). The save handler now finishes such an
   approval: the lines are posted and the fuel withdrawal slip is numbered. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { approvalCandidate, finishApproval } = require("../netlify/lib/approval-heal");
const { approvePendingVrf, createMemoryStore } = require("../netlify/lib/approve-from-hold");

function grokHold(extra) {
  return Object.assign({
    no: "531", vrfNo: "6545", status: "Approved", date: "2026-12-14",
    veh: "BH-08", work: "FUEL-RES", kind: "fuel-issue", project: "Danao Guinacot",
    litres: 80, budget: 6600, approvedBudget: 6600,
    approvedBy: "Jeffrey", approvedAt: "2026-12-14T10:01:25+08:00",
    decisionNote: "Approved. 80 L reserve for rental.",
    requestedBy: "Batas, Sophie V.", draftOdo: "3303.5", liquidatedAt: "", vrfs: [],
    draftLines: [{ cat: "Fuel — Diesel", item: "Fuel Reserve dispense", supplier: "FUEL RESERVE",
      qty: 80, unit: "L", price: 82.5, liters: 80, work: "FUEL-RES" }],
  }, extra || {});
}

describe("approvalCandidate", () => {
  it("picks up a save that marks a reserve Approved without its lines", () => {
    assert.equal(approvalCandidate({ kind: "bundle", reserve: { no: "531", status: "Approved", approvedBy: "Jeffrey" } }), "531");
    assert.equal(approvalCandidate({ kind: "reserve", year: "2026", reserve: { no: 530, status: "Approved" } }), "530");
    assert.equal(approvalCandidate({ reserve: { no: "9", status: "Approved" } }), "9");
  });

  it("leaves the Approve button's own save alone (month and lines ride with it)", () => {
    assert.equal(approvalCandidate({
      kind: "bundle", month: "2026-12", vrf: "6545", rows: [{ vrf: "6545" }],
      reserve: { no: "531", status: "Approved", vrfs: ["6545"] },
    }), "");
  });

  it("ignores saves that are not an approval", () => {
    assert.equal(approvalCandidate({ kind: "reserve", reserve: { no: "531", status: "Requested" } }), "");
    assert.equal(approvalCandidate({ kind: "receipt", reserve: { no: "531", status: "Approved" } }), "");
    assert.equal(approvalCandidate({ kind: "ledger", reserve: { no: "531", status: "Approved" } }), "");
    assert.equal(approvalCandidate({ kind: "bundle", reserve: { status: "Approved" } }), "");
    assert.equal(approvalCandidate(null), "");
  });
});

function deps(afterData, approveOut) {
  const calls = { approve: [] };
  return {
    calls,
    readRecord: async (id) => (id === "reserve:531" && afterData ? { id, vrf_no: "6545", data: afterData } : null),
    approve: async (body) => {
      calls.approve.push(body);
      return approveOut || { ok: true, healed: true, vrf: "6545", wsNo: "WS-0020", ledgerLines: 1 };
    },
  };
}
const requested = { data: { no: "531", status: "Requested" } };

describe("finishApproval", () => {
  it("posts a Requested → Approved save that left the VRF unposted", async () => {
    const d = deps(grokHold());
    const out = await finishApproval("531", requested, d);
    assert.deepEqual(d.calls.approve, [{ vrf: "RSV-531", approvedBy: "Jeffrey James M. Corro" }]);
    assert.equal(out.posted, true);
    assert.equal(out.vrf, "6545");
    assert.equal(out.wsNo, "WS-0020");
  });

  it("does nothing when the reserve was already Approved before the save", async () => {
    const d = deps(grokHold());
    const out = await finishApproval("531", { data: { status: "Approved" } }, d);
    assert.equal(out.skipped, "was_not_requested");
    assert.equal(d.calls.approve.length, 0);
  });

  it("does nothing when the save already posted the VRF", async () => {
    const d = deps(grokHold({ vrfs: ["6545"] }));
    const out = await finishApproval("531", requested, d);
    assert.equal(out.skipped, "posted");
    assert.equal(d.calls.approve.length, 0);
  });

  it("never completes an approval that does not name Jeffrey or Carmel", async () => {
    for (const who of ["Sophie Batas", "CEO policy", ""]) {
      const d = deps(grokHold({ approvedBy: who }));
      const out = await finishApproval("531", requested, d);
      assert.equal(out.skipped, "approver_not_named", who);
      assert.equal(d.calls.approve.length, 0);
    }
  });

  it("leaves liquidated, rejected and unnumbered reserves alone", async () => {
    for (const extra of [{ liquidatedAt: "2026-12-14" }, { status: "Rejected" }, { vrfNo: "" }]) {
      const d = deps(grokHold(extra));
      d.readRecord = async (id) => ({ id, vrf_no: null, data: grokHold(extra) });
      const out = await finishApproval("531", requested, d);
      assert.ok(out.skipped, JSON.stringify(extra));
      assert.equal(d.calls.approve.length, 0);
    }
  });

  it("reports 'posted' when the approve module finds the lines already there", async () => {
    const d = deps(grokHold(), { ok: true, already: true, vrf: "6545" });
    const out = await finishApproval("531", requested, d);
    assert.equal(out.skipped, "posted");
  });
});

describe("the approve module finishes a Grok-style approval", () => {
  it("posts the fuel line Open, links the VRF and numbers the withdrawal slip", async () => {
    const store = createMemoryStore({
      "reserves/index": { years: ["2026"] },
      "reserves/2026": { rows: [grokHold()] },
      "ledger/index": { months: [] },
      "config/app": { nextVrf: 6546, nextReserve: 532 },
      "master/vehicles": { rows: [{ code: "BH-08", desc: "SINOMACH ZG065S" }] },
      "master/parts": { rows: [] },
    });
    store.allocWsRpc = async () => ({ seq: 20, from: 20, to: 20 });
    const out = await approvePendingVrf(store, { vrf: "RSV-531", approvedBy: "Jeffrey James M. Corro" }, { now: "2026-12-14" });
    assert.equal(out.ok, true);
    assert.equal(out.healed, true);
    assert.equal(out.wsNo, "WS-0020");
    const hold = (await store.get("reserves", "2026")).rows[0];
    assert.equal(hold.status, "Approved");
    assert.equal(hold.approvedBy, "Jeffrey");
    assert.deepEqual(hold.vrfs, ["6545"]);
    assert.equal(hold.wsNo, "WS-0020");
    assert.ok((hold.audit || []).some((a) => a.field === "ledger" && a.to === "6545"));
    const month = await store.get("ledger", "2026-12");
    assert.equal(month.rows.length, 1);
    assert.equal(month.rows[0].vrf, "6545");
    assert.equal(month.rows[0].vstatus, "Open");
    assert.equal(month.rows[0].wsNo, "WS-0020");
  });
});

describe("the save handler calls it", () => {
  const src = fs.readFileSync(path.join(__dirname, "../netlify/functions/db.js"), "utf8");
  it("reads the reserve before the save and finishes the approval after both record writes", () => {
    assert.match(src, /const approvingNo = approvalCandidate\(spec\);/);
    assert.match(src, /approvalBefore = await readRecord\("reserve:" \+ approvingNo\)/);
    assert.equal((src.match(/await postMissedApproval\(approvingNo, approvalBefore\)/g) || []).length, 2);
  });
  it("never lets the follow-up fail the save", () => {
    const fn = src.slice(src.indexOf("async function postMissedApproval"), src.indexOf("function snapshotFromRow"));
    assert.match(fn, /try \{/);
    assert.match(fn, /catch \(err\)/);
  });
});
