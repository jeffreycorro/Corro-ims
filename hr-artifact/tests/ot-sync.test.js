"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("path");
const vm = require("node:vm");

const sync = require("../public/hr-ot-sync");
const run = require("../netlify/lib/ot-sync-run");
const { createHandler } = require("../netlify/functions/ot-sync");
const { json } = require("../netlify/lib/session");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const dailyFn = fs.readFileSync(path.join(__dirname, "../netlify/functions/ot-sync-daily.js"), "utf8");
const toml = fs.readFileSync(path.join(__dirname, "../netlify.toml"), "utf8");
const dbFn = fs.readFileSync(path.join(__dirname, "../netlify/functions/db.js"), "utf8");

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

function report(extra) {
  return Object.assign({
    id: "r1",
    otDate: "2026-11-26",
    site: "Banawa",
    deptSign: { signed: true, name: "Dept Head", at: "2026-11-27T01:00:00.000Z", by: "Dept" },
    hrSign: { signed: true, name: "HR", at: "2026-11-27T02:00:00.000Z", by: "HR" },
    rows: [{ empId: "e1", empNo: "1401", name: "Cruz, Ana", hours: 2 }],
  }, extra || {});
}

function daily(rows) {
  return {
    id: "d20261126",
    date: "2026-11-26",
    preparedBy: "HR Staff",
    rows: rows || {
      e1: { s: "Present", in: "8:00 AM", out: "7:00 PM", site: "Banawa", ot: 5, r: "" },
    },
  };
}

