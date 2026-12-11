"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
const sheetSrc = fs.readFileSync(path.join(root, "public/hr-payroll-sheet.js"), "utf8");
const { renderPrintPdf } = require("../netlify/lib/print-pdf");

const LOGO = "data:image/png;base64," + "Q".repeat(80);
const ISO = "data:image/png;base64," + "R".repeat(80);
const SIG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const INTERNAL = "See /workspace/payroll/fix.sql and the bot remark on otr_secret.xlsx";

function loadSheet() {
  const ctx = { console, TextEncoder, Intl };
  vm.runInNewContext(sheetSrc, ctx);
  return ctx.hrPaySheet;
}

const P = loadSheet();

function person(over) {
  return Object.assign({
    empId: "e1",
    empNo: "1001",
    name: "Santos, Ben",
    position: "Laborer",
    site: "North Yard",
    daily: 500,
    days: 6,
    basic: 3000,
    ot: 2,
    otPay: 125,
    gross: 3125,
    sss: 100,
    phic: 50,
    hdmf: 25,
    ca: 0,
    uniform: 0,
    late: 0,
    sssLoan: 0,
    hdmfLoan: 0,
    ded: 175,
    net: 2950,
  }, over || {});
}

function approvedRun(lines, extra) {
  return Object.assign({
    kind: "weekly",
    from: "2026-12-03",
    to: "2026-12-09",
    release: "2026-12-12",
    runId: "weekly|2026-12-03",
    status: "approved",
    approvedAt: "2026-12-11T04:40:00.000Z",
    printedAt: "2026-12-11T05:00:00.000Z",
    signatorySrc: SIG,
    signatoryName: "Jeffrey James M. Corro",
    signatoryTitle: "CEO / President",
    logo: LOGO,
    isoBadge: ISO,
    note: INTERNAL,
    lines: lines,
  }, extra || {});
}

function attrAmount(src, attr, key) {
  const m = src.match(new RegExp('data-' + attr + '="' + key + '" data-amount="([^"]+)"'));
  assert.ok(m, attr + " " + key);
  return Number(m[1]);
}

function pdfPageCount(buf) {
  const text = Buffer.from(buf).toString("latin1");
  return (text.match(/\/Type\s*\/Page[^s]/g) || []).length;
}

