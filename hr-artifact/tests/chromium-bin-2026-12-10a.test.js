"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const {
  CHROMIUM_BIN_FILES,
  CHROMIUM_VERSION,
  browserDidNotStart,
  serverChromiumBin,
  sparticuzLaunch,
  loadEsm,
} = require("../netlify/lib/print-pdf");
const { errorBody } = require("../netlify/lib/coded-error");

const root = path.join(__dirname, "..");

function treeBytes(dir, skip) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    fs.readdirSync(current).forEach(function (name) {
      const full = path.join(current, name);
      if (skip && skip(full, name)) return;
      const st = fs.statSync(full);
      if (st.isDirectory()) stack.push(full);
      else total += st.size;
    });
  }
  return total;
}

describe("serverless Chromium bundle", function () {
  it("is build 2026-12-11e and keeps chromium.br out of the function zip", function () {
    const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    const toml = fs.readFileSync(path.join(root, "netlify.toml"), "utf8");
    const fn = fs.readFileSync(path.join(root, "netlify/functions/hr-approve.js"), "utf8");
    const src = fs.readFileSync(path.join(root, "netlify/lib/print-pdf.js"), "utf8");
    assert.match(html, /const BUILD = "2026-12-11h"/);
    assert.equal(pkg.dependencies["@sparticuz/chromium"], CHROMIUM_VERSION);
    assert.equal(CHROMIUM_VERSION, "158.0.0");
    const bin = serverChromiumBin();
    assert.ok(bin, "node_modules/@sparticuz/chromium/bin is missing");
    CHROMIUM_BIN_FILES.forEach(function (name) {
      assert.ok(fs.existsSync(path.join(bin, name)), name);
    });
    const packed = fs.statSync(path.join(bin, "chromium.br")).size;
    assert.ok(packed > 40 * 1024 * 1024, "chromium.br is the browser binary, not a stub");
    assert.match(toml, /!node_modules\/@sparticuz\/chromium\/bin\/\*\*/);
    assert.match(fn, /!node_modules\/@sparticuz\/chromium\/bin\/\*\*/);
    assert.doesNotMatch(toml, /bin\/chromium\.br/);
    assert.doesNotMatch(fn, /bin\/chromium\.br/);
    const excludeBin = toml.includes("!node_modules/@sparticuz/chromium/bin/**")
      && fn.includes("!node_modules/@sparticuz/chromium/bin/**");
    const shipped = treeBytes(path.join(root, "node_modules/@sparticuz/chromium"), function (full, name) {
      return excludeBin && name === "bin" && full.endsWith(path.join("@sparticuz", "chromium", "bin"));
    }) + treeBytes(path.join(root, "node_modules/puppeteer-core")) + treeBytes(path.join(root, "node_modules/modern-tar"));
    assert.ok(shipped < 40 * 1024 * 1024, "hr-approve is over 40 MB, so chromium.br is still in the function zip");
    assert.match(src, /headless: "shell"/);
    assert.match(src, /executablePath\(source\)/);
    assert.match(src, /AWS_LAMBDA_JS_RUNTIME/);
    assert.match(src, /err\.diagnostic = chromiumDiagnostic\(\)/);
    assert.match(src, /chromium-v" \+ CHROMIUM_VERSION \+ "-pack\."/);
    assert.match(toml, /modern-tar/);
    assert.doesNotMatch(toml, /memory\s*=/);
  });

  it("puts the launch failure on the 500, including whether the binary is in the function", function () {
    const body = errorBody(browserDidNotStart());
    assert.equal(body.error, "The disbursement PDF could not be drawn. The browser did not start.");
    assert.equal(body.diagnostic.chromiumVersion, "158.0.0");
    assert.equal(body.diagnostic.binDir, true);
    assert.equal(body.diagnostic.chromiumBr, true);
    assert.ok(body.diagnostic.chromiumBrBytes > 40 * 1024 * 1024);
    assert.equal(typeof body.diagnostic.name, "string");
    assert.equal(typeof body.diagnostic.message, "string");
    assert.equal(typeof body.diagnostic.executablePath, "string");
    assert.match(body.diagnostic.node, /^v\d+/);
    assert.equal(typeof body.diagnostic.runtime, "string");
    assert.equal(body.diagnostic.extracted, fs.existsSync(path.join(require("os").tmpdir(), "chromium")));
  });

  it("starts the packaged headless shell and writes a PDF", async function () {
    const opts = await sparticuzLaunch();
    assert.ok(opts && opts.executablePath, "Chromium did not extract");
    assert.equal(opts.headless, "shell");
    assert.ok(fs.existsSync(opts.executablePath));
    const puppeteer = await loadEsm("puppeteer-core");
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
