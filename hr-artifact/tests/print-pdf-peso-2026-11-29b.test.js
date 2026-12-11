"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { renderPrintPdf, htmlText, sanitizeForFont } = require("../netlify/lib/print-pdf");
const { createHandler, sha256, safeSegment } = require("../netlify/lib/hr-approve-action");
const hrDisburse = require("../public/hr-disburse");

const SECRET = "test-bot-secret-do-not-use-in-production-0123456789";
const HASH = sha256(SECRET);
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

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

function hasPeso(bytes) {
  return inflated(bytes).indexOf("<20B1>") >= 0;
}

function post(body) {
  return {
    httpMethod: "POST",
    headers: { authorization: "Bearer " + SECRET },
    body: JSON.stringify(body),
  };
}

function harness(extra) {
  const writes = [];
  const uploads = [];
  const base = {
    rest: async function (req) {
      if (String(req.path).indexOf("hr_bot_secrets") >= 0) return [{ secret_sha256: HASH }];
      if (String(req.path).indexOf("hr_bot_audit") >= 0) return null;
      return [];
    },
    getDoc: async function () { return null; },
    setDoc: async function (collection, id, data) { writes.push({ collection, id, data }); return { id, data }; },
    deleteDoc: async function () {},
    listCollection: async function () { return []; },
    putObject: async function (objectPath, bytes) { uploads.push({ objectPath, bytes }); return { path: objectPath }; },
    signDownload: async function (objectPath) { return { signedUrl: "https://files.example.test/" + objectPath, path: objectPath }; },
    renderPrintPdf: async function (html) {
      const bytes = await renderPrintPdf(html, { preferChrome: false });
      return bytes;
    },
    printBlocked: function () { return ""; },
    drive: false,
    loadDecision: false,
    today: "2026-11-29",
    now: "2026-11-29 10:00",
  };
  return { handler: createHandler(Object.assign(base, extra || {})), writes, uploads };
}

describe("peso sign in server PDFs", function () {
  it("draws ₱ with the embedded font and drops an emoji instead of throwing", async function () {
    const plain = htmlText("<p>Net &#x20B1;10 and a \u201Cquote\u201D \u2014 done</p>");
    assert.match(plain, /\u20B1/);
    assert.match(plain, /"quote"/);
    assert.match(plain, / - done/);
    const bytes = await renderPrintPdf(
      "<div>Net \u20B11,234.50 \u00F1 \uD83D\uDE00</div>",
      { preferChrome: false }
    );
    assert.equal(Buffer.from(bytes).slice(0, 4).toString(), "%PDF");
    assert.equal(hasPeso(bytes), true);
    assert.match(inflated(bytes), /<00F1>/);
  });

  it("renders a synthetic payrun PDF that contains ₱ and does not store a dry run", async function () {
    const { printHtmlFor, linesFor } = require("../netlify/lib/payroll-engine");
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
          bankAcct: "000-111",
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
        hrSigs: {
          signatory: { data: PNG, title: "jeffrey.png" },
          evaluated: { data: PNG, title: "catherine.png" },
        },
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
          lines: {},
        },
      },
      rfds: {},
      otplans: {},
      otreps: {},
      leaves: {},
      ui: {},
    };
    const lines = linesFor(store, "weekly", "2026-11-19", "2026-11-25", "2026-11-29");
    assert.ok(lines.length >= 1);
    assert.ok(lines[0].net > 0);
    const html = printHtmlFor(store, "weekly", { from: "2026-11-19", to: "2026-11-25" }, lines, {
      id: "weekly|2026-11-19",
      kind: "weekly",
      from: "2026-11-19",
      to: "2026-11-25",
      status: "approved",
      approvedAt: "2026-11-29 10:00",
      approvedBy: "Jeffrey James M. Corro",
    }, "2026-11-29");
    assert.match(html, /Net/);
    assert.match(html, /APPROVED by Jeffrey James Corro/);
    const direct = await renderPrintPdf("<p>Net \u20B11,500.00</p>", { preferChrome: false });
    assert.equal(hasPeso(direct), true);

    const { handler, writes, uploads } = harness({
      engine: null,
      lines: null,
      printHtml: null,
      store: store,
    });
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-11-19", dryRun: true, render: true }));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.dryRun, true);
    assert.equal(body.rendered, true);
    assert.equal(body.approvedPdfUrl, null);
    assert.equal(body.newStatus, "approved");
    assert.equal(writes.length, 0);
    assert.equal(uploads.length, 0);
    assert.equal(store.payruns["weekly|2026-11-19"].status, "draft");
    assert.ok(body.net > 0);
    assert.ok(body.bdo > 0);
    assert.equal(body.cash, 0);
  });

  it("renders a synthetic RFD PDF that contains ₱ without storing the dry run", async function () {
    const rec = {
      id: "weekly|2026-11-19",
      payrunId: "weekly|2026-11-19",
      no: "RFD2026-004",
      kind: "rfd",
      status: "For approval",
      payKind: "weekly",
      from: "2026-11-19",
      to: "2026-11-25",
      gross: 1500,
      ded: 0,
      net: 1500,
      cash: 0,
      bdo: 1500,
      other: 0,
      byBank: {},
      payees: [{
        empId: "e1",
        empNo: "21",
        name: "Sample, Ada",
        method: "bdo",
        methodLabel: "BDO (ATM)",
        cash: 0,
        bdo: 1500,
        other: 0,
        net: 1500,
        gross: 1500,
        ded: 0,
      }],
    };
    const html = hrDisburse.printHtml(Object.assign({}, rec, { status: "Approved", pdfIncludesSignature: true, approvedBy: "Jeffrey James M. Corro" }), { signature: PNG });
    assert.match(html, /\u20B1/);
    const direct = await renderPrintPdf(html, { preferChrome: false });
    assert.equal(Buffer.from(direct).slice(0, 4).toString(), "%PDF");
    assert.equal(hasPeso(direct), true);

    const { handler, writes, uploads } = harness({
      store: {
        rfds: { "weekly|2026-11-19": rec },
        settings: { hrSigs: { signatory: { data: PNG, title: "jeffrey.png" } } },
        employees: {},
        leaves: {},
        advances: {},
      },
    });
    const res = await handler(post({ kind: "rfd", id: "weekly|2026-11-19", dryRun: true, render: true }));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.kind, "rfd");
    assert.equal(body.rendered, true);
    assert.equal(body.approvedPdfUrl, null);
    assert.equal(body.dryRun, true);
    assert.equal(body.net, 1500);
    assert.equal(body.bdo, 1500);
    assert.equal(body.cash, 0);
    assert.equal(body.other, 0);
    assert.equal(writes.length, 0);
    assert.equal(uploads.length, 0);
    assert.equal(rec.status, "For approval");
  });

  it("strips a trailing .pdf before the stored name adds one", function () {
    assert.equal(safeSegment("RFD2026-004 APPROVED.pdf"), "RFD2026-004-APPROVED");
    assert.equal(safeSegment("RFD2026-004 APPROVED.pdf") + ".pdf", "RFD2026-004-APPROVED.pdf");
    assert.equal(safeSegment("weekly|2026-11-19"), "weekly-2026-11-19");
    const font = fs.readFileSync(path.join(__dirname, "../netlify/lib/fonts/DejaVuSans-subset.ttf"));
    assert.ok(font.length > 1000);
    assert.equal(typeof sanitizeForFont, "function");
  });
});
