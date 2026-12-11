"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const os = require("os");
const slip = require("../public/withdrawal-slip.js");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const auditSrc = fs.readFileSync(path.join(__dirname, "../public/fuel-audit.js"), "utf8");
const varianceSrc = fs.readFileSync(path.join(__dirname, "../public/liquidation-print.js"), "utf8");
const SIG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PHOTO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function sliceFn(source, startMark, endMark) {
  const start = source.indexOf(startMark);
  const end = source.indexOf(endMark, start + startMark.length);
  assert.ok(start > 0 && end > start, startMark);
  return source.slice(start, end);
}

function fixture(extra) {
  return Object.assign({
    vrf: "9001",
    date: "2026-12-02",
    status: "Approved",
    veh: "BH-08",
    vehicleDesc: "Fixture backhoe",
    driver: "Fixture Driver",
    project: "Fixture Project",
    work: "FUEL-RES",
    supplier: "FUEL RESERVE",
    liters: 80,
    pricePerL: 60,
    odo: 1250,
    gauge: "1/4",
    approvedBy: "Jeffrey",
    rows: [{
      cat: "Fuel — Diesel",
      work: "FUEL-RES",
      supplier: "FUEL RESERVE",
      qty: 80,
      unit: "liters",
      price: 60,
      total: 4800,
      liters: 80
    }]
  }, extra || {});
}

