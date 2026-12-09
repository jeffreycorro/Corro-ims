"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const FS = require("../public/fuel-slip.js");
const { createHandler, liqOf } = require("../netlify/functions/fuel-slip.js");

const VEH = [{ code: "BT-01", desc: "Isuzu Forward Boom Truck", plate: "JAF3436" }];
function reserve(extra) {
  return Object.assign({
    no: 812, vrfNo: "6601", status: "Approved", approvedBy: "Jeffrey James M. Corro", approvedAt: "2026-12-09T09:15:00",
    approvedBudget: 3300, budget: 3300, veh: "BT-01", driver: "Ramil", project: "Tawason Yard 2", date: "2026-12-09",
    draftPurpose: "Site request PSRF Tawason2-0130",
    site: { psrf: "Tawason2-0130", project: "Tawason Yard 2", rows: [4101], qtys: ["40"], route: { payBy: "P.O.", supplier: "I.C.E.D Petron Service Station" } },
    draftLines: [{ cat: "Fuel — Diesel", item: "Diesel", supplier: "I.C.E.D Petron Service Station", qty: "40", unit: "liters", price: "82.50", liters: "40", work: "FUEL-STN" }],
  }, extra || {});
}

describe("fuel purchase slip — build and limit", () => {
  it("numbers FPS-0001 onward", () => {
    assert.equal(FS.formatNo(1), "FPS-0001");
    assert.equal(FS.formatNo(123), "FPS-0123");
    assert.equal(FS.seqOf("FPS-0042"), 42);
  });
  it("only a site VRF paid by P.O. with a fuel line gets a slip", () => {
    assert.equal(FS.paidByPo(reserve()), true);
    assert.equal(FS.paidByPo(reserve({ site: { route: { payBy: "Fuel reserve" } } })), false);
    assert.equal(FS.paidByPo(reserve({ site: null })), false);
    assert.equal(FS.paidByPo(reserve({ draftLines: [{ cat: "Tires", item: "tire", qty: 1, price: 5000 }] })), false);
  });
  it("every station fuel VRF can have a slip: site P.O. or Motorpool's own FUEL-STN, never a FUEL RESERVE draw", () => {
    const line = (o) => Object.assign({ cat: "Fuel — Diesel", item: "Diesel", qty: "60", unit: "liters", liters: "60", price: "83.80", supplier: "Iced Petron", work: "FUEL-STN" }, o || {});
    assert.equal(FS.isStation(reserve()), true);
    assert.equal(FS.isStation(reserve({ site: { route: { payBy: "Fuel reserve" } } })), false, "a site route decides for a site VRF");
    assert.equal(FS.isStation(reserve({ site: null, work: "FUEL-STN", draftLines: [line()] })), true);
    assert.equal(FS.isStation(reserve({ site: null, work: "", draftLines: [line()] })), true, "the line's work is enough");
    assert.equal(FS.isStation(reserve({ site: null, work: "FUEL-RES", draftLines: [line({ supplier: "FUEL RESERVE", work: "FUEL-RES" })] })), false);
    assert.equal(FS.isStation(reserve({ site: null, work: "FUEL-STN", draftLines: [line({ supplier: "FUEL RESERVE" })] })), false);
    assert.equal(FS.isStation(reserve({ site: null, work: "REPAIR", draftLines: [{ cat: "Tires", item: "tire", qty: 1, price: 5000 }] })), false);
    assert.equal(FS.stationOf(reserve({ site: null, draftLines: [line()] })), "Iced Petron");
  });
  it("freezes station, vehicle + plate, driver, fuel, liters, price, ceiling, project, approver", () => {
    const s = FS.buildSlip(reserve(), VEH, { no: "FPS-0001", date: "2026-12-09" });
    assert.equal(s.no, "FPS-0001");
    assert.equal(s.vrf, "6601");
    assert.equal(s.station, "I.C.E.D Petron Service Station");
    assert.equal(s.plate, "JAF3436");
    assert.equal(s.driver, "Ramil");
    assert.equal(s.fuel, "Diesel");
    assert.equal(s.liters, 40);
    assert.equal(s.price, 82.5);
    assert.equal(s.ceiling, 3300);
    assert.equal(s.project, "Tawason Yard 2");
    assert.equal(s.approvedBy, "Jeffrey James M. Corro");
    assert.deepEqual(FS.missing(s), []);
  });
  it("an approved budget below liters × price lowers the liters", () => {
    const s = FS.buildSlip(reserve({ approvedBudget: 1650 }), VEH, {});
    assert.equal(s.ceiling, 1650);
    assert.equal(s.liters, 20);
  });
  it("takes the QuickBooks station price when the request has none", () => {
    const r = reserve({ draftLines: [{ cat: "Fuel — Diesel", item: "Diesel", qty: "40", unit: "liters", liters: "40", price: "" }], approvedBudget: 3400 });
    const s = FS.buildSlip(r, VEH, { priceHint: 82.5, priceFrom: "QuickBooks station price" });
    assert.equal(s.price, 82.5);
    assert.equal(s.priceFrom, "QuickBooks station price");
  });
  it("within: liters at or below approved, amount up to ceiling + 5%", () => {
    const s = FS.buildSlip(reserve(), VEH, {});
    assert.equal(FS.limit(s, { liters: 40, amount: 3300 }).within, true);
    assert.equal(FS.limit(s, { liters: 40, amount: 3465 }).within, true);      // exactly +5%
    assert.equal(FS.limit(s, { liters: 40, amount: 3465.5 }).within, false);
    assert.equal(FS.limit(s, { liters: 40.5, amount: 3000 }).within, false);
    assert.match(FS.limit(s, { liters: 41, amount: 3500 }).why, /above the approved 40 L.*ceiling/);
  });
  it("prints the driver's name and Jeffrey's signature when he approved; another approver's name only", () => {
    const h = FS.printHtml(FS.buildSlip(reserve({ driver: "Boboy", approvedBy: "Jeffrey James M. Corro" }), VEH, { no: "FPS-0008" }));
    assert.match(h, /<div class="nm">Boboy<\/div><div class="rl">Driver — received the fuel/);
    assert.match(h, /<img src="\/signatures\/jeffrey-slip\.png" alt="signature">[^]*?Jeffrey James M\. Corro<\/div><div class="rl">Approved by/);
    const short = FS.printHtml(FS.buildSlip(reserve({ approvedBy: "Jeffrey" }), VEH, { no: "FPS-0001" }));
    assert.match(short, /jeffrey-slip\.png[^]*?Jeffrey James M\. Corro<\/div><div class="rl">Approved by/, "a short approver name prints in full");
    const c = FS.printHtml(FS.buildSlip(reserve({ approvedBy: "Carmel" }), VEH, { no: "FPS-0009" }));
    assert.doesNotMatch(c, /signatures\/jeffrey/);
    assert.match(c, />Carmel<\/div><div class="rl">Approved by/);
  });
  it("prints one page with the slip number, R97 control and the station note", () => {
    const h = FS.printHtml(FS.buildSlip(reserve(), VEH, { no: "FPS-0007", date: "2026-12-09" }));
    assert.match(h, /FUEL PURCHASE SLIP/);
    assert.match(h, /FPS-0007/);
    assert.match(h, /Up to 40 L/);
    assert.match(h, /data-form-no="R97"/);
    assert.match(h, /Write this slip number on your sales invoice/);
  });
});

