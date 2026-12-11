"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const sheetSrc = fs.readFileSync(path.join(root, "public/hr-payroll-sheet.js"), "utf8");
const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
const printPdfSrc = fs.readFileSync(path.join(root, "netlify/lib/print-pdf.js"), "utf8");
const { renderPrintPdf } = require("../netlify/lib/print-pdf");
const { createHandler, sha256 } = require("../netlify/lib/hr-approve-action");

const SECRET = "test-bot-secret-do-not-use-in-production-0123456789";
const HASH = sha256(SECRET);
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const LONG = "A decision note that is fairly long so the last page grows and may overflow the sheet when printed to A4 landscape with the sign-off block.";

function loadSheet() {
  const ctx = { console, TextEncoder, Intl };
  vm.runInNewContext(sheetSrc, ctx);
  return ctx.hrPaySheet;
}

const P = loadSheet();

function person(i, extra) {
  return Object.assign({
    empId: "e" + i,
    empNo: String(200 + i),
    name: "Sample, Person " + i,
    position: "Laborer",
    site: "YARD",
    daily: 500,
    days: 6,
    ot: 1,
    otPay: 62.5,
    allowance: 0,
    gross: 3062.5,
    sss: 100,
    phic: 50,
    hdmf: 50,
    ca: 20,
    uniform: 10,
    late: 5,
    sssLoan: 30,
    hdmfLoan: 15,
    net: 2782.5,
  }, extra || {});
}

function approvedRun(lines, extra) {
  return Object.assign({
    kind: "semi",
    from: "2026-11-13",
    to: "2026-11-27",
    release: "2026-11-30",
    runId: "semi|2026-11-13",
    status: "approved",
    approvedAt: "2026-11-30T07:58:00.000Z",
    printedAt: "2026-11-30T08:05:00.000Z",
    signatorySrc: PNG,
    signatoryName: "Jeffrey James M. Corro",
    signatoryTitle: "CEO / President",
    note: "This is a draft. Figures may change before approval.",
    lines: lines,
  }, extra || {});
}

function cents(amount) {
  return Math.round(Number(amount) * 100);
}

function kpiAmount(printed, key) {
  const m = printed.match(new RegExp('data-kpi="' + key + '" data-amount="([^"]+)"'));
  assert.ok(m, key);
  return m[1];
}

function pdfPageCount(buf) {
  const text = Buffer.from(buf).toString("latin1");
  return (text.match(/\/Type\s*\/Page[^s]/g) || []).length;
}

function footerPairs(printed) {
  return Array.from(printed.matchAll(/Page (\d+) of (\d+)/g)).map(function (m) {
    return { n: Number(m[1]), of: Number(m[2]) };
  });
}

describe("2026-12-01a approved payroll print", function () {
  it("is build 2026-12-02a and renders the approved HTML with Chromium", function () {
    assert.match(html, /const BUILD = "2026-12-11f"/);
    assert.match(printPdfSrc, /@sparticuz\/chromium/);
    assert.match(printPdfSrc, /puppeteer-core/);
    assert.match(printPdfSrc, /pdfLibPdf/);
  });

  it("includes SSS loan and Pag-IBIG loan in the deductions summary", function () {
    const lines = [person(1), person(2, { sssLoan: 70, hdmfLoan: 25, net: 2732.5 })];
    const printed = P.printHTML(approvedRun(lines, { note: "Pay on Monday." }));
    const expected = lines.reduce(function (n, L) {
      return n + cents(L.sss) + cents(L.phic) + cents(L.hdmf) + cents(L.ca) + cents(L.uniform) + cents(L.late) + cents(L.sssLoan) + cents(L.hdmfLoan);
    }, 0);
    const withoutLoans = lines.reduce(function (n, L) {
      return n + cents(L.sss) + cents(L.phic) + cents(L.hdmf) + cents(L.ca) + cents(L.uniform) + cents(L.late);
    }, 0);
    assert.equal(kpiAmount(printed, "deductions"), (expected / 100).toFixed(2));
    assert.notEqual(kpiAmount(printed, "deductions"), (withoutLoans / 100).toFixed(2));
    assert.match(printed, /data-pay-loans="1"/);
    assert.match(printed, /SSS loan/);
    assert.match(printed, /Pag-IBIG loan/);
  });

  it("leaves the draft disclaimer off an approved copy and keeps it on a draft", function () {
    const lines = [person(1)];
    const approved = P.printHTML(approvedRun(lines));
    assert.doesNotMatch(approved, /This is a draft/);
    assert.doesNotMatch(approved, /Figures may change/);
    assert.doesNotMatch(approved, /This is the approved/);
    assert.doesNotMatch(approved, /Figures come from the live HR portal/);
    assert.doesNotMatch(approved, /class="pay-rpt-watermark"/);
    assert.doesNotMatch(approved, /data-pay-pill="draft"/);
    assert.doesNotMatch(approved, /Notes on this draft run/);
    const draft = P.printHTML({
      kind: "weekly",
      from: "2026-11-05",
      to: "2026-11-11",
      release: "2026-11-14",
      status: "draft",
      printedAt: "2026-11-30T08:05:00.000Z",
      signatorySrc: PNG,
      lines: [person(1, { net: 100, gross: 100 })],
    });
    assert.match(draft, /data-pay-pill="draft"/);
    assert.match(draft, />DRAFT</);
    assert.match(draft, /pay-rpt-watermark/);
    assert.match(draft, /This is the draft weekly payroll report/);
  });

  it("stamps APPROVED by Jeffrey James Corro and puts the e-signature on Approved by", function () {
    const printed = P.printHTML(approvedRun([person(1)], { note: "Release on Monday." }));
    assert.match(printed, /data-pay-pill="approved"/);
    assert.match(printed, /APPROVED by Jeffrey James Corro, 30 Nov 2026, 3:58 PM/);
    assert.match(printed, /APPROVED BY JEFFREY JAMES CORRO/);
    assert.match(printed, /class="pay-approval-sig"/);
    assert.match(printed, new RegExp('src="' + PNG.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '"'));
    assert.match(printed, /Approved by/);
    assert.match(printed, /Jeffrey James M\. Corro, CEO \/ President/);
    assert.match(printed, /may be paid/);
    assert.match(printed, /Release on Monday\./);
  });

  it("numbers Page X of Y for every section, including a long closing block", function () {
    const lines = [];
    for (let i = 0; i < 23; i += 1) {
      lines.push(person(i, i < 3 ? { caNote: LONG } : {}));
    }
    const printed = P.printHTML(approvedRun(lines, { note: LONG + " " + LONG }));
    const sections = printed.match(/class="pay-rpt-page"/g) || [];
    const feet = footerPairs(printed);
    assert.ok(sections.length > 1);
    assert.equal(feet.length, sections.length);
    feet.forEach(function (f, idx) {
      assert.equal(f.n, idx + 1);
      assert.equal(f.of, sections.length);
    });
    assert.match(printed, /Page 1 of /);
    assert.match(printed, new RegExp("Page " + sections.length + " of " + sections.length));
  });

  it("prints that HTML to a PDF whose page count matches the footer", async function () {
    const lines = [];
    for (let i = 0; i < 23; i += 1) {
      lines.push(person(i, i < 3 ? { note: LONG } : {}));
    }
    const printed = P.printHTML(approvedRun(lines, { note: LONG }));
    const sections = (printed.match(/class="pay-rpt-page"/g) || []).length;
    const bytes = await renderPrintPdf(printed);
    assert.equal(Buffer.from(bytes).slice(0, 4).toString(), "%PDF");
    assert.equal(pdfPageCount(bytes), sections);
  });
});