describe("fuel-reserve withdrawal slip", () => {
  it("prints the reserve fields, CorConDev header, and signature lines", () => {
    const model = slip.slipModel(Object.assign(fixture(), { approvedSig: SIG, photos: [{ id: "p1", caption: "Gauge before fill", data: PHOTO }] }));
    const doc = slip.slipDocument(model);
    assert.equal(model.unit, "BH-08 — Fixture backhoe");
    assert.equal(model.meterLabel, "Hour meter");
    assert.equal(model.meterText, "1,250 hrs");
    assert.equal(model.gauge, "1/4");
    assert.equal(model.litersText, "80.00 L");
    assert.equal(model.priceText, "₱60.00");
    assert.equal(model.amountText, "₱4,800.00");
    assert.equal(model.approver, "Jeffrey James M. Corro");
    assert.equal(model.approvedSig, SIG);
    assert.match(doc, /CORRO CONST\. DEVELOPMENT AND TRADE CORPORATION/);
    assert.match(doc, /15 First Street, La Guardia, Lahug, Cebu City, Cebu 6000 · \(032\) 324 1790 · 0917 323 4915 · admin@corcondev\.com/);
    assert.match(doc, /<img class="vlogo" src="data:image\/jpeg;base64,/);
    assert.match(doc, /<img class="viso" src="data:image\/jpeg;base64,[^"]+" alt="ISO 9001:2015 certified/);
    assert.match(doc, /data-form-no="R59"/);
    assert.match(doc, /Rev\. No\.<\/span><span class="v">1\.0/);
    assert.match(doc, /Effective<\/span><span class="v">07 Dec 2026/);
    assert.match(doc, /Controlled form · Corro Const\. Development &amp; Trade Corporation · ISO 9001:2015 Cert\. PH1504/);
    assert.match(doc, /Fuel reserve<br>withdrawal slip/);
    assert.match(doc, /Withdrawal Slip No\./);
    assert.match(doc, /No slip no\./);
    assert.match(doc, /VRF 9001/);
    assert.match(doc, /Fixture Driver/);
    assert.match(doc, /Fixture Project/);
    assert.match(doc, /Fuel gauge before fill/);
    assert.match(doc, /Tank keeper \/ Issued by/);
    assert.match(doc, /Driver \/ Received by/);
    assert.match(doc, /Approved by/);
    assert.match(doc, /Gauge before fill/);
    assert.match(doc, new RegExp(SIG.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(doc, /@page\{size:A4/);
    assert.match(slip.CSS, /top half of the sheet|max-width:190mm/);
  });

  it("labels a road unit as an odometer and names Carmel without Jeffrey's signature", () => {
    const road = slip.slipModel(fixture({
      veh: "DT-05",
      vehicleDesc: "Fixture dump truck",
      odo: 40500,
      approvedBy: "Carmel",
      approvedSig: "",
      jeffreySig: SIG
    }));
    assert.equal(road.meterLabel, "Odometer");
    assert.match(road.meterText, /40,500 km/);
    assert.equal(road.approver, "Carmel");
    assert.equal(road.approvedSig, "");
    assert.doesNotMatch(slip.slipInner(road), new RegExp(SIG.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

    const signed = slip.slipModel(fixture({ approvedBy: "Carmel", carmelSig: SIG, jeffreySig: PHOTO }));
    assert.equal(signed.approvedSig, SIG);
  });

  it("refuses a pending or rejected VRF, and a voided one prints as VOID", () => {
    assert.equal(slip.mayPrintSlip(fixture({ status: "Requested" })).ok, false);
    assert.equal(slip.mayPrintSlip(fixture({ status: "Requested" })).message, slip.BLOCKED);
    assert.equal(slip.mayPrintSlip(fixture({ status: "Draft", unnumbered: true, vrf: "— not yet posted —" })).ok, false);
    const cancelled = slip.mayPrintSlip(fixture({ status: "Cancelled", wsNo: "WS-0003" }));
    assert.equal(cancelled.ok, true);
    assert.equal(cancelled.voided, true);
    const notBought = slip.mayPrintSlip(fixture({ status: "Not bought", wsNo: "WS-0003" }));
    assert.equal(notBought.ok, true);
    assert.equal(notBought.voided, true);
    assert.equal(slip.mayPrintSlip(fixture({ status: "Rejected" })).ok, false);
    assert.equal(slip.mayPrintSlip(fixture({ status: "Approved" })).ok, true);
    assert.equal(slip.mayPrintSlip(fixture({ status: "Open" })).ok, true);
    assert.equal(slip.mayPrintSlip(fixture({ status: "Closed" })).ok, true);
    assert.equal(slip.mayPrintSlip(fixture({ status: "Requested", reserveStatus: "Approved" })).ok, true);
    assert.equal(slip.isReserveWithdrawal(fixture({ work: "FUEL-STN", supplier: "Petron", rows: [] })), false);
    assert.equal(slip.isReserveWithdrawal({ vrf: "9002", work: "FUEL-BULK", veh: "AV", status: "Approved" }), false);
    assert.equal(slip.mayPrintSlip({ vrf: "9002", status: "Approved", work: "JOB", rows: [{ cat: "Belt", work: "PM" }] }).message, slip.NOT_RESERVE);
  });
});

describe("withdrawal slip — page wiring", () => {
  it("keeps the artifact script syntactically valid", () => {
    const match = html.match(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/);
    assert.ok(match && match[1], "inline artifact script");
    const tmp = path.join(os.tmpdir(), "motorpool-slip-check.js");
    fs.writeFileSync(tmp, match[1]);
    const checked = spawnSync(process.execPath, ["--check", tmp], { encoding: "utf8" });
    assert.equal(checked.status, 0, checked.stderr || "node --check failed");
  });

  it("is build 2026-12-11 a and leaves the VRF print gates alone", () => {
    assert.match(html, /var BUILD = "2026-12-11 a"/);
    assert.match(html, /<script src="\/withdrawal-slip\.js"><\/script>/);
    assert.match(html, /return api\.mayPrint\(view\)/);
    assert.match(html, /var VARIANCE_PRINT_MAX=0\.50/);
    assert.match(auditSrc, /function mayPrint\(entry\)/);
    assert.doesNotMatch(auditSrc, /withdrawal slip/i);
    assert.equal(varianceSrc.includes("const VARIANCE_PRINT_MAX = 0.5;"), true);
    assert.doesNotMatch(varianceSrc, /WithdrawalSlip|mayPrintSlip/);
  });

  it("puts the slip beside Print and Preview, and blocks it before any sheet opens", () => {
    const reserve = sliceFn(html, "function openReserve(no,asApprover)", "function approveView()");
    assert.match(reserve, /appendWithdrawalSlipButton\(topActs/);
    assert.ok(reserve.indexOf('el("button","btn","Preview")') < reserve.indexOf("appendWithdrawalSlipButton(topActs"));
    assert.ok(reserve.indexOf('el("button","btn pri","Print")') < reserve.indexOf("appendWithdrawalSlipButton(topActs"));

    const log = sliceFn(html, "function vrfLogView()", "function partsView()");
    assert.match(log, /appendWithdrawalSlipButton\(row, v, true\)/);
    assert.ok(log.indexOf('el("button","btn sm","Preview")') < log.indexOf("appendWithdrawalSlipButton(row, v, true)"));
    assert.ok(log.indexOf('el("button","btn sm","Print")') < log.indexOf("appendWithdrawalSlipButton(row, v, true)"));

    const open = sliceFn(html, "function openVrf(entry,tab)", "function blankLine()");
    assert.match(open, /appendWithdrawalSlipButton\(tabs, entry, false\)/);
    assert.ok(open.indexOf('el("button","btn","Preview")') < open.indexOf("appendWithdrawalSlipButton(tabs, entry, false)"));
    assert.ok(open.indexOf('el("button","btn","Print / save as PDF")') < open.indexOf("appendWithdrawalSlipButton(tabs, entry, false)"));

    const gate = sliceFn(html, "function openWithdrawalSlip(entry)", "function showWithdrawalSlipSheet");
    assert.match(gate, /mayPrintSlip\(subject\)/);
    assert.match(gate, /showSlipBlocked\(gate\.message\|\|api\.BLOCKED\)/);
    assert.ok(gate.indexOf("mayPrintSlip(subject)") < gate.indexOf("showWithdrawalSlipSheet"));
    assert.doesNotMatch(gate, /window\.print|printVrf\(/);

    const blocked = sliceFn(html, "function showSlipBlocked(message)", "function ensureSlipCss");
    assert.match(blocked, /Withdrawal slip/);
    assert.match(blocked, /Not approved — withdrawal slip cannot print/);
    assert.doesNotMatch(blocked, /window\.print|printVrf\(|previewVrfPrint/);

    const sheet = sliceFn(html, "function showWithdrawalSlipSheet(entry, subject, model)", "function askMarkDuplicate");
    assert.match(sheet, /slipInner\(model\)/);
    assert.match(sheet, /window\.print\(\)/);
    assert.match(sheet, /pullPrintPhoto/);
  });

  it("counts one photo when two owners hold the same file, and Print does not wait forever", () => {
    const start = html.indexOf("function photoMetaKey");
    const end = html.indexOf("function photoOwnersForReserve");
    assert.ok(start > 0 && end > start);
    const api = new Function(
      html.slice(start, end) + "\nreturn { photoFingerprint: photoFingerprint, mergePhotoLists: mergePhotoLists };"
    )();
    const gauge = { bytes: 48211, w: 1024, h: 768, caption: "Gauge before fill" };
    const merged = api.mergePhotoLists([
      [{ id: "vrf-6494__1", vrf: "6494", idx: 1, bytes: gauge.bytes, w: gauge.w, h: gauge.h, caption: gauge.caption }],
      [{ id: "vrf-RSV-480__1", vrf: "RSV-480", idx: 1, bytes: gauge.bytes, w: gauge.w, h: gauge.h, filename: gauge.caption }],
    ]);
    assert.equal(merged.length, 1);
    assert.equal(api.photoFingerprint(merged[0]), "meta:48211|1024x768|Gauge before fill");
    const model = slip.slipModel(fixture({
      photos: [
        { id: "vrf-6494__1", caption: "Gauge before fill", bytes: 48211, w: 1024, h: 768 },
        { id: "vrf-RSV-480__1", caption: "Gauge before fill", bytes: 48211, w: 1024, h: 768 },
        { id: "vrf-6494__2", caption: "Receipt", bytes: 900, w: 400, h: 300 },
      ],
    }));
    assert.equal(model.photos.length, 2);
    assert.match(slip.slipInner(model), /Photos on file — VRF 9001 \(2\)/);
    const onlyTwin = slip.slipModel(fixture({
      photos: [
        { id: "vrf-6494__1", caption: "Gauge before fill", bytes: 48211, w: 1024, h: 768 },
        { id: "vrf-RSV-480__1", filename: "Gauge before fill", bytes: 48211, w: 1024, h: 768 },
      ],
    }));
    assert.equal(onlyTwin.photos.length, 1);
    assert.match(slip.slipInner(onlyTwin), /Photos on file — VRF 9001 \(1\)/);

    const sheet = sliceFn(html, "function showWithdrawalSlipSheet(entry, subject, model)", "function askMarkDuplicate");
    assert.match(sheet, /dedupeSlipPhotos/);
    assert.match(sheet, /SLIP_PRINT_WAIT_MS=8000/);
    assert.match(sheet, /photoWaitOver=true/);
    assert.match(sheet, /Waiting for pictures \(/);
    assert.match(sheet, /" photo"\+\(files\.length>1\?"s":""\)\+" on the slip"/);
    assert.match(sheet, /skipUnloadedFigures/);
    assert.match(sheet, /printb\.disabled=false/);
    assert.doesNotMatch(sheet, /allocWs|motorpool_alloc_ws_no|planSlip\(/);
    assert.match(html, /return api\.mayPrint\(view\)/);
    assert.match(html, /var VARIANCE_PRINT_MAX=0\.50/);
    assert.doesNotMatch(auditSrc, /withdrawal slip/i);
  });

  it("prints inside the tap, falls back to a file, and movement slips use #printArea", () => {
    const styleEnd = html.indexOf("</style>");
    const printCss = html.slice(html.lastIndexOf("@media print{", styleEnd), styleEnd);
    assert.match(printCss, /body:has\(#slipSheet\):not\(\.printing\)>\*:not\(#slipSheet\)\{display:none/);
    assert.match(printCss, /body:has\(#slipSheet\):not\(\.printing\) #slipSheet\{position:static!important;display:block!important/);
    assert.match(printCss, /body:has\(#moveSlipSheet\):not\(\.printing\)>\*:not\(#moveSlipSheet\)\{display:none/);

    const nameSrc = html.slice(html.indexOf("function slipPrintFileName"), html.indexOf("function ensurePrintArea"));
    const slipPrintFileName = new Function(nameSrc + "\nreturn slipPrintFileName;")();
    assert.equal(slipPrintFileName({ wsNo: "WS-0010", vrf: "6511" }), "WS-0010-VRF-6511.html");
    assert.equal(slipPrintFileName({ wsNo: "ws-0010", vrf: "6511" }), "WS-0010-VRF-6511.html");
    assert.equal(slipPrintFileName({ wsNo: "No slip no.", vrf: "6511" }), "WS-VRF-6511.html");
    assert.equal(slipPrintFileName({ wsNo: "", vrf: "" }), "WS-VRF-VRF.html");

    assert.match(html, /function endSlipPrint\(\)\{\n  document\.body\.classList\.remove\("printing"\);\n  window\.removeEventListener\("afterprint", endSlipPrint\);/);
    assert.match(html, /slipPrintMedia=window\.matchMedia\("print"\)/);
    assert.match(html, /if\(!ev\|\|ev\.matches===false\) endSlipPrint\(\)/);
    assert.match(html, /display-mode: standalone/);
    assert.match(html, /navigator\.standalone/);

    const sheet = sliceFn(html, "function showWithdrawalSlipSheet(entry, subject, model)", "function askMarkDuplicate");
    const paint = sheet.slice(sheet.indexOf("function paint()"), sheet.indexOf("function slipFiles()"));
    const sync = sheet.slice(sheet.indexOf("function syncBar()"), sheet.indexOf("function skipUnloadedFigures"));
    assert.match(paint, /publishPrintArea\(\)/);
    assert.match(sync, /rememberPhotos\(\)/);
    assert.match(sync, /publishPrintArea\(\)/);
    assert.match(sheet, /mountPrintArea\(host, skipUnloadedFigures\)/);
    assert.match(sheet, /Save \/ share printable file/);
    assert.match(sheet, /api\.slipDocument\(model\)/);
    assert.match(sheet, /nav\.share\(\{files:\[file\], title:name\}\)/);
    assert.match(sheet, /new Blob\(\[htmlDoc\], \{type:"text\/html"\}\)/);
    assert.match(sheet, /a\.download=name/);
    assert.match(sheet, /window\.open\("", "_blank"\)/);
    assert.match(sheet, /hint\.textContent="Opening "/);
    assert.match(sheet, /endSlipPrint\(\)/);
    assert.match(sheet, /armSlipPrint\(\)/);
    assert.match(sheet, /printb\.hidden=true/);
    assert.match(sync, /showPrint\(false\)/);
    assert.match(sync, /Waiting for pictures \(/);
    assert.match(sync, /Print appears when they are ready/);
    assert.doesNotMatch(sheet, /setTimeout\(done/);
    assert.doesNotMatch(sheet, /await Promise\.race|whenImgReady/);

    const click = sheet.slice(sheet.indexOf('printb.addEventListener("click"'), sheet.indexOf('saveb.addEventListener("click"'));
    assert.match(click, /addEventListener\("click", function\(\)/);
    assert.doesNotMatch(click, /\basync\b|\bawait\b/);
    const printAt = click.indexOf("window.print()");
    assert.ok(printAt > 0);
    assert.doesNotMatch(click.slice(0, printAt), /\bawait\b|publishPrintArea|offerSlipFile|classList|window\.open|armSlipPrint|slipStandalone/);
    assert.match(click, /hint\.textContent="Print did not open on this phone\. Tap Save \/ share printable file\."/);
    assert.match(click, /printb\.textContent="Print again"/);
    assert.match(click, /Date\.now\(\)-before<250/);
    assert.match(click, /not allowed to open the print dialog — use Save \/ share printable file instead/);
    assert.doesNotMatch(click, /SLIP_PRINT_WAIT_MS|whenImgReady|setTimeout|offerSlipFile/);

    const save = sheet.slice(sheet.indexOf('saveb.addEventListener("click"'), sheet.indexOf("bar.appendChild(saveb)"));
    assert.doesNotMatch(save, /\bawait\b|\basync\b/);
    assert.match(save, /offerSlipFile\(\)/);

    const move = sliceFn(html, "function openMovementSlip(series, entry)", "function appendMovementSlipButtons");
    assert.match(move, /mountPrintArea\(host\)/);
    assert.match(move, /armSlipPrint\(\)/);
    assert.match(move, /endSlipPrint\(\)/);
    assert.match(move, /Print did not open on this phone/);
    assert.doesNotMatch(move, /addEventListener\("click",function\(\)\{ window\.print\(\); \}\)/);
    const moveClick = move.slice(move.indexOf('printb.addEventListener("click"'));
    assert.doesNotMatch(moveClick, /\bawait\b|\basync\b/);
    const movePrint = moveClick.indexOf("window.print()");
    assert.ok(movePrint > 0);
    assert.doesNotMatch(moveClick.slice(0, movePrint), /mountPrintArea|classList|armSlipPrint|\bawait\b/);
    assert.match(html, /return api\.mayPrint\(view\)/);
    assert.match(html, /var VARIANCE_PRINT_MAX=0\.50/);
    assert.doesNotMatch(auditSrc, /withdrawal slip/i);
  });

  it("runs the print tap, then clears the class when printing ends", () => {
    const { JSDOM } = require("jsdom");
    const dom = new JSDOM("<!doctype html><html><body></body></html>", {
      url: "https://motorpool.test/",
      runScripts: "outside-only"
    });
    const { window } = dom;
    const document = window.document;
    const elLine = html.slice(html.indexOf("function el(t,c,txt)"), html.indexOf("\n", html.indexOf("function el(t,c,txt)")));
    const helpers = html.slice(html.indexOf("function slipPrintFileName"), html.indexOf("function openMovementSlip"));
    const inline = html.slice(html.indexOf("function inlinePrintPhotoSrc"), html.indexOf("function printAttachmentKind"));
    const sheet = sliceFn(html, "function showWithdrawalSlipSheet(entry, subject, model)", "function askMarkDuplicate");
    const skipAt = sheet.indexOf("function skipUnloadedFigures");
    const skip = sheet.slice(skipAt, sheet.indexOf("function offerSlipFile"));
    window.eval(elLine + "\n" + inline + "\n" + skip + "\n" + helpers +
      "\nwindow.mountPrintArea=mountPrintArea;window.skipUnloadedFigures=skipUnloadedFigures;" +
      "window.armSlipPrint=armSlipPrint;window.endSlipPrint=endSlipPrint;window.slipStandalone=slipStandalone;");
    const prints = [];
    window.print = function () { prints.push("print"); };
    const media = { standalone: false, listeners: [] };
    window.matchMedia = function (query) {
      return {
        matches: query === "(display-mode: standalone)" ? media.standalone : false,
        media: query,
        addEventListener: function (type, fn) {
          if (query === "print" && type === "change") media.listeners.push(fn);
        },
        removeEventListener: function (type, fn) {
          const at = media.listeners.indexOf(fn);
          if (at >= 0) media.listeners.splice(at, 1);
        }
      };
    };

    const host = document.createElement("div");
    host.innerHTML = '<div class="vrfdoc"><p>Liters</p><div class="vph"><div class="vgrid">' +
      '<figure><div class="vwait">Loading picture…</div></figure>' +
      '<figure><img alt="Gauge" src="data:image/png;base64,iVBORw0KGgo="></figure>' +
      "</div></div></div>";
    window.mountPrintArea(host, window.skipUnloadedFigures);
    const area = document.getElementById("printArea");
    assert.ok(area);
    assert.equal(area.querySelectorAll("figure").length, 1);
    assert.match(area.querySelector("img").getAttribute("src"), /^data:image\/png;base64,/);
    assert.match(area.textContent, /Liters/);

    function listenerFn(marker) {
      const at = sheet.indexOf(marker);
      const fnAt = sheet.indexOf("function()", at);
      let i = sheet.indexOf("{", fnAt);
      let depth = 0;
      for (; i < sheet.length; i += 1) {
        if (sheet[i] === "{") depth += 1;
        else if (sheet[i] === "}") {
          depth -= 1;
          if (depth === 0) return sheet.slice(fnAt, i + 1);
        }
      }
      throw new Error(marker);
    }
    const toasts = [];
    const hint = { textContent: "" };
    const printb = { disabled: false, hidden: false, textContent: "Print" };
    const handler = new Function(
      "printb", "hint", "toast", "slipStandalone", "armSlipPrint", "window", "Date",
      "return (" + listenerFn('printb.addEventListener("click"') + ");"
    )(
      printb,
      hint,
      function (msg) { toasts.push(msg); },
      function () { return media.standalone; },
      window.armSlipPrint,
      window,
      Date
    );

    handler();
    assert.equal(prints.length, 1);
    assert.equal(area.querySelectorAll("figure").length, 1);
    assert.match(hint.textContent, /Print did not open on this phone\. Tap Save \/ share printable file\./);
    assert.equal(printb.textContent, "Print again");
    assert.equal(toasts.length, 1);
    assert.match(toasts[0], /Save \/ share printable file/);

    document.body.classList.add("printing");
    window.armSlipPrint();
    window.dispatchEvent(new window.Event("afterprint"));
    assert.equal(document.body.classList.contains("printing"), false);

    document.body.classList.add("printing");
    window.armSlipPrint();
    media.listeners.slice().forEach(function (fn) { fn({ matches: true }); });
    assert.equal(document.body.classList.contains("printing"), true);
    media.listeners.slice().forEach(function (fn) { fn({ matches: false }); });
    assert.equal(document.body.classList.contains("printing"), false);

    printb.hidden = true;
    printb.disabled = true;
    const held = prints.length;
    handler();
    assert.equal(prints.length, held);
  });
});