describe("2026-12-11h approved payroll layout", function () {
  it("is build 2026-12-11h", function () {
    assert.match(html, /const BUILD = "2026-12-11h"/);
  });

  it("groups sites, and subtotals add up to the grand total", function () {
    const lines = [
      person({ empId: "a", empNo: "11", name: "Cruz, Ana", site: "South Yard", days: 5, basic: 2500, ot: 0, otPay: 0, gross: 2500, sss: 0, phic: 0, hdmf: 0, ded: 0, net: 2500 }),
      person({ empId: "b", name: "Santos, Ben", site: "North Yard" }),
      person({ empId: "c", empNo: "12", name: "Reyes, Cara", site: "North Yard", days: 4, basic: 2000, ot: 1, otPay: 62.5, gross: 2062.5, net: 1887.5, ca: 100, late: 50, uniform: 10, sssLoan: 20, hdmfLoan: 5, ded: 360 }),
      person({ empId: "z", name: "Nada, Zero", site: "South Yard", net: 0, gross: 100, caNote: INTERNAL }),
    ];
    const printed = P.printHTML(approvedRun(lines, {
      lines: lines.map(function (L) {
        return Object.assign({}, L, { note: INTERNAL, caNote: INTERNAL });
      }),
    }));
    assert.doesNotMatch(printed, /Nada, Zero/);
    assert.doesNotMatch(printed, /\/workspace\/payroll/);
    assert.doesNotMatch(printed, /fix\.sql/);
    assert.doesNotMatch(printed, /otr_secret/);
    assert.doesNotMatch(printed, /bot remark/);
    const northAt = printed.indexOf('data-pay-site="North Yard"');
    const southAt = printed.indexOf('data-pay-site="South Yard"');
    assert.ok(northAt > 0 && northAt < southAt, "higher gross site comes first");
    assert.match(printed, /North Yard \(2\)/);
    assert.match(printed, /South Yard \(1\)/);
    assert.match(printed, />Cruz, Ana</);
    const subGross = Array.from(printed.matchAll(/data-pay-subtotal="[^"]+" data-days="[^"]+" data-ot="[^"]+" data-otPay="[^"]+" data-gross="([^"]+)"/g))
      .reduce(function (n, m) { return n + Math.round(Number(m[1]) * 100); }, 0);
    const subNet = Array.from(printed.matchAll(/data-net="([^"]+)" data-ded="/g))
      .reduce(function (n, m) { return n + Math.round(Number(m[1]) * 100); }, 0);
    assert.equal((subGross / 100).toFixed(2), attrAmount(printed, "total", "gross").toFixed(2));
    assert.equal((subNet / 100).toFixed(2), attrAmount(printed, "total", "net").toFixed(2));
    assert.equal(attrAmount(printed, "kpi", "people"), 3);
    assert.equal(attrAmount(printed, "kpi", "days"), attrAmount(printed, "total", "days"));
    assert.equal(attrAmount(printed, "kpi", "ot"), attrAmount(printed, "total", "ot"));
    assert.equal(attrAmount(printed, "kpi", "gross"), attrAmount(printed, "total", "gross"));
    assert.equal(attrAmount(printed, "kpi", "net"), attrAmount(printed, "total", "net"));
    assert.match(printed, /data-kpi="cash"/);
    assert.match(printed, /data-kpi="bdo"/);
    assert.match(printed, /data-kpi="otherPay"/);
    assert.equal((printed.match(new RegExp(LOGO.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length, 1);
    assert.equal((printed.match(new RegExp(ISO.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length, 1);
    assert.match(printed, /class="pay-approval-stamp"/);
    assert.match(printed, /APPROVED by Jeffrey James Corro/);
    assert.match(printed, /class="pay-approval-sig"/);
    assert.match(printed, /Approved by/);
    assert.match(printed, /Asia\/Manila/);
    assert.match(printed, /may be paid/);
    assert.match(printed, /data-pay-loans="1"/);
    const heads = printed.match(/<th>[^<]+<\/th>/g).map(function (h) { return h.replace(/<\/?th>/g, ""); });
    assert.deepEqual(heads, ["Name", "Emp no", "Daily rate", "Days", "Basic", "OT hrs", "OT pay", "Gross", "SSS", "PhilHealth", "Pag-IBIG", "CA", "Other ded.", "Net"]);
  });

  it("uses a DRAFT stamp without the e-signature, and SUBMITTED without a watermark", function () {
    const draft = P.printHTML({
      kind: "weekly",
      from: "2026-12-03",
      to: "2026-12-09",
      status: "draft",
      signatorySrc: SIG,
      note: INTERNAL,
      lines: [person({ note: INTERNAL })],
    });
    assert.match(draft, /data-pay-pill="draft"/);
    assert.match(draft, />DRAFT</);
    assert.match(draft, /pay-rpt-watermark/);
    assert.doesNotMatch(draft, /pay-approval-sig/);
    assert.doesNotMatch(draft, /APPROVED by Jeffrey James Corro/);
    assert.doesNotMatch(draft, /may be paid/);
    assert.doesNotMatch(draft, /otr_secret/);
    const submitted = P.printHTML({
      kind: "weekly",
      from: "2026-12-03",
      to: "2026-12-09",
      status: "submitted",
      signatorySrc: SIG,
      lines: [person()],
    });
    assert.match(submitted, /data-pay-pill="submitted"/);
    assert.match(submitted, />SUBMITTED</);
    assert.doesNotMatch(submitted, /class="pay-rpt-watermark"/);
    assert.doesNotMatch(submitted, /pay-approval-sig/);
  });

  it("prints four payslips on a page and no approval stamp", function () {
    const lines = [];
    for (let i = 0; i < 5; i += 1) {
      lines.push(person({
        empId: "p" + i,
        empNo: String(2000 + i),
        name: "Worker, Sample " + i,
        site: i < 3 ? "North Yard" : "South Yard",
        position: "Helper",
        sss: i === 0 ? 0 : 10,
        refusedContrib: i === 0,
        net: 1000 + i,
        gross: 1100 + i,
      }));
    }
    const sheet = P.payslipsSheetHTML(lines, approvedRun(lines));
    assert.match(sheet, /data-payslips="4"/);
    assert.equal((sheet.match(/data-payslip-page="/g) || []).length, 2);
    const first = sheet.split('data-payslip-page="2"')[0];
    assert.equal((first.match(/class="ps4-slip"/g) || []).length, 4);
    assert.equal((sheet.match(/class="ps4-slip"/g) || []).length, 5);
    assert.match(sheet, />PAYSLIP</);
    assert.match(sheet, /EMPLOYEE/);
    assert.match(sheet, /ID NUMBER/);
    assert.match(sheet, /PROJECT/);
    assert.match(sheet, /DESIGNATION/);
    assert.match(sheet, /NET TOTAL/);
    assert.match(sheet, /Voluntary Contribution/);
    assert.doesNotMatch(sheet, /pay-approval/);
    assert.doesNotMatch(sheet, /APPROVED/);
    assert.equal((sheet.match(new RegExp(LOGO.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length, 1);
    assert.equal((sheet.match(new RegExp(ISO.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length, 1);
    const north = sheet.indexOf("NORTH YARD");
    const south = sheet.indexOf("SOUTH YARD");
    assert.ok(north > 0 && north < south);
  });

  it("renders a synthetic approved report to PDF", async function () {
    const lines = [
      person(),
      person({ empId: "c", empNo: "1002", name: "Cruz, Ana", site: "South Yard", days: 5, basic: 2500, ot: 0, otPay: 0, gross: 2500, ded: 0, net: 2500, sss: 0, phic: 0, hdmf: 0 }),
    ];
    const printed = P.printHTML(approvedRun(lines));
    const bytes = await renderPrintPdf(printed);
    assert.equal(Buffer.from(bytes).slice(0, 4).toString(), "%PDF");
    const pages = pdfPageCount(bytes);
    assert.ok(pages >= 1 && pages <= 3, "pages " + pages);
    const outDir = process.env.PAYROLL_LAYOUT_ARTIFACTS;
    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, "synthetic-payroll.pdf"), bytes);
      const slips = P.payslipsSheetHTML(lines.concat([
        person({ empId: "d", empNo: "1003", name: "Reyes, Cara", site: "North Yard" }),
        person({ empId: "e", empNo: "1004", name: "Diaz, Dana", site: "South Yard" }),
        person({ empId: "f", empNo: "1005", name: "Eva, Sample", site: "South Yard" }),
      ]), approvedRun(lines));
      const slipBytes = await renderPrintPdf(slips);
      fs.writeFileSync(path.join(outDir, "synthetic-payslips.pdf"), slipBytes);
    }
  });
});
