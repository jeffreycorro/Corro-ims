"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const menu = require("../public/hr-menu.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8");
const page = (k, more) => Object.assign({ k, n: k.toUpperCase(), on: false, count: 0, alert: false, locked: false, icon: "#i-doc" }, more);

test("every page of the portal has a group, and no page is in two", () => {
  const html = read("index.html"), at = html.indexOf("const VIEWS = [");
  const own = [...html.slice(at, html.indexOf("];", at)).matchAll(/\{k:"(\w+)"/g)].map((m) => m[1]);
  assert.ok(own.length > 25);
  const listed = menu.GROUPS.flatMap((g) => g.k);
  assert.deepEqual(own.concat("approver", "otfile", "thirteenth", "faces", "desk", "hiring", "notices", "sitereports", "staffasks", "staffsite", "timeclock").filter((k) => !listed.includes(k)), []);
  assert.equal(new Set(listed).size, listed.length);
});

test("a page it does not know gets its own item, and a missing one leaves no trace", () => {
  const g = menu.group([page("dash"), page("brandnew")]);
  assert.deepEqual(g.map((x) => x.n), ["Dashboard", "BRANDNEW"]);
  assert.ok(!menu.menuHtml(g).includes("Staff Messages"));
  assert.equal(menu.group([page("desk")])[0].n, "Staff Messages");
});

test("red numbers are not added to plain ones", () => {
  const g = menu.group([page("employees", { count: 200 }), page("contracts", { count: 12, alert: true })])[0];
  assert.deepEqual([g.count, g.alert, g.about], [12, true, "EMPLOYEES: 200, CONTRACTS: 12"]);
  assert.equal(menu.group([page("leave", { count: 3 }), page("cashadv", { count: 4 })])[0].count, 7);
});

test("tabs show for the open group only, and not for a single page", () => {
  const g = menu.group([page("leave"), page("cashadv", { on: true, n: "<b>" }), page("dash")]);
  const t = menu.tabsHtml(g);
  assert.match(t, /data-hm="cashadv" aria-current="page"><span>&lt;b&gt;/);
  assert.ok(!t.includes('"dash"'));
  assert.equal(menu.tabsHtml(menu.group([page("approver", { on: true })])), "");
});

test("the portal loads it", () => assert.match(read("claude-shim.js"), /loadCompanion\("\/hr-menu\.js"/));
