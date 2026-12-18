"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { PDFDocument } = require("pdf-lib");

const { createHandler, createRenderHandler, sha256 } = require("../netlify/lib/hr-approve-action");
const hrBotApprove = require("../public/hr-bot-approve");

const SECRET = "test-bot-secret-do-not-use-in-production-0123456789";
const HASH = sha256(SECRET);
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const JPEG = Uint8Array.from(Buffer.from(
  "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCwAA//2Q==",
  "base64"
));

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
    payPeriod: ctx.payPeriod || function () { return { from: "2026-11-19", to: "2026-11-25" }; },
    payProjectSummary: ctx.payProjectSummary,
    payPersonSplit: ctx.payPersonSplit,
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
    site: "Tawason",
    rows: [{ date: "2026-11-20", site: "Tawason", day: 1, ot: 0, lateMin: 0 }],
    exceptions: [{ code: "missing-day", text: "No daily manpower record for 2026-11-19.", date: "2026-11-19" }],
  }];
}

function harness(extra) {
  const writes = [];
  const audits = [];
  const uploads = [];
  const base = {
    rest: async function (req) {
      if (String(req.path).indexOf("hr_bot_secrets") >= 0) return [{ secret_sha256: HASH }];
      if (String(req.path).indexOf("hr_bot_audit") >= 0) {
        audits.push(req.body);
        return null;
      }
      return [];
    },
    getDoc: async function () { return null; },
    setDoc: async function (collection, id, data) { writes.push({ collection, id, data }); return { id, data }; },
    deleteDoc: async function () {},
    listCollection: async function () { return []; },
    putObject: async function (objectPath, bytes) { uploads.push({ objectPath, bytes }); return { path: objectPath }; },
    signDownload: async function (objectPath) { return { signedUrl: "https://files.example.test/" + objectPath, path: objectPath }; },
    renderPrintPdf: async function () { return Buffer.from("%PDF-1.4 bot"); },
    printHtml: function () { return '<div class="pay-approval-stamp">APPROVED BY JEFFREY JAMES CORRO</div>'; },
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
        "weekly|2026-11-19": { id: "weekly|2026-11-19", kind: "weekly", from: "2026-11-19", to: "2026-11-25", status: "draft", lines: {} },
      },
      otplans: {},
      otreps: {},
      leaves: {},
      ui: {},
    },
    drive: false,
    loadDecision: false,
    today: "2026-11-28",
    now: "2026-11-28 09:15",
  };
  const handler = createHandler(Object.assign(base, extra || {}));
  return { handler, writes, audits, uploads };
}

function post(body, secret) {
  return {
    httpMethod: "POST",
    headers: secret ? { authorization: "Bearer " + secret } : {},
    body: JSON.stringify(body),
  };
}

