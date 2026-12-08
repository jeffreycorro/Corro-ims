"use strict";

/* 2026-12-08b — contracts fill themselves from the 201 file (Jeffrey, 8 Dec 2026:
   "improve the making of the contracts" → "Auto-fill from 201"). A renewal takes
   the last contract's number, starts the day after it ends and runs as long as it
   did; the rate is the one on the register as of that start, with its words from
   the same figure; the project's location comes from the project list. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");

function extractFunction(src, name) {
  const needle = "function " + name + "(";
  const start = src.indexOf(needle);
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
/* a const statement, up to the semicolon that ends it (not one inside braces) */
function extractLine(src, startsWith) {
  const i = src.indexOf(startsWith);
  if (i < 0) throw new Error("missing " + startsWith);
  let depth = 0;
  for (let j = i; j < src.length; j += 1) {
    const ch = src[j];
    if (ch === "{" || ch === "[" || ch === "(") depth += 1;
    else if (ch === "}" || ch === "]" || ch === ")") depth -= 1;
    else if (ch === ";" && depth === 0) return src.slice(i, j + 1);
  }
  throw new Error("unterminated " + startsWith);
}

const FNS = ["addDays", "addMonths", "daysBetween", "longDate", "under1000", "numWords", "pesoWords",
  "rateHistory", "rateAsOf", "currentRate", "statusIsProjectBased", "projectList", "projectByName",
  "contractNoFor", "lastContract", "termMonths", "isRenewalTpl", "contractAuto", "defaultContractTpl",
  "ordinal", "roleForEmp", "jdOf", "mergeCtx", "mergeDoc"];

function load(state) {
  const ctx = { S: state, TODAY: "2026-12-08", console };
  vm.createContext(ctx);
  const consts = [
    extractLine(html, "const isoDate = "),
    extractLine(html, "const flipName = "),
    extractLine(html, "const peso = "),
    extractLine(html, "const MONTHS="),
    extractLine(html, "const probationEnd = "),
    extractLine(html, "const ONES"),
    extractLine(html, "const TENS"),
    extractLine(html, "const AUTO_TOKENS = "),
    extractLine(html, "const AUTO_WORDS = "),
  ];
  vm.runInContext(consts.join("\n") + "\n" + FNS.map((n) => extractFunction(html, n)).join("\n")
    + "\nthis.api={" + FNS.join(",") + ",AUTO_TOKENS,AUTO_WORDS};", ctx);
  return ctx.api;
}

const RENEW_BODY = "Contract No. {{DOC_NO}} renews Contract No. {{PRIOR_CONTRACT_NO}}. "
  + "{{FULL_NAME}}, Employee No. {{EMP_NO}}, of {{HOME_ADDRESS}}, as {{POSITION}} for {{PROJECT}} at {{PROJECT_LOCATION}}, "
  + "from {{CONTRACT_START}} until {{CONTRACT_END}}, at a daily basic wage of {{RATE_WORDS}} ({{DAILY_RATE}}) per day, "
  + "with an additional allowance of {{ALLOWANCE_WORDS}} ({{ALLOWANCE}}).";

function baseState(emp, extra) {
  return Object.assign({
    settings: {},
    templates: {
      t_projrenew_ccd: { id: "t_projrenew_ccd", kind: "contract", name: "Project-Based Contract — Renewal (company form)", body: RENEW_BODY },
      t_proj_ccd: { id: "t_proj_ccd", kind: "contract", name: "Project-Based Contract — Definite Period (company form)", body: "{{CONTRACT_START}}" },
    },
    projects: { pj1: { id: "pj1", name: "Tawason Yard 2", status: "Active", location: "Tawason, Mandaue City, Cebu" } },
    employees: emp ? { [emp.id]: emp } : {},
    docreg: {},
    roles: {},
  }, extra || {});
}

/* the shape of a real project-based record on 8 Dec 2026 */
function projectWorker(over) {
  return Object.assign({
    id: "e1348", name: "Dela Cruz, Juan", empNo: "1348", status: "Project-based", position: "Mason",
    project: "Tawason Yard 2", projectLocation: "", address: "Talamban, Cebu City",
    contractNo: "2026 - 97", contractStart: "2026-10-04", contractEnd: "2027-01-04",
    contracts: [
      { no: "2026 - 97", start: "2026-10-04", end: "2027-01-04" },
      { no: "2026 - 35", start: "2026-07-03", end: "2026-10-03" },
    ],
    dailyRate: 468, rateType: "Daily", allowance: 0,
    rates: [{ on: "2026-09-29", from: "2026-08-01", rate: 468, rateType: "Daily", allowance: 0, source: "August 2026 payroll" }],
  }, over || {});
}