describe("OT sync rules", () => {
  it("sets OT from a signed Morning OT Report and leaves attendance alone", () => {
    const plan = sync.planDaySync(daily(), [report()], "2026-11-26", {
      e1: { name: "Cruz, Ana" },
    });
    assert.equal(plan.changed, true);
    assert.equal(plan.next.rows.e1.s, "Present");
    assert.equal(plan.next.rows.e1.in, "8:00 AM");
    assert.equal(plan.next.rows.e1.out, "7:00 PM");
    assert.equal(plan.next.rows.e1.site, "Banawa");
    assert.equal(plan.next.rows.e1.ot, 2);
    assert.equal(plan.next.rows.e1.otSynced, 2);
    assert.equal(plan.next.preparedBy, "HR Staff");
    assert.equal(plan.rows[0].employee, "Cruz, Ana");
    assert.equal(plan.rows[0].date, "2026-11-26");
    assert.equal(plan.rows[0].site, "Banawa");
    assert.equal(plan.rows[0].oldHours, 5);
    assert.equal(plan.rows[0].newHours, 2);
    assert.equal(plan.rows[0].syncedHours, 2);
    assert.equal(plan.rows[0].overrideHours, null);
    assert.equal(plan.rows[0].effectiveHours, 2);
    assert.equal(plan.rows[0].overridden, false);
  });

  it("is idempotent once the synced hours are stored", () => {
    const first = sync.planDaySync(daily(), [report()], "2026-11-26");
    const second = sync.planDaySync(first.next, [report()], "2026-11-26");
    assert.equal(second.changed, false);
    assert.equal(second.rows[0].oldHours, 2);
    assert.equal(second.rows[0].newHours, 2);
  });

  it("counts a report when both portal signatures are on, and ignores a scan unless the setting requires it", () => {
    const both = sync.planDaySync(daily(), [report()], "2026-11-26");
    assert.equal(both.rows[0].syncedHours, 2);

    const hrOnly = sync.planDaySync(daily(), [report({ deptSign: { signed: false } })], "2026-11-26");
    assert.equal(hrOnly.rows[0].syncedHours, 0);
    const deptOnly = sync.planDaySync(daily(), [report({ hrSign: { signed: false } })], "2026-11-26");
    assert.equal(deptOnly.rows[0].syncedHours, 0);

    const noScan = sync.planDaySync(daily(), [report()], "2026-11-26", {}, {});
    assert.equal(noScan.rows[0].syncedHours, 2);
    const missingFlag = sync.planDaySync(daily(), [report()], "2026-11-26", {}, { otFormGateWaived: true });
    assert.equal(missingFlag.rows[0].syncedHours, 2);

    const required = { otSignedCopyRequired: true };
    const blocked = sync.planDaySync(daily(), [report()], "2026-11-26", {}, required);
    assert.equal(blocked.rows[0].syncedHours, 0);
    const allowed = sync.planDaySync(
      daily(),
      [report({ signedLink: "https://drive.example/signed.pdf" })],
      "2026-11-26",
      {},
      required
    );
    assert.equal(allowed.rows[0].syncedHours, 2);

    const none = sync.planDaySync(daily(), [], "2026-11-26");
    assert.equal(none.rows[0].newHours, 0);
    const noOt = sync.planDaySync(daily(), [report({ rows: [{ empId: "e1", hours: 4, noOt: true }] })], "2026-11-26");
    assert.equal(noOt.rows[0].syncedHours, 0);
    const whole = sync.planDaySync(daily(), [report({ noOt: true })], "2026-11-26");
    assert.equal(whole.rows[0].syncedHours, 0);
  });

  it("counts one shift once and still adds a later separate span", () => {
    const dup = sync.planDaySync(daily(), [
      report({ id: "p1", rows: [{ empId: "e1", timeFrom: "18:00", timeTo: "22:00", hours: 4 }] }),
      report({ id: "p2", rows: [{ empId: "e1", timeFrom: "18:00", timeTo: "22:00", hours: 4 }] }),
    ], "2026-11-26");
    assert.equal(dup.rows[0].syncedHours, 4);

    const consecutive = sync.planDaySync(daily(), [
      report({ id: "a", rows: [{ empId: "e1", timeFrom: "18:00", timeTo: "22:00", hours: 4 }] }),
      report({ id: "b", rows: [{ empId: "e1", timeFrom: "22:00", timeTo: "23:00", hours: 1 }] }),
    ], "2026-11-26");
    assert.equal(consecutive.rows[0].syncedHours, 5);
  });

  it("matches by employee when that person is on the day at one site only", () => {
    const oneSite = sync.planDaySync(
      daily({ e1: { s: "Present", site: "Banawa", ot: 1 } }),
      [report({ site: "Banawa phase 2" })],
      "2026-11-26"
    );
    assert.equal(oneSite.rows[0].syncedHours, 2);

    const twoSites = sync.planDaySync(
      daily({
        e1: { s: "Present", site: "Banawa", ot: 1 },
        e1b: { empId: "e1", s: "Present", site: "Danlag", ot: 1 },
      }),
      [report({ site: "Danlag" })],
      "2026-11-26"
    );
    const banawa = twoSites.rows.filter(function (r) { return r.empId === "e1"; })[0];
    const danlag = twoSites.rows.filter(function (r) { return r.empId === "e1b"; })[0];
    assert.equal(banawa.syncedHours, 0);
    assert.equal(danlag.syncedHours, 2);
  });

  it("matches employee and site, including a spaced site name", () => {
    const other = sync.planDaySync(
      daily({
        e1: { s: "Present", site: "Danlag", ot: 1 },
        e1b: { empId: "e1", s: "Present", site: "Tawason", ot: 0 },
      }),
      [report()],
      "2026-11-26"
    );
    const danlag = other.rows.filter(function (r) { return r.empId === "e1"; })[0];
    assert.equal(danlag.syncedHours, 0);

    const spaced = sync.planDaySync(
      daily({ e1: { s: "Half Day", site: "DANAO  SPLPA", ot: null, in: "8:00 AM" } }),
      [report({ site: "Danao-SPLPA", rows: [{ empId: "e1", hours: 1.5 }] })],
      "2026-11-26"
    );
    assert.equal(spaced.rows[0].syncedHours, 1.5);
    assert.equal(spaced.next.rows.e1.s, "Half Day");
    assert.equal(spaced.next.rows.e1.in, "8:00 AM");
  });

  it("does not replace an override or its audit", () => {
    const doc = daily({
      e1: {
        s: "Undertime",
        out: "4:00 PM",
        site: "Banawa",
        ot: 4,
        otSynced: 1,
        otOverride: { hours: 4, reason: "Stayed for the pour", by: "Ada Admin <ada@example.com>", at: "2026-11-26T21:00:00+08:00", oldHours: 1 },
        otAudit: [{ at: "2026-11-26T21:00:00+08:00", by: "Ada", oldHours: 1, newHours: 4, reason: "Stayed for the pour", cleared: false }],
      },
    });
    const plan = sync.planDaySync(doc, [report({ rows: [{ empId: "e1", hours: 3 }] })], "2026-11-26");
    assert.equal(plan.next.rows.e1.s, "Undertime");
    assert.equal(plan.next.rows.e1.out, "4:00 PM");
    assert.equal(plan.next.rows.e1.otSynced, 3);
    assert.equal(plan.next.rows.e1.ot, 4);
    assert.equal(plan.next.rows.e1.otOverride.reason, "Stayed for the pour");
    assert.equal(plan.next.rows.e1.otAudit.length, 1);
    assert.equal(plan.rows[0].oldHours, 4);
    assert.equal(plan.rows[0].newHours, 4);
    assert.equal(plan.rows[0].syncedHours, 3);
    assert.equal(plan.rows[0].overrideHours, 4);
    assert.equal(plan.rows[0].effectiveHours, 4);
    assert.equal(plan.rows[0].overridden, true);
  });

  it("stores an override beside the synced value and appends the audit", () => {
    const doc = daily();
    doc.rows.e1.otSynced = 2;
    doc.rows.e1.ot = 2;
    const first = sync.applyOverride(doc, {
      empId: "e1",
      hours: 4,
      reason: "Called back after the report",
      by: "Ada Admin <ada@example.com>",
      at: "2026-12-04T22:10:00+08:00",
    });
    assert.equal(first.error, undefined);
    assert.equal(first.changed, true);
    assert.equal(first.next.rows.e1.s, "Present");
    assert.equal(first.next.rows.e1.ot, 4);
    assert.equal(first.next.rows.e1.otSynced, 2);
    assert.equal(first.next.rows.e1.otOverride.by, "Ada Admin <ada@example.com>");
    assert.equal(first.next.rows.e1.otOverride.oldHours, 2);
    assert.equal(first.next.rows.e1.otAudit.length, 1);
    assert.equal(first.next.rows.e1.otAudit[0].newHours, 4);
    const again = sync.applyOverride(first.next, {
      empId: "e1",
      hours: 4,
      reason: "Called back after the report",
      by: "Ada Admin <ada@example.com>",
      at: "2026-12-04T22:20:00+08:00",
    });
    assert.equal(again.changed, false);
    assert.equal(again.next.rows.e1.otAudit.length, 1);
    const denied = sync.applyOverride(doc, { empId: "e1", hours: 1, reason: "  " });
    assert.match(denied.error, /reason/i);
  });

  it("clears an override back to the synced hours and keeps the audit", () => {
    const doc = daily();
    const saved = sync.applyOverride(doc, {
      empId: "e1", hours: 4, reason: "Extra pour", by: "Ada", at: "2026-12-04T22:00:00+08:00",
    });
    saved.next.rows.e1.otSynced = 2;
    const cleared = sync.clearOverride(saved.next, {
      empId: "e1", reason: "Report was right", by: "Ada", at: "2026-12-04T23:00:00+08:00",
    });
    assert.equal(cleared.next.rows.e1.ot, 2);
    assert.equal(cleared.next.rows.e1.otOverride, undefined);
    assert.equal(cleared.next.rows.e1.otAudit.length, 2);
    assert.equal(cleared.next.rows.e1.otAudit[1].cleared, true);
    assert.equal(cleared.next.rows.e1.s, "Present");
  });

  it("lists overrides and audit rows for approval", () => {
    const doc = daily();
    const saved = sync.applyOverride(doc, {
      empId: "e1", hours: 0, reason: "No OT that night", by: "Ada", at: "2026-12-04T22:00:00+08:00",
    });
    const listed = sync.listOverrides([saved.next]);
    assert.equal(listed.overrides.length, 1);
    assert.equal(listed.overrides[0].employee, "e1");
    assert.equal(listed.overrides[0].overrideHours, 0);
    assert.equal(listed.overrides[0].effectiveHours, 0);
    assert.equal(listed.audit.length, 1);
    assert.match(sync.overridesCsv(listed), /No OT that night/);
  });
});

