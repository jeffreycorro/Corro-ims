"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const VO = require("../public/vrf-orf.js");
const { createHandler } = require("../netlify/functions/vrf-orf.js");

function reserve(extra) {
  return Object.assign({
    no: 820, vrfNo: "6610", status: "Approved", approvedBy: "Jeffrey James M. Corro", approvedAt: "2026-12-09T10:00:00",
    approvedBudget: 3000, budget: 3000, veh: "SV-01", driver: "Ramil", project: "Tawason Yard 2", date: "2026-12-09",
    draftPurpose: "Change oil and filter",
    draftLines: [
      { cat: "Labor — General Mechanical", item: "Change oil labor", supplier: "JM Auto Shop", qty: "1", unit: "lot", price: "800" },
      { cat: "Filters", item: "Oil filter", supplier: "JM Auto Shop", qty: "2", unit: "pc", price: "350" },
      { cat: "Fuel — Diesel", item: "Diesel", supplier: "FUEL RESERVE", qty: "10", unit: "liters", liters: "10", price: "62", work: "FUEL-RES" },
    ],
  }, extra || {});
}

describe("ORF out — which lines, how much", () => {
  it("pays labor and parts, leaves the reserve fuel to the withdrawal slip", () => {
    const c = VO.check(reserve());
    assert.equal(c.ok, true);
    assert.deepEqual(c.lines.map((l) => l.item), ["Change oil labor", "Oil filter"]);
    assert.equal(c.total, 1500);
    assert.equal(VO.payToOf(c.lines), "JM Auto Shop");
  });
  it("leaves station fuel to the Fuel Purchase Slip on a P.O. site VRF, keeps fuel paid in cash", () => {
    const po = reserve({ site: { psrf: "T-1", rows: [9], route: { payBy: "P.O.", supplier: "Petron" } },
      draftLines: [{ cat: "Fuel — Diesel", item: "Diesel", qty: "20", unit: "liters", liters: "20", price: "60" }, { cat: "Tires", item: "Vulcanizing", qty: "1", price: "150" }] });
    assert.deepEqual(VO.orfLines(po).map((l) => l.item), ["Vulcanizing"]);
    const cash = reserve({ draftLines: [{ cat: "Fuel — Gasoline", item: "Gasoline", qty: "5", unit: "liters", liters: "5", price: "70" }] });
    const l = VO.orfLines(cash)[0];
    assert.equal(l.liters, 5);
    assert.equal(l.amount, 350);
  });
  it("leaves lines taken from Office Stocks", () => {
    const r = reserve({ draftLines: [{ cat: "Paint / Welding Materials", item: "Plain Sheet 3mm", supplier: "Office Stocks", qty: "1", price: "3220.59" },
      { cat: "Paint / Welding Materials", item: "Oxygen", supplier: "MCGC", qty: "1", price: "450" }] });
    assert.deepEqual(VO.orfLines(r).map((l) => l.item), ["Oxygen"]);
  });
  it("refuses before approval, without a price, or above the approved budget", () => {
    assert.match(VO.check(reserve({ status: "Requested" })).why, /Not approved/);
    assert.match(VO.check(reserve({ draftLines: [{ cat: "Filters", item: "Air filter", qty: "1", price: "" }] })).why, /price/);
    assert.match(VO.check(reserve({ approvedBudget: 1000 })).why, /above the approved/);
    assert.match(VO.check(reserve({ draftLines: [{ supplier: "FUEL RESERVE", cat: "Fuel", item: "Diesel", qty: "5" }] })).why, /Nothing/);
  });
  it("Cash or Check, and the site's ORF routes", () => {
    assert.equal(VO.normPay("cash"), "Cash");
    assert.equal(VO.normPay("Check / bank"), "Check");
    assert.equal(VO.normPay("P.O."), "");
    assert.equal(VO.sitePay(reserve({ site: { route: { payBy: "ORF — Cash" } } })), "Cash");
    assert.equal(VO.sitePay(reserve({ site: { route: { payBy: "ORF — Check" } } })), "Check");
    assert.equal(VO.sitePay(reserve({ site: { route: { payBy: "GCash" } } })), "");
  });
  it("sends the web app the VRF's own lines, the site rows and the approval", () => {
    const p = VO.payload(reserve({ site: { psrf: "Tawason2-0140", rows: [4120, "4121"], qtys: ["1", "2"], route: { payBy: "ORF — Cash" } } }), "Cash");
    assert.equal(p.vrf, "6610");
    assert.equal(p.payBy, "Cash");
    assert.equal(p.payTo, "JM Auto Shop");
    assert.equal(p.budget, 3000);
    assert.deepEqual(p.rows, [4120, 4121]);
    assert.equal(p.lines.length, 2);
    assert.equal(p.approvedBy, "Jeffrey James M. Corro");
  });
});

