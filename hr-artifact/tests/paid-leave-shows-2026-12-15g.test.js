"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");

function pick(name) {
  const at = html.indexOf("function " + name + "(");
  assert.ok(at >= 0, name + " is on the page");
  const end = html.indexOf("\n}", at);
  return html.slice(at, end + 2);
}

function page() {
  const ctx = vm.createContext({ STATUS_PENDING: "Has not yet arrived" });
  vm.runInContext(pick("normStatus") + "\n" + pick("canonDayStatus"), ctx);
  return ctx;
}

describe("2026-12-15g the page keeps Leave with Pay", function () {
  it("reads a saved Leave with Pay back as Leave with Pay", function () {
    const ctx = page();
    assert.equal(ctx.canonDayStatus({ s: "Leave with Pay", r: "Approved Leave (LRF2026 - 0207)" }), "Leave with Pay");
    assert.equal(ctx.normStatus("leave  with pay"), "Leave with Pay");
    assert.equal(ctx.normStatus("Paid leave"), "Leave with Pay");
  });

  it("keeps unpaid leave unpaid", function () {
    const ctx = page();
    ["Leave", "Leave Without Pay", "Unpaid leave", "LWOP leave", "On leave"].forEach(function (s) {
      assert.equal(ctx.normStatus(s), "Leave", s);
    });
  });

  it("leaves every other status as it was", function () {
    const ctx = page();
    ["Present", "Present/Late", "Undertime", "Absent", "Regular Holiday", "Special Holiday", "Half Day", "Rest Day", "Has not yet arrived"].forEach(function (s) {
      assert.equal(ctx.canonDayStatus({ s: s }), s);
    });
  });
});
