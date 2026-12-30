"use strict";

/* HR's day on the Dashboard. All names and numbers here are made up. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const home = require("../public/hr-home.js");

const TODAY = "2026-12-30"; /* a Wednesday: the weekly period closes today */
const add = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const WEEK = { from: "2026-12-24", to: "2026-12-30" };
const per = (kind, d) => {
  if (kind === "semi") return d >= "2026-12-28" ? { from: "2026-12-28", to: "2027-01-12" } : { from: "2026-12-13", to: "2026-12-27" };
  return d >= WEEK.from ? WEEK : { from: "2026-12-17", to: "2026-12-23" };
};
const base = () => ({ applicants: {}, employees: {}, leaves: {}, daily: {}, payruns: {} });
function helpers(S, more) {
  return Object.assign({
    emps: Object.values(S.employees), compliance: (e) => ({ missing: e.missing || [] }), obProgress: (e) => ({ pct: e.pct == null ? 100 : e.pct, done: 1, need: 2 }),
    contractState: (e) => e.contract || { k: "regular", sev: "ok", days: null }, payPeriod: per, payRelease: (k, p) => (k === "weekly" ? add(p.to, 3) : p.to === "2026-12-27" ? "2026-12-30" : "2027-01-15"),
    payRunGet: (k, from) => S.payruns[k + "|" + from] || null, payRunStatusOf: (r) => r.status, leaveName: (k) => k,
  }, more);
}
const every = (from, to) => { const o = {}; for (let d = from; d <= to; d = add(d, 1)) o[d] = { date: d }; return o; };

test("interviews: today, the week ahead, and the ones nobody wrote a result for", () => {
  const S = base();
  const iv = (id, stage, at, status, extra) => { S.applicants[id] = Object.assign({ id, name: id, stage, appliedOn: "2026-12-01", initialInterview: at && { at, status } }, extra); };
  iv("later", "Interview", TODAY + "T13:00", "Scheduled"); iv("early", "Interview", TODAY + "T09:00", "Rescheduled");
  iv("friday", "Interview", "2027-01-01T09:00", "Scheduled"); iv("far", "Interview", "2027-02-01T09:00", "Scheduled");
  iv("past", "Interview", "2026-12-10T09:00", "Scheduled"); iv("moved", "Final Interview", "2026-12-10T09:00", "Scheduled");
  iv("noshow", "Interview", "2026-12-10T09:00", "No-show"); iv("failed", "Interview", "2026-12-10T09:00", "Failed");
  iv("rejected", "Rejected", TODAY + "T09:00", "Scheduled"); iv("archived", "Interview", TODAY + "T09:00", "Scheduled", { archived: true });
  iv("fresh", "", null, null, { appliedOn: "2026-12-28" });
  S.employees.e1 = { id: "e1", name: "On File" };
  iv("hired", "Hired", null, null, { hiredEmpId: "e1" }); iv("waiting", "Hired");
  const g = home.build(S, TODAY, helpers(S)).hiring, ids = (l) => l.map((r) => r.id);
  assert.deepEqual(ids(g.today), ["early", "later"]);
  assert.deepEqual(ids(g.next), ["friday"]);
  assert.deepEqual(ids(g.noResult), ["past"]);
  assert.deepEqual(ids(g.failed), ["failed"]);
  assert.deepEqual(ids(g.noFile), ["waiting"]);
  assert.equal(g.fresh, 1);
  assert.equal(g.open, 9);
});

test("payroll: a closed period stays until approved, and is late after its pay day", () => {
  const S = base();
  S.daily = every("2026-12-13", "2026-12-29");
  S.payruns["weekly|2026-12-17"] = { status: "submitted" };
  S.payruns["semi|2026-12-13"] = { status: "approved" };
  const p = home.build(S, TODAY, helpers(S)).payroll;
  assert.deepEqual(p.rows.map((r) => [r.kind, r.from, r.status, r.late]), [["weekly", "2026-12-17", "submitted", true], ["weekly", "2026-12-24", "none", false], ["semi", "2026-12-28", "none", false]]);
  assert.deepEqual(p.missing, []);
  S.payruns["weekly|2026-12-17"].status = "approved";
  assert.equal(home.build(S, TODAY, helpers(S)).payroll.next.from, "2026-12-24");
});

