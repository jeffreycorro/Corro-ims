"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const hrAskAttendance = require("../public/hr-ask-attendance");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const shim = fs.readFileSync(path.join(__dirname, "../public/claude-shim.js"), "utf8");

/* Cassie, 7 Dec 2026: "Who has the most present/least absence and tardiness
   or complete attendance?" The card stayed on Looking up the records.
   attendance_for is one employee, so that question arrived with an empty
   target ("LOOKING UP: ATTENDANCE FOR") and nothing finished the card. */
const CASSIE_QUESTION =
  "Who has the most present/least absence and tardiness or complete attendance?";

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

function day(date, rows) {
  return { date: date, rows: rows };
}

function roster() {
  return {
    daily: {
      d20261130: day("2026-11-30", {
        eBen: { s: "Absent" },
      }),
      d20261201: day("2026-12-01", {
        eAda: { s: "Present" },
        eBen: { s: "Present", site: "Tawason" },
        eCara: { s: "Absent" },
        eEve: { s: "Absent", r: "approved leave" },
        eFrank: { s: "Undertime" },
        eGhost: { s: "Present" },
      }),
      d20261201b: day("2026-12-01", {
        eAda: { s: "Absent" },
      }),
      d20261202: day("2026-12-02", {
        eAda: { s: "Present" },
        eBen: { s: "Present", site: "Tawason" },
        eCara: { s: "Absent" },
        eEve: { s: "Present" },
      }),
      d20261203: day("2026-12-03", {
        eAda: { s: "Present" },
        eBen: { s: "Present", site: "Tawason" },
        eCara: { s: "Present/Late", ex: 0 },
        eEve: { s: "Present" },
      }),
      d20261204: day("2026-12-04", {
        eAda: { s: "Present" },
        eBen: { s: "Present", site: "Tawason" },
        eEve: { s: "Present" },
        eGina: { s: "Present/Late", ex: 1 },
      }),
      d20261205: day("2026-12-05", {
        eAda: { s: "Present" },
        eBen: { s: "Present", site: "Tawason" },
        eEve: { s: "Present" },
      }),
      d20261206: day("2026-12-06", {
        eAda: { s: "Present/Late", ex: 0 },
        eBen: { s: "Present", site: "Tawason" },
      }),
      d20261207: day("2026-12-07", {
        eAda: { s: "Absent" },
        eBen: { s: "Present", site: "Tawason" },
      }),
      d20261209: day("2026-12-09", {
        eBen: { s: "Absent", site: "Tawason" },
        eHal: { s: "Present" },
      }),
    },
    employees: {
      eAda: { empNo: "1241", name: "Abadiano, Ada", dept: "Site", project: "Banawa", status: "Regular" },
      eBen: { empNo: "1242", name: "Bautista, Ben", dept: "Site", project: "Tawason", status: "Regular" },
      eCara: { empNo: "1300", name: "Cruz, Cara", dept: "Site", project: "Tawason", status: "Probationary" },
      eEve: { empNo: "1302", name: "Espiritu, Eve", dept: "Admin", project: "Office", status: "Regular" },
      eFrank: { empNo: "1303", name: "Flores, Frank", dept: "Site", project: "Tawason", status: "Regular" },
      eGina: { empNo: "1304", name: "Garcia, Gina", dept: "Site", project: "Tawason", status: "Regular" },
      eHal: { empNo: "1305", name: "Hernandez, Hal", dept: "Site", project: "Tawason", status: "Regular" },
    },
  };
}

function rank(extra) {
  const data = roster();
  const before = JSON.stringify(data);
  const out = hrAskAttendance.rankFromDaily(Object.assign({
    daily: data.daily,
    employees: data.employees,
    today: "2026-12-08",
    effectiveStatus: function (id, date, raw, reason) {
      if (raw === "Absent" && /leave/i.test(String(reason || ""))) return "Leave";
      return raw;
    },
    rowExcused: function (row) {
      if (row && row.ex != null && row.ex !== "") return Number(row.ex) === 1;
      return null;
    },
  }, extra || {}));
  assert.equal(JSON.stringify(data), before, "ranking must not change a record");
  return out;
}

