"use strict";

/* 14 Dec 2026: VRF 6544 and 6545 were stored Approved without their lines
   posted. The withdrawal slip read "No slip no." and staff could not use it.
   Opening the slip now posts the lines (the server numbers it) or saves the
   reserve once, and an open slip never shows without its WS number. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const WsNumber = require("../public/ws-number.js");

function sliceFn(source, startMark, endMark) {
  const start = source.indexOf(startMark);
  const end = source.indexOf(endMark, start + startMark.length);
  assert.ok(start > 0 && end > start, startMark);
  return source.slice(start, end);
}

const src = sliceFn(html, "var SLIP_NO_NUMBER=", "function showWithdrawalSlipSheet");

function harness(opts) {
  const calls = { posted: 0, saved: 0, shown: [], blocked: [], toasts: [] };
  const reserve = Object.assign({
    no: "531", vrfNo: "6545", status: "Approved", work: "FUEL-RES", kind: "fuel-issue", liquidatedAt: "", wsNo: "",
  }, opts.reserve || {});
  let posted = !!opts.posted;
  const env = {
    window: { WsNumber },
    reserveForVrf: () => reserve,
    reserveBy: () => reserve,
    vrfPostedInLedger: () => posted,
    materializeApprovedVrf: async (e) => {
      calls.posted++;
      calls.postedWith = e;
      posted = true;
      if (opts.postGives) reserve.wsNo = opts.postGives;
      return e;
    },
    saveReserves: async () => {
      calls.saved++;
      if (opts.saveGives) reserve.wsNo = opts.saveGives;
    },
    vrfByNo: (no) => ({ vrf: no, wsNo: reserve.wsNo }),
    withdrawalSlipApi: () => ({
      NOT_RESERVE: "not a reserve",
      BLOCKED: "blocked",
      isReserveWithdrawal: () => true,
      mayPrintSlip: () => ({ ok: true }),
      slipModel: (s) => ({ wsText: s.wsNo || "No slip no." }),
    }),
    withdrawalSlipSubject: (e) => ({
      vrf: e.vrf || e.vrfNo,
      wsNo: e.wsNo || reserve.wsNo || "",
      status: e.status || reserve.status,
      reserveStatus: reserve.status,
    }),
    showWithdrawalSlipSheet: (e, s, m) => calls.shown.push(m.wsText),
    showSlipBlocked: (msg) => calls.blocked.push(msg),
    toast: (msg) => calls.toasts.push(msg),
  };
  env._vrfs = null;
  const names = Object.keys(env);
  const api = new Function(...names,
    src + "\nreturn { openWithdrawalSlip, slipNeedsNumber, ensureSlipNumber, SLIP_NO_NUMBER };")(
    ...names.map((n) => env[n]));
  return { api, calls, reserve };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("withdrawal slip number on open", () => {
  it("posts an approved VRF that never reached the ledger, then opens the slip with its number", async () => {
    const h = harness({ postGives: "WS-0018" });
    h.api.openWithdrawalSlip({ vrf: "6545", held: true, status: "Approved" });
    await tick(); await tick();
    assert.equal(h.calls.posted, 1);
    assert.deepEqual(h.calls.shown, ["WS-0018"]);
    assert.equal(h.calls.blocked.length, 0);
    assert.equal(h.calls.saved, 0);
  });

  it("posts by VRF number when the slip is opened from the reserve sheet", async () => {
    const h = harness({ postGives: "WS-0019", reserve: { no: "530", vrfNo: "6544" } });
    h.api.openWithdrawalSlip(h.reserve);
    await tick(); await tick();
    assert.deepEqual(h.calls.postedWith, { vrf: "6544" });
    assert.deepEqual(h.calls.shown, ["WS-0019"]);
  });

  it("saves the reserve once when the lines are posted but the number is missing", async () => {
    const h = harness({ posted: true, saveGives: "WS-0020" });
    h.api.openWithdrawalSlip({ vrf: "6545", status: "Open" });
    await tick(); await tick();
    assert.equal(h.calls.posted, 0);
    assert.equal(h.calls.saved, 1);
    assert.deepEqual(h.calls.shown, ["WS-0020"]);
  });

  it("does not open an approved slip that still has no number", async () => {
    const h = harness({ posted: true });
    h.api.openWithdrawalSlip({ vrf: "6545", status: "Open" });
    await tick(); await tick();
    assert.equal(h.calls.shown.length, 0);
    assert.equal(h.calls.blocked.length, 1);
    assert.match(h.calls.blocked[0], /no withdrawal slip number yet/);
  });

  it("opens numbered, closed and voided slips straight away", () => {
    const numbered = harness({ reserve: { wsNo: "WS-0017" }, posted: true });
    numbered.api.openWithdrawalSlip({ vrf: "6538", status: "Open" });
    assert.deepEqual(numbered.calls.shown, ["WS-0017"]);

    const closed = harness({ reserve: { status: "Closed" }, posted: true });
    closed.api.openWithdrawalSlip({ vrf: "6100", status: "Closed" });
    assert.deepEqual(closed.calls.shown, ["No slip no."]);
    assert.equal(closed.calls.saved + closed.calls.posted, 0);

    const voided = harness({ reserve: { status: "Cancelled" }, posted: true });
    assert.equal(voided.api.slipNeedsNumber({ wsNo: "", status: "Cancelled", reserveStatus: "Cancelled" }), false);
  });
});