describe("save path keeps attendance and drops typed OT", () => {
  it("preserves status, time, and reason while restoring stored OT", () => {
    const existing = {
      date: "2026-11-26",
      log: [{ n: 1 }],
      rows: {
        e1: {
          s: "Present", in: "8:00 AM", site: "Banawa", ot: 2, otSynced: 2,
          otAudit: [{ reason: "kept" }],
        },
      },
    };
    const incoming = {
      date: "2026-11-26",
      log: [{ n: 2, why: "marked absent" }],
      rows: {
        e1: { s: "Absent", in: "", out: "", r: "sick", site: "Banawa", ot: 9, day: 0 },
        e2: { s: "Present/Late", in: "8:20 AM", ot: 4, site: "Banawa" },
      },
    };
    const kept = sync.preserveDailyOt(existing, incoming);
    assert.equal(kept.rows.e1.s, "Absent");
    assert.equal(kept.rows.e1.in, "");
    assert.equal(kept.rows.e1.r, "sick");
    assert.equal(kept.rows.e1.day, 0);
    assert.equal(kept.rows.e1.ot, 2);
    assert.equal(kept.rows.e1.otSynced, 2);
    assert.equal(kept.rows.e1.otAudit[0].reason, "kept");
    assert.equal(kept.rows.e2.s, "Present/Late");
    assert.equal(kept.rows.e2.in, "8:20 AM");
    assert.equal(kept.rows.e2.ot, undefined);
    assert.equal(kept.log[0].why, "marked absent");
    assert.equal(kept.rows.e3, undefined);
  });
});

