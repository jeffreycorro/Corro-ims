"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const fix = fs.readFileSync(path.join(__dirname, "../public/hr-forms-fix.js"), "utf8");
const sheetSrc = fs.readFileSync(path.join(__dirname, "../public/hr-payroll-sheet.js"), "utf8");

function extractFunction(src, name) {
  const needle = "function " + name + "(";
  let start = src.indexOf(needle);
  if (start < 0) throw new Error("missing " + name);
  let i = src.indexOf("{", start);
  let depth = 0;
  for (; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error("unclosed " + name);
}

function extractConst(src, name) {
  const m = new RegExp("const " + name + "\\s+=").exec(src);
  if (!m) throw new Error("missing const " + name);
  const start = m.index;
  const end = src.indexOf(";\n", start);
  return src.slice(start, end + 1);
}

function load(forms) {
  const ctx = {
    S: { forms: forms || {}, settings: {} },
    esc: (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    longDate: (d) => (d ? "LONG(" + d + ")" : ""),
  };
  const src = [
    extractConst(html, "LOGO").replace(/"data:[^"]+"/, '"data:logo"'),
    extractConst(html, "CO_ADDR"),
    extractConst(html, "CO_TEL"),
    extractConst(html, "CO_MAIL"),
    extractConst(html, "ISO_BADGE").replace(/"data:[^"]+"/, '"data:badge"'),
    extractConst(html, "ISO_CERT_NO"),
    extractConst(html, "PF_CONTROL_LINE"),
    html.slice(html.indexOf("const FORM_MASTER_SEED = ["), html.indexOf("];", html.indexOf("const FORM_MASTER_SEED = [")) + 2),
    extractFunction(html, "pfHead"),
    extractFunction(html, "formMerge"),
    extractFunction(html, "formMaster"),
    extractFunction(html, "formList"),
    extractFunction(html, "docFormKey"),
    extractFunction(html, "pfISO"),
    "this.FORM_MASTER_SEED = FORM_MASTER_SEED;",
  ].join("\n");
  vm.runInNewContext(src, ctx);
  return ctx;
}

describe("2026-12-07a ISO badge and form numbers on every printed form", () => {
  it("is build 2026-12-09j", () => {
    assert.match(html, /const BUILD = "2026-12-11g"/);
  });

  it("numbers every controlled form and dates every revision", () => {
    const ctx = load();
    const want = {
      leave: "R41", ca: "R40", clearance: "R50", evaluation: "R43", checklist: "R39", discipline: "R38",
      interview: "R36", handbook: "R30", ncr: "R16", payweek: "R72", payadmin: "R73", payslip: "R74",
      memo: "R75", minutes: "R76", coe: "R77", alr: "R78", rffi: "R79", daily: "R80", incident: "R81",
      nte: "R82", contract: "R83", quitclaim: "R84", exam: "R85", hirepack: "R86", training: "R06",
      gapreport: "R88", reminder: "R89", attrec: "R90", otplan: "R91", otreport: "R92", rfd: "R93",
    };
    const list = ctx.formList();
    Object.keys(want).forEach((k) => {
      const f = ctx.formMaster(k);
      assert.equal(f.no, want[k], k);
      assert.equal(f.eff, "2026-12-07", k);
    });
    assert.equal(list.filter((f) => !f.no).length, 0);
    const nos = list.map((f) => f.no);
    assert.equal(new Set(nos).size, nos.length, "no number is used twice");
    assert.equal(ctx.formMaster("checklist").rev, "2.0");
  });

  it("lets a saved override win only where it has a value", () => {
    const ctx = load({
      memo: { k: "memo", no: "", rev: "1.0", eff: "", owner: "HR", title: "Company Memorandum" },
      leave: { k: "leave", no: "R41", rev: "3.0", eff: "2027-01-02", owner: "HR", title: "Leave Request Form" },
    });
    assert.equal(ctx.formMaster("memo").no, "R75");
    assert.equal(ctx.formMaster("memo").eff, "2026-12-07");
    assert.equal(ctx.formMaster("leave").rev, "3.0");
    assert.equal(ctx.formMaster("leave").eff, "2027-01-02");
    const memo = ctx.formList().find((f) => f.k === "memo");
    assert.equal(memo.no, "R75");
    assert.equal(memo.eff, "2026-12-07");
  });

  it("puts the ISO 9001:2015 badge on the letterhead and the certificate under the footer", () => {
    const ctx = load();
    const head = ctx.pfHead();
    assert.match(head, /class="pf-iso-cert" src="data:badge"/);
    assert.ok(head.indexOf('class="addr"') < head.indexOf("pf-iso-cert"), "badge sits right of the address");
    const foot = ctx.pfISO("memo");
    assert.match(foot, /R75/);
    assert.match(foot, /LONG\(2026-12-07\)/);
    assert.match(foot, /Controlled form · Corro Const\. Development &amp; Trade Corporation · ISO 9001:2015 Cert\. PH1504/);
    assert.match(html, /\.pf-head img\.pf-iso-cert\{[^}]*height:58px/);
  });

  it("prints composed documents on their own form, not all on the contract", () => {
    const ctx = load();
    assert.equal(ctx.docFormKey({ module: "quitclaim" }, { id: "t_quitclaim_ccd", kind: "contract" }), "quitclaim");
    assert.equal(ctx.docFormKey({}, { id: "t_clr", kind: "contract", name: "Clearance and Quitclaim" }), "quitclaim");
    assert.equal(ctx.docFormKey({ seriesKey: "COE" }, { id: "t_coe", kind: "contract" }), "coe");
    assert.equal(ctx.docFormKey({ module: "nod" }, { id: "t_nod", kind: "nte" }), "discipline");
    assert.equal(ctx.docFormKey({}, { id: "t_nte_ccd", kind: "nte" }), "nte");
    assert.equal(ctx.docFormKey({}, { id: "t_memo", kind: "memo" }), "memo");
    assert.equal(ctx.docFormKey({}, { id: "t_prob_ccd", kind: "contract" }), "contract");
    assert.equal(ctx.docFormKey({ formKey: "handbook" }, { id: "t_prob_ccd", kind: "contract" }), "handbook");
  });

  it("adds the footer to the overtime forms and the request for disbursement", () => {
    assert.match(extractFunction(html, "otPrintBody"), /pfISO\(kind==="plan"\?"otplan":"otreport"\)/);
    const rfd = extractFunction(html, "printRfd");
    assert.match(rfd, /pfHead\(\) \+ hrDisburse\.printHtml\(rec, \{ signature:sig \}\) \+ pfISO\("rfd"\)/);
    assert.match(extractFunction(html, "paperDoc"), /pfISO\(docFormKey\(\{\}, tpl\)\)/);
  });

  it("keeps the old text mark off a letterhead that already has the badge", () => {
    assert.match(fix, /pf-iso-cert/);
    const ctx = { console };
    vm.runInNewContext(fix, ctx);
    const api = ctx.hrFormsFix;
    const withBadge = '<div class="pf-head"><img alt="x"><div class="addr">a</div><img class="pf-iso-cert" src="b"></div><table class="pf-iso"></table>';
    assert.equal(api.decoratePaperHtml(withBadge, {}, null), withBadge);
  });

  it("prints the Role Training Record (R06) from the enrollment on the employee record", () => {
    const ctx = load();
    ["pfTitle", "pfBand", "pfRows", "pfNote", "pfSign", "trainingRecordBody", "pfControlLine"].forEach((n) => {
      vm.runInContext(extractFunction(html, n), ctx);
    });
    vm.runInContext('function flipName(n){ return n; }', ctx);
    ctx.S.settings = { hrHead: "HR Head", hrTitle: "HR Officer" };
    const e = { id: "e1", name: "Juan Dela Cruz", empNo: "1001", position: "Purchaser", dept: "Purchasing", project: "Office" };
    const enr = { pgId: "pg", started: "2026-11-02", by: "Rica Santos",
      done: { 1: { on: "2026-11-03", score: "8/10", pass: true }, 2: { on: "2026-11-10", note: "on the Google Form" } } };
    const st = { pg: { title: "Purchaser / Procurement", materials: [{ n: "Orientation deck" }] }, finished: 2, total: 3, overdue: 1, complete: false,
      rows: [{ w: 1, n: "The role", due: "2026-11-02", done: true, on: "2026-11-03", score: "8/10" },
             { w: 2, n: "Stages", due: "2026-11-09", done: true, on: "2026-11-10" },
             { w: 3, n: "Canvassing", due: "2026-11-16", done: false, late: true }] };
    const out = ctx.trainingRecordBody(e, enr, st);
    assert.match(out, /pf-iso-cert/);
    assert.match(out, /ROLE TRAINING RECORD/);
    assert.match(out, /Juan Dela Cruz/);
    assert.match(out, /Rica Santos/);
    assert.match(out, /Orientation deck/);
    assert.match(out, /Passed/);
    assert.match(out, /on the Google Form/);
    assert.match(out, /Overdue/);
    assert.match(out, />Trainee</);
    assert.match(out, />Trainer \/ Supervisor</);
    assert.match(out, /R06/);
    assert.match(out, /ISO 9001:2015 Cert\. PH1504/);
    assert.match(html, /"data-trprint": el=>\{ const \[id,pg\]=el\.dataset\.trprint\.split\("\|"\); printTrainingRecord\(id,pg\); \}/);
    assert.equal((html.match(/data-trprint="'\+esc\(/g) || []).length, 3, "training sheet, people list and employee file");
    assert.match(ctx.pfControlLine(), /Controlled form/);
  });

  it("puts the letterhead and the certificate line on the overtime tracking printout", () => {
    const at = html.indexOf('const otPrintBtn=$("#ot-print",v)');
    const block = html.slice(at, html.indexOf('$("#otp-print")', at));
    assert.match(block, /pfHead\(\)\+pfTitle\("OVERTIME TRACKING"/);
    assert.match(block, /body\+=pfControlLine\(\);/);
  });

  it("carries the badge and the form number on the payroll report", () => {
    const ctx = { console, TextEncoder, Intl };
    vm.runInNewContext(sheetSrc, ctx);
    const P = ctx.hrPaySheet;
    const base = {
      kind: "weekly", from: "2026-11-26", to: "2026-12-02", release: "2026-12-05", status: "draft",
      lines: [{ empId: "e1", empNo: "1", name: "Sample, One", days: 6, gross: 3000, net: 2900 }],
    };
    const plain = P.printHTML(base);
    assert.match(plain, /Form No\. R72 · Rev\. 1\.0/);
    assert.match(plain, /ISO 9001:2015 Cert\. PH1504/);
    assert.doesNotMatch(plain, /pay-rpt-iso"/);
    const semi = P.printHTML(Object.assign({}, base, { kind: "semi", isoBadge: "data:badge",
      control: { no: "R73", rev: "1.0", eff: "December 7, 2026", line: "Controlled form" } }));
    assert.match(semi, /class="pay-rpt-iso"/);
    assert.equal((semi.match(/data:badge/g) || []).length, 1);
    assert.match(semi, /Form No\. R73 · Rev\. 1\.0 · Effective December 7, 2026/);
    assert.match(extractFunction(html, "payPrintOptions"), /isoBadge:typeof ISO_BADGE==="string" \? ISO_BADGE : ""/);
  });
});
