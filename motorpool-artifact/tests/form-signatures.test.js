"use strict";

/* 14 Dec 2026, Jeffrey: complete the signatures on the motorpool forms.
   - Tank keeper / Issued by on the fuel WS and the IWS is Sophie V. Batas,
     with her specimen from the e-signature library.
   - Checked/Released By on the VRF is Cristine Belocura. Her specimen prints
     only once Finance released the money (voucher no.) or the VRF is
     liquidated, and never on an unapproved or cancelled VRF. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const WithdrawalSlip = require("../public/withdrawal-slip.js");
const MovementSlip = require("../public/movement-slip.js");

function sliceFn(source, startMark, endMark) {
  const start = source.indexOf(startMark);
  const end = source.indexOf(endMark, start + startMark.length);
  assert.ok(start > 0 && end > start, startMark);
  return source.slice(start, end);
}

const SOPHIE = "data:image/png;base64,iVBORw0KGgoSOPHIE";
const src = sliceFn(html, "var CRISTINE_RELEASED_SIG=", "function sigToDataUrl");

function page(opts) {
  opts = opts || {};
  const env = {
    S: { esigs: opts.esigs || {} },
    vrfShowsApprovedSig: () => opts.approved !== false,
    voucherNoOfEntry: () => opts.voucher || "",
    reserveForVrf: () => opts.reserve || null,
    libraryPreparedSig: () => {
      const p = env.S.esigs.prepared;
      return p && p.data ? p : null;
    },
  };
  const names = Object.keys(env);
  const fn = new Function(...names, src +
    "\nreturn {vrfReleasedSig, vrfReleasedOrLiquidated, tankKeeperSig, TANK_KEEPER, CRISTINE_RELEASED_SIG};");
  return fn(...names.map((k) => env[k]));
}

describe("Checked/Released By (Cristine Belocura)", () => {
  it("ships her specimen with the site", () => {
    const file = path.join(__dirname, "../public/signatures/cristine-belocura.png");
    assert.ok(fs.statSync(file).size > 1000);
    assert.equal(page().CRISTINE_RELEASED_SIG, "/signatures/cristine-belocura.png");
  });

  it("stays blank on an approved VRF whose money is not released yet", () => {
    const p = page();
    assert.equal(p.vrfReleasedSig({ vrf: "6544", status: "Open", rows: [{}] }), "");
  });

  it("prints once a voucher no. is on the VRF", () => {
    const p = page({ voucher: "PC2026-2700" });
    assert.equal(p.vrfReleasedSig({ vrf: "6544", status: "Open" }), "/signatures/cristine-belocura.png");
  });

  it("prints once the VRF is liquidated", () => {
    const p = page();
    assert.ok(p.vrfReleasedSig({ vrf: "1", status: "Closed" }));
    assert.ok(p.vrfReleasedSig({ vrf: "2", status: "Open", liq: { at: "2026-12-14" } }));
    assert.ok(p.vrfReleasedSig({ vrf: "3", status: "Open", rows: [{ liq: { at: "x" } }] }));
    const r = page({ reserve: { liquidatedAt: "2026-12-14" } });
    assert.ok(r.vrfReleasedSig({ vrf: "4", status: "Open" }));
  });

  it("never prints on a VRF that does not show the approval", () => {
    const p = page({ approved: false, voucher: "PC2026-2700" });
    assert.equal(p.vrfReleasedSig({ vrf: "6544", status: "Closed" }), "");
  });

  it("uses an inlined copy or a library specimen when there is one", () => {
    const p = page({ voucher: "DV-1", esigs: { released: { data: "data:image/png;base64,AAAA" } } });
    assert.equal(p.vrfReleasedSig({ vrf: "1", status: "Open" }), "data:image/png;base64,AAAA");
    assert.equal(p.vrfReleasedSig({ vrf: "1", status: "Open", releasedSig: "data:image/png;base64,BBBB" }), "data:image/png;base64,BBBB");
  });

  it("is wired into the VRF print and the print inliner", () => {
    assert.match(html, /x\.cap==="Checked\/Released By"\) slotSrc=releasedSrc/);
    assert.match(html, /var released=vrfReleasedSig\(next\);/);
  });
});

describe("Tank keeper / Issued by (Sophie V. Batas)", () => {
  it("takes Sophie's specimen from the library", () => {
    const p = page({ esigs: { prepared: { data: SOPHIE, name: "Sophie V. Batas" } } });
    assert.equal(p.TANK_KEEPER, "Sophie V. Batas");
    assert.equal(p.tankKeeperSig(), SOPHIE);
  });

  it("draws no signature when the library holds someone else's", () => {
    const p = page({ esigs: { prepared: { data: SOPHIE, name: "Someone Else" } } });
    assert.equal(p.tankKeeperSig(), "");
    assert.equal(page().tankKeeperSig(), "");
  });

  it("is passed to the slip subject", () => {
    assert.match(html, /issuedByName:TANK_KEEPER,\s*issuedBySig:tankKeeperSig\(\),/);
  });

  const subject = {
    vrf: "6544", status: "Open", reserveStatus: "Approved", work: "FUEL-RES", kind: "fuel-issue",
    veh: "BT-04", driver: "Juan", liters: 60, pricePerL: 82.5, wsNo: "WS-0019",
    approvedBy: "Jeffrey", approvedName: "Jeffrey James M. Corro", approvedSig: "/signatures/jeffrey.png",
    issuedByName: "Sophie V. Batas", issuedBySig: SOPHIE,
  };

  it("prints on the fuel withdrawal slip", () => {
    const model = WithdrawalSlip.slipModel(subject);
    assert.equal(model.issuedBy, "Sophie V. Batas");
    assert.equal(model.issuedSig, SOPHIE);
    const out = WithdrawalSlip.slipInner(model);
    const slot = out.slice(out.indexOf("Tank keeper / Issued by"), out.indexOf("Driver / Received by"));
    assert.match(slot, /Sophie V\. Batas/);
    assert.ok(slot.includes(SOPHIE));
  });

  it("prints on the inventory withdrawal slip (IWS) but not on receiving slips", () => {
    const iws = MovementSlip.slipModel("IWS", Object.assign({}, subject, { work: "PARTS", iwsNo: "IWS-0001" }));
    assert.equal(iws.issuedBy, "Sophie V. Batas");
    const out = MovementSlip.slipInner("IWS", iws);
    const slot = out.slice(out.indexOf("Issued by"), out.indexOf("Receives the item"));
    assert.match(slot, /Sophie V\. Batas/);
    assert.ok(slot.includes(SOPHIE));
    const rs = MovementSlip.slipModel("RS", Object.assign({ source: "receipt" }, subject));
    assert.equal(rs.issuedBy, "");
    assert.equal(rs.issuedSig, "");
  });
});
