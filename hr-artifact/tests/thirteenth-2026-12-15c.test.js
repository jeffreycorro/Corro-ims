"use strict";

/* 2026-12-15c. Jeffrey, 15 Dec 2026, with the 13th Month Pay 2026 Final
   Computation PDF: "this is the 13th month how can we put this in the portal
   and approve" ... "Yes, build it". The computation goes in as one document;
   HR checks it and submits; that files one Request for Disbursement that
   waits for Jeffrey in the Approver tab like a payroll's. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const t13 = require("../public/hr-13th");
const disb = require("../public/hr-disburse");
const approver = require("../public/hr-approver");

const months = (v, from) => Array.from({ length: 12 }, (_, i) => (i >= (from || 0) ? v : null));
function seed() {
  return {
    id: "thirteenth-2026", year: 2026, runId: "13th|2026", cutoff: "2026-12-15", cutoffText: "Dec 15, 2026",
    basis: ["13th month pay = total basic pay earned from Jan 1 to Dec 15, 2026, divided by 12 (PD 851)."],
    rows: [
      { empId: "e1242", empNo: "1242", name: "Abapo, Jean C.", pdfName: "ABAPO, JEAN", section: "Site", no: 1, months: months(12252.72), total: 147032.67, div12: 12252.72, amount: 12260, cathMonths: months(13052.6), cathTotal: 156631.25, cath13: 13052.6 },
      { empId: "e1250", empNo: "1250", name: "Armenio, Toribio D.", pdfName: "ARMINIO, TORIBIO", section: "Site", no: 7, months: months(13223.12), total: 158677.5, div12: 13223.12, amount: 13230, cathMonths: months(13694.38), cathTotal: 164332.5, cath13: 13694.38 },
      { empId: "e1256", empNo: "1256", name: "Batas, Sophie V.", pdfName: "BATAS, SOPHIE", section: "Office", no: 3, months: months(13488.25), total: 161858.99, div12: 13488.25, amount: 13490, cathMonths: months(14669.2), cathTotal: 176030.41, cath13: 14669.2 },
    ],
    lines: {},
  };
}
function portal() {
  const stored = {};
  const S = {
    ui: { view: "thirteenth" },
    settings: { payrollBy: "Catherine A. Largo", hrSigs: { jeffrey: { data: "data:image/png;base64,SIG" } } },
    employees: {
      e1242: { id: "e1242", name: "Abapo, Jean C.", project: "UP She Shelter" },
      e1250: { id: "e1250", name: "Armenio, Toribio D.", project: "CORCONDEV Office", bankAcct: "0012-3456" },
      e1256: { id: "e1256", name: "Batas, Sophie V.", project: "CORCONDEV Office", bankAcct: "0099-0000" },
    },
    rfds: {},
    series: { RFD: { lastByYear: { 2026: 5 } } },
    db: {
      doc(p) {
        return {
          get: async () => ({ exists: !!stored[p], data: () => stored[p] }),
          set: async (d) => { stored[p] = JSON.parse(JSON.stringify(d)); return { data: () => stored[p] }; },
        };
      },
    },
  };
  stored["meta/thirteenth-2026"] = seed();
  return { S, stored };
}
function host(S, extra) {
  const puts = [];
  const toasts = [];
  return Object.assign({
    __hrS: S,
    puts, toasts,
    hrDisburse: disb,
    document: { getElementById: () => null, addEventListener() {} },
    put: async (c, id, o) => { puts.push([c, id]); S[c] = S[c] || {}; S[c][id] = o; return true; },
    toast: (m, k) => toasts.push([k, m]),
    render() {},
  }, extra || {});
}

describe("2026-12-15c 13th month pay in the portal", () => {
  it("is build 2026-12-15i", () => {
    assert.match(fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8"), /const BUILD = "2026-12-18c"/);
  });

  it("the page loads the screen after the disbursement form", () => {
    const shim = fs.readFileSync(path.join(ROOT, "public", "claude-shim.js"), "utf8");
    const a = shim.indexOf('loadCompanion("/hr-disburse.js"');
    const b = shim.indexOf('loadCompanion("/hr-13th.js", "data-hr-13th")');
    assert.ok(a > 0 && b > a, "hr-13th.js after hr-disburse.js");
  });

  it("loads the computation and adds it up by Site and Office, with Cath's beside it", async () => {
    const { S } = portal();
    const h = host(S);
    await t13.load(h);
    const t = t13.totalsOf(S.ui.t13.doc);
    assert.deepEqual([t.Site.n, t.Site.amount, t.Office.n, t.Office.amount, t.all.amount], [2, 25490, 1, 13490, 38980]);
    assert.equal(Math.round(t.all.cath * 100) / 100, 41416.18);
    const out = t13.viewHtml(h, S);
    assert.match(out, /13th Month Pay 2026/);
    assert.match(out, /<span class="pill mut">draft<\/span>/);
    assert.match(out, /Submit for approval/);
    assert.match(out, /on the PDF as ARMINIO, TORIBIO/, "the PDF spelling shows where the 201 name differs");
    assert.ok(!/on the PDF as ABAPO, JEAN/.test(out), "not for a missing middle initial");
    assert.equal(t13.nameDiffers("ALBURA, GREGORIO JR.", "Albura, Gregorio M. JR."), false);
    assert.equal(t13.nameDiffers("DUGADUGA, RONIE", "Dugaduga, Ronnie R."), true);
    assert.equal(t13.nameDiffers("DELIÑA, NEMUEL", "Deliña, Nemuel B."), false);
    assert.match(out, /data-t13-pay="e1242"/, "how each person is paid can be changed while a draft");
    assert.match(out, /tax-exempt and carries no SSS, PhilHealth or Pag-IBIG/);
  });

  it("each person is paid as their 201 says (bank account = BDO), unless HR picks otherwise", async () => {
    const { S } = portal();
    const h = host(S);
    await t13.load(h);
    let lines = t13.linesOf(h, S, S.ui.t13.doc);
    assert.deepEqual(lines.map((L) => [L.empId, L.payMethod, L.net, L.ded]), [["e1242", "cash", 12260, 0], ["e1250", "bdo", 13230, 0], ["e1256", "bdo", 13490, 0]]);
    assert.equal(t13.setPay(h, "e1250", "method", "cash"), true);
    assert.equal(S.ui.t13.dirty, true);
    t13.setPay(h, "e1256", "cash", "1,000");
    lines = t13.linesOf(h, S, S.ui.t13.doc);
    assert.equal(lines[1].payMethod, "cash");
    assert.deepEqual([lines[2].payCashAmt, lines[2].payBdoAmt], [1000, 12490]);
  });

  it("with nothing in the 201, each person is paid as on their last approved payroll", async () => {
    const { S } = portal();
    delete S.employees.e1256.bankAcct;
    delete S.employees.e1250.bankAcct;
    S.rfds["semi|2026-11-13"] = { id: "semi|2026-11-13", no: "RFD2026-002", status: "Approved", payKind: "semi", to: "2026-11-27", payees: [{ empId: "e1256", method: "bdo", net: 9000 }] };
    S.rfds["weekly|2026-12-03"] = { id: "weekly|2026-12-03", no: "RFD2026-005", status: "Approved", payKind: "weekly", to: "2026-12-09", payees: [{ empId: "e1250", method: "cash", net: 3000 }] };
    S.rfds["weekly|2026-11-26"] = { id: "weekly|2026-11-26", no: "RFD2026-003", status: "Approved", payKind: "weekly", to: "2026-12-02", payees: [{ empId: "e1250", method: "bdo", net: 3000 }] };
    const h = host(S);
    await t13.load(h);
    const lines = t13.linesOf(h, S, S.ui.t13.doc);
    assert.deepEqual(lines.map((L) => [L.empId, L.payMethod, L.payFrom || ""]), [["e1242", "cash", ""], ["e1250", "cash", "RFD2026-005"], ["e1256", "bdo", "RFD2026-002"]], "the latest payroll counts");
    assert.match(t13.viewHtml(h, S), /as on RFD2026-002/);
    t13.setPay(h, "e1256", "method", "cash");
    assert.equal(t13.linesOf(h, S, S.ui.t13.doc)[2].payMethod, "cash", "HR's pick wins");
  });

  it("Submit files one RFD for approval: the amount is the net, nothing deducted, each person on their 201 project", async () => {
    const { S, stored } = portal();
    const h = host(S);
    await t13.load(h);
    assert.equal(await t13.submit(h), true);
    const rfd = S.rfds["13th|2026"];
    assert.equal(rfd.status, "For approval");
    assert.equal(rfd.no, "RFD2026-006");
    assert.equal(rfd.payKind, "13th");
    assert.deepEqual([rfd.from, rfd.to], ["2026-01-01", "2026-12-15"]);
    assert.deepEqual([rfd.gross, rfd.ded, rfd.net, rfd.cash, rfd.bdo], [38980, 0, 38980, 12260, 26720]);
    assert.deepEqual(rfd.payees.map((p) => [p.name, p.net, p.projects[0].site]), [
      ["Abapo, Jean C.", 12260, "UP She Shelter"], ["Armenio, Toribio D.", 13230, "CORCONDEV Office"], ["Batas, Sophie V.", 13490, "CORCONDEV Office"],
    ]);
    assert.deepEqual(h.puts, [["rfds", "13th|2026"], ["series", "RFD"]]);
    assert.equal(stored["meta/thirteenth-2026"].submittedBy, "Catherine A. Largo");
    assert.equal(stored["meta/thirteenth-2026"].rfdNo, "RFD2026-006");
    assert.equal(t13.statusOf(S.ui.t13.doc, rfd), "For approval");
    const out = t13.viewHtml(h, S);
    assert.match(out, /RFD2026-006 waits in the Approver tab for Jeffrey James M\. Corro/);
    assert.match(out, /Take back to change/);
    assert.ok(!/data-t13-pay=/.test(out), "no changes while it waits");
    assert.equal(await t13.submit(h), false, "not filed twice");
    assert.equal(t13.setPay(h, "e1242", "method", "bdo"), false);
  });

  it("it waits in Jeffrey's Approver tab and on the approval list as the 13th month pay", async () => {
    const { S } = portal();
    const h = host(S);
    await t13.load(h);
    await t13.submit(h);
    const row = approver.queueItems(S).find((r) => r.kind === "rfd");
    assert.equal(row.employee, "13th month pay");
    assert.match(row.detail, /^13th month pay · 2026-01-01 · 2026-12-15 · 38980$/);
    const sheet = disb.printHtml(S.rfds["13th|2026"]);
    assert.match(sheet, /RFD2026-006 · 13th month pay · 2026-01-01 to 2026-12-15 · For approval/);
    assert.match(sheet, /13th Month Pay 2026 · 3 people/);
    assert.ok(!/Payrun 13th/.test(sheet));
    assert.equal(disb.kindName("semi"), "Semi-monthly");
    assert.equal(disb.kindName("weekly"), "Weekly");
    const action = fs.readFileSync(path.join(ROOT, "netlify", "lib", "hr-approve-action.js"), "utf8");
    assert.match(action, /if \(kind === "13th"\) return \("13th month pay " \+/);
  });

  it("Take back returns it to a draft HR can change and submit again", async () => {
    const { S } = portal();
    const h = host(S);
    await t13.load(h);
    await t13.submit(h);
    assert.equal(await t13.takeBack(h), true);
    assert.equal(S.rfds["13th|2026"].status, "Draft");
    assert.equal(S.rfds["13th|2026"].no, "RFD2026-006", "the number stays with it");
    assert.equal(t13.setPay(h, "e1242", "method", "bdo"), true);
    assert.equal(await t13.save(h), true);
    assert.equal(S.rfds["13th|2026"].bdo, 38980, "the draft request follows the change");
    assert.equal(await t13.submit(h), true);
    assert.equal(S.rfds["13th|2026"].status, "For approval");
  });

  it("approved: Jeffrey's signature prints on the computation only after his approval", async () => {
    const { S } = portal();
    const h = host(S);
    await t13.load(h);
    await t13.submit(h);
    const doc = S.ui.t13.doc;
    const waiting = t13.computationHtml(S, doc, S.rfds["13th|2026"], "<div>HEAD</div>");
    assert.match(waiting, /the approver's signature is not on this copy yet/);
    assert.ok(!/<img/.test(waiting));
    const res = approver.approveRecord(S.rfds["13th|2026"], { kind: "rfd", signature: "data:image/png;base64,SIG", by: "Jeffrey James M. Corro", at: "2026-12-15T10:30:00" });
    S.rfds["13th|2026"] = res.record;
    assert.equal(t13.statusOf(doc, res.record), "Approved");
    const signed = t13.computationHtml(S, doc, res.record, "");
    assert.match(signed, /<img src="data:image\/png;base64,SIG" alt="E-signature of Jeffrey James M\. Corro"/);
    assert.match(signed, /Approved Dec 15, 2026 10:30 AM · RFD2026-006/);
    assert.match(signed, /Catherine A\. Largo/);
    const out = t13.viewHtml(h, S);
    assert.match(out, /Approved by Jeffrey James M\. Corro, Dec 15, 2026 10:30 AM · RFD2026-006/);
    assert.ok(!/Take back|Submit for approval/.test(out));
    assert.equal(await t13.takeBack(h), false);
  });

  it("the slips: one per person, the amount, no deductions, how it is paid and a line to sign", async () => {
    const { S } = portal();
    const h = host(S);
    await t13.load(h);
    const doc = S.ui.t13.doc;
    const out = t13.slipsHtml(S, doc, null, t13.linesOf(h, S, doc));
    assert.equal((out.match(/class="slip"/g) || []).length, 3);
    assert.match(out, /Armenio, Toribio D\.[\s\S]*₱13,230\.00[\s\S]*BDO \(ATM\)/);
    assert.match(out, /Deductions<\/td><td class="num">₱0\.00/);
    assert.match(out, /I received the amount above as my 13th month pay for 2026\./);
    assert.match(out, /Not yet approved/);
  });

  it("refuses to submit someone missing from the 201", async () => {
    const { S } = portal();
    delete S.employees.e1256;
    const h = host(S);
    await t13.load(h);
    assert.equal(await t13.submit(h), false);
    assert.match(h.toasts.pop()[1], /Not in the 201: Batas, Sophie V\./);
    assert.deepEqual(S.rfds, {});
  });

  it("without the computation in the store, says so", async () => {
    const { S, stored } = portal();
    delete stored["meta/thirteenth-2026"];
    const h = host(S);
    await t13.load(h);
    assert.match(t13.viewHtml(h, S), /The 2026 Final Computation is not in the portal yet\./);
  });
});