/* an in-memory motorpool_docs / records */
function fakeIo(seed) {
  const docs = new Map();
  let t = 0;
  const key = (c, i) => c + "/" + i;
  const io = {
    docs,
    async getDoc(c, i) { return docs.get(key(c, i)) || null; },
    async setDoc(c, i, data) { const rec = { data, updated_at: "t" + (++t) }; docs.set(key(c, i), rec); return rec; },
    async setDocIfUpdatedAt(c, i, data, at) {
      const cur = docs.get(key(c, i));
      if (!cur || cur.updated_at !== at) { const e = new Error("conflict"); e.code = "conflict"; throw e; }
      return io.setDoc(c, i, data);
    },
    async listIds(c) { return [...docs.keys()].filter((k) => k.startsWith(c + "/")).map((k) => k.slice(c.length + 1)); },
    async readApproveSlice() { return { reserves: [seed.reserve], vehicles: { rows: VEH }, ledgerRows: seed.ledger || [] }; },
    async rest() { return [{ id: "ledger:6601", data: { rows: seed.ledger || [] } }]; },
    async listPhotoMeta(owner) {
      if (owner === "LIQ-6601") return [{ id: "vrf-LIQ-6601__1", kind: "photo", caption: "SI 0001697600", bytes: 900, w: 800, h: 600 }];
      if (owner === "6601") return [{ id: "vrf-6601__1", kind: "photo", caption: "odometer", bytes: 500, w: 640, h: 480 }];
      if (owner === "RSV-812") return [{ id: "vrf-RSV-812__1", kind: "photo", caption: "odometer", bytes: 500, w: 640, h: 480 }];
      return [];
    },
    async listPhotoData(ids) { return ids.map((id) => ({ id, data: "data:image/jpeg;base64,QUJD" })); },
  };
  return io;
}
const ev = (method, q, body, headers) => ({ httpMethod: method, queryStringParameters: q || {}, body: body ? JSON.stringify(body) : "", headers: headers || {} });
const parse = (r) => JSON.parse(r.body);

