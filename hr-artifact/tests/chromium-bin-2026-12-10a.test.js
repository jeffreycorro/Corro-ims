"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const {
  CHROMIUM_BIN_FILES,
  CHROMIUM_VERSION,
  serverChromiumBin,
  sparticuzLaunch,
} = require("../netlify/lib/print-pdf");

const root = path.join(__dirname, "..");

describe("serverless Chromium bundle", function () {
  it("is build 2026-12-10a and ships the brotli binary the function inflates", function () {
    const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    const toml = fs.readFileSync(path.join(root, "netlify.toml"), "utf8");
    const fn = fs.readFileSync(path.join(root, "netlify/functions/hr-approve.js"), "utf8");
    const src = fs.readFileSync(path.join(root, "netlify/lib/print-pdf.js"), "utf8");
    assert.match(html, /const BUILD = "2026-12-10a"/);
    assert.equal(pkg.dependencies["@sparticuz/chromium"], CHROMIUM_VERSION);
    assert.equal(CHROMIUM_VERSION, "158.0.0");
    const bin = serverChromiumBin();
    assert.ok(bin, "node_modules/@sparticuz/chromium/bin is missing");
    CHROMIUM_BIN_FILES.forEach(function (name) {
      const file = path.join(bin, name);
      assert.ok(fs.existsSync(file), name);
      assert.match(toml, new RegExp(name.replace(".", "\\.")));
      assert.match(fn, new RegExp(name.replace(".", "\\.")));
    });
    const packed = fs.statSync(path.join(bin, "chromium.br")).size;
    assert.ok(packed > 40 * 1024 * 1024, "chromium.br is the browser binary, not a stub");
    assert.match(src, /headless: "shell"/);
    assert.match(src, /executablePath\(source\)/);
    assert.match(src, /AWS_LAMBDA_JS_RUNTIME/);
    assert.doesNotMatch(src, /headless: loaded\.headless/);
    assert.match(src, /chromium-v" \+ CHROMIUM_VERSION \+ "-pack\."/);
    assert.match(toml, /modern-tar/);
  });

  it("starts the packaged headless shell and writes a PDF", async function () {
    const opts = await sparticuzLaunch();
    assert.ok(opts && opts.executablePath, "Chromium did not extract");
    assert.equal(opts.headless, "shell");
    assert.ok(fs.existsSync(opts.executablePath));
    const puppeteer = require("puppeteer-core");
    const browser = await puppeteer.launch({
      args: opts.args,
      defaultViewport: opts.defaultViewport,
      executablePath: opts.executablePath,
      headless: opts.headless,
    });
    try {
      const page = await browser.newPage();
      await page.setContent(
        '<div style="background:#ECFDF5;color:#0F6C5A;border:3px solid #0F6C5A">APPROVED</div>',
        { waitUntil: "load" }
      );
      const pdf = Buffer.from(await page.pdf({ printBackground: true, width: "210mm", height: "297mm" }));
      assert.equal(pdf.slice(0, 4).toString(), "%PDF");
      assert.ok(pdf.length > 1000);
    } finally {
      await browser.close();
    }
  });
});
