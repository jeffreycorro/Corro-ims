"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const brand = require("../public/print-brand.js");
const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");

describe("2026-12-07 a letterhead, ISO badge and form numbers on motorpool forms", () => {
  it("is build 2026-12-07 a and loads print-brand.js before the slips", () => {
    assert.match(html, /var BUILD = "2026-12-07 a"/);
    const at = html.indexOf('<script src="/print-brand.js"></script>');
    assert.ok(at > 0);
    assert.ok(at < html.indexOf('<script src="/withdrawal-slip.js"></script>'));
    assert.ok(at < html.indexOf('<script src="/movement-slip.js"></script>'));
  });

  it("numbers each form, Rev. 1.0, effective 07 Dec 2026", () => {
    assert.deepEqual(
      ["vrf", "ws", "IWS", "RS", "FRS"].map((k) => brand.form(k).no),
      ["R58", "R59", "R94", "R95", "R96"]
    );
    ["vrf", "ws", "IWS", "RS", "FRS"].forEach((k) => {
      assert.equal(brand.form(k).rev, "1.0");
      assert.equal(brand.form(k).eff, "07 Dec 2026");
    });
  });

  it("prints the logo, the address line, the badge and the control line", () => {
    assert.match(brand.LOGO, /^data:image\/jpeg;base64,\/9j\//);
    assert.match(brand.ISO_BADGE, /^data:image\/jpeg;base64,\/9j\//);
    assert.equal(brand.ADDRESS_LINE,
      "15 First Street, La Guardia, Lahug, Cebu City, Cebu 6000 · (032) 324 1790 · 0917 323 4915 · admin@corcondev.com");
    assert.match(brand.brandHtml(), /class="vlogo"[^>]+alt="CORRO CONST\. DEVELOPMENT AND TRADE CORPORATION"/);
    assert.match(brand.badgeHtml(), /class="viso"[^>]+alt="ISO 9001:2015 certified — QAS International, Certificate PH1504"/);
    const ctl = brand.controlHtml("vrf");
    assert.match(ctl, /Form No\.<\/span><span class="v">R58/);
    assert.match(ctl, /Controlled form · Corro Const\. Development &amp; Trade Corporation · ISO 9001:2015 Cert\. PH1504/);
  });

  it("puts the letterhead and the R58 footer on the VRF, in the page and in the saved file", () => {
    const start = html.indexOf("function buildVrfDoc(");
    const body = html.slice(start, html.indexOf("\nfunction ", start + 10));
    assert.match(body, /brand\.brandHtml\(\)/);
    assert.match(body, /brand\.badgeHtml\(\)/);
    assert.match(body, /brand\.controlHtml\("vrf"\)/);
    assert.ok(body.indexOf('controlHtml("vrf")') < body.indexOf("function appendAttachmentPages"));
    assert.match(html, /\.vrfdoc img\.vlogo\{/);
    assert.match(html, /PrintBrand\.CSS\?"\\n"\+PrintBrand\.CSS:""\);/);
  });
});