test("payroll: a missing manpower day is named, a Sunday and today are not", () => {
  const S = base();
  S.daily = every("2026-12-13", "2026-12-26");
  const p = home.build(S, TODAY, helpers(S)).payroll;
  assert.deepEqual(p.missing, ["2026-12-28", "2026-12-29"]);
});

test("leave: forms to check, away today, and going soon", () => {
  const S = base();
  const lv = (id, status, from, to, extra) => { S.leaves[id] = Object.assign({ id, status, from, to, empId: "e1", type: "VL" }, extra); };
  lv("a", "Filed", "2027-01-04", "2027-01-05"); lv("b", "For signature", "2026-12-29", "2026-12-30"); lv("c", "Approved", "2026-12-28", "2026-12-30");
  lv("d", "Approved", "2027-01-02", "2027-01-02"); lv("e", "For approval", "2027-01-02", "2027-01-02"); lv("f", "Cancelled", TODAY, TODAY); lv("g", "Approved", "2026-12-01", "2026-12-29");
  const l = home.build(S, TODAY, helpers(S)).leave;
  assert.deepEqual(l.check.map((r) => [r.id, r.late]), [["b", true], ["a", false]]);
  assert.deepEqual(l.away.map((r) => r.id), ["c"]);
  assert.deepEqual(l.next.map((r) => r.id), ["d"]);
  assert.equal(l.approval, 1);
});

test("people starting: new and returning people with something left, from everyone active", () => {
  const S = base();
  const e = (id, o) => { S.employees[id] = Object.assign({ id, name: id }, o); };
  e("new", { dateHired: "2026-12-20", pct: 0 }); e("done", { dateHired: "2026-12-20" }); e("soon", { dateHired: "2027-01-05" });
  e("back", { dateHired: "2020-01-01", rehireDate: "2026-12-01", missing: [{ k: "nbi", n: "NBI" }] }); e("old", { dateHired: "2020-01-01", pct: 0 });
  const m = home.build(S, TODAY, helpers(S, { emps: [], active: Object.values(S.employees) }));
  assert.deepEqual(m.starting.map((r) => r.id), ["soon", "new", "back"]);
});

test("the screen shows no money, and names are escaped", () => {
  const S = base();
  S.employees.e1 = { id: "e1", name: "<img src=x onerror=1>", dateHired: "2026-12-20", pct: 0, dailyRate: 98765, missing: [{ k: "nbi", n: "NBI" }] };
  S.payruns["weekly|2026-12-17"] = { status: "submitted", lines: [{ net: 43210 }] };
  const h = helpers(S, { approverItems: [{ kind: "ca", employee: "Secret Name", detail: "Cash advance · 54321" }], hireLinks: [{ kind: "onboard", status: "Done" }, { kind: "onboard", status: "Done", filedAt: "x" }], siteReports: 2 });
  const m = home.build(S, TODAY, h), out = home.html(m);
  assert.equal(m.signed, 1);
  assert.doesNotMatch(out, /98,?765|43,?210|54,?321|Secret Name|₱/);
  assert.doesNotMatch(out, /<img/);
  assert.match(out, /1 signed onboarding to check/);
  assert.match(out, /2 site reports to accept/);
});

test("the portal loads it, and the page's own script still parses", () => {
  assert.match(fs.readFileSync(path.join(__dirname, "../public/claude-shim.js"), "utf8"), /loadCompanion\("\/hr-home\.js"/);
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  const scripts = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length);
  scripts.forEach((s) => new vm.Script(s));
});

test("an archived applicant is not counted as open, and stays Archived when the record is opened and saved", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  assert.equal(html.split('a.stage!=="Rejected"&&a.stage!=="Archived"').length - 1, 2);
  assert.match(html, /id="a-stage">'\+STAGES\.concat\("Archived"\)\.map\(/);
  const S = base();
  S.applicants.a = { id: "a", name: "a", stage: "Archived", archivedOn: "2026-12-30", initialInterview: { at: "2026-11-04T09:00", status: "Scheduled" } };
  const g = home.build(S, TODAY, helpers(S)).hiring;
  assert.equal(g.open + g.noResult.length, 0);
});
