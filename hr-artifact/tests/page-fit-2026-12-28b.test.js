"use strict";

/* Jeffrey, 28 Dec 2026, on the Daily Manpower Report: "it's not aligned and
   proper on the edge of paper fix it in the portal so that this won't repeat". */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const fit = require("../public/hr-page-fit.js");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");

function extractFunction(source, name) {
  let start = source.lastIndexOf("\nfunction " + name + "(") + 1;
  if (!start) start = source.lastIndexOf("\nasync function " + name + "(") + 1;
  assert.ok(start > 0, name + " is in index.html");
  return source.slice(start, source.indexOf("\n}", start) + 2);
}

/* A small repeatable generator, so a failure can be run again. */
function rng(seed) {
  let x = seed;
  return () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
}

function sheet(rand, sites, most) {
  const items = [];
  for (let s = 0; s < sites; s++) {
    items.push({ h: 21, bar: true });
    const n = 1 + Math.floor(rand() * most);
    for (let i = 0; i < n; i++) items.push({ h: rand() < 0.2 ? 38 : 23 });
  }
  return items;
}

describe("2026-12-28b Daily Manpower is laid out page by page", () => {
  const room = { first: 720, next: 850 };
  const BAR = 21, TAIL = 260;

  it("keeps every row once and in order, never overfills a page, and never leaves a site bar alone", () => {
    const rand = rng(28);
    for (let run = 0; run < 400; run++) {
      const items = sheet(rand, 1 + Math.floor(rand() * 14), 1 + Math.floor(rand() * 30));
      const pages = fit.packPages(items, room, BAR, TAIL);
      let at = 0;
      pages.forEach((p, i) => {
        assert.equal(p.from, at, "no row is dropped or repeated");
        at = p.to;
        let used = p.cont >= 0 ? BAR : 0;
        for (let k = p.from; k < p.to; k++) used += items[k].h;
        if (p.tail) used += TAIL;
        assert.ok(used <= (i ? room.next : room.first), "page " + (i + 1) + " fits");
        if (p.to > p.from) assert.ok(!items[p.to - 1].bar, "a bar has a row under it");
        assert.equal(p.tail, i === pages.length - 1, "signatures are on the last page only");
        if (i && p.to > p.from && !items[p.from].bar) {
          assert.ok(p.cont >= 0 && items[p.cont].bar, "a site that runs over repeats its bar");
        }
      });
      assert.equal(at, items.length);
      const last = pages[pages.length - 1];
      if (items.length > 6) assert.ok(last.to > last.from, "the signatures are not on a page alone");
    }
  });

  it("puts a short day on one page", () => {
    const pages = fit.packPages([{ h: 21, bar: true }, { h: 23 }], room, BAR, TAIL);
    assert.deepEqual(pages, [{ from: 0, to: 2, cont: -1, tail: true }]);
  });

  it("numbers the control block for the page it is on", () => {
    const ctx = { formMaster: () => ({ no: "R80", rev: "1.0" }), longDate: String, esc: String, PF_CONTROL_LINE: "" };
    vm.createContext(ctx);
    vm.runInContext(extractFunction(html, "pfISO"), ctx);
    assert.match(ctx.pfISO("daily", { page: 2, pages: 3 }), />2 of 3</);
    assert.match(ctx.pfISO("daily"), />1 of 1</);
    assert.match(ctx.pfISO("daily", { pages: 2 }), />1 of 2</);
  });

  it("prints the report through it, with headings on every page", () => {
    const print = extractFunction(html, "printDaily");
    assert.match(print, /hrPageFit\.pagedSheet\(/);
    assert.match(print, /pfISO\("daily",\{page,pages\}\)/);
    assert.match(html, /<script src="\/hr-page-fit\.js"><\/script>/);
  });
});

describe("2026-12-28b other forms are cut between rows, not through them", () => {
  it("never cuts through a block, and never makes a strip taller than the page", () => {
    const rand = rng(7);
    for (let run = 0; run < 400; run++) {
      const blocks = [];
      let y = 0;
      while (y < 5000) {
        const h = 15 + rand() * 120;
        blocks.push({ top: y, bottom: y + h });
        y += h + (rand() < 0.3 ? 10 : 0);
      }
      const cuts = fit.cutAt(y, 1030, blocks);
      cuts.forEach((c, i) => {
        assert.equal(c.top, i ? cuts[i - 1].bottom : 0);
        assert.ok(c.bottom - c.top <= 1030.5);
        if (i < cuts.length - 1) {
          assert.ok(!blocks.some((b) => b.top < c.bottom - 0.5 && b.bottom > c.bottom + 0.5));
        }
      });
      assert.equal(cuts[cuts.length - 1].bottom, y);
    }
  });

  it("still ends when a block is taller than a page", () => {
    const cuts = fit.cutAt(3000, 1000, [{ top: 10, bottom: 2900 }]);
    assert.deepEqual(cuts.map((c) => c.bottom), [1000, 2000, 3000]);
  });

  async function save(o) {
    const placed = [];
    let pagesOut = 1, kept = "";
    const canvas = (width, height) => ({
      width, height,
      getContext: () => ({ fillRect() {}, drawImage() {} }),
      toDataURL: () => "data:",
    });
    const first = { sheet: true };
    const stage = {
      firstChild: first, setAttribute() {},
      querySelectorAll: (sel) => (sel === ".pf-a4" ? o.sheets || [] : sel === ".pay-rpt-page" ? o.payroll || [] : []),
      set innerHTML(v) { kept = v; },
    };
    let made = 0;
    const ctx = {
      document: {
        body: { appendChild() {} },
        createElement: (tag) => (tag === "div" && !made++ ? stage : canvas(0, 0)),
      },
      PF_LAND: false, pfTightClass: () => "", slugNo: String, setTimeout,
      toast(m, k) { if (k === "err") throw new Error(m); },
      hrPageFit: o.fit === false ? undefined : { slices: () => o.cuts },
      pdfLib: async () => ({
        html2canvas: async (el) => canvas(1757.5, (el === first ? o.height : el.h) * 2.5),
        jsPDF: function () {
          this.addPage = () => { pagesOut++; };
          this.addImage = (d, t, x, y, w, h) => placed.push({ page: pagesOut, x, y, w, h });
          this.output = () => ({ size: 1 });
        },
      }),
    };
    vm.createContext(ctx);
    vm.runInContext(extractFunction(html, "pdfStrips") + extractFunction(html, "savePDF"), ctx);
    await ctx.savePDF("x", "<b>x</b>", "blob");
    assert.ok(kept);
    return { placed, pagesOut };
  }

  it("Save as PDF puts one whole page on each sheet of paper, with 12mm all round", async () => {
    const out = await save({ sheets: [{ h: 1032 }, { h: 1032 }, { h: 1100 }] });
    assert.equal(out.pagesOut, 3);
    assert.deepEqual(out.placed.map((p) => p.page), [1, 2, 3]);
    out.placed.forEach((p) => {
      assert.equal(p.y, 12);
      assert.ok(p.x >= 12 && p.x + p.w <= 198.001);
      assert.ok(p.y + p.h <= 285.001, "nothing runs past the bottom margin");
    });
  });

  it("Save as PDF cuts any other long form where hr-page-fit.js says, and works without it", async () => {
    const cuts = [{ top: 0, bottom: 1000 }, { top: 1000, bottom: 1990 }, { top: 1990, bottom: 2300 }];
    const out = await save({ sheets: [], cuts, height: 2300 });
    assert.equal(out.pagesOut, 3);
    const mm = (px) => px * 186 / 703;
    out.placed.forEach((p, i) => {
      assert.ok(Math.abs(p.h - mm(cuts[i].bottom - cuts[i].top)) < 1);
      assert.ok(p.y + p.h <= 287.001);
    });
    const plain = await save({ sheets: [], fit: false, height: 2300 });
    assert.equal(plain.pagesOut, 3);
    const pay = await save({ payroll: [{ h: 1500 }], cuts: [{ top: 0, bottom: 690 }, { top: 690, bottom: 1380 }, { top: 1380, bottom: 1500 }] });
    assert.equal(pay.pagesOut, 3, "the payroll report is cut the same way");
    pay.placed.forEach((p) => assert.ok(p.y + p.h <= 200.001));
    const short = await save({ sheets: [], cuts: [{ top: 0, bottom: 500 }], height: 500 });
    assert.equal(short.pagesOut, 1);
  });
});
