"use strict";
/* A name of staff is picked from the 201 list, never typed (Jeffrey, 30 Dec 2026). Names here are made up. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8");
const html = read("index.html");

const cut = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));
const box = { esc: (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;"),
  activeEmps: () => [{ name: "Santos, Ana B.", empNo: "901" }, { name: "Ramos, Carla D.", empNo: "903" }, { name: "Ramos, Carla Mae T.", empNo: "905" }] };
vm.runInNewContext(cut("const flipName =", "\n") + "\n" + cut("function empByName(", "function npSet("), box);

test("a saved name shows the person's 201 name and number, and stays as saved", () => {
  assert.equal(box.nameLabel("Ana Santos"), "Ana B. Santos  (901)");
  assert.equal(box.nameLabel("HR Department"), "HR Department");
  const h = box.namePick("w-by", "Ana Santos");
  assert.match(h, /type="hidden" id="w-by" value="Ana Santos"/);
});
test("a name that is not certain is never matched to somebody", () => {
  assert.equal(box.empByName("Santos"), null);
  assert.equal(box.empByName("Carla Ramos").empNo, "903");
  assert.equal(box.empByName("Mae Ramos").empNo, "905");
  assert.equal(box.empByName("Pedro Nobody"), null);
});
test("no name box went back to typing", () => {
  for (const id of ["ncf-by", "ncf-actby", "tb-owner", "cf-by", "otp-head", "otp-dsign-name", "otp-hrsign-name", "otr-dsign-name", "otr-hrsign-name", "w-by", "da-by", "rm-by", "gw-by", "iv-by", "a-hrby", "c-req", "c-relby", "l-appby", "i-wit", "i-invby", "i-revby", "i-corrby", "t-owner", "r-owner"]) {
    assert.ok(!html.includes('<input id="' + id + '"'), id); assert.ok(html.includes('namePick("' + id + '"'), id);
  }
  for (const [f, id] of [["hr-ot-filing.js", "otf-head"], ["hr-ot-filing.js", "otf-dname"], ["hr-ot-filing.js", "otf-hname"], ["hr-contract-sign.js", "cs-wit"], ["hr-hire.js", "hh-who"], ["hr-recruit.js", "hr-recruit-staff-by"]]) assert.ok(read(f).includes('namePick("' + id + '"'), id);
  assert.match(html, /id="f-employeeId"[^\n]*disabled/);
});