describe("sync runner", () => {
  it("dry-run returns rows and does not write or back up", async () => {
    const calls = [];
    const result = await run.runDates({
      dates: ["2026-11-26"],
      dryRun: true,
      io: {
        async getDoc() {
          return { data: daily() };
        },
        async setDoc() { calls.push("set"); },
        async backup() { calls.push("backup"); },
      },
      reportsByDay: { "2026-11-26": [report()] },
    });
    assert.equal(result.dryRun, true);
    assert.equal(result.rows[0].newHours, 2);
    assert.equal(result.backups.length, 0);
    assert.deepEqual(calls, []);
  });

  it("backs up the prior day, then writes only OT onto the latest attendance", async () => {
    let reads = 0;
    let backupPrior = null;
    let written = null;
    const result = await run.runDates({
      dates: ["2026-11-26"],
      dryRun: false,
      by: "scheduled",
      io: {
        async getDoc(collection) {
          if (collection === "meta") return { data: {} };
          reads += 1;
          if (reads === 1) return { data: daily() };
          return {
            data: daily({
              e1: { s: "Absent", in: "", r: "sick", site: "Banawa", ot: 5 },
            }),
          };
        },
        async setDoc(collection, id, data) {
          if (collection === "otbak") {
            backupPrior = data.prior;
            return;
          }
          written = { id: id, data: data };
        },
      },
      reportsByDay: { "2026-11-26": [report()] },
    });
    assert.equal(result.backups.length, 1);
    assert.equal(result.backups[0].collection, "otbak");
    assert.equal(backupPrior.rows.e1.s, "Present");
    assert.equal(backupPrior.rows.e1.ot, 5);
    assert.equal(written.data.rows.e1.s, "Absent");
    assert.equal(written.data.rows.e1.r, "sick");
    assert.equal(written.data.rows.e1.ot, 2);
    assert.equal(written.data.rows.e1.otSynced, 2);
  });
});

