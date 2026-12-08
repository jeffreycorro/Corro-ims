"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { PDFDocument } = require("pdf-lib");

const hr = require("../public/hr-disburse");
const { createHandler, sha256 } = require("../netlify/lib/hr-approve-action");
const { renderPrintPdf } = require("../netlify/lib/print-pdf");

const SECRET = "test-bot-secret-do-not-use-in-production-0123456789";
const HASH = sha256(SECRET);
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function approved(extra) {
  return Object.assign({
    id: "weekly|2026-12-01",
    payrunId: "weekly|2026-12-01",
    no: "RFD2026-001",
    kind: "rfd",
    status: "Approved",
    pdfIncludesSignature: true,
    approvedBy: "Jeffrey James M. Corro",
    approvedAt: "2026-12-05T08:15:00+08:00",
    approvedOn: "2026-12-05",
    signatureStamp: PNG,
    payKind: "weekly",
    from: "2026-12-01",
    to: "2026-12-05",
    gross: 900,
    ded: 0,
    net: 900,
    cash: 900,
    bdo: 0,
    other: 0,
    byBank: {},
    payees: [{
      empId: "e1",
      empNo: "21",
      name: "Sample, Ada",
      method: "cash",
      methodLabel: "Cash",
      cash: 900,
      bdo: 0,
      other: 0,
      net: 900,
      gross: 900,
      ded: 0,
    }],
  }, extra || {});
}

function pagesOf(html) {
  return String(html).split('<section class="rfd-page"').slice(1);
}

describe("approved RFD print layout", function () {
  it("is build 2026-12-08k and uses the portal report markers", function () {
    const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
    const printPdf = fs.readFileSync(path.join(__dirname, "../netlify/lib/print-pdf.js"), "utf8");
    assert.match(html, /const BUILD = "2026-12-08k"/);
    assert.match(printPdf, /puppeteer-core/);
    assert.match(printPdf, /@sparticuz\/chromium/);
    assert.match(printPdf, /pdfLibPdf/);
  });

  it("puts the green stamp and the e-signature in the Approved-by block", function () {
    const html = hr.printHtml(approved(), { signature: PNG });
    assert.match(html, /data-rfd-report="1"/);
    assert.match(html, /REQUEST FOR DISBURSEMENT/);
    assert.match(html, /data-pay-pill="approved"/);
    assert.match(html, /APPROVED by Jeffrey James Corro, 5 Dec 2026, 8:15 AM/);
    assert.match(html, /data-rfd-stamp="approved"/);
    assert.match(html, /APPROVED BY JEFFREY JAMES CORRO/);
    assert.match(html, /Page 1 of 1/);
    assert.doesNotMatch(html, /pay-rpt-watermark/);
    assert.doesNotMatch(html, /This is a draft/);
    assert.doesNotMatch(html, /Figures may change/);
    assert.doesNotMatch(html, /data-rfd-waiting/);
    const signAt = html.indexOf('data-rfd-approved-by="1"');
    assert.ok(signAt > html.indexOf("REQUEST FOR DISBURSEMENT"));
    const sign = html.slice(signAt);
    assert.match(sign, />Approved by</);
    assert.match(sign, /class="pay-approval-sig"/);
    assert.ok(sign.indexOf(">Approved by<") < sign.indexOf('class="pay-approval-sig"'));
    assert.doesNotMatch(html.slice(0, signAt), /<img[^>]*class="pay-approval-sig"/);
    assert.equal(pagesOf(html).length, 1);
  });

  it("repeats the header and keeps the stamp with the last payees", function () {
    const payees = [];
    for (let i = 0; i < 20; i += 1) {
      payees.push({
        empId: "e" + i,
        empNo: String(100 + i),
        name: "Sample Person " + i,
        method: "bdo",
        methodLabel: "BDO (ATM)",
        cash: 0,
        bdo: 10,
        other: 0,
        net: 10,
      });
    }
    const html = hr.printHtml(approved({ payees: payees, net: 200, bdo: 200, cash: 0 }), { signature: PNG });
    const pages = pagesOf(html);
    assert.ok(pages.length > 1);
    pages.forEach(function (page, i) {
      assert.match(page, /REQUEST FOR DISBURSEMENT/);
      assert.match(page, /<thead>/);
      assert.match(page, /Employee/);
      assert.match(page, new RegExp("Page " + (i + 1) + " of " + pages.length));
      assert.match(page, /class="rfd-row"/);
    });
    const last = pages[pages.length - 1];
    assert.match(last, /data-rfd-signoff="1"/);
    assert.match(last, /class="pay-approval-sig"/);
    assert.match(last, /Sample Person 19/);
    pages.slice(0, -1).forEach(function (page) {
      assert.doesNotMatch(page, /data-rfd-signoff/);
      assert.doesNotMatch(page, /pay-approval-sig/);
    });
  });

  it("draws the fallback signature on the Approved-by page, not over the title", async function () {
    const html = hr.printHtml(approved(), { signature: PNG });
    const bytes = await renderPrintPdf(html, { preferChrome: false });
    const doc = await PDFDocument.load(bytes);
    assert.equal(doc.getPageCount(), 1);
    const raw = Buffer.from(bytes).toString("latin1");
    assert.match(raw, /\/Subtype\s*\/Image/);
    assert.match(html, /class="pay-approval-sig"/);
  });
});

