"use strict";

/* Renewing an ending contract from the Dashboard. Made-up people and numbers. */

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const renew = require("../public/hr-renew.js");
const home = require("../public/hr-home.js");
const sign = require("../public/hr-contract-sign.js");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const project = (s) => /^project-based/i.test(s || "");
const person = (x) => Object.assign({ id: "e1", name: "Dela Cruz, Juan", status: "Project-based", project: "Gym", contractNo: "2026 - 10", contractStart: "2026-10-08", contractEnd: "2027-01-07", docs: {} }, x);
const deal = (x) => Object.assign({ id: "d1", no: "2027 - 01", seriesKey: "CON", empId: "e1", status: "Issued", approverStatus: "For approval", date: "2027-01-02", title: "RENEWAL", renewal: { start: "2027-01-08", end: "2027-04-07", project: "Gym" } }, x);
const signed = { id: "cs_1", regId: "d1", status: "Signed", signers: [{ key: "employee", name: "Juan Dela Cruz" }, { key: "company", name: "The President", signedAt: "2027-01-02T03:00:00Z" }] };

let log;
function host(signings) {
  log = [];
  const save = (c, id, d) => { log.push([c, id]); global.S[c][id] = d; return Promise.resolve(true); };
  return {
    put: save, contractSync: (e) => save("employees", e.id, e), toast: () => {}, render: () => {}, contractAuto: () => {},
    hrContractSign: { call: () => Promise.resolve({ signings }) },
  };
}
beforeEach(() => {
  renew.state.signings = {}; renew.state.at = 0; renew.state.busy = null; renew.state.settling = {};
  global.TODAY = "2027-01-02";
  global.S = { ui: { view: "dash" }, settings: {}, employees: { e1: person() }, docreg: { d1: deal() } };
});

test("only a project-based contract that is ending gets the Renew button", () => {
  assert.equal(renew.canRenew(person(), { k: "expiring" }, project), true);
  assert.equal(renew.canRenew(person(), { k: "expired" }, project), true);
  assert.equal(renew.canRenew(person(), { k: "active" }, project), false);
  assert.equal(renew.canRenew(person({ status: "Probationary" }), { k: "lapsed" }, project), false);
  assert.equal(renew.canRenew(person({ status: "Regular" }), { k: "expired" }, project), false);
});

test("the 201 file changes only after everyone has signed, and once", async () => {
  await renew.refresh(host([Object.assign({}, signed, { status: "Open" })]), true);
  assert.deepEqual(log, []);
  assert.equal(renew.openFor(S, "e1").id, "d1");
  const h = host([signed]);
  await renew.refresh(h, true);
  assert.deepEqual(log, [["employees", "e1"], ["docreg", "d1"]]);
  assert.deepEqual(S.employees.e1.contracts.map((c) => [c.no, c.end]), [["2026 - 10", "2027-01-07"], ["2027 - 01", "2027-04-07"]]);
  assert.equal(S.docreg.d1.approverStatus, "Approved");
  assert.equal(S.docreg.d1.approvedBy, "The President");
  assert.equal(renew.openFor(S, "e1"), null);
  assert.deepEqual(renew.forNotary(S).map((d) => d.id), ["d1"]);
  await renew.refresh(h, true);
  assert.equal(log.length, 2);
});

test("a renewal recorded by hand, voided or rejected is no longer open", () => {
  S.employees.e1.contracts = [{ no: "2027 - 01", start: "2027-01-08", end: "2027-04-07" }];
  assert.equal(renew.openFor(S, "e1"), null);
  S.employees.e1.contracts = [];
  S.docreg.d1 = deal({ status: "Void" });
  assert.equal(renew.openFor(S, "e1"), null);
  S.docreg.d1 = deal({ approverStatus: "Rejected" });
  assert.equal(renew.openFor(S, "e1"), null);
});

test("a new project on the renewal goes on the 201 file; the same one leaves it alone", () => {
  const e = person({ projectLocation: "Cebu City" });
  assert.equal(renew.filed(e, deal(), TODAY).projectLocation, "Cebu City");
  const moved = renew.filed(e, deal({ renewal: { start: "a", end: "b", project: "School" } }), TODAY);
  assert.deepEqual([moved.project, moved.projectLocation], ["School", ""]);
  assert.equal(e.project, "Gym");
});

test("nothing is made while something is missing", () => {
  const v = { start: "2027-01-08", end: "2027-04-07", project: "Gym", location: "Cebu", position: "Mason", address: "Cebu", prior: "2026 - 10", witness: "W. One" };
  assert.equal(renew.problems(v, { rate: 540 }, "done"), "");
  assert.match(renew.problems(Object.assign({}, v, { address: " " }), { rate: 540 }, ""), /home address/);
  assert.match(renew.problems(v, {}, ""), /rate register/);
  assert.match(renew.problems(v, { rate: 30000, rateType: "Monthly" }, ""), /monthly/);
  assert.match(renew.problems(Object.assign({}, v, { end: v.start }), { rate: 540 }, ""), /after the start/);
  assert.match(renew.problems(v, { rate: 540 }, "x {{EMP_NO}}"), /emp no/);
});

test("the Dashboard shows renew, being signed and for the notary, and no pay", () => {
  const S2 = { applicants: {}, employees: {}, leaves: {}, daily: {}, payruns: {} };
  const emps = [{ id: "a", name: "Ana", r: {} }, { id: "b", name: "Ben", r: { doc: "d9", no: "2027 - 09", sev: "acc", label: "Next to sign: Ben" } }, { id: "c", name: "Cy", r: null }];
  const m = home.build(S2, "2027-01-02", {
    emps, compliance: () => ({ missing: [] }), obProgress: () => ({ pct: 100 }), contractState: () => ({ k: "expiring", sev: "warn", label: "Ends 2027-01-07", days: 5 }),
    payPeriod: () => ({ from: "2026-12-31", to: "2027-01-06" }), payRelease: () => "2027-01-09", payRunGet: () => null, payRunStatusOf: () => "", leaveName: (k) => k,
    renewal: (e) => e.r, notary: [{ id: "d3", no: "2027 - 03", name: "Dan" }],
  });
  const h = home.html(m);
  assert.match(h, /data-renew="a"/);
  assert.match(h, /data-renew-doc="d9"/);
  assert.match(h, /data-renew-doc="d3"/);
  assert.match(h, /data-hd-emp="c"/);
  assert.doesNotMatch(h, /₱/);
});

test("the signing sheet does not carry the FOR APPROVAL band", () => {
  let seen;
  sign.draw({ pfSignPlain: () => "", paperBody: (t, d) => { seen = d; return t; } }, deal({ body: "x" }), "W");
  assert.equal(seen.approverStatus, "");
});

test("the notary print has a QR of the HR-only page, and the script is loaded", () => {
  const page = read("public/contract.html");
  assert.match(page, /src="\/hr-qr\.js"/);
  assert.match(page, /"\/contract#f=" \+ f\.id/);
  assert.match(read("public/claude-shim.js"), /hr-contract-sign\.js[\s\S]*hr-renew\.js[\s\S]*hr-home\.js/);
});