describe("HR bot approval", function () {
  it("rejects a call with no bearer secret", async function () {
    const { handler, writes } = harness();
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-11-19" }, ""));
    assert.equal(res.statusCode, 401);
    assert.equal(writes.length, 0);
  });

  it("rejects the wrong secret", async function () {
    const { handler, writes } = harness();
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-11-19", dryRun: true }, "not-the-secret"));
    assert.equal(res.statusCode, 401);
    assert.equal(writes.length, 0);
  });

  it("stays closed when no hash is stored", async function () {
    const { handler } = harness({
      rest: async function (req) {
        if (String(req.path).indexOf("hr_bot_secrets") >= 0) return [];
        return null;
      },
    });
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-11-19" }, SECRET));
    assert.equal(res.statusCode, 503);
    assert.match(res.body, /20261128000001_hr_bot_approve/);
  });

  it("dry-run reports the payrun approval and does not write it", async function () {
    const { handler, writes, audits } = harness();
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-11-19", dryRun: true }, SECRET));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.item, "weekly|2026-11-19");
    assert.equal(body.newStatus, "approved");
    assert.equal(body.approvedAt, "2026-11-28 09:15");
    assert.equal(body.approvedPdfUrl, null);
    assert.equal(body.dryRun, true);
    assert.deepEqual(body.steps, ["submit", "acknowledge", "approve"]);
    assert.equal(writes.length, 0);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].approver, "Jeffrey James M. Corro");
    assert.equal(audits[0].via, "HR Bot");
    assert.equal(audits[0].item_id, "weekly|2026-11-19");
    assert.equal(audits[0].dry_run, true);
  });

  it("submits, acknowledges exceptions, approves as Jeffrey, and returns the PDF url", async function () {
    const { handler, writes, uploads, audits } = harness();
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-11-19" }, SECRET));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.newStatus, "approved");
    assert.equal(body.approvedAt, "2026-11-28 09:15");
    assert.equal(body.pdf, "pending");
    assert.equal(body.approvedPdfUrl, null);
    assert.equal(body.rendered, false);
    assert.equal(writes[0].collection, "payruns");
    const rfdWrite = writes.find(function (w) { return w.collection === "rfds"; });
    assert.ok(rfdWrite, "approving a payrun files one request for disbursement");
    assert.equal(rfdWrite.id, "weekly|2026-11-19");
    assert.equal(rfdWrite.data.status, "For approval");
    assert.deepEqual(JSON.parse(JSON.stringify(rfdWrite.data.payees[0].projects.map((x) => [x.site, x.net]))), [["Tawason", 500]], "the RFD carries the project split");
    assert.match(rfdWrite.data.no, /^RFD2026-\d{3}$/);
    assert.equal(writes[0].data.status, "approved");
    assert.equal(writes[0].data.approvedBy, "Jeffrey James M. Corro");
    assert.equal(writes[0].data.submittedBy, "Jeffrey James M. Corro");
    assert.ok(Object.keys(writes[0].data.exceptionsAck || {}).length > 0);
    assert.equal(uploads.length, 0);
    assert.equal(audits[0].approver, "Jeffrey James M. Corro");
    assert.equal(audits[0].via, "HR Bot");
    assert.equal(audits[0].ok, true);
    assert.equal(audits[0].dry_run, false);
  });

  it("does not approve a second time", async function () {
    const { handler, writes } = harness({
      store: {
        payruns: {
          "weekly|2026-11-19": {
            id: "weekly|2026-11-19",
            status: "approved",
            approvedAt: "2026-11-20 08:00",
            approvedBy: "Jeffrey James M. Corro",
            approvedPdfPath: "bot-approve/payruns/weekly-2026-11-19.pdf",
          },
        },
        settings: {},
        employees: {},
        projects: {},
      },
      lines: [],
    });
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-11-19" }, SECRET));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.already, true);
    assert.equal(body.newStatus, "approved");
    assert.equal(body.approvedAt, "2026-11-20 08:00");
    assert.match(body.approvedPdfUrl, /^https:\/\//);
    assert.equal(writes.length, 0);
  });

  it("dry-runs a leave by fetching the scan and the signature without writing", async function () {
    const rec = {
      id: "l1",
      no: "LRF-TEST-0001",
      status: "For approval",
      empId: "e1",
      signedLink: "/.netlify/functions/files?path=misc/2026-11/scan.jpg",
      signedTitle: "LRF-TEST-0001 SIGNED.jpg",
    };
    let reads = 0;
    const { handler, writes, uploads } = harness({
      leave: { id: "l1", data: rec },
      readObject: async function (objectPath) {
        reads += 1;
        assert.equal(objectPath, "misc/2026-11/scan.jpg");
        return { bytes: JPEG, mime: "image/jpeg" };
      },
      store: {
        leaves: { l1: rec },
        employees: { e1: { id: "e1", name: "Santos, Ben" } },
        settings: { signatory: "Jeffrey James M. Corro", hrSigs: { signatory: { data: PNG } } },
        advances: {},
        daily: {},
        payruns: {},
      },
    });
    const res = await handler(post({ kind: "leave", id: "LRF-TEST-0001", dryRun: true }, SECRET));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.item, "LRF-TEST-0001");
    assert.equal(body.newStatus, "Approved");
    assert.equal(body.approvedPdfUrl, null);
    assert.deepEqual(body.steps, ["fetch", "stamp", "approve"]);
    assert.equal(reads, 1);
    assert.equal(writes.length, 0);
    assert.equal(uploads.length, 0);
  });

  it("returns approvedPdfUrl after a real leave approve stamps the signed scan", async function () {
    const pdf = await PDFDocument.create();
    pdf.addPage([595, 842]);
    const bytes = await pdf.save();
    const signed = "data:application/pdf;base64," + Buffer.from(bytes).toString("base64");
    const rec = {
      id: "l1",
      no: "LRF-TEST-0001",
      status: "For approval",
      empId: "e1",
      signedLink: signed,
    };
    let created = null;
    const { handler, writes } = harness({
      leave: { id: "l1", data: rec },
      drive: true,
      createFile: async function (args) {
        created = args;
        return { payload: { viewUrl: "https://drive.google.com/file/d/stamped/view", title: args.title, id: "stamped" } };
      },
      downloadFile: async function () { throw new Error("should use the data url"); },
      store: {
        leaves: { l1: rec },
        employees: { e1: { id: "e1", name: "Santos, Ben" } },
        settings: { signatory: "Someone Else", hrSigs: { signatory: { data: PNG } } },
        advances: {},
        daily: {},
        payruns: {},
        ui: {},
      },
    });
    const res = await handler(post({ kind: "leave", id: "l1" }, SECRET));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.item, "LRF-TEST-0001");
    assert.equal(body.newStatus, "Approved");
    assert.equal(body.approvedPdfUrl, "https://drive.google.com/file/d/stamped/view");
    assert.ok(created && created.base64Content);
    const saved = writes[writes.length - 1].data;
    assert.equal(saved.status, "Approved");
    assert.equal(saved.approvedBy, "Jeffrey James M. Corro");
    assert.equal(saved.pdfIncludesSignature, true);
    assert.equal(saved.approvedPdfLink, "https://drive.google.com/file/d/stamped/view");
    assert.equal(saved.officialPrint, "stamped-upload");
    assert.ok(saved.originalSignedLink);
  });

  it("refuses a leave that is not For approval", async function () {
    const rec = { id: "l2", no: "LRF-TEST-0002", status: "Filed" };
    const { handler, writes } = harness({
      leave: { id: "l2", data: rec },
      store: { leaves: { l2: rec }, settings: { hrSigs: { signatory: { data: PNG } } }, employees: {}, advances: {}, daily: {}, payruns: {} },
    });
    const res = await handler(post({ kind: "leave", id: "LRF-TEST-0002" }, SECRET));
    assert.equal(res.statusCode, 409);
    assert.equal(writes.length, 0);
  });

  it("shares submit, acknowledge, and approve with one sequence", function () {
    const ctx = loadSheetAndPay();
    const run = { id: "weekly|2026-11-19", kind: "weekly", from: "2026-11-19", to: "2026-11-25", lines: {} };
    const lines = lineWithException();
    const result = hrBotApprove.approveThroughFinalize(run, lines, {
      transition: ctx.payTransition,
      statusOf: ctx.payRunStatusOf,
      cloneRun: ctx.payCloneRun,
      openExceptions: ctx.hrPaySheet.openExceptions.bind(ctx.hrPaySheet),
      actor: { role: "admin", name: hrBotApprove.APPROVER_NAME },
      approverUnlocked: true,
      now: "2026-11-28 09:15",
      today: "2026-11-28",
      who: hrBotApprove.APPROVER_NAME,
      snapshot: null,
    });
    assert.equal(result.ok, true);
    assert.equal(result.run.status, "approved");
    assert.equal(result.run.approvedBy, "Jeffrey James M. Corro");
    assert.equal(result.run.submittedBy, "Jeffrey James M. Corro");
    assert.ok(Object.keys(result.run.exceptionsAck).length > 0);
    const again = hrBotApprove.approveStep(result.run, lines, {
      transition: ctx.payTransition,
      openExceptions: ctx.hrPaySheet.openExceptions.bind(ctx.hrPaySheet),
      actor: { role: "staff" },
      approverUnlocked: false,
      who: "HR",
    });
    assert.equal(again.ok, false);
  });
});