describe("regenerate an approved RFD PDF", function () {
  function harness(extra) {
    const writes = [];
    const uploads = [];
    const base = {
      rest: async function (req) {
        if (String(req.path).indexOf("hr_bot_secrets") >= 0) return [{ secret_sha256: HASH }];
        return null;
      },
      getDoc: async function () { return null; },
      setDoc: async function (collection, id, data) {
        writes.push({ collection: collection, id: id, data: data });
        return { id: id, data: data };
      },
      deleteDoc: async function () {},
      listCollection: async function () { return []; },
      putObject: async function (objectPath, bytes) {
        uploads.push({ objectPath: objectPath, bytes: bytes });
        return { path: objectPath };
      },
      signDownload: async function (objectPath) {
        return { signedUrl: "https://files.example.test/" + objectPath, path: objectPath };
      },
      renderPrintPdf: async function (html) {
        assert.match(html, /data-rfd-report="1"/);
        assert.match(html, /class="pay-approval-sig"/);
        return Buffer.from("%PDF-1.4 rfd");
      },
      drive: false,
      today: "2026-12-05",
      now: "2026-12-05 16:00",
    };
    return {
      handler: createHandler(Object.assign(base, extra || {})),
      writes: writes,
      uploads: uploads,
    };
  }

  function post(body) {
    return {
      httpMethod: "POST",
      headers: { authorization: "Bearer " + SECRET },
      body: JSON.stringify(body),
    };
  }

  it("replaces the stored PDF and leaves approval fields unchanged", async function () {
    const rec = approved();
    const before = JSON.parse(JSON.stringify(rec));
    const { handler, writes, uploads } = harness({
      store: { rfds: { "weekly|2026-12-01": rec }, settings: {}, employees: {} },
    });
    const res = await handler(post({ kind: "rfd-regenerate", id: "RFD2026-001" }));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.kind, "rfd-regenerate");
    assert.equal(body.item, "RFD2026-001");
    assert.equal(body.newStatus, "Approved");
    assert.equal(body.approvedAt, before.approvedAt);
    assert.equal(body.dryRun, false);
    assert.match(body.approvedPdfUrl, /^https:\/\/files\.example\.test\/bot-approve\/rfds\//);
    assert.equal(uploads.length, 1);
    const saved = writes.filter(function (w) { return w.collection === "rfds"; }).pop();
    assert.ok(saved);
    ["status", "gross", "ded", "net", "cash", "bdo", "other", "approvedBy", "approvedAt", "approvedOn", "pdfIncludesSignature", "signatureStamp"].forEach(function (key) {
      assert.deepEqual(saved.data[key], before[key], key);
    });
    assert.equal(rec.approvedAt, before.approvedAt);
    assert.equal(rec.status, "Approved");
    assert.equal(rec.net, before.net);
  });

  it("dry-runs without writing", async function () {
    const rec = approved({ no: "RFD2026-002", id: "weekly|2026-12-02" });
    const { handler, writes, uploads } = harness({
      store: { rfds: { "weekly|2026-12-02": rec }, settings: {}, employees: {} },
    });
    const res = await handler(post({ kind: "rfd-regenerate", id: "RFD2026-002", dryRun: true }));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.dryRun, true);
    assert.equal(body.approvedPdfUrl, null);
    assert.equal(body.rendered, true);
    assert.equal(body.approvedAt, rec.approvedAt);
    assert.equal(body.net, 900);
    assert.equal(writes.length, 0);
    assert.equal(uploads.length, 0);
    assert.equal(rec.status, "Approved");
  });

  it("refuses a request that is not approved", async function () {
    const rec = approved({ status: "For approval", pdfIncludesSignature: false, no: "RFD2026-003" });
    const { handler, writes, uploads } = harness({
      store: { rfds: { "weekly|2026-12-01": rec }, settings: { hrSigs: { signatory: { data: PNG } } }, employees: {} },
    });
    const res = await handler(post({ kind: "rfd-regenerate", id: "RFD2026-003" }));
    assert.equal(res.statusCode, 409, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.code, "not_approved");
    assert.equal(writes.filter(function (w) { return w.collection === "rfds"; }).length, 0);
    assert.equal(uploads.length, 0);
    assert.equal(rec.status, "For approval");
  });
});
