"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const back = require("../public/hr-back.js");

test("only another view is a step back", () => {
  const p = back.placeOf({ view: "employees", emp: "a1", tab: "pay", tc: { rows: [] } });
  assert.deepEqual(p, { view: "employees", emp: "a1", tab: "pay" });
  assert.equal(back.step(p, { ...p }), "");
  assert.equal(back.step(p, { ...p, emp: "b2" }), "keep");
  assert.equal(back.step(p, { ...p, view: "leave" }), "push");
});

test("the portal loads it", () => assert.match(fs.readFileSync(path.join(__dirname, "../public/claude-shim.js"), "utf8"), /loadCompanion\("\/hr-back\.js"/));