describe("payrun path under Node", function () {
  it("dry-runs a full weekly payrun in Node with every referenced helper loaded", async function () {
    const { loadEngine, printHtmlFor } = require("../netlify/lib/payroll-engine");
    const engine = loadEngine();
    assert.deepEqual(engine._unresolved, []);
    assert.ok(engine._bindings.includes("nameLastFirst"));
    assert.ok(engine._bindings.includes("LRF_FULL"));
    assert.ok(engine._bindings.includes("cmpEmpAlpha"));
    const day = {
      id: "d20261119",
      date: "2026-11-19",
      rows: {
        e1: { s: "Present", day: 1, ot: 1, site: "TAWASON", in: "08:10", out: "18:00", r: "Approved Leave (LRF2026 - 0207)" },
        e2: { s: "Present", day: 1, ot: 0, site: "TAWASON", in: "08:00", out: "17:00" },
      },
    };
    const person = function (id, name, empNo) {
      return {
        id: id,
        empNo: empNo,
        name: name,
        position: "Laborer",
        project: "TAWASON",
        rateType: "daily",
        dailyRate: 500,
        status: "Project-based",
        dateHired: "2020-01-01",
      };
    };
    const { handler, writes, uploads } = harness({
      engine: null,
      lines: null,
      printBlocked: null,
      printHtml: null,
      renderPrintPdf: async function (html) {
        assert.match(html, /APPROVED by Jeffrey James Corro/);
        return Buffer.from("%PDF-1.4 node-payrun");
      },
      store: {
        employees: {
          e1: person("e1", "Santos, Ben", "10"),
          e2: person("e2", "Reyes, Ana", "11"),
        },
        daily: { d20261119: day },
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
        otplans: {},
        otreps: {},
        leaves: {
          l1: { id: "l1", empId: "e1", no: "LRF2026-0207", status: "Approved", type: "SIL", from: "2026-11-19", to: "2026-11-19", pay: 1 },
        },
        ui: {},
      },
    });
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-11-19", dryRun: true }, SECRET));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.item, "weekly|2026-11-19");
    assert.equal(body.newStatus, "approved");
    assert.equal(body.approvedPdfUrl, null);
    assert.deepEqual(body.steps, ["submit", "acknowledge", "approve"]);
    assert.equal(writes.length, 0);
    assert.equal(uploads.length, 0);
    const parsed = engine.nameLastFirst("Santos, Ben");
    assert.equal(parsed.last, "Santos");
    assert.equal(parsed.first, "Ben");
    const printed = printHtmlFor(engine.S, "weekly", { from: "2026-11-19", to: "2026-11-25" }, engine.payRunLines(
      "weekly",
      { from: "2026-11-19", to: "2026-11-25" },
      engine.payDates("2026-11-19", "2026-11-25"),
      engine.S.payruns["weekly|2026-11-19"]
    ).filter(engine.payHasTime), {
      id: "weekly|2026-11-19",
      kind: "weekly",
      from: "2026-11-19",
      to: "2026-11-25",
      status: "approved",
      approvedAt: "2026-11-28 09:15",
      approvedBy: "Jeffrey James M. Corro",
    }, "2026-11-28");
    assert.match(printed, /APPROVED by Jeffrey James Corro/);
    assert.match(printed, /data-kpi="cash"/);
    assert.match(printed, /data-kpi="bdo"/);
  });

  it("dry-runs a semi-monthly payrun with payment methods and does not write", async function () {
    const { loadEngine, printHtmlFor } = require("../netlify/lib/payroll-engine");
    const engine = loadEngine();
    assert.deepEqual(engine._unresolved, []);
    const day = {
      id: "d20261113",
      date: "2026-11-13",
      rows: {
        e1: { s: "Present", day: 1, ot: 0, site: "OFFICE", in: "08:00", out: "17:00" },
        e2: { s: "Present", day: 1, ot: 0, site: "OFFICE", in: "08:00", out: "17:00" },
      },
    };
    const store = {
      employees: {
        e1: {
          id: "e1", empNo: "21", name: "Sample, Ada", position: "Staff", project: "OFFICE",
          payType: "Semi-monthly", rateType: "daily", dailyRate: 500, status: "Regular", dateHired: "2020-01-01", bankAcct: "000-111",
        },
        e2: {
          id: "e2", empNo: "22", name: "Sample, Ben", position: "Staff", project: "OFFICE",
          payType: "Semi-monthly", rateType: "daily", dailyRate: 10000, status: "Regular", dateHired: "2020-01-01",
          payout: "BDO (ATM)",
        },
      },
      daily: { d20261113: day },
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
        "semi|2026-11-13": {
          id: "semi|2026-11-13",
          kind: "semi",
          from: "2026-11-13",
          to: "2026-11-27",
          status: "draft",
          lines: {
            e2: { payTouched: true, payMethod: "bdo", payCash: 8000 },
          },
        },
      },
      rfds: {},
      otplans: {},
      otreps: {},
      leaves: {},
      ui: {},
    };
    const { handler, writes, uploads } = harness({
      engine: null,
      lines: null,
      printBlocked: null,
      printHtml: null,
      store: store,
      renderPrintPdf: async function (html) {
        assert.match(html, /data-kpi="cash"/);
        assert.match(html, /data-kpi="bdo"/);
        assert.match(html, /APPROVED by Jeffrey James Corro/);
        return Buffer.from("%PDF-1.4 node-semi");
      },
    });
    const res = await handler(post({ kind: "payrun", id: "semi|2026-11-13", dryRun: true }, SECRET));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.kind, "payrun");
    assert.equal(body.item, "semi|2026-11-13");
    assert.equal(body.newStatus, "approved");
    assert.equal(body.approvedPdfUrl, null);
    assert.equal(body.dryRun, true);
    assert.deepEqual(body.steps, ["submit", "acknowledge", "approve"]);
    assert.equal(writes.length, 0);
    assert.equal(uploads.length, 0);
    const lines = engine.payRunLines(
      "semi",
      { from: "2026-11-13", to: "2026-11-27" },
      engine.payDates("2026-11-13", "2026-11-27"),
      store.payruns["semi|2026-11-13"]
    ).filter(engine.payHasTime);
    const ada = lines.find(function (L) { return L.empId === "e1"; });
    const ben = lines.find(function (L) { return L.empId === "e2"; });
    assert.ok(ada && ben);
    assert.equal(ada.payMethod, "bdo");
    assert.equal(ada.payCashAmt, 0);
    assert.ok(ada.payBdoAmt > 0);
    assert.equal(ben.payMethod, "bdo");
    assert.equal(ben.payCashAmt, 8000);
    assert.ok(ben.payBdoAmt > 0);
    const printed = printHtmlFor(store, "semi", { from: "2026-11-13", to: "2026-11-27" }, lines, {
      id: "semi|2026-11-13",
      kind: "semi",
      from: "2026-11-13",
      to: "2026-11-27",
      status: "approved",
      approvedAt: "2026-11-28 09:15",
      approvedBy: "Jeffrey James M. Corro",
    }, "2026-11-28");
    assert.match(printed, /Semi-monthly Payroll /);
    assert.match(printed, /data-kpi="cash"/);
    assert.match(printed, /data-kpi="bdo"/);
    assert.match(printed, /Cash/);
    assert.match(printed, /BDO \(ATM\)/);
  });
});

