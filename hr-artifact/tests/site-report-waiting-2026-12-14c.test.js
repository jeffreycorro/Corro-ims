"use strict";

/* 2026-12-14c. Jeffrey, 14 Dec 2026, on HR's Site Reports screen: "is it in
   order and simple to understand?" ... "Yes, fix them". The screen showed one
   day at a time and its menu count said 1 while 34 reports waited from
   Dec 10-14; about 30 office rows asked "Keep site ADMINS / Use the report:
   site CORCONDEV Office" for the same place; the instructions were one long
   paragraph. */

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const fn = require("../netlify/functions/site-report");
const sr = require("../public/hr-sitereport");
const pay = require("../public/hr-project-pay");

const P = (empId, name, present) => ({ empId, name, present });
function report(id, date, part, site, people, status) {
  return { id, work_date: date, part, site, people, status: status || "New", counted_at: date + "T0" + (part === "am" ? "8" : "9") + ":00:00Z", submitted_at: date + "T08:00:00Z", photo_paths: [], files: [], present_count: 1, absent_count: 0 };
}
function host(S, extra) {
  return Object.assign({
    __hrS: S,
    document: { getElementById: () => null, addEventListener() {} },
    dailyGet: (d) => S.daily["d" + d.replace(/-/g, "")] || null,
    dailyRow: (rec, e) => Object.assign({ s: "Present" }, rec.rows[e.id]),
    dailySiteOf: (rec, e) => (rec.rows[e.id] && rec.rows[e.id].site) || e.project,
    toast() {}, render() {}, renderNav() {},
  }, extra || {});
}
function portal(rows, sr0) {
  const day = (id, date) => ({ id, date, rows: {
    e1: { s: "Present", site: "ADMINS" }, e2: { s: "Present", site: "Admins 2" }, e3: { s: "Present", site: "UP She Shelter" },
  } });
  return {
    ui: { view: "sitereports", sr: Object.assign({ date: "2026-12-14", rows: rows, photos: {}, files: {}, choice: {}, show: "waiting", loadedFor: "waiting", prev: [] }, sr0 || {}) },
    employees: { e1: { id: "e1", name: "Abapo, Jean C." }, e2: { id: "e2", name: "Rios, Virgelio" }, e3: { id: "e3", name: "Bayutas, Nelson" } },
    projects: {},
    daily: { d20261210: day("d20261210", "2026-12-10"), d20261211: day("d20261211", "2026-12-11"), d20261214: day("d20261214", "2026-12-14") },
  };
}
const office = (id, date, part, status) => report(id, date, part, "CORCONDEV Office", [P("e1", "Abapo, Jean C.", true), P("e2", "Rios, Virgelio", true), P("e3", "Bayutas, Nelson", true)], status);