describe("roster attendance ranking", () => {
  it("treats Cassie's question, a blank target, and 'everyone' as the whole roster", () => {
    assert.equal(hrAskAttendance.isRosterWide(""), true);
    assert.equal(hrAskAttendance.isRosterWide(undefined), true);
    assert.equal(hrAskAttendance.isRosterWide("everyone"), true);
    assert.equal(hrAskAttendance.isRosterWide("all employees"), true);
    assert.equal(hrAskAttendance.isRosterWide(CASSIE_QUESTION), true);
    assert.equal(hrAskAttendance.isRosterWide("1241"), false);
    assert.equal(hrAskAttendance.isRosterWide("Glory Mae Abadiano"), false);
  });

  it("defaults to the current month through today and says so", () => {
    const range = hrAskAttendance.resolveRange({}, "2026-12-08");
    assert.equal(range.from, "2026-12-01");
    assert.equal(range.to, "2026-12-08");
    assert.equal(range.defaulted, true);
    assert.match(range.statement, /December 1, 2026 through December 8, 2026/);
    assert.match(range.statement, /month to date/);
    assert.match(range.statement, /no dates were given/);
    const feb = hrAskAttendance.resolveRange({}, "2024-02-29");
    assert.equal(feb.from, "2024-02-01");
    assert.equal(feb.to, "2024-02-29");
    const swapped = hrAskAttendance.resolveRange({ from: "2026-11-30", to: "2026-11-01" }, "2026-12-08");
    assert.equal(swapped.from, "2026-11-01");
    assert.equal(swapped.to, "2026-11-30");
    assert.equal(swapped.defaulted, false);
  });

  it("answers who has the most present and the least absence and tardiness", () => {
    const out = rank();
    assert.equal(out.readOnly, true);
    assert.equal(out.changedRecords, false);
    assert.equal(out.range.from, "2026-12-01");
    assert.equal(out.range.to, "2026-12-08");
    assert.equal(out.range.defaulted, true);
    assert.match(out.note, /Nothing was changed/);
    assert.match(out.note, /December 1, 2026 through December 8, 2026/);

    const ben = out.ranked.find((p) => p.empNo === "1242");
    const ada = out.ranked.find((p) => p.empNo === "1241");
    const cara = out.ranked.find((p) => p.empNo === "1300");
    const eve = out.ranked.find((p) => p.empNo === "1302");
    const frank = out.ranked.find((p) => p.empNo === "1303");
    const gina = out.ranked.find((p) => p.empNo === "1304");
    assert.ok(ben && ada && cara && eve && frank && gina);
    assert.equal(out.ranked[0].empNo, "1242");
    assert.equal(ben.present, 7);
    assert.equal(ben.onTime, 7);
    assert.equal(ben.absent, 0);
    assert.equal(ben.tardy, 0);
    assert.equal(ben.undertime, 0);
    assert.equal(ben.completeAttendance, true);
    assert.equal(ada.present, 6);
    assert.equal(ada.tardy, 1);
    assert.equal(ada.absent, 1);
    assert.equal(ada.completeAttendance, false);
    assert.equal(eve.leave, 1);
    assert.equal(eve.absent, 0);
    assert.equal(eve.present, 4);
    assert.equal(eve.completeAttendance, true);
    assert.equal(frank.present, 1);
    assert.equal(frank.undertime, 1);
    assert.equal(cara.absent, 2);
    assert.equal(cara.tardy, 1);
    assert.equal(gina.tardy, 1);
    assert.equal(gina.tardyExcused, 1);
    assert.equal(gina.completeAttendance, false);
    assert.equal(out.mostPresent[0].empNo, "1242");
    assert.equal(out.leastAbsence[0].empNo, "1242");
    assert.equal(out.completeAttendance[0].empNo, "1242");
    assert.equal(out.mostAbsence[0].empNo, "1300");
    assert.ok(out.ranked.every((p) => p.empNo));
    assert.equal(out.ranked.find((p) => p.empNo === "1305"), undefined);
    assert.ok(out.skippedNotOnRegister >= 1);
    assert.equal(out.ranked.find((p) => !p.name), undefined);
  });

  it("keeps a named date range and a project filter, and skips days before rehire", () => {
    const nov = rank({ from: "2026-11-01", to: "2026-11-30" });
    assert.equal(nov.range.defaulted, false);
    assert.equal(nov.peopleRanked, 1);
    assert.equal(nov.ranked[0].empNo, "1242");
    assert.equal(nov.ranked[0].absent, 1);
    assert.doesNotMatch(nov.range.statement, /no dates were given/);

    const site = rank({ project: "Tawason" });
    assert.ok(site.ranked.every((p) => p.project === "Tawason" || p.empNo === "1242"));
    assert.equal(site.ranked.find((p) => p.empNo === "1302"), undefined);

    const rehired = rank({
      beforeRehire: function (emp, date) {
        return emp && emp.empNo === "1242" && date < "2026-12-05";
      },
    });
    const ben = rehired.ranked.find((p) => p.empNo === "1242");
    assert.equal(ben.present, 3);
  });

  it("does not invent a ranking when the date cannot be read", () => {
    const out = hrAskAttendance.rankFromDaily({
      daily: roster().daily,
      employees: roster().employees,
      today: "not-a-day",
    });
    assert.equal(out.peopleRanked, 0);
    assert.equal(out.changedRecords, false);
    assert.match(out.note, /No date range/);
  });

  it("ranks a full month of the roster in one pass", () => {
    const employees = {};
    const daily = {};
    for (let n = 0; n < 300; n += 1) {
      const id = "e" + n;
      employees[id] = { empNo: String(1000 + n), name: "Person " + n, dept: "Site", project: "Tawason", status: "Regular" };
    }
    for (let d = 1; d <= 20; d += 1) {
      const date = "2026-12-" + String(d).padStart(2, "0");
      const rows = {};
      for (let n = 0; n < 300; n += 1) {
        rows["e" + n] = { s: n === 7 ? "Present" : (d === 3 ? "Absent" : "Present") };
      }
      daily["d" + date.replace(/-/g, "")] = { date: date, rows: rows };
    }
    const row = daily.d20261201.rows.e0;
    Object.freeze(row);
    Object.freeze(daily.d20261201.rows);
    Object.freeze(daily.d20261201);
    const started = Date.now();
    const out = hrAskAttendance.rankFromDaily({
      daily: daily,
      employees: employees,
      today: "2026-12-08",
    });
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 1500, "ranking took " + elapsed + "ms");
    assert.equal(out.peopleRanked, 300);
    assert.equal(out.mostPresent[0].empNo, "1007");
    assert.equal(out.mostPresent[0].present, 8);
    assert.equal(out.mostPresent[0].absent, 0);
    assert.equal(out.ranked.find((p) => p.empNo === "1000").absent, 1);
    assert.equal(out.changedRecords, false);
  });
});