describe("payroll engine print", function () {
  it("builds the approved print HTML from the same payPrintOptions path", function () {
    const { loadEngine, linesFor, printHtmlFor } = require("../netlify/lib/payroll-engine");
    const engine = loadEngine();
    assert.equal(typeof engine.payRunLines, "function");
    assert.equal(typeof engine.payPrintOptions, "function");
    const store = {
      employees: {
        e1: {
          id: "e1",
          empNo: "10",
          name: "Santos, Ben",
          position: "Laborer",
          project: "TAWASON",
          rateType: "daily",
          dailyRate: 500,
          status: "Project-based",
          hired: "2020-01-01",
        },
      },
      daily: {
        d20261119: {
          id: "d20261119",
          date: "2026-11-19",
          rows: { e1: { s: "Present", day: 1, ot: 0, site: "TAWASON", in: "08:00", out: "17:00" } },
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
      payruns: {},
      otplans: {},
      otreps: {},
      leaves: {},
      ui: {},
    };
    const lines = linesFor(store, "weekly", "2026-11-19", "2026-11-25", "2026-11-28");
    assert.ok(lines.length >= 1);
    const run = {
      id: "weekly|2026-11-19",
      kind: "weekly",
      from: "2026-11-19",
      to: "2026-11-25",
      status: "approved",
      approvedAt: "2026-11-28 09:15",
      approvedBy: "Jeffrey James M. Corro",
      lines: {},
    };
    const html = printHtmlFor(store, "weekly", { from: "2026-11-19", to: "2026-11-25" }, lines, run, "2026-11-28");
    assert.match(html, /APPROVED by Jeffrey James Corro/);
    assert.match(html, /class="pay-approval-sig"/);
    assert.match(html, /Weekly Payroll /);
  });
});

describe("request for disbursement approval", function () {
  const rfd = {
    id: "semi|2026-11-13",
    payrunId: "semi|2026-11-13",
    no: "RFD2026-004",
    kind: "rfd",
    status: "For approval",
    payKind: "semi",
    from: "2026-11-13",
    to: "2026-11-27",
    gross: 12000,
    ded: 0,
    net: 12000,
    cash: 8000,
    bdo: 4000,
    other: 0,
    byBank: {},
    payees: [{ empId: "e2", empNo: "22", name: "Sample, Ben", method: "bdo", methodLabel: "BDO (ATM)", cash: 8000, bdo: 4000, other: 0, net: 12000, gross: 12000, ded: 0 }],
  };

  it("dry-runs kind rfd without writing", async function () {
    const { handler, writes, uploads } = harness({
      store: {
        rfds: { "semi|2026-11-13": rfd },
        settings: { hrSigs: { signatory: { data: PNG, title: "jeffrey.png" } } },
        employees: {},
        leaves: {},
        advances: {},
      },
    });
    const res = await handler(post({ kind: "rfd", id: "semi|2026-11-13", dryRun: true }, SECRET));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.kind, "rfd");
    assert.equal(body.item, "RFD2026-004");
    assert.equal(body.newStatus, "Approved");
    assert.equal(body.approvedPdfUrl, null);
    assert.equal(body.dryRun, true);
    assert.deepEqual(body.steps, ["approve"]);
    assert.equal(writes.length, 0);
    assert.equal(uploads.length, 0);
    assert.equal(rfd.status, "For approval");
  });

  it("approves kind rfd and stores the PDF", async function () {
    const { handler, writes, uploads } = harness({
      store: {
        rfds: { "semi|2026-11-13": Object.assign({}, rfd) },
        settings: { hrSigs: { signatory: { data: PNG, title: "jeffrey.png" } } },
        employees: {},
        leaves: {},
        advances: {},
      },
    });
    const res = await handler(post({ kind: "rfd", id: "RFD2026-004" }, SECRET));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.kind, "rfd");
    assert.equal(body.newStatus, "Approved");
    assert.equal(body.pdf, "pending");
    assert.equal(body.approvedPdfUrl, null);
    assert.equal(body.dryRun, false);
    assert.equal(uploads.length, 0);
    const saved = writes.filter(function (w) { return w.collection === "rfds"; }).pop();
    assert.ok(saved);
    assert.equal(saved.data.status, "Approved");
    assert.equal(saved.data.pdfIncludesSignature, true);
    assert.equal(saved.data.approvedBy, "Jeffrey James M. Corro");
  });

  function waitingRfd() {
    return {
      id: "weekly|2026-12-05",
      payrunId: "weekly|2026-12-05",
      no: "RFD2026-105",
      kind: "rfd",
      status: "For approval",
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
        empId: "e9",
        empNo: "90",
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
    };
  }

  function docsStore(settingsData) {
    const rec = waitingRfd();
    const reads = [];
    return {
      reads: reads,
      getDoc: async function (collection, id) {
        reads.push(collection + "/" + id);
        if (collection === "meta" && id === "settings") {
          return { id: "settings", collection: "meta", data: settingsData };
        }
        if (collection === "rfds" && (id === rec.id || id === rec.no)) {
          return { id: rec.id, collection: "rfds", data: Object.assign({}, rec) };
        }
        return null;
      },
      listCollection: async function () { return []; },
      store: null,
    };
  }

  it("loads settings from the docs store and stamps the e-signature on the PDF", async function () {
    const { renderPrintPdf } = require("../netlify/lib/print-pdf");
    const docs = docsStore({
      hrSigs: { signatory: { data: PNG, title: "jeffrey.png", name: "Jeffrey James M. Corro" } },
    });
    const rendered = [];
    const { handler, writes, uploads } = harness(Object.assign({}, docs, {
      renderPrintPdf: async function (html) {
        rendered.push(html);
        return renderPrintPdf(html, { preferChrome: false });
      },
    }));
    const res = await handler(post({ kind: "rfd", id: "weekly|2026-12-05" }, SECRET));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.kind, "rfd");
    assert.equal(body.item, "RFD2026-105");
    assert.equal(body.newStatus, "Approved");
    assert.equal(body.pdf, "pending");
    assert.equal(body.dryRun, false);
    assert.ok(docs.reads.indexOf("meta/settings") >= 0);
    assert.equal(rendered.length, 0);
    const approved = writes.filter(function (w) { return w.collection === "rfds"; }).pop();
    assert.ok(approved);
    assert.equal(approved.data.status, "Approved");
    const draw = createRenderHandler(Object.assign({}, docs, {
      drive: false,
      rest: async function (req) {
        if (String(req.path).indexOf("hr_bot_secrets") >= 0) return [{ secret_sha256: HASH }];
        return null;
      },
      setDoc: async function (collection, id, data) { writes.push({ collection: collection, id: id, data: data }); return { id: id, data: data }; },
      putObject: async function (objectPath, bytes) { uploads.push({ objectPath: objectPath, bytes: bytes }); return { path: objectPath }; },
      signDownload: async function (objectPath) { return { signedUrl: "https://files.example.test/" + objectPath, path: objectPath }; },
      store: {
        rfds: { "weekly|2026-12-05": approved.data },
        settings: { hrSigs: { signatory: { data: PNG, title: "jeffrey.png", name: "Jeffrey James M. Corro" } } },
        employees: {},
      },
      renderPrintPdf: async function (html) {
        rendered.push(html);
        return renderPrintPdf(html, { preferChrome: false });
      },
    }));
    const drawn = await draw(post({ kind: "rfd", id: "weekly|2026-12-05" }, SECRET));
    assert.equal(drawn.statusCode, 200, drawn.body);
    assert.equal(rendered.length, 1);
    assert.match(rendered[0], /class="pay-approval-sig"/);
    assert.match(rendered[0], /iVBORw0KGgo/);
    assert.match(rendered[0], /APPROVED/);
    assert.equal(uploads.length, 1);
    assert.match(uploads[0].objectPath, /^bot-approve\/rfds\//);
    const pdf = Buffer.from(uploads[0].bytes);
    assert.equal(pdf.slice(0, 4).toString(), "%PDF");
    assert.match(pdf.toString("latin1"), /\/Subtype\s*\/Image/);
    const saved = writes.filter(function (w) { return w.collection === "rfds"; }).pop();
    assert.ok(saved);
    assert.equal(saved.data.status, "Approved");
    assert.equal(saved.data.pdfIncludesSignature, true);
    assert.equal(saved.data.signatureStamp, PNG);
    assert.equal(saved.data.approvedBy, "Jeffrey James M. Corro");
  });

  it("returns 409 missing_signature when settings have no e-signature", async function () {
    const docs = docsStore({ signatory: "Jeffrey James M. Corro", hrSigs: {} });
    const { handler, writes, uploads } = harness(docs);
    const res = await handler(post({ kind: "rfd", id: "RFD2026-105" }, SECRET));
    assert.equal(res.statusCode, 409, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.code, "missing_signature");
    assert.match(body.error, /e-signature/);
    assert.ok(docs.reads.indexOf("meta/settings") >= 0);
    assert.equal(uploads.length, 0);
    assert.equal(writes.filter(function (w) { return w.collection === "rfds"; }).length, 0);
  });
});