describe("2026-12-14c Site Reports: every waiting day, in order, plainly", () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });

  it("is build 2026-12-14c", () => {
    assert.match(fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8"), /const BUILD = "2026-12-15e"/);
  });

  it("lists the oldest day first, so an afternoon comes before the next morning", () => {
    const groups = sr.groupReports([office("a", "2026-12-14", "am"), report("b", "2026-12-10", "pm", "Tawason Yard 2", []), office("c", "2026-12-11", "am"), report("d", "2026-12-10", "pm", "Balaga", [])]);
    assert.deepEqual(groups.map((g) => g.date + " " + g.site), ["2026-12-10 Balaga", "2026-12-10 Tawason Yard 2", "2026-12-11 CORCONDEV Office", "2026-12-14 CORCONDEV Office"]);
  });

  it("ADMINS and Admins 2 on Daily Manpower are the CORCONDEV Office: no site question", () => {
    const g = sr.groupReports([office("a", "2026-12-14", "pm")])[0];
    const dm = { e1: { onDay: true, s: "Present", site: "ADMINS" }, e2: { onDay: true, s: "Present", site: "Admins 2" }, e3: { onDay: true, s: "Present", site: "UP She Shelter" } };
    const plan = sr.planAccept(g, (id) => dm[id], {}, pay.paySiteForPin);
    assert.deepEqual(plan.conflicts.map((c) => [c.name, c.f, c.have]), [["Bayutas, Nelson", "site", "UP She Shelter"]], "only the real difference is asked");
    assert.deepEqual(plan.set, {}, "nothing rewritten: ADMINS stays ADMINS");
    assert.equal(sr.samePlace("ADMINS", "CORCONDEV Office", pay.paySiteForPin), true);
    assert.equal(sr.samePlace("Tawason", "Tawason Yard 2", pay.paySiteForPin), true);
    assert.equal(sr.samePlace("UP She Shelter", "CORCONDEV Office", pay.paySiteForPin), false);
    assert.equal(sr.planAccept(g, (id) => dm[id], {}).conflicts.length, 3, "without the alias list, as before");
  });

  it("the screen: Waiting shows every waiting day under its heading, with the date on each card and three steps", () => {
    const rows = [office("a", "2026-12-14", "am"), office("b", "2026-12-10", "pm"), office("c", "2026-12-11", "am", "Accepted")];
    const S = portal(rows);
    const out = sr.viewHtml(host(S, { paySiteForPin: pay.paySiteForPin }), S);
    assert.match(out, /Nothing goes on Daily Manpower until you press Accept/);
    assert.match(out, /<li><b>Start at the top\.<\/b>/);
    assert.match(out, /<details><summary[^>]*>More: overtime, late reports, payroll<\/summary>/);
    assert.match(out, /2 site reports waiting, oldest first\./);
    const dec10 = out.indexOf("Thursday, December 10, 2026");
    const dec14 = out.indexOf("Monday, December 14, 2026");
    assert.ok(dec10 > 0 && dec14 > dec10, "Dec 10 heading before Dec 14");
    assert.ok(!/Friday, December 11, 2026/.test(out), "an accepted day is not in Waiting");
    assert.match(out, /<h3>CORCONDEV Office<\/h3><span class="sub">Thu 10 Dec<\/span>/);
    assert.ok(!/Keep site ADMINS/.test(out) && !/Keep site Admins 2/.test(out), "no question for the office's own names");
    assert.match(out, /Keep site UP She Shelter/);
    assert.ok(!/data-sr-date/.test(out) && !/data-sr-print/.test(out), "no date picker or day print in Waiting");
    S.ui.sr = Object.assign({}, S.ui.sr, { show: "all", loadedFor: "2026-12-14" });
    const day = sr.viewHtml(host(S), S);
    assert.match(day, /data-sr-date/);
    assert.match(day, /data-sr-print>Print the day's site report/);
    S.ui.sr = Object.assign({}, S.ui.sr, { show: "waiting", loadedFor: "waiting", rows: [] });
    assert.match(sr.viewHtml(host(S), S), /Nothing waiting\. Every site report so far is accepted or rejected\./);
  });

  it("the menu count is every waiting site and day, not the day on screen", () => {
    const S = portal([office("a", "2026-12-14", "am"), office("b", "2026-12-10", "pm"), office("c", "2026-12-11", "am", "Accepted")]);
    assert.equal(sr.waitingCount(S), 2);
    S.ui.sr.loadedFor = "2026-12-14";
    S.ui.sr.waitingTotal = 34;
    assert.equal(sr.waitingCount(S), 34, "the server's count while one day is on screen");
  });

  it("load asks for every waiting report, or for one day", async () => {
    const asked = [];
    global.fetch = async (url, init) => {
      asked.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ ok: true, rows: [office("a", "2026-12-10", "pm")], photos: {}, files: {}, prev: [] }) };
    };
    const S = portal([], { loadedFor: "" });
    await sr.load(host(S), "2026-12-14");
    assert.deepEqual(asked[0], { action: "list", waiting: true, withPrev: true });
    assert.equal(S.ui.sr.loadedFor, "waiting");
    assert.equal(S.ui.sr.waitingTotal, 1);
    S.ui.sr.show = "all";
    await sr.load(host(S), "2026-12-12");
    assert.deepEqual(asked[1], { action: "list", from: "2026-12-12", to: "2026-12-12", withPrev: true });
    assert.equal(S.ui.sr.loadedFor, "2026-12-12");
  });

  it("the server's waiting list: whole site-days that still wait, oldest first, plus their afternoons before", async () => {
    const all = [
      office("a", "2026-12-10", "pm"),
      office("b", "2026-12-11", "am", "Accepted"),
      office("c", "2026-12-11", "pm"),
      report("d", "2026-12-11", "pm", "Balaga", [], "Accepted"),
      office("e", "2026-12-14", "am"),
      report("f", "2026-10-20", "am", "Danlag", []),
    ];
    const pmAsked = [];
    const store = {
      async waitingKeys(from, to) { return all.filter((r) => r.status === "New" && r.work_date >= from && r.work_date <= to).map((r) => ({ work_date: r.work_date, site: r.site })); },
      async listReports(from, to) { return all.filter((r) => r.work_date >= from && r.work_date <= to); },
      async pmReports(from, to) { pmAsked.push([from, to]); return []; },
      async signPhotos() { return {}; },
    };
    const h = fn.makeHandler({ store, now: () => new Date("2026-12-14T02:00:00Z"), session: () => ({ email: "hr@example.test" }), secret: "s" });
    const call = async (body) => JSON.parse((await h({ httpMethod: "POST", headers: {}, body: JSON.stringify(body) })).body);
    const count = await call({ action: "list", waiting: true, count: true });
    assert.equal(count.count, 3, "office Dec 10, office Dec 11, office Dec 14; Danlag 20 Oct is past 45 days");
    assert.equal(count.rows, undefined);
    const got = await call({ action: "list", waiting: true, withPrev: true });
    assert.equal(got.waiting, true);
    assert.equal(got.from, "2026-12-10");
    assert.equal(got.to, "2026-12-14");
    assert.deepEqual(got.rows.map((r) => r.id).sort(), ["a", "b", "c", "e"], "the accepted morning stays beside its waiting afternoon; Balaga (all accepted) is left out");
    assert.deepEqual(pmAsked[0], ["2026-12-07", "2026-12-14"]);
    const none = await call({ action: "list", waiting: true });
    assert.equal(none.rows.length, 4);
    store.waitingKeys = async () => [];
    const empty = await call({ action: "list", waiting: true });
    assert.deepEqual(empty.rows, []);
  });
});
