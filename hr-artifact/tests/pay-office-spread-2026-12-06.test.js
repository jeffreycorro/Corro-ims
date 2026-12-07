"use strict";

/* Office days go to projects, each part Admin or Labor (2026-12-06, Jeffrey: "its better to bill bi-monthly to a specific
   project", office staff "also split to projects", "split should be exact with the DV voucher", "by position",
   "admin budget, opex is part there"). */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("path");
const vm = require("node:vm");

const src = fs.readFileSync(path.join(__dirname, "../public/hr-project-pay.js"), "utf8");
function load(S) {
  const ctx = { console: console, TextEncoder: TextEncoder, Uint8Array: Uint8Array, Uint32Array: Uint32Array };
  if (S) ctx.S = S;
  vm.runInNewContext(src, ctx);
  return ctx;
}
const plain = (x) => JSON.parse(JSON.stringify(x));
const r2 = (n) => Math.round(n * 100) / 100;
const tot = (xs, k) => r2(xs.reduce((n, x) => n + x[k], 0));
const off = (date) => ({ date: date, site: "CORCONDEV Office", day: 1, ot: 0, lateMin: 0 });
function semi(over) {
  return Object.assign({
    empId: "e9", empNo: "1320", name: "Solis, Roy L.", position: "QUANTITY SURVEYOR", payType: "Semi-monthly", monthly: true,
    site: "CORCONDEV Office", daily: 1000, hourly: 125, days: 3, ot: 0, otPay: 0, holPay: 0, allowance: 0, incentive: 0,
    basic: 3000, gross: 3000, late: 0, sss: 100, phic: 50, hdmf: 100, ded: 250, net: 2750,
    rows: [off("2026-11-13"), off("2026-11-14"), off("2026-11-15")]
  }, over || {});
}
function store(empProject) {
  const rows = (site, n) => { const o = {}; for (let i = 0; i < n; i++) o["w" + site + i] = { s: "Present", site: site }; return o; };
  return {
    settings: {},
    employees: { e9: { project: empProject || "" } },
    daily: {
      d1: { date: "2026-11-13", rows: Object.assign(rows("UP She Shelter", 3), rows("Tawason Yard 2", 1), { e9: { s: "Present", site: "CORCONDEV Office" } }) },
      d2: { date: "2026-11-14", rows: Object.assign(rows("UP She Shelter", 3), rows("Tawason Yard 2", 1)) },
      d0: { date: "2026-11-01", rows: rows("Danao Guinacot", 50) }
    }
  };
}

describe("2026-12-06 office days go to projects", () => {
  it("a person with a project on the 201 is billed there, as Admin", () => {
    const ctx = load(store("UP She Shelter"));
    const s = ctx.payProjectSummary([semi()], {});
    const parts = s.byEmp.e9;
    assert.equal(parts.length, 1);
    assert.equal(parts[0].site, "UP She Shelter");
    assert.equal(parts[0].cost, "admin");
    assert.equal(parts[0].gross, 3000);
    assert.equal(parts[0].net, 2750);
    assert.equal(s.sites.some((x) => x.site === "CORCONDEV Office"), false);
  });

  it("an office person is shared by that period's site man-days, adding up to the centavo", () => {
    const ctx = load(store(""));
    const L = semi({ basic: 3333.33, gross: 3333.33, net: 3083.33 });
    const parts = ctx.payProjectSummary([L], {}).byEmp.e9;
    assert.deepEqual(plain(parts.map((p) => p.site).sort()), ["Tawason Yard 2", "UP She Shelter"]);
    const up = parts.find((p) => p.site === "UP She Shelter");
    assert.equal(up.gross, 2500);
    assert.equal(tot(parts, "gross"), 3333.33);
    assert.equal(tot(parts, "net"), 3083.33);
    assert.ok(parts.every((p) => p.cost === "admin"));
  });

  it("laborers on a site are Labor; their office days and drivers are Admin", () => {
    const ctx = load(store(""));
    const lab = semi({ empId: "e5", empNo: "1500", name: "Rios", position: "LABOR", payType: "Weekly", monthly: false,
      days: 2, basic: 1000, gross: 1000, ded: 0, net: 1000, sss: 0, phic: 0, hdmf: 0,
      rows: [{ date: "2026-11-13", site: "Tawason Yard 2", day: 1, ot: 0, lateMin: 0 }, off("2026-11-14")] });
    const drv = semi({ empId: "e6", empNo: "1600", name: "Armenio", position: "DRIVER", payType: "Weekly", monthly: false,
      days: 1, basic: 500, gross: 500, ded: 0, net: 500, sss: 0, phic: 0, hdmf: 0,
      rows: [{ date: "2026-11-13", site: "UP She Shelter", day: 1, ot: 0, lateMin: 0 }] });
    const by = ctx.payProjectSummary([lab, drv], {}).byEmp;
    const labor = by.e5.filter((p) => p.cost === "labor");
    assert.deepEqual(plain(labor.map((p) => [p.site, p.gross])), [["Tawason Yard 2", 500]]);
    assert.equal(tot(by.e5.filter((p) => p.cost === "admin"), "gross"), 500);
    assert.deepEqual(plain(by.e6.map((p) => [p.site, p.cost, p.gross])), [["UP She Shelter", "admin", 500]]);
  });

  it("officeSpread:false in Settings keeps office days on CORCONDEV Office", () => {
    const S = store("UP She Shelter"); S.settings.officeSpread = false;
    const parts = load(S).payProjectSummary([semi()], {}).byEmp.e9;
    assert.deepEqual(plain(parts.map((p) => p.site)), ["CORCONDEV Office"]);
  });
});