describe("HR bot list and connector guards (2026-12-07)", function () {
  function listHarness(extra) {
    const audits = [];
    const writes = [];
    const collections = {
      employees: [{ id: "e1", data: { name: "Santos, Ben" } }, { id: "e2", data: { name: "Cruz, Ana" } }],
      leaves: [
        { id: "L1", data: { no: "LRF2026-0207", empId: "e2", type: "Sick", from: "2026-12-01", to: "2026-12-02", days: 2, status: "For approval", reason: "Fever", evaluatedBy: "HR", signedLink: "/.netlify/functions/files?path=x.pdf" } },
        { id: "L2", data: { no: "LRF2026-0208", empId: "e1", status: "Approved", pdfIncludesSignature: true } },
      ],
      advances: [{ id: "A1", data: { no: "CA2026-0050", empId: "e1", amount: 1000, status: "For approval" } }],
      rfds: [
        { id: "weekly|2026-11-26", data: { no: "RFD2026-014", payrunId: "weekly|2026-11-26", payKind: "weekly", from: "2026-11-26", to: "2026-12-02", status: "Draft", gross: 1200, ded: 200, net: 1000, cash: 400, bdo: 600, other: 0, payees: [{}, {}] } },
        { id: "semi|2026-11-13", data: { no: "RFD2026-013", payrunId: "semi|2026-11-13", payKind: "semi", from: "2026-11-13", to: "2026-11-27", status: "For approval", net: 5000, cash: 0, bdo: 5000, other: 0, payees: [{}] } },
      ],
      docreg: [],
    };
    const heads = [
      { id: "weekly|2026-11-19", status: "approved", kind: "weekly", from: "2026-11-19", to: "2026-11-25" },
      { id: "weekly|2026-11-26", status: "submitted", kind: "weekly", from: "2026-11-26", to: "2026-12-02", submittedBy: "hr@corcondev.com", submittedAt: "2026-12-03 10:00" },
      { id: "weekly|2026-12-03", status: "", kind: "weekly", from: "2026-12-03", to: "2026-12-09" },
    ];
    const queries = [];
    const handler = createHandler(Object.assign({
      rest: async function (req) {
        if (String(req.path).indexOf("hr_bot_secrets") >= 0) return [{ id: "hr-bot-connector", secret_sha256: HASH }];
        if (String(req.path).indexOf("hr_bot_audit") >= 0) { audits.push(req.body); return null; }
        if (String(req.path) === "/rest/v1/docs") { queries.push(req.query); return heads; }
        return [];
      },
      getDoc: async function (coll, id) { return coll === "meta" && id === "settings" ? { id: "settings", data: {} } : null; },
      setDoc: async function (collection, id, data) { writes.push({ collection, id, data }); return { id, data }; },
      deleteDoc: async function () {},
      listCollection: async function (name) { return collections[name] || []; },
      drive: false,
    }, extra || {}));
    return { handler, audits, writes, queries };
  }

  it("lists what waits for Jeffrey and writes nothing", async function () {
    const { handler, audits, writes, queries } = listHarness();
    const res = await handler(post({ kind: "list" }, SECRET));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.kind, "list");
    assert.deepEqual(body.counts, { payrun: 1, leave: 1, ca: 1, rfd: 1 });
    const pay = body.items.find(function (i) { return i.kind === "payrun"; });
    assert.equal(pay.id, "weekly|2026-11-26", "only the submitted run; approved and draft runs stay out");
    assert.equal(pay.label, "Weekly payroll 2026-11-26 to 2026-12-02");
    assert.equal(pay.rfdNo, "RFD2026-014");
    assert.equal(pay.net, 1000);
    assert.equal(pay.people, 2);
    assert.equal(pay.botCanApprove, true);
    const leave = body.items.find(function (i) { return i.kind === "leave"; });
    assert.equal(leave.no, "LRF2026-0207");
    assert.equal(leave.employee, "Cruz, Ana");
    assert.equal(leave.reason, "Fever");
    assert.equal(leave.pdf, undefined, "a link that needs the HR sign-in is not passed on");
    const rfd = body.items.find(function (i) { return i.kind === "rfd"; });
    assert.equal(rfd.no, "RFD2026-013");
    assert.equal(rfd.net, 5000);
    assert.equal(rfd.payrunId, "semi|2026-11-13");
    const ca = body.items.find(function (i) { return i.kind === "ca"; });
    assert.equal(ca.botCanApprove, false);
    assert.match(ca.note, /HR portal/);
    assert.equal(writes.length, 0);
    assert.equal(audits.length, 0);
    assert.match(queries[0], /collection=eq\.payruns/);
    assert.doesNotMatch(queries[0], /select=[^&]*\bdata\b(?!->)/, "only the head fields of each run are read");
  });

  it("still needs the bearer secret to list", async function () {
    const { handler } = listHarness();
    const res = await handler(post({ kind: "list" }, "not-the-secret"));
    assert.equal(res.statusCode, 401);
  });

  it("refuses a draft payrun when requireSubmitted is set", async function () {
    const { handler, writes, uploads } = harness();
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-11-19", requireSubmitted: true }, SECRET));
    assert.equal(res.statusCode, 409, res.body);
    assert.match(JSON.parse(res.body).error, /not submitted/);
    assert.equal(writes.length, 0);
    assert.equal(uploads.length, 0);
  });

  it("a payrun dry run names the exceptions it would acknowledge", async function () {
    const { handler, writes } = harness();
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-11-19", dryRun: true }, SECRET));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.people, 1);
    assert.equal(body.acknowledged, 1);
    assert.equal(body.openExceptionCount, 1);
    assert.equal(body.openExceptions[0].name, "Santos, Ben");
    assert.match(body.openExceptions[0].text, /No daily manpower record/);
    assert.equal(writes.length, 0);
  });

  it("the audit row names the key and the caller, never the secret", async function () {
    const { handler, audits } = harness({
      rest: async function (req) {
        if (String(req.path).indexOf("hr_bot_secrets") >= 0) {
          return [{ id: "hr-bot", secret_sha256: sha256("another-secret") }, { id: "hr-bot-connector", secret_sha256: HASH }];
        }
        if (String(req.path).indexOf("hr_bot_audit") >= 0) { audits.push(req.body); return null; }
        return [];
      },
    });
    const res = await handler(post({ kind: "payrun", id: "weekly|2026-11-19", dryRun: true, client: "Corro connector (via Claude)<script>" }, SECRET));
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(audits[0].detail.key, "hr-bot-connector");
    assert.equal(audits[0].detail.client, "Corro connector (via Claude)script");
    assert.ok(JSON.stringify(audits).indexOf(SECRET) < 0);
  });
});

describe("build stamp", function () {
  it("is build 2026-12-02a", function () {
    const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
    const approver = fs.readFileSync(path.join(__dirname, "../public/hr-approver.js"), "utf8");
    assert.match(html, /const BUILD = "2026-12-18c"/);
    assert.match(html, /hrBotApprove\.submitStep/);
    assert.match(html, /hrBotApprove\.approveStep/);
    assert.match(html, /hrBotApprove\.acknowledgeStep/);
    assert.match(approver, /APPROVER_PASSWORD = "032589"/);
    assert.match(html, /function blockCompanyPrint/);
  });
});

describe("print pdf", function () {
  it("writes a PDF from the print HTML without Chrome", async function () {
    const { renderPrintPdf } = require("../netlify/lib/print-pdf");
    const bytes = await renderPrintPdf(
      '<div>APPROVED BY JEFFREY JAMES CORRO</div><img class="pay-approval-sig" src="' + PNG + '">',
      { preferChrome: false }
    );
    assert.equal(Buffer.from(bytes).slice(0, 4).toString(), "%PDF");
  });
});