describe("2026-12-01a hr-approve dry run", function () {
  it("renders the approved payrun in memory and does not store it", async function () {
    const captured = [];
    const writes = [];
    const uploads = [];
    const store = {
      employees: {
        e1: {
          id: "e1",
          empNo: "21",
          name: "Sample, Ada",
          position: "Staff",
          project: "OFFICE",
          payType: "Weekly",
          rateType: "daily",
          dailyRate: 500,
          status: "Regular",
          dateHired: "2020-01-01",
          recur: { sssLoan: { amount: 40, balance: 400 }, hdmfLoan: { amount: 25, balance: 200 } },
        },
      },
      daily: {
        d20261119: {
          id: "d20261119",
          date: "2026-11-19",
          rows: { e1: { s: "Present", day: 1, ot: 0, site: "OFFICE", in: "08:00", out: "17:00" } },
        },
      },
      settings: {
        signatory: "Jeffrey James M. Corro",
        signatoryTitle: "CEO / President",
        payrollBy: "Catherine A. Largo",
        otPolicy: 1,
        otFormGateWaived: true,
        ded: { sss: 0, phic: 0, hdmf: 0 },
        hrSigs: { signatory: { data: PNG, title: "jeffrey.png" } },
      },
      advances: {},
      projects: {},
      payruns: {
        "weekly|2026-11-19": {
          id: "weekly|2026-11-19",
          kind: "weekly",
          from: "2026-11-19",
          to: "2026-11-25",
          status: "draft",
          note: "This is a draft. Figures may change before approval.",
          lines: {},
        },
      },
      rfds: {},
      otplans: {},
      otreps: {},
      leaves: {},
      ui: {},
    };
    const handler = createHandler({
      rest: async function (req) {
        if (String(req.path).indexOf("hr_bot_secrets") >= 0) return [{ secret_sha256: HASH }];
        return null;
      },
      getDoc: async function () { return null; },
      setDoc: async function (collection, id, data) { writes.push({ collection, id, data }); return { id, data }; },
      deleteDoc: async function () {},
      listCollection: async function () { return []; },
      putObject: async function (objectPath, bytes) { uploads.push({ objectPath, bytes }); return { path: objectPath }; },
      signDownload: async function (objectPath) { return { signedUrl: "https://files.example.test/" + objectPath, path: objectPath }; },
      renderPrintPdf: async function (body) {
        captured.push(body);
        return Buffer.from("%PDF-1.4 dry");
      },
      printBlocked: function () { return ""; },
      drive: false,
      loadDecision: false,
      today: "2026-11-29",
      now: "2026-11-29 10:00",
      store: store,
    });
    const res = await handler({
      httpMethod: "POST",
      headers: { authorization: "Bearer " + SECRET },
      body: JSON.stringify({ kind: "payrun", id: "weekly|2026-11-19", dryRun: true, render: true }),
    });
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.dryRun, true);
    assert.equal(body.rendered, true);
    assert.equal(body.pdf, "ready");
    assert.equal(body.approvedPdfUrl, null);
    assert.equal(body.newStatus, "approved");
    assert.equal(writes.length, 0);
    assert.equal(uploads.length, 0);
    assert.equal(store.payruns["weekly|2026-11-19"].status, "draft");
    assert.equal(captured.length, 1);
    assert.match(captured[0], /APPROVED by Jeffrey James Corro/);
    assert.match(captured[0], /class="pay-approval-sig"/);
    assert.match(captured[0], /data-pay-loans="1"/);
    assert.doesNotMatch(captured[0], /This is a draft/);
    assert.doesNotMatch(captured[0], /class="pay-rpt-watermark"/);
  });
});