describe("fuel-slip function", () => {
  it("makes one slip per VRF and closes the site's PSRF lines with mp_slip", async () => {
    const calls = [];
    const io = fakeIo({ reserve: reserve() });
    const h = createHandler({ io, session: { name: "Carmel" }, callWebapp: async (fn, args) => { calls.push([fn, args]); return fn === "mp_paid" ? { ok: true, byVrf: {} } : { ok: true }; } });
    const a = parse(await h(ev("POST", {}, { action: "make", vrf: "6601" })));
    assert.equal(a.made, true);
    assert.equal(a.slip.no, "FPS-0001");
    assert.ok(a.slip.settled);
    assert.deepEqual(calls.map((c) => c[0]), ["mp_paid", "mp_slip"], "the cash desks are asked before the slip number");
    assert.deepEqual(calls[0][1], [["6601"]]);
    calls.shift();
    assert.equal(calls[0][0], "mp_slip");
    assert.deepEqual(calls[0][1].slice(0, 5), [[4101], ["40"], "FPS-0001", "I.C.E.D Petron Service Station", "6601"]);
    const b = parse(await h(ev("POST", {}, { action: "make", vrf: "6601" })));
    assert.equal(b.made, false);
    assert.equal(b.slip.no, "FPS-0001");
    assert.equal(calls.length, 1, "a settled slip is not sent twice");
    assert.equal(parse(await h(ev("GET", { vrf: "6601" }))).slip.no, "FPS-0001");
    const page = await h(ev("GET", { no: "FPS-0001", vrf: "6601", print: "1" }));
    assert.match(page.headers["content-type"], /text\/html/);
    assert.match(page.body, /FPS-0001/);
  });
  it("keeps the slip when the web app does not close the PSRF lines, and says so", async () => {
    const io = fakeIo({ reserve: reserve() });
    const h = createHandler({ io, session: { name: "Carmel" }, callWebapp: async (fn) => { if (fn === "mp_paid") return { ok: true, byVrf: {} }; throw new Error("That is not available to the motorpool portal."); } });
    const a = parse(await h(ev("POST", {}, { action: "make", vrf: "6601" })));
    assert.equal(a.slip.no, "FPS-0001");
    assert.match(a.slip.settleError, /not available/);
  });
  it("makes no slip when the cash desks cannot be checked", async () => {
    const io = fakeIo({ reserve: reserve() });
    const h = createHandler({ io, session: { name: "Carmel" }, callWebapp: async () => { throw new Error("timeout"); } });
    const r = await h(ev("POST", {}, { action: "make", vrf: "6601" }));
    assert.equal(r.statusCode, 503);
    assert.match(parse(r).error, /Could not check the cash desks/);
    assert.equal(await io.getDoc("ops", "fuel-slip-6601"), null);
    assert.equal(await io.getDoc("config", "fps-counter"), null, "no number used");
  });
  it("makes a slip for Motorpool's own station fuel VRF (no site request), with no mp_slip", async () => {
    const own = reserve({ site: null, work: "FUEL-STN", draftLines: [{ cat: "Fuel — Diesel", item: "Diesel", qty: "60", unit: "liters", liters: "60", price: "83.80", supplier: "Iced Petron", work: "FUEL-STN" }], approvedBudget: 5028, budget: 5028 });
    const calls = [];
    const h = createHandler({ io: fakeIo({ reserve: own }), session: { name: "Michelle" }, callWebapp: async (fn, args) => { calls.push(fn); return fn === "mp_paid" ? { ok: true, byVrf: { "6601": [] } } : { ok: true }; } });
    const a = parse(await h(ev("POST", {}, { action: "make", vrf: "6601" })));
    assert.equal(a.slip.no, "FPS-0001");
    assert.equal(a.slip.station, "Iced Petron");
    assert.equal(a.slip.ceiling, 5028);
    assert.deepEqual(calls, ["mp_paid"], "no site lines to close");
  });
  it("refuses a slip when a voucher, a live ORF or a voucher no. already pays the VRF", async () => {
    const own = reserve({ site: null, work: "FUEL-STN", draftLines: [{ cat: "Fuel — Diesel", item: "Diesel", qty: "60", unit: "liters", liters: "60", price: "83.80", supplier: "Iced Petron", work: "FUEL-STN" }] });
    let h = createHandler({ io: fakeIo({ reserve: own }), session: { name: "Michelle" }, callWebapp: async (fn) => fn === "mp_paid" ? { ok: true, byVrf: { "6601": [{ no: "PC2026-2901", fund: "Petty Cash", status: "Released", amount: 5028 }] } } : { ok: true } });
    let r = await h(ev("POST", {}, { action: "make", vrf: "6601" }));
    assert.equal(r.statusCode, 409);
    assert.match(parse(r).error, /already paid by Petty Cash PC2026-2901/);
    const io = fakeIo({ reserve: own });
    await io.setDoc("ops", "vrf-orf-6601", { vrf: "6601", orfNo: "ORF-0712", payBy: "Cash" });
    h = createHandler({ io, session: { name: "Michelle" }, callWebapp: async (fn) => fn === "mp_orfs" ? { "ORF-0712": { status: "Approved" } } : { ok: true, byVrf: {} } });
    r = await h(ev("POST", {}, { action: "make", vrf: "6601" }));
    assert.equal(r.statusCode, 409);
    assert.match(parse(r).error, /ORF ORF-0712 \(Cash\)/);
    h = createHandler({ io, session: { name: "Michelle" }, callWebapp: async (fn) => fn === "mp_orfs" ? { "ORF-0712": { status: "Rejected" } } : { ok: true, byVrf: {} } });
    assert.equal(parse(await h(ev("POST", {}, { action: "make", vrf: "6601" }))).slip.no, "FPS-0001", "a rejected ORF no longer pays it");
    h = createHandler({ io: fakeIo({ reserve: Object.assign({}, own, { voucherNo: "GC2026-0444" }) }), session: { name: "Michelle" }, callWebapp: async () => ({ ok: true, byVrf: {} }) });
    r = await h(ev("POST", {}, { action: "make", vrf: "6601" }));
    assert.equal(r.statusCode, 409);
    assert.match(parse(r).error, /voucher GC2026-0444/);
  });
  it("refuses a VRF that is not approved, or not paid by P.O.", async () => {
    let h = createHandler({ io: fakeIo({ reserve: reserve({ status: "Requested" }) }), session: { name: "Carmel" }, callWebapp: async () => ({}) });
    assert.equal((await h(ev("POST", {}, { action: "make", vrf: "6601" }))).statusCode, 409);
    h = createHandler({ io: fakeIo({ reserve: reserve({ site: { route: { payBy: "GCash" } } }) }), session: { name: "Carmel" }, callWebapp: async () => ({ ok: true, byVrf: {} }) });
    assert.equal((await h(ev("POST", {}, { action: "make", vrf: "6601" }))).statusCode, 400);
  });
  it("gives Finance the liquidation and the receipts, behind the link key only", async () => {
    const ledger = [{ vrf: "6601", cat: "Fuel — Diesel", item: "Diesel", qty: 39.2, unit: "liters", price: 82.5, total: 3234, liters: 40, vstatus: "Closed",
      liq: { at: "2026-12-10T08:00:00Z", by: "Brin", proof: { date: "2026-12-10", actual: 3234 } } }];
    const io = fakeIo({ reserve: reserve(), ledger });
    let paidNow = [];
    const h = createHandler({ io, session: { name: "Carmel" }, secret: "k".repeat(64), callWebapp: async (fn) => fn === "mp_paid" ? { ok: true, byVrf: { "6601": paidNow } } : { ok: true } });
    await h(ev("POST", {}, { action: "make", vrf: "6601" }));
    assert.equal((await h(ev("GET", { view: "list" }, null, { "x-cash-link-secret": "wrong" }))).statusCode, 401);
    const list = parse(await h(ev("GET", { view: "list" }, null, { "X-Cash-Link-Secret": "k".repeat(64) })));
    assert.equal(list.slips.length, 1);
    assert.deepEqual(list.slips[0].paidElsewhere, [], "checked again before any Bill");
    paidNow = [{ no: "GC2026-0450", fund: "GCash" }];
    assert.deepEqual(parse(await h(ev("GET", { view: "list" }, null, { "X-Cash-Link-Secret": "k".repeat(64) }))).slips[0].paidElsewhere, ["GCash GC2026-0450"]);
    assert.equal(list.slips[0].liq.liters, 39.2);
    assert.equal(list.slips[0].liq.amount, 3234);
    assert.equal(list.slips[0].check.within, true);
    assert.equal(list.slips[0].receipts.length, 1);
    const files = parse(await h(ev("GET", { view: "files", vrf: "6601" }, null, { "x-cash-link-secret": "k".repeat(64) })));
    assert.deepEqual(files.files.map((f) => [f.id, f.role]), [["vrf-LIQ-6601__1", "receipt"], ["vrf-6601__1", "request"]], "RSV copy of the same picture listed once");
    const one = parse(await h(ev("GET", { view: "file", vrf: "6601", id: "vrf-LIQ-6601__1" }, null, { "x-cash-link-secret": "k".repeat(64) })));
    assert.equal(one.b64, "QUJD");
    assert.equal((await h(ev("GET", { view: "file", vrf: "6601", id: "vrf-6999__1" }, null, { "x-cash-link-secret": "k".repeat(64) }))).statusCode, 403);
    const booked = parse(await h(ev("POST", {}, { action: "booked", vrf: "6601", no: "FPS-0001", billId: "93500", billNo: "FPS-0001", amount: 3234, by: "Cristine" }, { "x-cash-link-secret": "k".repeat(64) })));
    assert.equal(booked.slip.bill.id, "93500");
    const again = await h(ev("POST", {}, { action: "booked", vrf: "6601", no: "FPS-0001", billId: "93999" }, { "x-cash-link-secret": "k".repeat(64) }));
    assert.equal(again.statusCode, 409, "one slip, one Bill");
    const notJeffrey = await h(ev("POST", {}, { action: "over-ok", vrf: "6601", no: "FPS-0001", by: "Carmel" }, { "x-cash-link-secret": "k".repeat(64) }));
    assert.equal(notJeffrey.statusCode, 403);
  });
  it("reads a liquidation's actual liters from the liters-unit qty", () => {
    const l = liqOf([{ cat: "Fuel — Diesel", qty: 30, unit: "liters", liters: 40, price: 80, total: 2400, liq: { at: "x" } }]);
    assert.equal(l.liters, 30);
    assert.equal(l.price, 80);
    assert.equal(liqOf([{ cat: "Fuel — Diesel", qty: 30, unit: "liters", total: 2400 }]), null, "not liquidated yet");
  });
});

describe("page wiring", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  it("loads fuel-slip.js and makes the slip instead of a P.O. form on approval", () => {
    assert.match(html, /<script src="\/fuel-slip.js"><\/script>/);
    assert.match(html, /FuelSlip\.paidByPo\(r\)\)\{[^]*?makeFuelSlip\(/);
    assert.match(html, /fuelSlipCard\(supReserveTop/);
    assert.match(html, /fuelSlipPreviewBanner\(r,/);
  });
  it("offers the slip on every station VRF, hides the ORF form once a slip exists, and picks the pay-to from the supplier list", () => {
    assert.match(html, /function fuelSlipCard[^]*?FSm\.isStation\(reserve\)/);
    assert.match(html, /File the ORF below instead\. Whichever is used first is the only one/);
    assert.match(html, /no ORF\./);
    assert.match(html, /fillSupplierSelect\(to,"bulk",VO\.payToOf\(chk\.lines\),true\)/);
  });
});
