"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const { renderPrintPdf, sparticuzLaunch } = require("../netlify/lib/print-pdf");
const { createHandler, sha256 } = require("../netlify/lib/hr-approve-action");

const SECRET = "test-bot-secret-do-not-use-in-production-0123456789";
const HASH = sha256(SECRET);
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function loadSheetAndPay() {
  const ctx = { console, TextEncoder, Intl, Date, Math, JSON, Number, String, Object, Array };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../public/hr-payroll-sheet.js"), "utf8"), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../public/hr-project-pay.js"), "utf8"), ctx);
  return ctx;
}

function engineStub() {
  const ctx = loadSheetAndPay();
  return {
    payTransition: ctx.payTransition,
    payRunStatusOf: ctx.payRunStatusOf,
    payCloneRun: ctx.payCloneRun,
    payPeriod: ctx.payPeriod || function () { return { from: "2026-12-03", to: "2026-12-09" }; },
    payProjectSummary: ctx.payProjectSummary,
    payAliasConfirmedMap: ctx.payAliasConfirmedMap,
    hrPaySheet: ctx.hrPaySheet,
  };
}

function lineWithException() {
  return [{
    empId: "e1",
    name: "Santos, Ben",
    days: 1,
    ot: 0,
    gross: 500,
    net: 500,
    exceptions: [{ code: "missing-day", text: "No daily manpower record for 2026-12-03.", date: "2026-12-03" }],
  }];
}

function harness(extra) {
  const writes = [];
  const audits = [];
  const uploads = [];
  const base = {
    rest: async function (req) {
      if (String(req.path).indexOf("hr_bot_secrets") >= 0) return [{ id: "hr-bot", secret_sha256: HASH }];
      if (String(req.path).indexOf("hr_bot_audit") >= 0) {
        audits.push(req.body);
        return null;
      }
      return [];
    },
    getDoc: async function () { return null; },
    setDoc: async function (collection, id, data) { writes.push({ collection: collection, id: id, data: data }); return { id: id, data: data }; },
    deleteDoc: async function () {},
    listCollection: async function () { return []; },
    putObject: async function (objectPath, bytes) { uploads.push({ objectPath: objectPath, bytes: bytes }); return { path: objectPath }; },
    signDownload: async function (objectPath) { return { signedUrl: "https://files.example.test/" + objectPath, path: objectPath }; },
    renderPrintPdf: async function () { return Buffer.from("%PDF-1.4 bot"); },
    printHtml: function () { return "<div>APPROVED BY JEFFREY JAMES CORRO</div>"; },
    printBlocked: function () { return ""; },
    lines: lineWithException(),
    engine: engineStub(),
    store: {
      employees: { e1: { id: "e1", name: "Santos, Ben", empNo: "10", rateType: "daily", dailyRate: 500, status: "Project-based" } },
      daily: {},
      settings: { signatory: "Jeffrey James M. Corro", hrSigs: { signatory: { data: PNG } }, otPolicy: 1 },
      advances: {},
      projects: {},
      payruns: {
        "weekly|2026-12-03": {
          id: "weekly|2026-12-03",
          kind: "weekly",
          from: "2026-12-03",
          to: "2026-12-09",
          status: "draft",
          lines: {},
        },
      },
      otplans: {},
      otreps: {},
      leaves: {},
      ui: {},
    },
    drive: false,
    loadDecision: false,
    today: "2026-12-11",
    now: "2026-12-11 09:15",
    pdfDeadlineMs: 80,
  };
  const handler = createHandler(Object.assign(base, extra || {}));
  return { handler: handler, writes: writes, audits: audits, uploads: uploads };
}

function post(body) {
  return {
    httpMethod: "POST",
    headers: { authorization: "Bearer " + SECRET },
    body: JSON.stringify(body),
  };
}

function hang() {
  return new Promise(function () {});
}

function attempts() {
  return [{
    executablePath: "/tmp/chromium-deadline-test",
    args: ["--no-sandbox"],
    headless: "shell",
    defaultViewport: { width: 800, height: 600 },
  }];
}