describe("Ask the records wiring", () => {
  it("offers the ranking tool inside the tool cap and names the range rule", () => {
    const names = [
      "find_employee",
      "attendance_for",
      "attendance_ranking",
      "employee_record",
      "discipline_for",
      "leave_for",
      "money_for",
      "roster_summary",
      "today",
    ];
    let pos = -1;
    for (const name of names) {
      const at = html.indexOf('name:"' + name + '"');
      assert.ok(at > pos, name);
      pos = at;
    }
    assert.match(html, /const BUILD = "2026-12-11b"/);
    assert.match(html, /attendance_ranking once/);
    assert.match(html, /range\.statement/);
    assert.match(html, /askRosterRank/);
    assert.match(html, /hrAskAttendance/);
    assert.doesNotMatch(html, /hr-ask-attendance\.js/);
    assert.match(shim, /hr-ask-attendance\.js/);
    assert.match(shim, /maxCount: 12/);
    assert.match(html, /\|\| 12\)/);
    const one = html.slice(html.indexOf('name:"attendance_for"'), html.indexOf('name:"attendance_ranking"'));
    assert.ok(one.indexOf("isRosterWide") < one.indexOf("askAttendanceBurst"));
    assert.ok(one.indexOf("askAttendanceBurst") < one.indexOf("askEmp("));
    assert.match(one, /Call attendance_ranking once for the whole roster/);
  });

  it("shows a readable error and enables Ask again when a lookup does not finish", () => {
    const run = html.slice(html.indexOf("const askRun=async"), html.indexOf("const askGoBtn"));
    assert.match(run, /timeoutMs:ASK_ROUND_MS/);
    assert.match(run, /askBound\(/);
    assert.match(run, /ASK_TOTAL_MS/);
    assert.match(run, /askFailWhy\(err\)/);
    assert.match(run, /askFailed=true/);
    assert.ok(run.indexOf("ASK_BUSY=null") < run.lastIndexOf("render()"));
    assert.match(html, /Could not finish/);
    assert.match(html, /ASK_BUSY\?" disabled":""/);
    assert.match(html, /Looking up: "/);
    assert.match(html, /whole roster/);
    assert.match(html, /id="ask-status"/);
    assert.match(html, /text-transform:none/);

    const src = ["askFailWhy", "askBound"].map((name) => extractFunction(html, name)).join("\n");
    const ctx = { setTimeout: () => 1, clearTimeout: () => {}, Promise: Promise, AbortController: AbortController };
    vm.runInNewContext(src, ctx);
    const why = ctx.askFailWhy({ code: "timeout" });
    assert.match(why, /took too long/);
    assert.match(why, /Nothing was changed/);
    assert.match(why, /Ask again/);
    assert.match(ctx.askFailWhy({ code: "cancelled" }), /Stopped/);
    assert.match(ctx.askFailWhy({ code: "tool_error", message: "Too many tool rounds" }), /one ranking/);
    assert.match(ctx.askFailWhy({ status: 504, message: "sample failed (504)" }), /server 504/);
    assert.match(ctx.askFailWhy({ status: 504, message: "sample failed (504)" }), /You can ask again/);

    let cleared = false;
    let aborted = false;
    ctx.setTimeout = (fn) => {
      ctx._fire = fn;
      return 9;
    };
    ctx.clearTimeout = (id) => {
      cleared = id === 9;
    };
    const ctl = new AbortController();
    const orig = ctl.abort.bind(ctl);
    ctl.abort = () => {
      aborted = true;
      orig();
    };
    const hung = ctx.askBound(new Promise(() => {}), 32000, ctl);
    ctx._fire();
    return assert.rejects(hung, (err) => {
      assert.equal(err.code, "timeout");
      assert.equal(aborted, true);
      return true;
    }).then(() => {
      assert.equal(cleared, false);
      let clearedOk = false;
      ctx.setTimeout = () => 4;
      ctx.clearTimeout = (id) => {
        clearedOk = id === 4;
      };
      return ctx.askBound(Promise.resolve("ranked"), 32000, new AbortController()).then((value) => {
        assert.equal(value, "ranked");
        assert.equal(clearedOk, true);
      });
    });
  });
});
