"use strict";

/* 2026-12-11f: puppeteer-core 25 and @sparticuz/chromium 158 ship only as ES
   modules. The Netlify function Node refuses require() of them
   (ERR_REQUIRE_ESM, seen in the hr-approve log on 11 Dec 2026), so Chromium
   never started and payroll approvals failed. The PDF module now imports them
   when require() is refused. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const LIB = path.join(ROOT, "netlify", "lib", "print-pdf.js");
const pdf = require(LIB);

function esmError() {
  const e = new Error("require() of ES Module not supported.");
  e.code = "ERR_REQUIRE_ESM";
  return e;
}

describe("2026-12-11f PDF modules load on the Netlify Node", () => {
  it("is build 2026-12-11f", () => {
    const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
    assert.match(html, /const BUILD = "2026-12-11f"/);
  });

  it("uses require() when Node allows it", async () => {
    const mod = { launch() {} };
    const req = (name) => { assert.equal(name, "puppeteer-core"); return mod; };
    req.resolve = () => { throw new Error("not needed"); };
    const got = await pdf.loadModule("puppeteer-core", { require: req, importEsm: () => { throw new Error("not needed"); } });
    assert.equal(got, mod);
  });

  it("imports the resolved file when require() is refused as an ES module", async () => {
    const seen = [];
    const ns = { default: { executablePath() {} }, other: 1 };
    const req = () => { throw esmError(); };
    req.resolve = (name) => "/var/task/hr-artifact/node_modules/" + name + "/build/index.js";
    const got = await pdf.loadModule("@sparticuz/chromium", { require: req, importEsm: async (url) => { seen.push(url); return ns; } });
    assert.equal(got, ns, "the module namespace, like require() of an ES module");
    assert.deepEqual(seen, ["file:///var/task/hr-artifact/node_modules/@sparticuz/chromium/build/index.js"]);
  });

  it("an async ES module (top-level await) is imported too", async () => {
    const req = () => { const e = new Error("async"); e.code = "ERR_REQUIRE_ASYNC_MODULE"; throw e; };
    req.resolve = () => "/x/index.js";
    const got = await pdf.loadModule("puppeteer-core", { require: req, importEsm: async () => ({ launch() {} }) });
    assert.equal(typeof got.launch, "function");
  });

  it("any other load error is not hidden", async () => {
    const req = () => { const e = new Error("Cannot find module"); e.code = "MODULE_NOT_FOUND"; throw e; };
    req.resolve = () => "/x";
    await assert.rejects(pdf.loadModule("puppeteer-core", { require: req, importEsm: async () => ({}) }), /Cannot find module/);
  });

  it("the source keeps literal requires for the bundler and loads both modules only through loadModule", () => {
    const src = fs.readFileSync(LIB, "utf8");
    assert.match(src, /load: function \(\) \{ return require\("puppeteer-core"\); \}/);
    assert.match(src, /load: function \(\) \{ return require\("@sparticuz\/chromium"\); \}/);
    assert.match(src, /resolve: function \(\) \{ return require\.resolve\("puppeteer-core"\); \}/);
    assert.match(src, /const importEsm = new Function\("url", "return import\(url\);"\);/);
    assert.equal((src.match(/require\("puppeteer-core"\)/g) || []).length, 1);
    assert.equal((src.match(/require\("@sparticuz\/chromium"\)/g) || []).length, 1);
    assert.match(src, /chromiumModule\(await loadModule\("@sparticuz\/chromium"\)\)/);
    assert.match(src, /overrides\.puppeteer \|\| await loadModule\("puppeteer-core"\)/);
    assert.match(src, /puppeteer = await loadModule\("puppeteer-core"\);/);
  });

  it("with require() of ES modules turned off, both real modules still load", () => {
    const script = [
      "const pdf = require(" + JSON.stringify(LIB) + ");",
      "let plain = 'ok'; try { require('puppeteer-core'); } catch (e) { plain = e.code; }",
      "(async () => {",
      "  const p = await pdf.loadModule('puppeteer-core');",
      "  const c = await pdf.loadModule('@sparticuz/chromium');",
      "  const ch = typeof c.executablePath === 'function' ? c : c.default;",
      "  const args = await p.defaultArgs({ args: ch.args, headless: 'shell' });",
      "  console.log(JSON.stringify({ plain, launch: typeof p.launch, exe: typeof ch.executablePath, args: args.length > 5 }));",
      "  process.exit(0);",
      "})().catch((e) => { console.log('FAILED ' + e.code + ' ' + e.message); process.exit(1); });",
    ].join("\n");
    const out = spawnSync(process.execPath, ["--no-experimental-require-module", "-e", script], { cwd: ROOT, encoding: "utf8", timeout: 45000 });
    assert.equal(out.status, 0, out.stdout + out.stderr);
    const got = JSON.parse(out.stdout.trim().split("\n").pop());
    assert.deepEqual(got, { plain: "ERR_REQUIRE_ESM", launch: "function", exe: "function", args: true });
  });
});