function fakeIo(seed) {
  const docs = new Map();
  let t = 0;
  const key = (c, i) => c + "/" + i;
  return {
    docs,
    async getDoc(c, i) { return docs.get(key(c, i)) || null; },
    async setDoc(c, i, data) { const rec = { data, updated_at: "t" + (++t) }; docs.set(key(c, i), rec); return rec; },
    async readApproveSlice() { return { reserves: [seed.reserve], vehicles: { rows: [] }, ledgerRows: [] }; },
  };
}
const ev = (method, q, body) => ({ httpMethod: method, queryStringParameters: q || {}, body: body ? JSON.stringify(body) : "", headers: {} });
const parse = (r) => JSON.parse(r.body);

describe("vrf-orf function", () => {
  it("files one ORF per VRF through mp_orf and answers the same one again", async () => {
    const calls = [];
    let status = "PENDING";
    const h = createHandler({ io: fakeIo({ reserve: reserve() }), session: { name: "Sophie Batas" },
      callWebapp: async (fn, args) => {
        calls.push([fn, args]);
        if (fn === "mp_orf") return { ok: true, orfNo: status === "PENDING" ? "ORF-0712" : "ORF-0720", made: true, total: 1500, project: "Tawason Yard 2" };
        if (fn === "mp_orfs") return { "ORF-0712": { no: "ORF-0712", status, stage: "Waiting for the office" } };
        return null;
      } });
    const a = parse(await h(ev("POST", {}, { action: "file", vrf: "6610", payBy: "Cash" })));
    assert.equal(a.orf.orfNo, "ORF-0712");
    assert.equal(a.orf.payBy, "Cash");
    assert.equal(calls[0][0], "mp_orf");
    assert.equal(calls[0][1][0].lines.length, 2);
    const b = parse(await h(ev("POST", {}, { action: "file", vrf: "6610", payBy: "Check" })));
    assert.equal(b.made, false);
    assert.equal(b.orf.orfNo, "ORF-0712");
    assert.equal(calls.filter((c) => c[0] === "mp_orf").length, 1, "a live ORF is never filed twice");
    const g = parse(await h(ev("GET", { vrf: "6610" })));
    assert.equal(g.status.stage, "Waiting for the office");
    status = "REJECTED";
    const c = parse(await h(ev("POST", {}, { action: "file", vrf: "6610", payBy: "Check" })));
    assert.equal(calls.filter((x) => x[0] === "mp_orf").length, 2, "a rejected ORF may be filed again");
    assert.equal(c.orf.payBy, "Check");
    assert.equal(c.orf.orfNo, "ORF-0720");
    assert.equal(c.orf.history[0].orfNo, "ORF-0712");
  });
  it("refuses a VRF not approved, a VRF without Jeffrey or Carmel, and a P.O.", async () => {
    const cw = async () => ({ orfNo: "ORF-1" });
    let h = createHandler({ io: fakeIo({ reserve: reserve({ status: "Requested" }) }), session: { name: "Sophie Batas" }, callWebapp: cw });
    assert.equal((await h(ev("POST", {}, { action: "file", vrf: "6610", payBy: "Cash" }))).statusCode, 409);
    h = createHandler({ io: fakeIo({ reserve: reserve({ approvedBy: "Somebody" }) }), session: { name: "Sophie Batas" }, callWebapp: cw });
    assert.equal((await h(ev("POST", {}, { action: "file", vrf: "6610", payBy: "Cash" }))).statusCode, 409);
    h = createHandler({ io: fakeIo({ reserve: reserve() }), session: { name: "Sophie Batas" }, callWebapp: cw });
    assert.equal((await h(ev("POST", {}, { action: "file", vrf: "6610", payBy: "P.O." }))).statusCode, 400);
  });
  it("refuses an ORF on a VRF that has a Fuel Purchase Slip (paid on the station's account)", async () => {
    const io = fakeIo({ reserve: reserve() });
    await io.setDoc("ops", "fuel-slip-6610", { no: "FPS-0003", vrf: "6610" });
    let filed = 0;
    const h = createHandler({ io, session: { name: "Sophie Batas" }, callWebapp: async (fn) => { if (fn === "mp_orf") filed++; return { orfNo: "ORF-1" }; } });
    const r = await h(ev("POST", {}, { action: "file", vrf: "6610", payBy: "Cash" }));
    assert.equal(r.statusCode, 409);
    assert.match(parse(r).error, /Fuel Purchase Slip FPS-0003/);
    assert.equal(filed, 0);
  });
});

describe("page wiring", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  it("loads vrf-orf.js and shows the ORF card on an approved VRF", () => {
    assert.match(html, /<script src="\/vrf-orf\.js"><\/script>/);
    assert.match(html, /vrfOrfCard\(supReserveTop, String\(entry\.vrf\)\)/);
  });
  it("files the ORF at approval of a site VRF sent 'Paid by ORF'", () => {
    assert.match(html, /VrfOrf\.sitePay\(r\)\)\{/);
    assert.match(html, /fileVrfOrf\(madeVrf\|\|r\.vrfNo\|\|"", VrfOrf\.sitePay\(r\)\)/);
  });
  it("site requests offer ORF — Cash and ORF — Check", () => {
    const sv = fs.readFileSync(path.join(__dirname, "../public/site-vrf.js"), "utf8");
    assert.match(sv, /\["ORF — Cash", /);
    assert.match(sv, /\["ORF — Check", /);
  });
});