describe("manual endpoint", () => {
  it("requires a session and passes a dry run through", async () => {
    const seen = [];
    const handler = createHandler({
      session: {
        json: json,
        requireSession(event) {
          if (!event.headers || !event.headers.cookie) {
            const err = new Error("Authentication required");
            err.statusCode = 401;
            throw err;
          }
          return { email: "ada@example.com", name: "Ada Admin", role: "hr", sub: "u1" };
        },
      },
      run: {
        actorLabel() { return "Ada Admin <ada@example.com>"; },
        defaultIo() { return {}; },
        async runDates(opts) {
          seen.push(opts);
          return {
            rows: [{
              employee: "Cruz, Ana", empId: "e1", date: "2026-11-26", site: "Banawa",
              oldHours: 5, newHours: 2, syncedHours: 2, overrideHours: null,
              effectiveHours: 2, overridden: false,
            }],
            backups: [],
            missing: [],
          };
        },
      },
    });
    const denied = await handler({ httpMethod: "POST", body: JSON.stringify({ op: "dry-run", from: "2026-11-26", to: "2026-12-02" }) });
    assert.equal(denied.statusCode, 401);
    const ok = await handler({
      httpMethod: "POST",
      headers: { cookie: "hr_session=test" },
      body: JSON.stringify({ op: "dry-run", from: "2026-11-26", to: "2026-12-02" }),
    });
    assert.equal(ok.statusCode, 200);
    const body = JSON.parse(ok.body);
    assert.equal(body.dryRun, true);
    assert.equal(body.rows.length, 1);
    assert.equal(seen[0].dryRun, true);
    assert.equal(seen[0].dates[0], "2026-11-26");
    assert.equal(seen[0].dates[6], "2026-12-02");
    assert.equal(body.rows[0].employee, "Cruz, Ana");
  });

  it("requires a session for a signed-report edit", async () => {
    const seen = [];
    const handler = createHandler({
      session: {
        json: json,
        requireSession(event) {
          if (!event.headers || !event.headers.cookie) {
            const err = new Error("Authentication required");
            err.statusCode = 401;
            throw err;
          }
          return { email: "ada@example.com", name: "Ada Admin", role: "hr", sub: "u1" };
        },
      },
      run: {
        actorLabel() { return "Ada Admin <ada@example.com>"; },
        defaultIo() { return {}; },
        async runReportEdit(opts) {
          seen.push(opts);
          return {
            changed: true,
            reportId: opts.reportId,
            empId: opts.empId,
            date: "2026-11-26",
            row: { empId: "e1", hours: 3, otEditLog: [{ reason: opts.reason }] },
            entry: { reason: opts.reason, by: opts.by },
            backup: { collection: "otbak", id: "otr1-1" },
            manpower: [],
            syncError: "",
          };
        },
      },
    });
    const denied = await handler({
      httpMethod: "POST",
      body: JSON.stringify({ op: "edit-report", reportId: "otr1", empId: "e1", hours: 3, reason: "Clock was wrong" }),
    });
    assert.equal(denied.statusCode, 401);
    const ok = await handler({
      httpMethod: "POST",
      headers: { cookie: "hr_session=test" },
      body: JSON.stringify({
        op: "edit-report", reportId: "otr1", empId: "e1",
        timeFrom: "18:00", timeTo: "21:00", hours: "3", reason: "Clock was wrong",
      }),
    });
    assert.equal(ok.statusCode, 200);
    const body = JSON.parse(ok.body);
    assert.equal(body.op, "edit-report");
    assert.equal(body.changed, true);
    assert.equal(body.backupCollection, "otbak");
    assert.equal(seen[0].by, "Ada Admin <ada@example.com>");
    assert.equal(seen[0].timeFrom, "18:00");
    assert.equal(seen[0].hours, "3");
    assert.equal(seen[0].reason, "Clock was wrong");
  });
});

