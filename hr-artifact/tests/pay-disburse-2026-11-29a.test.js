"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const hr = require("../public/hr-disburse");

describe("payrun payment method", function () {
  it("defaults to BDO when a bank account is on file and no payout field is set", function () {
    const line = hr.applyLine({ net: 1500, empId: "e1", name: "Sample, Ada" }, { bankAcct: "001122" }, {});
    assert.equal(line.payMethod, "bdo");
    assert.equal(line.payCashAmt, 0);
    assert.equal(line.payBdoAmt, 1500);
    assert.equal(line.payTouched, false);
  });

  it("uses the 201 payout field ahead of the bank account", function () {
    const cash = hr.applyLine({ net: 900 }, { bankAcct: "001122", payout: "Cash" }, {});
    assert.equal(cash.payMethod, "cash");
    assert.equal(cash.payCashAmt, 900);
    assert.equal(cash.payBdoAmt, 0);
    const other = hr.applyLine({ net: 400 }, { payout: "Other: Sample Bank" }, {});
    assert.equal(other.payMethod, "other");
    assert.equal(other.payBank, "Sample Bank");
    assert.equal(other.payOtherAmt, 400);
  });

  it("pays a cash part and the rest by ATM", function () {
    const line = hr.applyLine(
      { net: 12000, empId: "e2", name: "Sample, Ben" },
      { bankAcct: "009900" },
      { payTouched: true, payMethod: "bdo", payCash: 8000 }
    );
    assert.equal(line.payCashAmt, 8000);
    assert.equal(line.payBdoAmt, 4000);
    assert.equal(line.payOtherAmt, 0);
    const totals = hr.totals([line]);
    assert.equal(totals.cash, 8000);
    assert.equal(totals.bdo, 4000);
    assert.equal(totals.net, 12000);
  });

  it("does not let the cash part exceed net", function () {
    const line = hr.applyLine({ net: 3000 }, { payout: "BDO (ATM)" }, { payTouched: true, payMethod: "bdo", payCash: 9000 });
    assert.equal(line.payCashAmt, 3000);
    assert.equal(line.payBdoAmt, 0);
  });

  it("locks the editor once the run is not a draft", function () {
    const html = hr.screenHtml(
      [{ empId: "e1", name: "Reyes, Ana", net: 100, payMethod: "cash", payCashAmt: 100, payBdoAmt: 0, payOtherAmt: 0 }],
      { locked: true }
    );
    assert.match(html, /id="pay-methods"/);
    assert.match(html, /disabled/);
    assert.match(html, /id="pay-method-totals"/);
    assert.match(html, /Cash/);
    assert.match(html, /BDO \(ATM\)/);
  });
});

