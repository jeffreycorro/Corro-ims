"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const run = process.env.MOTORPOOL_WEBKIT === "1";
const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");

function sliceFn(source, startMark, endMark) {
  const start = source.indexOf(startMark);
  const end = source.indexOf(endMark, start + startMark.length);
  assert.ok(start > 0 && end > start, startMark);
  return source.slice(start, end);
}

function pageHtml() {
  const styleEnd = html.indexOf("</style>");
  const style = html.slice(html.indexOf("<style>"), styleEnd + 8);
  const sheet = sliceFn(html, "function showWithdrawalSlipSheet(entry, subject, model)", "function askMarkDuplicate");
  const click = sheet.slice(sheet.indexOf('printb.addEventListener("click"'), sheet.indexOf('saveb.addEventListener("click"'));
  return "<!doctype html><html><head><meta charset=\"utf-8\">" +
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" + style +
    "<style>#app{pointer-events:none}#printb{position:fixed;top:12px;right:12px;left:auto;z-index:99999;width:140px;height:48px}</style></head><body>" +
    "<div id=\"app\"><aside class=\"rail\">YARD NAV MARKER</aside><div class=\"content\">WHOLE APP LEDGER</div></div>" +
    "<div id=\"slipSheet\"><div class=\"noprint\" style=\"position:relative;z-index:8\">" +
    "<span class=\"hint\" id=\"hint\">Waiting for pictures (0/2). Print appears when they are ready.</span>" +
    "<button id=\"printb\" class=\"btn pri\" type=\"button\" hidden disabled>Print</button>" +
    "<button id=\"saveb\" class=\"btn\" type=\"button\">Save / share printable file</button>" +
    "</div><div class=\"vrfdoc\">Fuel reserve withdrawal slip WS-0010</div></div><script>" +
    "window.__log=[];" +
    "document.addEventListener('click',function(){window.__log.push('click-capture');queueMicrotask(function(){window.__log.push('micro');});},true);" +
    "window.print=function(){window.__log.push('print');window.__printed=(window.__printed||0)+1;};" +
    "window.open=function(){window.__openedAt=window.__phase;window.__opened=true;return {document:{open:function(){},write:function(){},close:function(){}},close:function(){}};};" +
    "window.__toasts=[];function toast(msg){window.__toasts.push(msg);}" +
    "function armSlipPrint(){window.__armed=true;}function slipStandalone(){return false;}" +
    "var printb=document.getElementById('printb');var hint=document.getElementById('hint');var saveb=document.getElementById('saveb');" +
    click +
    "</script></body></html>";
}

const phones = [
  { name: "iPhone Safari", userAgent: "" },
  { name: "iPhone Chrome", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1" }
];

describe("iPhone Safari and Chrome print tap", () => {
  for (const phone of phones) {
    it(phone.name + " calls print() inside the tap and shows a note when the dialog does not open", { skip: !run }, async () => {
      const pw = (() => { try { return require("playwright"); } catch (e) { return require("playwright-core"); } })();
      const { webkit, devices } = pw;
      const browser = await webkit.launch();
      try {
      const device = Object.assign({}, devices["iPhone 13"]);
      if (phone.userAgent) device.userAgent = phone.userAgent;
      const context = await browser.newContext(device);
      const page = await context.newPage();
      await page.setContent(pageHtml(), { waitUntil: "domcontentloaded" });

      assert.equal(await page.locator("#printb").isVisible(), false);
      const blocked = await page.evaluate(() => {
        document.getElementById("printb").click();
        return window.__printed || 0;
      });
      assert.equal(blocked, 0);

      await page.evaluate(() => {
        printb.hidden = false;
        printb.disabled = false;
        hint.textContent = "2 photos on the slip";
      });
      assert.equal(await page.locator("#printb").isVisible(), true);
      const syncLog = await page.evaluate(() => {
        window.__log = [];
        printb.click();
        return window.__log.slice();
      });
      assert.deepEqual(syncLog.slice(0, 2), ["click-capture", "print"]);
      assert.ok(syncLog.indexOf("micro") === -1 || syncLog.indexOf("print") < syncLog.indexOf("micro"));

      await page.evaluate(() => {
        window.__log = [];
        window.__printed = 0;
        window.__toasts = [];
        hint.textContent = "2 photos on the slip";
        printb.textContent = "Print";
      });
      await page.locator("#printb").tap();
      const after = await page.evaluate(() => ({
        printed: window.__printed,
        log: window.__log.slice(),
        hint: hint.textContent,
        label: printb.textContent,
        toasts: window.__toasts.slice(),
        opened: window.__opened || false
      }));
      assert.equal(after.printed, 1);
      assert.ok(after.log.indexOf("print") > after.log.indexOf("click-capture"), after.log.join(","));
      assert.match(after.hint, /Print did not open on this phone\. Tap Save \/ share printable file\./);
      assert.equal(after.label, "Print again");
      assert.equal(after.toasts.length, 1);
      assert.equal(after.opened, false);

      await page.emulateMedia({ media: "print" });
      const printed = await page.evaluate(() => ({
        app: getComputedStyle(document.getElementById("app")).display,
        slip: getComputedStyle(document.getElementById("slipSheet")).display,
        bar: getComputedStyle(document.querySelector(".noprint")).display,
        text: document.querySelector(".vrfdoc").textContent
      }));
      assert.equal(printed.app, "none");
      assert.equal(printed.slip, "block");
      assert.equal(printed.bar, "none");
      assert.match(printed.text, /Fuel reserve withdrawal slip WS-0010/);
      } finally {
        await browser.close();
      }
    });
  }
});
