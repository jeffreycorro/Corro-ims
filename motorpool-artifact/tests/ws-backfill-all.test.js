"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const ws = require("../public/ws-number.js");

describe("WS numbering for every approved reserve missing a slip", () => {
  it("assigns the next unused numbers and never reuses a VOID slip", () => {
    const records = [
      { vrf: "6559", status: "Approved", work: "FUEL-RES", supplier: "FUEL RESERVE", approvedAt: "2026-12-16T08:00:00+08:00", wsNo: "WS-0033" },
      { vrf: "6560", status: "Approved", work: "FUEL-RES", supplier: "FUEL RESERVE", approvedAt: "2026-12-16T09:00:00+08:00", wsNo: "WS-0034" },
      { vrf: "6565", status: "Approved", work: "FUEL-RES", supplier: "FUEL RESERVE", kind: "fuel-issue", approvedAt: "2026-12-17T12:28:57+08:00" },
      { vrf: "6566", status: "Approved", work: "FUEL-RES", supplier: "FUEL RESERVE", approvedAt: "2026-12-18T08:00:00+08:00", wsNo: "WS-0025" },
      { vrf: "6400", status: "Cancelled", work: "FUEL-RES", supplier: "FUEL RESERVE", approvedAt: "2026-11-01T08:00:00+08:00", wsNo: "WS-0009", cancelledAt: "2026-11-02" }
    ];
    const plan = ws.planBackfill(records, { seq: 35 }, { allApproved: true });
    assert.equal(plan.changes.length, 1);
    assert.equal(plan.changes[0].vrf, "6565");
    assert.equal(plan.changes[0].wsNo, "WS-0036");
    assert.equal(plan.counterAfter, 36);
    assert.ok(!plan.changes.some((row) => row.wsNo === "WS-0009"));
    const stamped = records.map((row) => row.vrf === "6565" ? Object.assign({}, row, { wsNo: "WS-0036" }) : row);
    const again = ws.planBackfill(stamped, { seq: 36 }, { allApproved: true });
    assert.equal(again.changes.length, 0);
    const voided = ws.planBackfill(
      stamped.map((row) => row.vrf === "6565" ? Object.assign({}, row, { status: "Cancelled", cancelledAt: "2026-12-20" }) : row),
      { seq: 36 },
      { allApproved: true }
    );
    assert.equal(voided.changes.length, 0);
    assert.equal(voided.notes.find((n) => n.vrf === "6565").wsNo, "WS-0036");
  });

  it("keeps the original four-VRF plan when allApproved is not set", () => {
    const records = [
      { vrf: "6453", status: "Approved", approvedAt: "2026-12-01T08:00:00+08:00" },
      { vrf: "6469", status: "Approved", approvedAt: "2026-12-01T12:00:00+08:00" },
      { vrf: "6473", status: "Approved", approvedAt: "2026-12-02T09:00:00+08:00" },
      { vrf: "6476", status: "Approved", approvedAt: "2026-12-02T10:00:00+08:00" }
    ];
    const plan = ws.planBackfill(records, { seq: 0 });
    assert.deepEqual(plan.changes.map((row) => row.vrf + " " + row.wsNo), [
      "6453 WS-0001", "6469 WS-0002", "6473 WS-0003", "6476 WS-0004"
    ]);
  });
});
