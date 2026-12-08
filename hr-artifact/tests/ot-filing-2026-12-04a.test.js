"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "../public");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const readme = fs.readFileSync(path.join(__dirname, "../README.md"), "utf8");
const filingSrc = fs.readFileSync(path.join(root, "hr-ot-filing.js"), "utf8");
const syncSrc = fs.readFileSync(path.join(root, "hr-ot-sync.js"), "utf8");

function extractFunction(src, name) {
  const start = src.indexOf("function " + name + "(");
  if (start < 0) throw new Error("missing " + name);
  let i = src.indexOf("{", start);
  let depth = 0;
  for (; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error("unclosed " + name);
}

function load() {
  const ctx = {
    S: {
      employees: {
        e1: { id: "e1", empNo: "10", name: "Santos, Ben" },
        e2: { id: "e2", empNo: "11", name: "Cruz, Ana" },
      },
      otplans: {},
      otreps: {},
      settings: {},
      ui: {},
    },
    console: console,
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(
    [
      fs.readFileSync(path.join(root, "hr-ot-forms.js"), "utf8"),
      syncSrc,
      filingSrc,
    ].join("\n"),
    ctx
  );
  return ctx;
}

function reportInput(extra) {
  return Object.assign({
    kind: "report",
    id: "otr1",
    otDate: "2026-12-03",
    reportDate: "2026-12-04",
    site: "Banawa",
    deptHead: "Luzano",
    noPlan: true,
    rows: [{
      empId: "e1",
      hours: 3,
      timeFrom: "18:00",
      timeTo: "21:00",
      description: "Pour",
      notInPlanReason: "Called in after the plan",
    }],
    attachments: [{ url: "https://drive.example/scan.pdf", title: "scan.pdf", on: "2026-12-04" }],
    deptSigned: true,
    deptName: "Luzano",
    hrSigned: true,
    hrName: "Cassie",
    by: "Cassie",
    at: "2026-12-04T01:00:00.000Z",
  }, extra || {});
}

describe("OT Reports filing 2026-12-04a", () => {
  it("is build 2026-12-04a and loads the filing page with the other OT scripts", () => {
    assert.match(html, /const BUILD = "2026-12-08o"/);
    assert.match(html, /script src="\/hr-ot-filing\.js"/);
    assert.match(html, /if\(Array\.isArray\(rec\.attachments\)\) next\.attachments/);
    assert.match(readme, /build 2026-12-04a/);
    assert.match(readme, /No new database collection/);
    assert.doesNotMatch(filingSrc, /otFormGateWaived/);
    assert.doesNotMatch(filingSrc, /function payLine/);
  });

  it("stores a Morning Report in the otreps shape and feeds Daily Manpower OT", () => {
    const ctx = load();
    const built = ctx.hrOtFiling.build(reportInput(), ctx);
    assert.equal(built.kind, "report");
    assert.equal(built.rows[0].empId, "e1");
    assert.equal(built.rows[0].empNo, "10");
    assert.equal(built.rows[0].name, "Santos, Ben");
    assert.equal(built.deptSign.signed, true);
    assert.equal(built.hrSign.signed, true);
    assert.equal(built.deptSign.by, "Cassie");
    const res = ctx.hrOtFiling.validate(built, ctx);
    assert.equal(res.errors.length, 0);
    assert.equal(res.doc.rows[0].empId, "e1");
    assert.equal(res.doc.attachments[0].url, "https://drive.example/scan.pdf");
    ctx.S.otreps[res.doc.id] = res.doc;
    const daily = { id: "d20261203", date: "2026-12-03", rows: { e1: { empId: "e1", site: "Banawa", ot: 0 } } };
    const synced = ctx.hrOtSync.planDaySync(daily, [res.doc], "2026-12-03", ctx.S.employees, {});
    assert.equal(synced.rows[0].syncedHours, 3);
    assert.equal(synced.next.rows.e1.ot, 3);
    const edited = ctx.hrOtSync.applyReportOtEdit(res.doc, {
      empId: "e1", timeFrom: "18:00", timeTo: "22:00", hours: "", reason: "Clock was wrong", by: "Ada", at: "t",
    });
    assert.equal(edited.changed, true);
    assert.equal(edited.next.deptSign.signed, true);
    assert.equal(edited.next.hrSign.signed, true);
    assert.equal(edited.next.attachments[0].url, "https://drive.example/scan.pdf");
  });

  it("requires an attachment on a Morning Report and leaves a plan without one", () => {
    const ctx = load();
    const missing = ctx.hrOtFiling.build(reportInput({ attachments: [] }), ctx);
    const denied = ctx.hrOtFiling.validate(missing, ctx);
    assert.equal(denied.ok, false);
    assert.match(denied.errors.join(" "), /at least one attachment/);
    const plan = ctx.hrOtFiling.build({
      kind: "plan",
      id: "otp1",
      otDate: "2026-12-03",
      site: "Banawa",
      deptHead: "Luzano",
      rows: [{ empId: "e1", hours: 4, timeFrom: "18:00", timeTo: "22:00", task: "Roof", reason: "Deadline" }],
    }, ctx);
    const ok = ctx.hrOtFiling.validate(plan, ctx);
    assert.equal(ok.errors.length, 0);
    assert.equal(plan.rows[0].expectedHours, 4);
    assert.equal(ctx.hrOtFiling.attachmentLabel(plan), "no attachment");
  });

  it("rejects an employee who is not on the list and ignores No OT hours", () => {
    const ctx = load();
    const stranger = ctx.hrOtFiling.validate(ctx.hrOtFiling.build(reportInput({
      rows: [{ empId: "missing", hours: 2, description: "Pour", notInPlanReason: "Walk-in" }],
    }), ctx), ctx);
    assert.match(stranger.errors.join(" "), /not on the employee list/);
    const none = ctx.hrOtFiling.build(reportInput({
      rows: [{
        empId: "e1", hours: 5, timeFrom: "18:00", timeTo: "23:00",
        noOt: true, noOtReason: "Weather", description: "Rain", notInPlanReason: "Called in",
      }],
    }), ctx);
    assert.equal(ctx.hrOtFiling.validate(none, ctx).ok, true);
    const daily = { id: "d20261203", date: "2026-12-03", rows: { e1: { empId: "e1", site: "Banawa", ot: 9 } } };
    const synced = ctx.hrOtSync.planDaySync(daily, [none], "2026-12-03", ctx.S.employees, {});
    assert.equal(synced.rows[0].syncedHours, 0);
    assert.equal(synced.next.rows.e1.ot, 0);
    const bare = ctx.hrOtFiling.validate(ctx.hrOtFiling.build(reportInput({
      rows: [{ empId: "e1", noOt: true, description: "Rain", notInPlanReason: "Called in" }],
    }), ctx), ctx);
    assert.match(bare.errors.join(" "), /Weather/);
  });

  it("shows no attachment on an older report and a download link when files are stored", () => {
    const ctx = load();
    const older = {
      id: "r-old", otDate: "2026-11-02", reportDate: "2026-11-03", site: "Banawa", deptHead: "Luzano",
      noPlan: true, rows: [{ empId: "e1", name: "Santos, Ben", hours: 2, description: "Haul", notInPlanReason: "Called in" }],
    };
    assert.equal(ctx.hrOtFiling.attachmentLabel(older), "no attachment");
    const withFile = ctx.hrOtFiling.addAttachment([], { url: "https://drive.example/photo.jpg", title: "photo.jpg" });
    const page = ctx.hrOtFiling.pageHtml({
      tab: "list",
      filings: [
        { kind: "report", doc: older },
        { kind: "report", doc: Object.assign({}, older, { id: "r-new", attachments: withFile }) },
      ],
    });
    assert.match(page, /no attachment/);
    assert.match(page, /View \/ download/);
    assert.match(page, /https:\/\/drive\.example\/photo\.jpg/);
    assert.match(page, /Morning Report/);
    assert.match(page, /Afternoon Overtime Plan/);
    const editor = ctx.hrOtFiling.pageHtml({
      tab: "edit",
      draft: {
        kind: "report", otDate: "2026-12-03", site: "Banawa", deptHead: "Luzano", noPlan: true, attachments: [],
        rows: [{ empId: "e1", hours: 2, timeFrom: "18:00", timeTo: "20:00", description: "Pour" }],
      },
      sites: ["Banawa"],
      ctx: ctx,
    });
    assert.match(editor, /Department head signed/);
    assert.match(editor, /HR signed/);
    assert.match(editor, /No OT/);
    assert.match(editor, /Santos, Ben/);
    assert.match(editor, /value="e1" selected/);
  });

  it("summarizes by project and name and follows the payroll cutoffs", () => {
    const ctx = load();
    const pay = {
      isoDate: (t) => t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0"),
      TODAY: "2026-12-04",
    };
    pay.addDays = (d, n) => {
      const t = new Date(d + "T00:00:00");
      t.setDate(t.getDate() + n);
      return pay.isoDate(t);
    };
    vm.runInNewContext(
      ["weekStart", "semiPeriod", "payPeriod"].map((name) => extractFunction(html, name)).join("\n"),
      pay
    );
    ["2026-12-04", "2026-12-15", "2026-12-28", "2026-11-30"].forEach((day) => {
      ["weekly", "semi"].forEach((kind) => {
        const live = pay.payPeriod(kind, day);
        const got = ctx.hrOtFiling.cutoff(kind, day);
        assert.equal(got.from, live.from, kind + " " + day);
        assert.equal(got.to, live.to, kind + " " + day);
      });
    });
    const week = ctx.hrOtFiling.cutoff("weekly", "2026-12-04");
    ctx.S.otreps.inWeek = ctx.hrOtFiling.build(reportInput({ id: "inWeek", otDate: week.from }), ctx);
    ctx.S.otreps.outWeek = ctx.hrOtFiling.build(reportInput({
      id: "outWeek",
      otDate: "2026-11-02",
      reportDate: "2026-11-03",
      rows: [{ empId: "e2", hours: 8, description: "Old", notInPlanReason: "Earlier" }],
    }), ctx);
    ctx.S.otplans.p1 = ctx.hrOtFiling.build({
      kind: "plan", id: "p1", otDate: week.from, site: "Banawa", deptHead: "Luzano",
      rows: [{ empId: "e1", hours: 4, task: "Roof", reason: "Deadline" }],
    }, ctx);
    const pack = ctx.hrOtFiling.summary(ctx, week);
    assert.equal(pack.rows.length, 1);
    assert.equal(pack.rows[0].site, "Banawa");
    assert.equal(pack.rows[0].name, "Santos, Ben");
    assert.equal(pack.rows[0].planHours, 4);
    assert.equal(pack.rows[0].reportHours, 3);
    assert.equal(pack.rows[0].countedHours, 3);
    const unsigned = ctx.hrOtFiling.build(reportInput({ id: "open", hrSigned: false, otDate: week.from }), ctx);
    ctx.S.otreps.open = unsigned;
    const again = ctx.hrOtFiling.summary(ctx, week);
    const ben = again.rows.find((r) => r.empId === "e1");
    assert.equal(ben.reportHours, 6);
    assert.equal(ben.countedHours, 3);
    const csv = ctx.hrOtFiling.summaryCsv(again);
    assert.match(csv, /Project,Employee no,Name,Plan hours,Morning hours,Hours that count/);
    assert.match(csv, /Banawa,10,"Santos, Ben",4,6,3/);
    const summaryPage = ctx.hrOtFiling.pageHtml({
      tab: "summary",
      summary: again,
      filter: { mode: "weekly", anchor: "2026-12-04" },
      pairs: ctx.hrOtFiling.planActual(ctx, week),
    });
    assert.match(summaryPage, /Weekly cutoff/);
    assert.match(summaryPage, /Semi-monthly cutoff/);
    assert.match(summaryPage, /CSV/);
    assert.match(summaryPage, /Plan vs actual/);
  });

  it("links an afternoon plan to the morning report for the same project and date", () => {
    const ctx = load();
    const plan = ctx.hrOtFiling.build({
      kind: "plan", id: "otp1", otDate: "2026-12-03", site: "Danao SPLPA", deptHead: "Luzano",
      rows: [{ empId: "e1", hours: 4, task: "Roof", reason: "Deadline" }],
    }, ctx);
    const report = ctx.hrOtFiling.build(reportInput({
      id: "otr9",
      site: "Danao-SPLPA",
      planId: "",
      noPlan: true,
      rows: [{ empId: "e1", hours: 3, timeFrom: "18:00", timeTo: "21:00", description: "Pour", notInPlanReason: "Called in" }],
    }), ctx);
    ctx.S.otplans.otp1 = plan;
    ctx.S.otreps.otr9 = report;
    const hits = ctx.hrOtFiling.reportsForPlan(plan, ctx);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].suggested, true);
    const linked = ctx.hrOtFiling.linkReport(report, plan);
    assert.equal(linked.planId, "otp1");
    assert.equal(linked.noPlan, false);
    ctx.S.otreps.otr9 = linked;
    const again = ctx.hrOtFiling.reportsForPlan(plan, ctx);
    assert.equal(again[0].suggested, false);
    const pair = ctx.hrOtFiling.planActual(ctx, { from: "2026-12-01", to: "2026-12-07" })[0];
    assert.equal(pair.people[0].planHours, 4);
    assert.equal(pair.people[0].reportHours, 3);
    const other = ctx.hrOtFiling.build(reportInput({ id: "other", planId: "someone-else", noPlan: false, site: "Danao SPLPA" }), ctx);
    ctx.S.otreps.other = other;
    const only = ctx.hrOtFiling.reportsForPlan(plan, ctx).map((hit) => hit.report.id);
    assert.deepEqual(Array.from(only), ["otr9"]);
  });

  it("keeps attachments already stored when a later save does not send them", () => {
    const ctx = load();
    const signed = ctx.hrOtFiling.build(reportInput(), ctx);
    const edited = ctx.hrOtSync.applyReportOtEdit(signed, {
      empId: "e1", hours: 5, timeFrom: "18:00", timeTo: "23:00", reason: "Pour", by: "Ada", at: "t",
    });
    const tampered = JSON.parse(JSON.stringify(edited.next));
    delete tampered.attachments;
    tampered.rows[0].hours = 1;
    tampered.deptSign = { signed: false, name: "", at: "", by: "" };
    const kept = ctx.hrOtSync.preserveSignedReport(edited.next, tampered);
    assert.equal(kept.attachments[0].url, "https://drive.example/scan.pdf");
    assert.equal(kept.rows[0].hours, 5);
    assert.equal(kept.deptSign.signed, true);
    const replaced = ctx.hrOtSync.preserveSignedReport(edited.next, Object.assign({}, tampered, {
      attachments: [{ url: "https://drive.example/new.pdf", title: "new.pdf" }],
    }));
    assert.equal(replaced.attachments.length, 1);
    assert.equal(replaced.attachments[0].url, "https://drive.example/new.pdf");
  });
});
