"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const { renderPrintPdf, browserDidNotStart } = require("../netlify/lib/print-pdf");
const { createHandler, createRenderHandler, sha256 } = require("../netlify/lib/hr-approve-action");

const SECRET = "test-bot-secret-do-not-use-in-production-0123456789";
const HASH = sha256(SECRET);

function post(body) {
  return {
    httpMethod: "POST",
    headers: { authorization: "Bearer " + SECRET },
    body: JSON.stringify(body),
  };
}

function sheet() {
  const ctx = { console: console, TextEncoder: TextEncoder, Intl: Intl };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../public/hr-payroll-sheet.js"), "utf8"), ctx);
  return ctx.hrPaySheet;
}

describe("pdf-lib must not block the request", function () {
  it("rejects a 5 MB payrun HTML within 3s when Chromium is unavailable", async function () {
    const piece = "<p>" + "alpha beta gamma delta ".repeat(40) + "</p>";
    let html = "<div>";
    while (html.length < 5 * 1024 * 1024) html += piece;
    html += "</div>";
    assert.ok(html.length >= 5 * 1024 * 1024);
    let maxLag = 0;
    let last = Date.now();
    const timer = setInterval(function () {
      const now = Date.now();
      const drift = now - last - 15;
      if (drift > maxLag) maxLag = drift;
      last = now;
    }, 15);
    const started = Date.now();
    let caught = null;
    try {
      await renderPrintPdf(html, {
        requireChromium: true,
        attempts: [],
        puppeteer: {},
      });
    } catch (err) {
      caught = err;
    } finally {
      clearInterval(timer);
    }
    const elapsed = Date.now() - started;
    assert.ok(caught, "the draw should reject");
    assert.equal(caught.message, browserDidNotStart().message);
    assert.ok(caught.diagnostic);
    assert.equal(typeof caught.diagnostic.chromiumVersion, "string");
    assert.ok(elapsed < 3000, "elapsed " + elapsed);
    assert.ok(maxLag < 200, "event-loop lag " + maxLag);
  });

  it("writes the logo and ISO badge once, not on every page", function () {
    const P = sheet();
    const logo = "data:image/png;base64," + "A".repeat(4000);
    const iso = "data:image/png;base64," + "B".repeat(4000);
    const lines = [];
    for (let i = 0; i < 40; i++) {
      lines.push({ empId: "e" + i, empNo: String(i), name: "Sample " + i, days: 1, gross: 10, net: 10 });
    }
    const html = P.printHTML({
      kind: "weekly",
      from: "2026-12-03",
      to: "2026-12-09",
      status: "approved",
      approvedAt: "2026-12-11 09:15",
      logo: logo,
      isoBadge: iso,
      lines: lines,
    });
    assert.equal((html.match(/class="pay-rpt-page"/g) || []).length, 1);
    assert.equal((html.match(/data:image\/png;base64,A/g) || []).length, 1);
    assert.equal((html.match(/data:image\/png;base64,B/g) || []).length, 1);
    assert.ok(html.length < 200 * 1024, "html is " + html.length);
  });
});