describe("chromium PDF deadline", function () {
  it("is build 2026-12-11f and keeps the chromium path under the edge cutoff", function () {
    const root = path.join(__dirname, "..");
    const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
    const src = fs.readFileSync(path.join(root, "netlify/lib/print-pdf.js"), "utf8");
    const approve = fs.readFileSync(path.join(root, "netlify/lib/hr-approve-action.js"), "utf8");
    assert.match(html, /const BUILD = "2026-12-11f"/);
    assert.match(src, /LAUNCH_TIMEOUT_MS = 15000/);
    assert.match(src, /PAGE_TIMEOUT_MS = 10000/);
    assert.match(src, /PACK_DOWNLOAD_MS = 15000/);
    assert.match(src, /CHROMIUM_DEADLINE_MS = 20000/);
    assert.match(src, /AbortSignal\.timeout\(PACK_DOWNLOAD_MS\)/);
    assert.match(src, /Promise\.race\(\[work, deadline\]\)/);
    assert.match(src, /timeout: launchTimeout/);
    assert.match(approve, /PDF_RENDER_DEADLINE_MS = 22000/);
    assert.match(approve, /fail\(504, "PDF render timed out", "pdf_timeout"\)/);
  });

  it("fires when puppeteer.launch's page hangs, closes the browser, and names the stage", async function () {
    let closed = 0;
    let launchOptions = null;
    let contentOptions = null;
    const logs = [];
    const prev = console.log;
    console.log = function () {
      logs.push(Array.prototype.join.call(arguments, " "));
    };
    const started = Date.now();
    try {
      await assert.rejects(
        function () {
          return renderPrintPdf("<p>weekly|2026-12-03</p>", {
            deadlineMs: 80,
            attempts: attempts(),
            puppeteer: {
              launch: function (options) {
                launchOptions = options;
                return Promise.resolve({
                  newPage: function () {
                    return Promise.resolve({
                      setContent: function (_html, options2) {
                        contentOptions = options2;
                        return hang();
                      },
                      pdf: function () { return hang(); },
                    });
                  },
                  close: function () {
                    closed += 1;
                    return Promise.resolve();
                  },
                });
              },
            },
          });
        },
        function (err) {
          assert.equal(err.code, "pdf_timeout");
          assert.equal(err.message, "PDF render timed out");
          assert.equal(err.diagnostic.stage, "setContent");
          assert.equal(typeof err.diagnostic.elapsedMs.launch, "number");
          assert.equal(typeof err.diagnostic.elapsedMs.setContent, "number");
          assert.ok(err.diagnostic.elapsedMs.setContent >= 0);
          assert.equal(typeof err.diagnostic.totalMs, "number");
          assert.ok(err.diagnostic.totalMs < 2000);
          return true;
        }
      );
    } finally {
      console.log = prev;
    }
    assert.equal(launchOptions.timeout, 15000);
    assert.equal(contentOptions.timeout, 10000);
    assert.equal(closed, 1);
    assert.ok(Date.now() - started < 2000);
    assert.ok(logs.some(function (line) { return line.indexOf("HR PDF stage timings") === 0 && line.indexOf("setContent") >= 0; }));
  });

  it("fires when puppeteer.launch itself never returns", async function () {
    const started = Date.now();
    await assert.rejects(
      function () {
        return renderPrintPdf("<p>hang</p>", {
          deadlineMs: 80,
          attempts: attempts(),
          puppeteer: {
            launch: function () { return hang(); },
          },
        });
      },
      function (err) {
        assert.equal(err.code, "pdf_timeout");
        assert.equal(err.message, "PDF render timed out");
        assert.equal(err.diagnostic.stage, "launch");
        assert.equal(typeof err.diagnostic.elapsedMs.launch, "number");
        assert.ok(err.diagnostic.totalMs < 2000);
        return true;
      }
    );
    assert.ok(Date.now() - started < 2000);
  });

  it("puts an AbortSignal on the runtime chromium pack download", async function () {
    const prev = globalThis.fetch;
    let seen = null;
    globalThis.fetch = function (url, init) {
      seen = { url: String(url), signal: init && init.signal };
      const err = new Error("The operation was aborted due to timeout");
      err.name = "TimeoutError";
      return Promise.reject(err);
    };
    try {
      await assert.rejects(
        function () {
          return sparticuzLaunch({
            bin: "",
            chromium: {
              args: [],
              executablePath: async function (source) {
                await fetch(source);
                return "";
              },
            },
          });
        },
        function (err) {
          assert.equal(err.name, "TimeoutError");
          return true;
        }
      );
    } finally {
      globalThis.fetch = prev;
    }
    assert.ok(seen, "the pack download called fetch");
    assert.match(seen.url, /chromium-v158\.0\.0-pack\./);
    assert.ok(seen.signal instanceof AbortSignal);
    assert.equal(seen.signal.aborted, false);
  });
});