describe("portal wiring", () => {
  it("locks only OT and schedules the Manila night sync", () => {
    assert.match(extractFunction(html, "otEntryBox"), /readonly/);
    assert.match(extractFunction(html, "otEntryBox"), /data-otoverride/);
    assert.match(html, /A reason is required/);
    assert.match(html, /Absent, late, half day, undertime/);
    assert.match(extractFunction(html, "dailyCollect"), /data-dms/);
    assert.doesNotMatch(extractFunction(html, "dailyCollect"), /data-dmot/);
    assert.match(extractFunction(html, "payrollOtParts"), /eff.kind==="override"/);
    assert.match(dailyFn, /0 14 \* \* \*/);
    assert.match(toml, /schedule = "0 14 \* \* \*"/);
    const ctx = {};
    vm.runInNewContext(extractFunction(html, "dailyOtEffective"), ctx);
    function plain(v) { return JSON.parse(JSON.stringify(v)); }
    const row = { ot: 9, otSynced: 2, otOverride: { hours: 4 }, s: "Absent" };
    assert.deepEqual(plain(ctx.dailyOtEffective(row)), plain(sync.effectiveOt(row)));
    const syncedOnly = { ot: 9, otSynced: 0, s: "Present/Late" };
    assert.deepEqual(plain(ctx.dailyOtEffective(syncedOnly)), plain(sync.effectiveOt(syncedOnly)));
    const pay = {};
    vm.runInNewContext(
      extractFunction(html, "dailyOtEffective") + "\n" + extractFunction(html, "payrollOtParts"),
      pay
    );
    const override = pay.payrollOtParts({ date: "2026-11-26" }, "e1", row);
    assert.equal(override.hours, 4);
    assert.equal(override.source, "override");
    const cell = pay.payrollOtParts({ date: "2026-11-26" }, "e1", { ot: 1.5, s: "Absent", in: "8:20 AM" });
    assert.equal(cell.hours, 1.5);
    assert.equal(cell.source, "manual");
    assert.match(extractFunction(html, "otReportPeopleHtml"), /Edit OT/);
    assert.match(extractFunction(html, "otReportEditLogHtml"), /edited/);
    assert.match(extractFunction(html, "openOtReportHourEdit"), /edit-report/);
    assert.match(extractFunction(html, "openOtReportHourEdit"), /A reason is required/);
    assert.match(html, /data-ot-edit/);
    assert.match(dbFn, /preserveSignedReport/);
  });
});