describe("background PDF render", function () {
  function deps(extra) {
    const writes = [];
    const uploads = [];
    const audits = [];
    const base = {
      drive: false,
      rest: async function (req) {
        if (String(req.path).indexOf("hr_bot_secrets") >= 0) return [{ id: "hr-bot", secret_sha256: HASH }];
        if (String(req.path).indexOf("hr_bot_audit") >= 0) { audits.push(req.body); return null; }
        return [];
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
      printHtml: function () { return "<p>APPROVED BY JEFFREY JAMES CORRO</p>"; },
      printBlocked: function () { return ""; },
      lines: [{ empId: "e1", name: "Santos, Ben", days: 1, gross: 500, net: 500 }],
      engine: { payRunStatusOf: function (run) { return String((run && run.status) || ""); } },
      today: "2026-12-11",
      now: "2026-12-11 12:17",
      store: {
        payruns: {
          "weekly|2026-12-03": {
            id: "weekly|2026-12-03",
            status: "approved",
            kind: "weekly",
            from: "2026-12-03",
            to: "2026-12-09",
            approvedAt: "2026-12-11 12:17",
            approvedBy: "Jeffrey James M. Corro",
            pdf: "pending",
          },
        },
        employees: {},
        settings: {},
        daily: {},
        advances: {},
        projects: {},
        rfds: {},
        leaves: {},
      },
    };
    return { writes: writes, uploads: uploads, audits: audits, deps: Object.assign(base, extra || {}) };
  }

  it("saves the PDF onto the approved payrun", async function () {
    const bag = deps({
      renderPrintPdf: async function () { return Buffer.from("%PDF-1.4 saved"); },
    });
    const handler = createRenderHandler(bag.deps);
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-12-03" }));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.pdf, "ready");
    assert.match(body.approvedPdfUrl, /^https:\/\/files\.example\.test\/bot-approve\/payruns\//);
    assert.equal(bag.uploads.length, 1);
    const saved = bag.writes.filter(function (w) { return w.collection === "payruns"; }).pop();
    assert.equal(saved.data.status, "approved");
    assert.equal(saved.data.pdf, "ready");
    assert.match(saved.data.approvedPdfPath, /^bot-approve\/payruns\//);
    assert.equal(bag.audits[0].action, "render");
    assert.equal(bag.audits[0].ok, true);
  });

  it("records a render failure and leaves the approval in place", async function () {
    const bag = deps({
      renderPrintPdf: async function () {
        const err = new Error("Chromium did not extract.");
        err.code = "pdf_failed";
        err.diagnostic = { stage: "pack", elapsedMs: { pack: 12 }, totalMs: 12 };
        throw err;
      },
    });
    const handler = createRenderHandler(bag.deps);
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-12-03" }));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.pdf, "error");
    assert.match(body.renderError, /did not extract/);
    assert.equal(body.diagnostic.stage, "pack");
    assert.equal(bag.uploads.length, 0);
    const saved = bag.writes.filter(function (w) { return w.collection === "payruns"; }).pop();
    assert.equal(saved.data.status, "approved");
    assert.equal(saved.data.pdf, "error");
    assert.equal(saved.data.approvedBy, "Jeffrey James M. Corro");
    assert.equal(bag.audits[0].ok, false);
    assert.equal(bag.audits[0].action, "render");
    assert.equal(bag.audits[0].detail.pdf, "error");
  });

  it("an approval returns well under 25s while render would hang", async function () {
    const writes = [];
    const handler = createHandler({
      requestDeadlineMs: 5000,
      drive: false,
      rest: async function (req) {
        if (String(req.path).indexOf("hr_bot_secrets") >= 0) return [{ secret_sha256: HASH }];
        if (String(req.path).indexOf("hr_bot_audit") >= 0) return null;
        return [];
      },
      getDoc: async function () { return null; },
      setDoc: async function (collection, id, data) { writes.push({ collection: collection, id: id, data: data }); return { id: id, data: data }; },
      deleteDoc: async function () {},
      listCollection: async function () { return []; },
      putObject: async function () { throw new Error("should not store during approve"); },
      signDownload: async function () { return { signedUrl: "https://files.example.test/x" }; },
      renderPrintPdf: function () { return new Promise(function () {}); },
      printHtml: function () { return "<p>x</p>"; },
      printBlocked: function () { return ""; },
      lines: [{ empId: "e1", name: "Santos, Ben", days: 1, gross: 500, net: 500 }],
      engine: {
        payRunStatusOf: function (run) { return String((run && run.status) || "draft"); },
        payTransition: function (run) { return { ok: true, run: Object.assign({}, run, { status: "approved" }), steps: ["approve"], from: "draft" }; },
        payCloneRun: function (run) { return Object.assign({}, run); },
        payPeriod: function () { return { from: "2026-12-03", to: "2026-12-09" }; },
        payProjectSummary: function () { return []; },
        payPersonSplit: function () { return { e1: [{ site: "Tawason", days: 1, net: 500 }] }; },
        payAliasConfirmedMap: function () { return {}; },
        hrPaySheet: { openExceptions: function () { return []; } },
      },
      store: {
        payruns: { "weekly|2026-12-03": { id: "weekly|2026-12-03", status: "submitted", kind: "weekly", from: "2026-12-03", to: "2026-12-09" } },
        rfds: {},
        series: { RFD: { year: 2026, n: 4 } },
        employees: { e1: { id: "e1", name: "Santos, Ben" } },
        settings: { signatory: "Jeffrey James M. Corro" },
        daily: {},
        advances: {},
        projects: {},
        leaves: {},
        otplans: {},
        otreps: {},
      },
      today: "2026-12-11",
      now: "2026-12-11 12:17",
    });
    const started = Date.now();
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-12-03" }));
    assert.ok(Date.now() - started < 3000, "took " + (Date.now() - started));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.pdf, "pending");
    assert.equal(body.newStatus, "approved");
    const saved = writes.find(function (w) { return w.collection === "payruns"; });
    assert.ok(saved);
    assert.equal(saved.data.status, "approved");
    assert.equal(saved.data.pdf, "pending");
  });
});