describe("request for disbursement", function () {
  function run(id, kind) {
    return { id: id, kind: kind, from: "2026-11-13", to: "2026-11-27", lines: {} };
  }
  function line(extra) {
    return Object.assign({
      empId: "e2",
      empNo: "22",
      name: "Sample, Ben",
      gross: 12000,
      ded: 0,
      net: 12000,
      payMethod: "bdo",
      payCashAmt: 8000,
      payBdoAmt: 4000,
      payOtherAmt: 0,
    }, extra || {});
  }

  it("files one request per payrun and keeps the control number", function () {
    const S = { rfds: {}, series: {}, employees: {} };
    const first = hr.sync(S, run("semi|2026-11-13", "semi"), [line()], { mode: "submit", now: "2026-11-29T01:00:00.000Z" });
    assert.equal(first.ok, true);
    assert.equal(first.rfd.id, "semi|2026-11-13");
    assert.equal(first.rfd.no, "RFD2026-001");
    assert.equal(first.rfd.status, "Draft");
    assert.equal(first.rfd.cash, 8000);
    assert.equal(first.rfd.bdo, 4000);
    S.rfds[first.rfd.id] = first.rfd;
    S.series.RFD = first.series;
    const changed = line({ net: 13000, gross: 13000, payBdoAmt: 5000 });
    const again = hr.sync(S, run("semi|2026-11-13", "semi"), [changed], { mode: "finalize", now: "2026-11-29T02:00:00.000Z" });
    assert.equal(again.rfd.no, "RFD2026-001");
    assert.equal(again.rfd.id, first.rfd.id);
    assert.equal(again.rfd.net, 13000);
    assert.equal(again.rfd.bdo, 5000);
    assert.equal(again.rfd.status, "For approval");
    S.rfds[again.rfd.id] = again.rfd;
    const weekly = hr.sync(S, run("weekly|2026-11-19", "weekly"), [line({ net: 500, gross: 500, payCashAmt: 0, payBdoAmt: 500 })], { mode: "submit" });
    assert.equal(weekly.rfd.no, "RFD2026-002");
    assert.equal(weekly.rfd.id, "weekly|2026-11-19");
  });

  it("updates a draft before finalize and does not rewrite an approved request", function () {
    const S = { rfds: {}, series: {}, employees: {} };
    const filed = hr.sync(S, run("weekly|2026-11-19", "weekly"), [line()], { mode: "submit" });
    S.rfds[filed.rfd.id] = filed.rfd;
    S.series.RFD = filed.series;
    const back = hr.sync(S, run("weekly|2026-11-19", "weekly"), [line({ net: 1000, gross: 1000, payCashAmt: 1000, payBdoAmt: 0, payMethod: "cash" })], { mode: "return" });
    assert.equal(back.rfd.status, "Draft");
    assert.equal(back.rfd.no, filed.rfd.no);
    assert.equal(back.rfd.net, 1000);
    S.rfds[back.rfd.id] = back.rfd;
    const saved = hr.sync(S, run("weekly|2026-11-19", "weekly"), [line()], { mode: "save" });
    assert.equal(saved.rfd.status, "Draft");
    assert.equal(saved.rfd.net, 12000);
    saved.rfd.status = "Approved";
    saved.rfd.pdfIncludesSignature = true;
    S.rfds[saved.rfd.id] = saved.rfd;
    const frozen = hr.sync(S, run("weekly|2026-11-19", "weekly"), [line({ net: 1 })], { mode: "finalize" });
    assert.equal(frozen.frozen, true);
    assert.equal(frozen.rfd.net, 12000);
    assert.equal(frozen.rfd.status, "Approved");
  });

  it("refuses a control number that another request already holds", function () {
    const S = { rfds: { a: { id: "a", no: "RFD2026-001" } } };
    const conflict = hr.conflictForWrite("b", { no: "RFD2026-001" }, S);
    assert.equal(conflict.code, hr.DUP_CODE);
    assert.equal(hr.conflictForWrite("a", { no: "RFD2026-001" }, S), null);
  });

  it("prints the method totals and the payee line", function () {
    const rec = hr.sync({ rfds: {}, series: {} }, run("semi|2026-11-13", "semi"), [line()], { mode: "finalize" }).rfd;
    const html = hr.printHtml(rec, {});
    assert.match(html, /REQUEST FOR DISBURSEMENT/);
    assert.match(html, /RFD2026-001/);
    assert.match(html, /Sample, Ben/);
    assert.match(html, /data-rfd-waiting="1"/);
    assert.match(html, /₱8,000\.00/);
    assert.match(html, /₱4,000\.00/);
  });
});

describe("disbursement wiring", function () {
  it("is build 2026-12-02a and the shim loads the companion", function () {
    const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
    const shim = fs.readFileSync(path.join(__dirname, "../public/claude-shim.js"), "utf8");
    const approver = fs.readFileSync(path.join(__dirname, "../public/hr-approver.js"), "utf8");
    const migration = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20261129000001_hr_rfds.sql"), "utf8");
    assert.match(html, /const BUILD = "2026-12-11b"/);
    assert.match(html, /payPersistRfd/);
    assert.match(html, /function printRfd/);
    assert.match(shim, /hr-disburse\.js/);
    assert.match(approver, /kind === "rfd"/);
    assert.match(migration, /'rfds'/);
    assert.doesNotMatch(migration, /drop |delete from/i);
  });
});