describe("signed Morning OT Report edit", () => {
  function signedReport(extra) {
    return report(Object.assign({
      id: "otr1",
      signedLink: "https://drive.example/signed.pdf",
      rows: [
        { empId: "e1", empNo: "1401", name: "Cruz, Ana", hours: 2, timeFrom: "18:00", timeTo: "20:00", description: "Pour" },
        { empId: "e2", empNo: "1402", name: "Santos, Ben", hours: 1, timeFrom: "18:00", timeTo: "19:00", description: "Cure" },
      ],
    }, extra || {}));
  }

  it("changes one person's hours, keeps the other person, and leaves both signatures", () => {
    const src = signedReport();
    const before = JSON.stringify(src);
    const edited = sync.applyReportOtEdit(src, {
      empId: "e1",
      timeFrom: "18:00",
      timeTo: "22:00",
      hours: 5,
      reason: "Stayed for the second pour",
      by: "Ada Admin <ada@example.com>",
      at: "2026-12-04T22:10:00+08:00",
    });
    assert.equal(edited.error, undefined);
    assert.equal(edited.changed, true);
    assert.equal(JSON.stringify(src), before);
    assert.deepEqual(edited.next.deptSign, src.deptSign);
    assert.deepEqual(edited.next.hrSign, src.hrSign);
    assert.equal(edited.next.signedLink, src.signedLink);
    assert.equal(edited.next.rows[0].hours, 5);
    assert.equal(edited.next.rows[0].timeTo, "22:00");
    assert.equal(edited.next.rows[0].description, "Pour");
    assert.equal(edited.next.rows[1].hours, 1);
    assert.equal(edited.next.rows[1].description, "Cure");
    assert.equal(edited.next.rows[1].otEditLog, undefined);
    const log = edited.next.rows[0].otEditLog;
    assert.equal(log.length, 1);
    assert.equal(log[0].by, "Ada Admin <ada@example.com>");
    assert.equal(log[0].at, "2026-12-04T22:10:00+08:00");
    assert.equal(log[0].reason, "Stayed for the second pour");
    assert.equal(log[0].oldStart, "18:00");
    assert.equal(log[0].oldEnd, "20:00");
    assert.equal(log[0].oldHours, 2);
    assert.equal(log[0].newStart, "18:00");
    assert.equal(log[0].newEnd, "22:00");
    assert.equal(log[0].newHours, 5);
    assert.equal(edited.row.otEditLog.length, 1);
  });

  it("uses typed hours when they are more than 0, otherwise the clock span", () => {
    const typed = sync.applyReportOtEdit(signedReport(), {
      empId: "e1", timeFrom: "18:00", timeTo: "22:00", hours: 3, reason: "Typed wins", by: "Ada", at: "t",
    });
    assert.equal(typed.entry.newHours, 3);
    assert.equal(typed.next.rows[0].timeTo, "22:00");

    const clock = sync.applyReportOtEdit(signedReport(), {
      empId: "e1", timeFrom: "22:00", timeTo: "02:00", hours: "", reason: "Overnight", by: "Ada", at: "t",
    });
    assert.equal(clock.next.rows[0].hours, "");
    assert.equal(clock.entry.oldHours, 2);
    assert.equal(clock.entry.newHours, 4);

    const same = sync.applyReportOtEdit(signedReport(), {
      empId: "e1", timeFrom: "18:00", timeTo: "20:00", hours: 2, reason: "No change", by: "Ada", at: "t",
    });
    assert.equal(same.changed, false);
    assert.equal(same.entry, null);
  });

  it("requires a reason and a signed report", () => {
    const denied = sync.applyReportOtEdit(signedReport(), { empId: "e1", hours: 1, reason: "  " });
    assert.match(denied.error, /reason/i);
    const open = sync.applyReportOtEdit(signedReport({ hrSign: { signed: false } }), {
      empId: "e1", hours: 4, reason: "Too late",
    });
    assert.match(open.error, /signed/i);
    const scan = sync.applyReportOtEdit(signedReport({ signedLink: "" }), {
      empId: "e1", hours: 4, reason: "Needs the scan",
    }, { otSignedCopyRequired: true });
    assert.match(scan.error, /signed/i);
    const badTime = sync.applyReportOtEdit(signedReport(), {
      empId: "e1", timeFrom: "noonish", hours: 1, reason: "Bad clock",
    });
    assert.match(badTime.error, /OT start/);
  });

  it("keeps signatures and the edited hours when a later save tries to clear them", () => {
    const edited = sync.applyReportOtEdit(signedReport(), {
      empId: "e1", hours: 5, timeFrom: "18:00", timeTo: "23:00", reason: "Pour", by: "Ada", at: "t",
    });
    const tampered = JSON.parse(JSON.stringify(edited.next));
    tampered.deptSign = { signed: false, name: "", at: "", by: "" };
    tampered.hrSign = { signed: false, name: "", at: "", by: "" };
    tampered.signedLink = "";
    delete tampered.rows[0].otEditLog;
    tampered.rows[0].hours = 1;
    tampered.rows[0].timeTo = "19:00";
    tampered.rows[0].description = "Note added";
    const kept = sync.preserveSignedReport(edited.next, tampered);
    assert.equal(kept.deptSign.signed, true);
    assert.equal(kept.hrSign.signed, true);
    assert.equal(kept.signedLink, "https://drive.example/signed.pdf");
    assert.equal(kept.rows[0].hours, 5);
    assert.equal(kept.rows[0].timeTo, "23:00");
    assert.equal(kept.rows[0].description, "Note added");
    assert.equal(kept.rows[0].otEditLog.length, 1);
    assert.equal(kept.rows[1].hours, 1);
    const open = sync.preserveSignedReport(
      { deptSign: { signed: false }, hrSign: { signed: true }, rows: [{ empId: "e1", hours: 2 }] },
      { deptSign: { signed: true }, hrSign: { signed: true }, rows: [{ empId: "e1", hours: 9 }] }
    );
    assert.equal(open.rows[0].hours, 9);
  });

  it("lists a report edit beside a Daily Manpower override", () => {
    const edited = sync.applyReportOtEdit(signedReport(), {
      empId: "e1", hours: 4, reason: "Clock was wrong", by: "Ada", at: "2026-12-04T22:00:00+08:00",
    });
    const doc = daily();
    const saved = sync.applyOverride(doc, {
      empId: "e1", hours: 0, reason: "No OT that night", by: "Ada", at: "2026-12-04T22:00:00+08:00",
    });
    const manpower = sync.listOverrides([saved.next]);
    const reportEdits = sync.listReportEdits([edited.next]);
    assert.equal(manpower.overrides[0].type, "Daily Manpower override");
    assert.equal(reportEdits.length, 1);
    assert.equal(reportEdits[0].type, "report edit");
    assert.equal(reportEdits[0].reportId, "otr1");
    assert.equal(reportEdits[0].employee, "Cruz, Ana");
    assert.equal(reportEdits[0].oldHours, 2);
    assert.equal(reportEdits[0].newHours, 4);
    assert.equal(reportEdits[0].reason, "Clock was wrong");
    const csv = sync.overridesCsv({
      overrides: manpower.overrides,
      audit: manpower.audit,
      reportEdits: reportEdits,
    });
    assert.match(csv, /Daily Manpower override/);
    assert.match(csv, /report edit/);
    assert.match(csv, /Clock was wrong/);
    assert.match(csv, /No OT that night/);
  });

  it("backs up the report, then syncs the date without removing an override", async () => {
    const src = signedReport();
    const store = {
      otreps: { otr1: { data: src } },
      daily: { d20261126: { data: daily({
        e1: {
          s: "Present", site: "Banawa", ot: 4, otSynced: 2,
          otOverride: { hours: 4, reason: "Stayed for the pour", by: "Ada", at: "t", oldHours: 2 },
          otAudit: [{ reason: "kept" }],
        },
      }) } },
      otbak: {},
      meta: { settings: { data: {} } },
    };
    const backups = [];
    const io = {
      async getDoc(collection, id) {
        const hit = store[collection] && store[collection][id];
        return hit ? { id: id, data: JSON.parse(JSON.stringify(hit.data)) } : null;
      },
      async setDoc(collection, id, data) {
        const copy = JSON.parse(JSON.stringify(data));
        if (collection === "otbak") backups.push(copy);
        store[collection][id] = { data: copy };
      },
      async listCollection(collection) {
        return Object.keys(store[collection] || {}).map(function (id) {
          return { id: id, data: JSON.parse(JSON.stringify(store[collection][id].data)) };
        });
      },
    };
    const result = await run.runReportEdit({
      reportId: "otr1",
      empId: "e1",
      timeFrom: "18:00",
      timeTo: "22:00",
      hours: 3,
      reason: "Clock was wrong",
      by: "Ada Admin <ada@example.com>",
      at: "2026-12-04T22:30:00+08:00",
      io: io,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.changed, true);
    assert.equal(result.backup.collection, "otbak");
    assert.equal(backups[0].sourceCollection, "otreps");
    assert.equal(backups[0].prior.rows[0].hours, 2);
    assert.equal(backups[0].prior.deptSign.signed, true);
    const saved = store.otreps.otr1.data;
    assert.equal(saved.rows[0].hours, 3);
    assert.equal(saved.rows[1].hours, 1);
    assert.equal(saved.deptSign.signed, true);
    assert.equal(saved.hrSign.signed, true);
    assert.equal(saved.rows[0].otEditLog[0].newHours, 3);
    assert.equal(store.daily.d20261126.data.rows.e1.s, "Present");
    assert.equal(store.daily.d20261126.data.rows.e1.otSynced, 3);
    assert.equal(store.daily.d20261126.data.rows.e1.ot, 4);
    assert.equal(store.daily.d20261126.data.rows.e1.otOverride.reason, "Stayed for the pour");
    assert.equal(store.daily.d20261126.data.rows.e1.otAudit[0].reason, "kept");
    const patch = result.manpower.filter(function (p) { return p.empId === "e1"; })[0];
    assert.equal(patch.otSynced, 3);
    assert.equal(patch.ot, 4);
    const listed = await run.listRange({ dates: ["2026-11-26"], io: io });
    assert.equal(listed.reportEdits.length, 1);
    assert.equal(listed.reportEdits[0].type, "report edit");
    assert.equal(listed.overrides.length, 1);
    assert.match(listed.csv, /report edit/);
  });
});