describe("hr-approve PDF deadline", function () {
  it("a payrun dry run returns rendered false with totals when the PDF hangs", async function () {
    const { handler, writes, uploads, audits } = harness({
      renderPrintPdf: function () { return hang(); },
    });
    const started = Date.now();
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-12-03", dryRun: true }));
    assert.ok(Date.now() - started < 2000);
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.dryRun, true);
    assert.equal(body.rendered, false);
    assert.equal(body.renderError, "PDF render timed out");
    assert.equal(body.diagnostic.stage, "render");
    assert.equal(body.diagnostic.elapsedMs.render, 80);
    assert.equal(body.net, 500);
    assert.equal(body.cash, 500);
    assert.equal(body.bdo, 0);
    assert.equal(body.other, 0);
    assert.deepEqual(body.steps, ["submit", "acknowledge", "approve"]);
    assert.equal(body.approvedPdfUrl, null);
    assert.equal(writes.length, 0);
    assert.equal(uploads.length, 0);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].ok, true);
    assert.equal(audits[0].dry_run, true);
    assert.equal(audits[0].detail.rendered, false);
    assert.equal(audits[0].detail.renderError, "PDF render timed out");
    assert.equal(audits[0].detail.diagnostic.stage, "render");
  });

  it("a real payrun approval fails 504 and writes nothing when the PDF hangs", async function () {
    const { handler, writes, uploads, audits } = harness({
      renderPrintPdf: function () { return hang(); },
    });
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-12-03", dryRun: false }));
    assert.equal(res.statusCode, 504, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.error, "PDF render timed out");
    assert.equal(body.code, "pdf_timeout");
    assert.equal(body.diagnostic.stage, "render");
    assert.equal(typeof body.diagnostic.elapsedMs.render, "number");
    assert.equal(writes.length, 0);
    assert.equal(uploads.length, 0);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].ok, false);
    assert.equal(audits[0].action, "error");
    assert.equal(audits[0].detail.error, "PDF render timed out");
    assert.equal(audits[0].detail.code, "pdf_timeout");
    assert.equal(audits[0].detail.diagnostic.stage, "render");
  });

  it("a dry run still returns the totals when the renderer fails for another reason", async function () {
    const { handler, writes, uploads } = harness({
      renderPrintPdf: async function () {
        const err = new Error("Chromium returned no PDF.");
        err.code = "pdf_failed";
        err.diagnostic = { stage: "pdf", elapsedMs: { pdf: 12 }, totalMs: 40 };
        throw err;
      },
    });
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-12-03", dryRun: true }));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.rendered, false);
    assert.equal(body.renderError, "Chromium returned no PDF.");
    assert.equal(body.diagnostic.stage, "pdf");
    assert.equal(body.net, 500);
    assert.equal(body.steps.length, 3);
    assert.equal(writes.length, 0);
    assert.equal(uploads.length, 0);
  });

  it("an RFD dry run returns rendered false and does not approve the request", async function () {
    const rfd = {
      id: "weekly|2026-12-03",
      payrunId: "weekly|2026-12-03",
      no: "RFD2026-010",
      kind: "rfd",
      status: "For approval",
      payKind: "weekly",
      from: "2026-12-03",
      to: "2026-12-09",
      gross: 500,
      ded: 0,
      net: 500,
      cash: 500,
      bdo: 0,
      other: 0,
      byBank: {},
      payees: [],
    };
    const { handler, writes, uploads } = harness({
      renderPrintPdf: function () { return hang(); },
      store: {
        rfds: { "weekly|2026-12-03": rfd },
        settings: { hrSigs: { signatory: { data: PNG, title: "jeffrey.png" } } },
        employees: {},
        leaves: {},
        advances: {},
      },
    });
    const res = await handler(post({ kind: "rfd", id: "weekly|2026-12-03", dryRun: true }));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.kind, "rfd");
    assert.equal(body.rendered, false);
    assert.equal(body.renderError, "PDF render timed out");
    assert.equal(body.diagnostic.stage, "render");
    assert.equal(body.net, 500);
    assert.equal(body.cash, 500);
    assert.equal(body.bdo, 0);
    assert.equal(body.other, 0);
    assert.deepEqual(body.steps, ["approve"]);
    assert.equal(rfd.status, "For approval");
    assert.equal(writes.length, 0);
    assert.equal(uploads.length, 0);
  });

  it("a real RFD approval rolls back and writes no PDF when the render times out", async function () {
    const rfd = {
      id: "weekly|2026-12-03",
      payrunId: "weekly|2026-12-03",
      no: "RFD2026-010",
      kind: "rfd",
      status: "For approval",
      payKind: "weekly",
      from: "2026-12-03",
      to: "2026-12-09",
      gross: 500,
      ded: 0,
      net: 500,
      cash: 500,
      bdo: 0,
      other: 0,
      byBank: {},
      payees: [],
    };
    const { handler, writes, uploads, audits } = harness({
      renderPrintPdf: function () { return hang(); },
      store: {
        rfds: { "weekly|2026-12-03": rfd },
        settings: { hrSigs: { signatory: { data: PNG, title: "jeffrey.png" } } },
        employees: {},
        leaves: {},
        advances: {},
      },
    });
    const res = await handler(post({ kind: "rfd", id: "weekly|2026-12-03" }));
    assert.equal(res.statusCode, 504, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.code, "pdf_timeout");
    assert.equal(body.error, "PDF render timed out");
    assert.ok(body.diagnostic);
    assert.equal(uploads.length, 0);
    assert.ok(writes.length >= 1);
    assert.equal(writes[writes.length - 1].collection, "rfds");
    assert.equal(writes[writes.length - 1].data.status, "For approval");
    assert.equal(audits[0].ok, false);
    assert.equal(audits[0].detail.code, "pdf_timeout");
    assert.equal(audits[0].detail.diagnostic.stage, "render");
  });
});
