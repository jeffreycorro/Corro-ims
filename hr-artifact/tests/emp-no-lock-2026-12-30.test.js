"use strict";
/* 30 Dec 2026: ID numbers are given and kept by the database (migration 20261230000002). The screen only shows them. */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const cut = (name) => { const i = html.indexOf(name); return html.slice(i, html.indexOf("\n}\n", i) + 2); };

test("no screen types or works out an ID number", () => {
  assert.ok(!/nextEmpNo|empNoTaken|id="hr-no"/.test(html));
  assert.ok(!html.includes('fld("Employee no.","empNo"'));
  assert.match(html, /id="f-empNo"[^\n]*disabled/);
  assert.ok(!/data-ef="empNo"/.test(html));
});

test("the number the saved record came back with is the one shown", () => {
  const S = { employees: { a: { empNo: "" } }, ui: {} }, said = [];
  const take = new Function("S", "$", "toast", "flipName", cut("function takeEmpNo(") + "; return takeEmpNo;")(S, () => null, (t) => said.push(t), (n) => n);
  const obj = { empNo: "" };
  take("a", obj, { data: () => ({ empNo: "1396", name: "New, Man" }) });
  assert.equal(obj.empNo, "1396");
  assert.equal(S.employees.a.empNo, "1396");
  assert.equal(said.length, 1);
  take("a", { empNo: "7" }, { data: { empNo: "1396" } });
  assert.equal(S.employees.a.empNo, "1396");
  take("a", obj, null);
  assert.equal(obj.empNo, "1396");
});

test("the hire takes the number from the save, for the folder and the applicant", () => {
  const hire = cut("async function hireApplicant(");
  assert.ok(hire.indexOf('await put("employees",e.id,e)') < hire.indexOf("const no=e.empNo"));
  assert.ok(hire.indexOf("const no=e.empNo") < hire.indexOf("createEmpFolder(e)"));
});

test('every script on the page parses: one syntax error leaves the whole app on "Loading…"', () => {
  const vm = require('node:vm');
  const page = require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/index.html'), 'utf8');
  const found = [...page.matchAll(/<script(?![^>]*src=)([^>]*)>([\s\S]*?)<\/script>/g)].filter(m => !/json|module/.test(m[1]));
  assert.ok(found.length > 0);
  for (const m of found) assert.doesNotThrow(() => new vm.Script(m[2]));
});
