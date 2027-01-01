"use strict";

/* Reminders, clearances and resignations signed on the screen (public/hr-papers.js). */

const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");

const G = { S: null, CLEARANCE_ROWS: [["Supervisor", "Turnover"], ["Finance", "Loans"]], remRecipients: (r) => (r.empIds || []).map((i) => G.S.employees[i]).filter(Boolean) };
const papers = require("../public/hr-papers");
const was = {};

describe("HR papers signed on the screen", () => {
  beforeEach(() => {
    G.S = { employees: { e1: { id: "e1", name: "Sample, Ana" }, e2: { id: "e2", name: "Test, Ben" } }, docreg: {} };
    for (const k of Object.keys(G)) { if (!(k in was)) was[k] = global[k]; global[k] = G[k]; }
  });
  after(() => { for (const k of Object.keys(was)) { if (was[k] === undefined) delete global[k]; else global[k] = was[k]; } });

  const words = (r) => JSON.stringify([r.subject, r.body, r.date, r.dueBy].map((v) => (v == null ? "" : String(v))));
  const rem = (x) => Object.assign({ subject: "Helmet", body: "Wear it.", date: "2027-01-02", empIds: ["e1", "e2"] }, x);

  it("a reminder is complete only when everyone signed the same wording", () => {
    const r = rem(), k = { name: "x", img: "data:,", at: "2027-01-02T08:00:00+08:00", of: words(r) };
    assert.equal(papers.allSigned(r), false);
    r.ink = { e1: k };
    assert.equal(papers.allSigned(r), false);
    r.ink = { e1: k, e2: k };
    assert.equal(papers.allSigned(r), true);
    r.body = "Wear it always.";
    assert.deepEqual(papers.ink(r), {}, "a signature does not move to new wording");
    assert.equal(papers.allSigned(r), false);
  });

  it("new wording takes back the ticks made by a signature, not those made by hand", () => {
    const r = rem({ ink: { e1: { of: "old" } }, acks: { e1: { on: "2027-01-02", screen: true }, e2: { on: "2027-01-02" } } });
    papers.clean(r);
    assert.deepEqual(Object.keys(r.acks), ["e2"]);
  });

  it("keeps on the sheet somebody who signed and then moved away", () => {
    const r = rem({ empIds: ["e1"] });
    r.ink = { e2: { of: words(r) } };
    assert.deepEqual(papers.people(r).map((e) => e.id), ["e1", "e2"]);
  });

  it("a clearance lists the departments still to sign, and ignores other CLR numbers", () => {
    const d = { id: "d1", seriesKey: "CLR", module: "clearance", no: "CLR2027-0001", empId: "e1", status: "Issued", ink: { 0: {} } };
    G.S.docreg = { d1: d, q: { id: "q", seriesKey: "CLR", module: "quitclaim", no: "CLR2027-0002", empId: "e1", status: "Issued" } };
    assert.deepEqual(papers.left(d).map((s) => s.who), ["Finance"]);
    assert.equal(papers.entry("CLR", "CLR2027-0001"), d);
    assert.equal(papers.entry("CLR", "CLR2027-0002"), null);
    assert.equal(papers.reopen(G.S.docreg.q), false);
  });

  it("checks the dates of a resignation letter", () => {
    assert.match(papers.letterProblem({ letterDate: "2027-01-02", lastDay: "" }), /both dates/);
    assert.match(papers.letterProblem({ letterDate: "2027-01-02", lastDay: "2027-01-01" }), /before/);
    assert.equal(papers.letterProblem({ letterDate: "2027-01-02", lastDay: "2027-02-01" }), "");
  });
});
