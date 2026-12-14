"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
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

function inflated(buf) {
  const data = Buffer.from(buf);
  const chunks = [];
  let pos = 0;
  while (pos < data.length) {
    const start = data.indexOf("stream", pos);
    if (start < 0) break;
    let bodyStart = start + 6;
    if (data[bodyStart] === 0x0d && data[bodyStart + 1] === 0x0a) bodyStart += 2;
    else if (data[bodyStart] === 0x0a) bodyStart += 1;
    const end = data.indexOf("endstream", bodyStart);
    if (end < 0) break;
    let body = data.slice(bodyStart, end);
    if (body.length && body[body.length - 1] === 0x0a) body = body.slice(0, -1);
    if (body.length && body[body.length - 1] === 0x0d) body = body.slice(0, -1);
    try { chunks.push(zlib.inflateSync(body).toString("latin1")); } catch (e) {}
    pos = end + 9;
  }
  return chunks.join("\n");
}

describe("approved RFD print layout", function () {
  it("is build 2026-12-09j and draws the portal print with Chromium", function () {
    const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
    const printPdf = fs.readFileSync(path.join(__dirname, "../netlify/lib/print-pdf.js"), "utf8");
    assert.match(html, /const BUILD = "2026-12-11h"/);
    assert.match(printPdf, /puppeteer-core/);
    assert.match(printPdf, /@sparticuz\/chromium/);
    assert.match(printPdf, /data-rfd-print="portal"/);
  });

  it("is the portal sheet: letterhead, boxed totals, table, green stamp, signature under Approved by", function () {
    const html = hr.printHtml(approved(), { signature: PNG });
    assert.match(html, /data-rfd-print="portal"/);
    assert.match(html, /data-rfd-letterhead="1"/);
    assert.match(html, /CORRO CONSTRUCTION DEVELOPMENT AND TRADE CORPORATION/);
    assert.match(html, /class="pf-title">REQUEST FOR DISBURSEMENT/);
    assert.match(html, /class="pf-t rfd-totals"/);
    assert.match(html, /<thead>/);
    assert.match(html, /table-header-group/);
    assert.match(html, /#0F6C5A/);
    assert.match(html, /#ECFDF5/);
    assert.match(html, /APPROVED by Jeffrey James Corro, 5 Dec 2026, 8:15 AM/);
    assert.match(html, /APPROVED BY JEFFREY JAMES CORRO/);
    assert.doesNotMatch(html, /class="rfd-page"/);
    assert.doesNotMatch(html, /This is a draft/);
    assert.doesNotMatch(html, /Figures may change/);
    const signoff = html.slice(html.indexOf('data-rfd-signoff="1"'));
    assert.match(signoff, />Approved by</);
    assert.match(signoff, /class="pay-approval-sig"/);
    assert.ok(signoff.indexOf(">Approved by<") < signoff.indexOf('class="pay-approval-sig"'));
  });

  it("renders that HTML with Chromium, including the green stamp, on one page for a short list", async function () {
    const html = hr.printHtml(approved(), { signature: PNG });
    const bytes = await renderPrintPdf(html);
    const doc = await PDFDocument.load(bytes);
    assert.equal(doc.getPageCount(), 1);
    const size = doc.getPage(0).getSize();
    assert.ok(size.height > size.width, "portrait, the same way the portal prints a form");
    const drawn = inflated(bytes);
    assert.match(drawn, /\.0588 \.4235 \.3529 rg/);
    assert.match(drawn, /\.9255 \.9922 \.9608 rg/);
  });

  it("lets Chromium paginate a long payee list instead of one page per eight names", async function () {
    const payees = [];
    for (let i = 0; i < 40; i += 1) {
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
    const html = hr.printHtml(approved({ payees: payees, net: 400, bdo: 400, cash: 0 }), { signature: PNG });
    assert.equal((html.match(/<thead>/g) || []).length, 1);
    const bytes = await renderPrintPdf(html);
    const doc = await PDFDocument.load(bytes);
    assert.ok(doc.getPageCount() >= 2);
    assert.ok(doc.getPageCount() <= 3, "40 names stay on a few sheets, not a page per eight");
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
    assert.equal(body.pdf, "pending");
    assert.equal(body.approvedPdfUrl, null);
    assert.equal(uploads.length, 0);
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
    assert.equal(body.rendered, false);
    assert.equal(body.pdf, "skipped");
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