describe("2026-12-08b a renewal from the last contract on file", () => {
  it("is build 2026-12-08c", () => {
    assert.match(html, /const BUILD = "2026-12-08c"/);
  });

  it("starts the day after 2026 - 97 ends, runs the same three months, and names it as the prior contract", () => {
    const e = projectWorker();
    const api = load(baseState(e));
    const a = api.contractAuto(e, baseState(e).templates.t_projrenew_ccd, RENEW_BODY);
    assert.equal(a.renewal, true);
    const raw = Object.fromEntries(a.rows.map((r) => [r.t, r.raw]));
    assert.equal(raw.PRIOR_CONTRACT_NO, "2026 - 97");
    assert.equal(raw.CONTRACT_START, "2027-01-05");
    assert.equal(raw.CONTRACT_END, "2027-04-05");
    assert.match(a.rows.find((r) => r.t === "CONTRACT_END").src, /same 3-month term as contract 2026 - 97/);
  });

  it("keeps HR's own way of writing the end (July 3 – October 2 stays one day short)", () => {
    const e = projectWorker({ contracts: [{ no: "2026 - 40", start: "2026-07-03", end: "2026-10-02" }] });
    const api = load(baseState(e));
    const a = api.contractAuto(e, null, RENEW_BODY);
    const raw = Object.fromEntries(a.rows.map((r) => [r.t, r.raw]));
    assert.equal(raw.CONTRACT_START, "2026-10-03");
    assert.equal(raw.CONTRACT_END, "2027-01-02");
  });

  it("fills the rate, its words from the same figure, and the location from the project list", () => {
    const e = projectWorker();
    const api = load(baseState(e));
    const a = api.contractAuto(e, null, RENEW_BODY);
    assert.equal(a.ctx.DAILY_RATE, "₱468.00");
    assert.equal(a.ctx.RATE_WORDS, "Four Hundred Sixty-Eight Pesos");
    assert.equal(a.ctx.PROJECT_LOCATION, "Tawason, Mandaue City, Cebu");
    assert.match(a.rows.find((r) => r.t === "PROJECT_LOCATION").src, /project list/);
    const text = api.mergeDoc(RENEW_BODY, api.mergeCtx(e, Object.assign({}, a.ctx, { DOC_NO: "2026 - 120" })));
    assert.match(text, /renews Contract No\. 2026 - 97/);
    assert.match(text, /from January 5, 2027 until April 5, 2027/);
    assert.match(text, /Four Hundred Sixty-Eight Pesos \(₱468\.00\) per day/);
  });

  it("says N/A for the allowance when none is on the register (2026-12-08c)", () => {
    const e = projectWorker();
    const api = load(baseState(e));
    const a = api.contractAuto(e, null, RENEW_BODY);
    assert.equal(a.ctx.ALLOWANCE, "N/A");
    assert.equal(a.rows.find((r) => r.t === "ALLOWANCE").src, "rate register (none on file)");
    const text = api.mergeDoc(RENEW_BODY, api.mergeCtx(e, Object.assign({}, a.ctx, { DOC_NO: "2026 - 120" })));
    assert.match(text, /with an additional allowance of N\/A\.$/);
    assert.doesNotMatch(text, /N\/A \(N\/A\)|\{\{ALLOWANCE/);
  });

  it("keeps a real allowance in words and figures", () => {
    const api = load(baseState(projectWorker()));
    const text = api.mergeDoc(RENEW_BODY, { ALLOWANCE: "₱20.00", ALLOWANCE_WORDS: "Twenty Pesos" });
    assert.match(text, /allowance of Twenty Pesos \(₱20\.00\)/);
  });

  it("says when there is no earlier contract to renew", () => {
    const e = projectWorker({ contracts: [], contractNo: "", contractEnd: "", contractStart: "" });
    const api = load(baseState(e));
    const a = api.contractAuto(e, null, RENEW_BODY);
    assert.equal(a.rows.some((r) => r.t === "CONTRACT_START" || r.t === "PRIOR_CONTRACT_NO"), false);
    assert.ok(a.notes.some((n) => /No earlier contract/.test(n)));
  });

  it("asks for the project's location once, on the project, when the list has none", () => {
    const e = projectWorker();
    const st = baseState(e);
    st.projects.pj1.location = "";
    const api = load(st);
    const a = api.contractAuto(e, null, RENEW_BODY);
    assert.equal(a.ctx.PROJECT_LOCATION, undefined);
    assert.ok(a.notes.some((n) => /no location for Tawason Yard 2/.test(n)));
  });

  it("opens Generate on the renewal form for someone on a project with a contract on file", () => {
    const e = projectWorker();
    const api = load(baseState(e));
    assert.equal(api.defaultContractTpl(e), "t_projrenew_ccd");
    assert.equal(api.defaultContractTpl(projectWorker({ contracts: [], contractNo: "", contractEnd: "" })), "t_proj_ccd");
    assert.equal(api.defaultContractTpl(projectWorker({ status: "Regular" })), "");
  });
});

describe("2026-12-08b the rate a contract quotes", () => {
  it("takes the later of two lines that start the same day (daily switched to monthly)", () => {
    const e = {
      id: "e9", name: "Villarosa, Lino", status: "Regular", dailyRate: 25000, rateType: "Monthly",
      rates: [
        { on: "2026-10-26", from: "2026-09-28", rate: 961.54, rateType: "Daily", allowance: 0 },
        { on: "2026-10-26", from: "2026-09-28", rate: 25000, rateType: "Monthly", allowance: 0 },
      ],
    };
    const api = load(baseState(e));
    const r = api.currentRate(e);
    assert.equal(r.rate, 25000);
    assert.equal(r.rateType, "Monthly");
  });

  it("puts the same figure in words and in numbers, and the monthly salary from the register", () => {
    const e = {
      id: "e7", name: "Pedrano, Jaica", status: "Probationary", dailyRate: 16000, rateType: "Monthly",
      contractStart: "2026-12-01",
      rates: [
        { from: "2026-08-01", rate: 16000, rateType: "Monthly", allowance: 0 },
        { from: "2026-11-13", rate: 18000, rateType: "Monthly", allowance: 0 },
      ],
    };
    const api = load(baseState(e));
    const c = api.mergeCtx(e, {});
    assert.equal(c.DAILY_RATE, "₱18,000.00");
    assert.equal(c.RATE_WORDS, "Eighteen Thousand Pesos");
    assert.equal(c.MONTHLY_SALARY, "₱18,000.00");
    assert.equal(c.MONTHLY_SALARY_WORDS, "Eighteen Thousand Pesos");
  });

  it("quotes a renewal at the rate in force on its own start date", () => {
    const e = projectWorker({
      rates: [
        { from: "2026-08-01", rate: 468, rateType: "Daily", allowance: 0 },
        { from: "2027-01-05", rate: 500, rateType: "Daily", allowance: 20 },
      ],
    });
    const api = load(baseState(e));
    const a = api.contractAuto(e, null, RENEW_BODY);
    assert.equal(a.ctx.DAILY_RATE, "₱500.00");
    assert.equal(a.ctx.RATE_WORDS, "Five Hundred Pesos");
    assert.equal(a.ctx.ALLOWANCE, "₱20.00");
    assert.equal(a.ctx.ALLOWANCE_WORDS, "Twenty Pesos");
  });

  it("warns when a monthly-paid person is put on a daily-wage form", () => {
    const e = projectWorker({ rates: [{ from: "2026-08-01", rate: 18000, rateType: "Monthly", allowance: 0 }] });
    const api = load(baseState(e));
    const a = api.contractAuto(e, null, RENEW_BODY);
    assert.ok(a.notes.some((n) => /a month, but this form states a daily wage/.test(n)));
  });
});

describe("2026-12-08b the composer", () => {
  it("shows what came from the 201 file and lets HR change it for one document", () => {
    assert.match(html, /Filled from '\+esc\(flipName\(c\.emp\.name\)\)\+'\\'s 201 file/);
    assert.match(html, /data-auto="'\+esc\(r\.raw\)\+'"/);
    assert.match(html, /function readTokens\(ctx, raw\)/);
  });

  it("issues the auto-filled wording, not only what was typed", () => {
    assert.match(html, /function composeText\(\)\{[\s\S]{0,200}composeCtx\(c\)/);
    assert.match(html, /readTokens\(ctx2, c\.extraRaw\)/);
  });

  it("saves a typed project location on the project, not on one person", () => {
    assert.match(html, /put\("projects", pj\.id, Object\.assign\(clone\(pj\), \{ location:writes\.projectLocation \}\)\)/);
  });
});
