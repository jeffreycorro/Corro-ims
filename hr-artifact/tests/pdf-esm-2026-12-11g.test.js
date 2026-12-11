"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");

describe("ESM browser packages under a CommonJS bundle", function () {
  it("is build 2026-12-11h and keeps puppeteer and chromium external", function () {
    const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
    const toml = fs.readFileSync(path.join(root, "netlify.toml"), "utf8");
    const src = fs.readFileSync(path.join(root, "netlify/lib/print-pdf.js"), "utf8");
    assert.match(html, /const BUILD = "2026-12-11h"/);
    assert.match(toml, /node_bundler = "esbuild"/);
    assert.match(toml, /external_node_modules = \["@netlify\/blobs", "@sparticuz\/chromium", "puppeteer-core", "modern-tar"\]/);
    assert.match(toml, /!node_modules\/@sparticuz\/chromium\/bin\/\*\*/);
    assert.match(src, /return import\(specifier\)/);
    assert.match(src, /chromiumPackUrl\(\)/);
    assert.doesNotMatch(src, /require\("puppeteer-core"\)/);
    assert.doesNotMatch(src, /require\("@sparticuz\/chromium"\)/);
  });

  it("loads puppeteer-core and @sparticuz/chromium from CommonJS when require(esm) is off", function () {
    const script = [
      "const { loadEsm } = require('./netlify/lib/print-pdf.js');",
      "(async function () {",
      "  let requireFailed = false;",
      "  try { require('puppeteer-core'); } catch (e) {",
      "    requireFailed = /not supported|ERR_REQUIRE_ESM|ES Module/.test(String(e && (e.message || e)));",
      "  }",
      "  if (!requireFailed) throw new Error('require(puppeteer-core) should fail when require(esm) is off');",
      "  const pup = await loadEsm('puppeteer-core');",
      "  const chr = await loadEsm('@sparticuz/chromium');",
      "  const launch = pup && (pup.launch || (pup.default && pup.default.launch));",
      "  const exe = chr && (chr.executablePath || (chr.default && chr.default.executablePath));",
      "  if (typeof launch !== 'function') throw new Error('puppeteer.launch missing');",
      "  if (typeof exe !== 'function') throw new Error('chromium.executablePath missing');",
      "  process.stdout.write('ok');",
      "})().catch(function (err) { console.error(err); process.exit(1); });",
    ].join("\n");
    const run = spawnSync(process.execPath, ["--no-experimental-require-module", "-e", script], {
      cwd: root,
      encoding: "utf8",
      timeout: 60000,
    });
    assert.equal(run.status, 0, (run.stderr || "") + (run.stdout || ""));
    assert.match(run.stdout, /ok/);
  });
});
