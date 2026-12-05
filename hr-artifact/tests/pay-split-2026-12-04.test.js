"use strict";

/* Each person's project split on the payroll and its Request for Disbursement (2026-12-04, Jeffrey: "let HR send the
   split" / "the hr portal payroll should have the split"), so each disbursement voucher names the project(s) it pays. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("path");
const vm = require("node:vm");

const hr = require("../public/hr-disburse");
const src = fs.readFileSync(path.join(__dirname, "../public/hr-project-pay.js"), "utf8");

function load() {
  const ctx = { console: console, TextEncoder: TextEncoder, Uint8Array: Uint8Array, Uint32Array: Uint32Array };
  vm.runInNewContext(src, ctx);
  return ctx;
}

function line(over) {
  return Object.assign({
    empId: "e1", empNo: "1278", name: "Kiamco, Jophil", site: "Tawason", daily: 500, hourly: 62.5,
    days: 4, ot: 2, otPay: 125, holPay: 0, allowance: 0, incentive: 0, basic: 2000, gross: 2125,
    late: 10, ca: 40, uniform: 20, sss: 100, phic: 0, hdmf: 0, sssLoan: 0, hdmfLoan: 0, ded: 170, net: 1955,
    rows: [
      { date: "2026-11-02", site: "Tagba-o", day: 1, ot: 2, lateMin: 10, in: "8:10 AM", out: "5:00 PM" },
      { date: "2026-11-03", site: "Tagba-o", day: 1, ot: 0, lateMin: 0, in: "8:00 AM", out: "5:00 PM" },
      { date: "2026-11-04", site: "Tawason", day: 1, ot: 0, lateMin: 0, in: "8:00 AM", out: "5:00 PM" },
      { date: "2026-11-05", site: "Tawason", day: 1, ot: 0, lateMin: 0, in: "8:00 AM", out: "5:00 PM" }
    ]
  }, over || {});
}

const sum = (xs) => Math.round(xs.reduce((n, x) => n + x.net, 0) * 100) / 100;

describe("2026-12-04 each person's project split", () => {
  it("keeps each person's split, adding up to their net, and matching the project totals", () => {
    const ctx = load();
    const one = line();
    const two = line({ empId: "e2", empNo: "1300", name: "Sample, Ben", net: 2100, rows: [
      { date: "2026-11-02", site: "Tawason", day: 1, ot: 0, lateMin: 0 },
      { date: "2026-11-03", site: "Tawason", day: 1, ot: 0, lateMin: 0 },
      { date: "2026-11-04", site: "Tawason", day: 1, ot: 0, lateMin: 0 },
      { date: "2026-11-05", site: "Tawason", day: 1, ot: 0, lateMin: 0 }
    ] });
    const summary = JSON.parse(JSON.stringify(ctx.payProjectSummary([one, two], { otPolicy: 1 })));
    const e1 = summary.byEmp.e1;
    assert.deepEqual(e1.map((x) => x.site).sort(), ["Tagba-o", "Tawason"]);
    assert.equal(sum(e1), 1955);
    assert.deepEqual(summary.byEmp.e2.map((x) => x.site), ["Tawason"]);
    assert.equal(sum(summary.byEmp.e2), 2100);
    for (const s of summary.sites) {
      const fromPeople = Object.values(summary.byEmp).flat().filter((x) => x.site === s.site);
      assert.equal(sum(fromPeople), s.net, s.site);
    }
  });

  it("payPersonSplit uses the payroll settings and returns the same split", () => {
    const ctx = load();
    const split = JSON.parse(JSON.stringify(ctx.payPersonSplit([line()], { settings: { otPolicy: 1 } })));
    assert.equal(sum(split.e1), 1955);
  });

  it("puts the split on each RFD payee and prints it", () => {
    const split = { e1: [{ site: "Tagba-o", days: 2, net: 1000.5 }, { site: "Tawason", days: 2, net: 954.5 }] };
    const L = hr.applyLine(line(), { payout: "Cash" }, {});
    const out = hr.sync({ rfds: {}, employees: {} }, { id: "weekly|2026-11-02", kind: "weekly", from: "2026-11-02", to: "2026-11-08" }, [L], { mode: "finalize", split, now: "2026-12-04T00:00:00Z" });
    const p = out.rfd.payees[0];
    assert.deepEqual(p.projects, [{ site: "Tagba-o", days: 2, net: 1000.5 }, { site: "Tawason", days: 2, net: 954.5 }]);
    const html = hr.printHtml(out.rfd, {});
    assert.match(html, /Project\(s\)/);
    assert.match(html, /Tagba-o ₱1,000\.50 · Tawason ₱954\.50/);
  });

  it("keeps the split already on the request when the project summary is not loaded (the approver bot)", () => {
    const L = hr.applyLine(line(), { payout: "Cash" }, {});
    const run = { id: "weekly|2026-11-02", kind: "weekly", from: "2026-11-02", to: "2026-11-08" };
    const first = hr.sync({ rfds: {} }, run, [L], { mode: "finalize", split: { e1: [{ site: "Tawason", days: 4, net: 1955 }] } }).rfd;
    const again = hr.sync({ rfds: { [run.id]: Object.assign({}, first, { status: "Draft" }) } }, run, [L], { mode: "save" }).rfd;
    assert.deepEqual(again.payees[0].projects, [{ site: "Tawason", days: 4, net: 1955 }]);
  });
});
