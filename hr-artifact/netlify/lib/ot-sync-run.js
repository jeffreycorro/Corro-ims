"use strict";

const sync = require("../../public/hr-ot-sync");
const siteReport = require("./site-report");
const { formatManilaIso } = require("./manila");
const { getDoc, listCollection, rest, setDoc } = require("./supabase");

function actorLabel(session) {
  if (!session || typeof session !== "object") return "HR";
  const name = String(session.name || "").trim();
  const email = String(session.email || "").trim();
  if (name && email) return name + " <" + email + ">";
  return email || name || String(session.sub || "HR");
}

async function reportsForDates(dates, io) {
  const want = {};
  (dates || []).forEach(function (d) {
    want[d] = [];
  });
  const list = Object.keys(want);
  if (!list.length) return want;
  let rows;
  try {
    const or = list.map(function (d) {
      return "data->>otDate.eq." + d;
    }).join(",");
    rows = await io.rest({
      method: "GET",
      path: "/rest/v1/docs",
      query: "collection=eq.otreps&select=id,data&or=(" + or + ")",
    });
  } catch (err) {
    rows = await io.listCollection("otreps");
  }
  (rows || []).forEach(function (row) {
    const data = row && row.data && typeof row.data === "object" ? row.data : row;
    if (!data || typeof data !== "object") return;
    const day = sync.dayOf(data.otDate);
    if (!want[day]) return;
    want[day].push(Object.assign({ id: row.id || data.id || "" }, data));
  });
  return want;
}

async function writeBackup(io, sourceId, prior, meta) {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "");
  const id = sourceId + "-" + stamp;
  const payload = {
    sourceCollection: meta.sourceCollection || "daily",
    sourceId: sourceId,
    date: meta.date || "",
    op: meta.op || "",
    at: meta.at || formatManilaIso(),
    by: meta.by || "",
    prior: prior,
  };
  await io.setDoc("otbak", id, payload);
  return { collection: "otbak", id: id };
}

async function loadSettings(io) {
  if (!io || typeof io.getDoc !== "function") return {};
  try {
    const doc = await io.getDoc("meta", "settings");
    return (doc && doc.data) || {};
  } catch (err) {
    return {};
  }
}

async function commitPlan(io, date, reports, meta) {
  const id = sync.dailyDocId(date);
  const first = await io.getDoc("daily", id);
  if (!first || !first.data) {
    return { date: date, missing: true, changed: false, rows: [], backup: null };
  }
  const scope = meta.scope || null;
  const plan = sync.planDaySync(first.data, reports, date, meta.employees || {}, meta.settings || {}, scope);
  if (!plan.changed) {
    return { date: date, missing: false, changed: false, rows: plan.rows, backup: null };
  }
  const backup = await writeBackup(io, id, first.data, {
    date: date,
    op: meta.op || "sync",
    by: meta.by || "",
    at: meta.at,
  });
  const latest = await io.getDoc("daily", id);
  const base = (latest && latest.data) || first.data;
  const again = sync.planDaySync(base, reports, date, meta.employees || {}, meta.settings || {}, scope);
  if (again.changed) await io.setDoc("daily", id, again.next);
  return { date: date, missing: false, changed: true, rows: again.rows, backup: backup };
}

async function runDates(opts) {
  opts = opts || {};
  const dates = opts.dates || [];
  const io = opts.io;
  const by = opts.by || "";
  const at = opts.at || formatManilaIso();
  const reportsByDay = opts.reportsByDay || (await reportsForDates(dates, io));
  const settings = Object.prototype.hasOwnProperty.call(opts, "settings")
    ? (opts.settings || {})
    : await loadSettings(io);
  const rows = [];
  const backups = [];
  const missing = [];
  for (let i = 0; i < dates.length; i++) {
    const date = dates[i];
    const reports = reportsByDay[date] || [];
    if (opts.dryRun) {
      const id = sync.dailyDocId(date);
      const doc = await io.getDoc("daily", id);
      if (!doc || !doc.data) {
        missing.push(date);
        continue;
      }
      const plan = sync.planDaySync(doc.data, reports, date, opts.employees || {}, settings, opts.scope || null);
      plan.rows.forEach(function (row) { rows.push(row); });
      continue;
    }
    const result = await commitPlan(io, date, reports, {
      by: by,
      at: at,
      op: "sync",
      employees: opts.employees || {},
      settings: settings,
      scope: opts.scope || null,
    });
    if (result.missing) missing.push(date);
    (result.rows || []).forEach(function (row) { rows.push(row); });
    if (result.backup) backups.push(Object.assign({ date: date, sourceId: sync.dailyDocId(date) }, result.backup));
  }
  return { dryRun: !!opts.dryRun, rows: rows, backups: backups, missing: missing };
}

async function commitMutation(io, date, spec, mutate) {
  const id = sync.dailyDocId(date);
  const first = await io.getDoc("daily", id);
  if (!first || !first.data) {
    return { error: "No Daily Manpower report for that date.", status: 404 };
  }
  const plan = mutate(first.data);
  if (plan.error) return { error: plan.error, status: 400 };
  if (!plan.changed) {
    return { changed: false, date: date, empId: plan.empId, row: plan.row, backup: null };
  }
  const backup = await writeBackup(io, id, first.data, {
    date: date,
    op: spec.op || "override",
    by: spec.by || "",
    at: spec.at,
  });
  const latest = await io.getDoc("daily", id);
  const again = mutate((latest && latest.data) || first.data);
  if (again.error) return { error: again.error, status: 400 };
  if (again.changed) await io.setDoc("daily", id, again.next);
  return {
    changed: true,
    date: date,
    empId: again.empId,
    row: again.row,
    backup: Object.assign({ date: date, sourceId: id }, backup),
  };
}

async function runOverride(opts) {
  opts = opts || {};
  const at = opts.at || formatManilaIso();
  return commitMutation(opts.io, opts.date, { op: "override", by: opts.by, at: at }, function (data) {
    return sync.applyOverride(data, {
      empId: opts.empId,
      hours: opts.hours,
      reason: opts.reason,
      by: opts.by,
      at: at,
    });
  });
}

async function runClear(opts) {
  opts = opts || {};
  const at = opts.at || formatManilaIso();
  return commitMutation(opts.io, opts.date, { op: "clear-override", by: opts.by, at: at }, function (data) {
    return sync.clearOverride(data, {
      empId: opts.empId,
      reason: opts.reason,
      by: opts.by,
      at: at,
    });
  });
}

async function runReportEdit(opts) {
  opts = opts || {};
  const io = opts.io;
  const at = opts.at || formatManilaIso();
  const by = opts.by || "";
  const reportId = String(opts.reportId || "").trim();
  if (!reportId) return { error: "reportId is required.", status: 400 };
  const settings = Object.prototype.hasOwnProperty.call(opts, "settings")
    ? (opts.settings || {})
    : await loadSettings(io);
  const loaded = await io.getDoc("otreps", reportId);
  const first = loaded && loaded.data;
  if (!first) return { error: "That Morning OT Report is not on file.", status: 404 };
  const spec = {
    empId: opts.empId,
    reason: opts.reason,
    by: by,
    at: at,
  };
  if (Object.prototype.hasOwnProperty.call(opts, "timeFrom")) spec.timeFrom = opts.timeFrom;
  if (Object.prototype.hasOwnProperty.call(opts, "timeTo")) spec.timeTo = opts.timeTo;
  if (Object.prototype.hasOwnProperty.call(opts, "hours")) spec.hours = opts.hours;
  const plan = sync.applyReportOtEdit(first, spec, settings);
  if (plan.error) return { error: plan.error, status: 400 };
  if (!plan.changed) {
    return {
      changed: false,
      reportId: reportId,
      empId: plan.empId,
      date: plan.date,
      row: plan.row,
      entry: null,
      backup: null,
      manpower: [],
      syncError: "",
    };
  }
  const backup = await writeBackup(io, reportId, first, {
    date: plan.date,
    op: "report-edit",
    by: by,
    at: at,
    sourceCollection: "otreps",
  });
  const latest = await io.getDoc("otreps", reportId);
  const base = (latest && latest.data) || first;
  const again = sync.applyReportOtEdit(base, spec, settings);
  if (again.error) return { error: again.error, status: 400 };
  if (again.changed) await io.setDoc("otreps", reportId, again.next);
  const saved = again;
  let syncResult = { rows: [], backups: [], missing: [] };
  let syncError = "";
  if (again.changed) {
    try {
      syncResult = await runDates({
        dates: [saved.date],
        dryRun: false,
        by: by,
        at: at,
        io: io,
        settings: settings,
        /* Only the people on this report. A re-sync must not rebuild
           everyone else's overtime from whatever reports happen to count. */
        scope: {
          empIds: sync.reportEmpIds(again.next),
          sourceReport: reportId,
          at: at,
          by: by,
        },
      });
    } catch (err) {
      syncError = (err && err.message) || "Daily Manpower was not updated.";
    }
  }
  let manpower = [];
  if (again.changed && !syncError) {
    try {
      const day = await io.getDoc("daily", sync.dailyDocId(saved.date));
      manpower = sync.dailyOtPatches(day && day.data);
    } catch (err) {
      syncError = (err && err.message) || "Daily Manpower was not updated.";
    }
  }
  return {
    changed: !!again.changed,
    reportId: reportId,
    empId: saved.empId,
    date: saved.date,
    row: saved.row,
    entry: again.changed ? saved.entry : null,
    backup: Object.assign({ date: saved.date, sourceId: reportId }, backup),
    manpower: manpower,
    sync: {
      rows: syncResult.rows,
      backups: syncResult.backups,
      missing: syncResult.missing,
    },
    syncError: syncError,
  };
}

/* 2026-12-15h: put a person the report left out on a Morning OT Report, then
   bring Daily Manpower in step for the people on that report. Refused when
   the date is in a submitted or approved payroll, when the person is already
   on an OT report that night (two reports would pay twice), and when the
   person is not in the 201. The report as it was goes to otbak first. */
async function runReportAdd(opts) {
  opts = opts || {};
  const io = opts.io;
  const at = opts.at || formatManilaIso();
  const by = opts.by || "";
  const reportId = String(opts.reportId || "").trim();
  if (!reportId) return { error: "reportId is required.", status: 400 };
  const empId = String(opts.empId || "").trim();
  if (!empId) return { error: "Pick the person from the employee list.", status: 400 };
  const loaded = await io.getDoc("otreps", reportId);
  const first = loaded && loaded.data;
  if (!first) return { error: "That Morning OT Report is not on file.", status: 404 };
  const emp = await io.getDoc("employees", empId);
  const person = emp && emp.data;
  if (!person || person.deleted === true || String(person.deleted) === "true") {
    return { error: "That person is not on the employee list.", status: 400 };
  }
  const date = sync.dayOf(first.otDate);
  let runs;
  try {
    runs = await io.listCollection("payruns");
  } catch (err) {
    return { error: "The payroll runs could not be checked. Try again.", status: 503 };
  }
  /* only this person's own payroll: a closed admin run must not stop a
     weekly worker whose week is still open */
  const mine = payKindOf(person);
  const closed = siteReport.lateOtPayrunBlock(date, (runs || []).map(function (r) {
    return r && r.data ? Object.assign({ id: r.id }, r.data) : r;
  }).filter(function (r) { return r && (!r.kind || r.kind === mine); }));
  if (closed) return { error: closed.error.error, code: closed.error.code, status: 409 };
  const sameNight = (await reportsForDates([date], io))[date] || [];
  const other = sameNight.filter(function (rep) {
    return rep.id !== reportId && sync.reportEmpIds(rep).indexOf(empId) >= 0;
  })[0];
  if (other) {
    return { error: String(person.name || "That person") + " is already on the OT report of " + String(other.site || "another site") + " for " + date + ". Change the time there.", status: 409 };
  }
  let onPlan = false;
  if (first.planId && !first.noPlan) {
    const plan = await io.getDoc("otplans", String(first.planId));
    onPlan = !!(plan && plan.data && sync.reportEmpIds(plan.data).indexOf(empId) >= 0);
  }
  const spec = {
    empId: empId, empNo: person.empNo, name: person.name,
    timeFrom: opts.timeFrom, timeTo: opts.timeTo, hours: opts.hours,
    description: opts.description, reason: opts.reason,
    phone: phoneOf(opts.phone), onPlan: onPlan, by: by, at: at,
  };
  const plan = sync.applyReportAdd(first, spec);
  if (plan.error) return { error: plan.error, status: 400 };
  const backup = await writeBackup(io, reportId, first, { date: date, op: "report-add", by: by, at: at, sourceCollection: "otreps" });
  const latest = await io.getDoc("otreps", reportId);
  const again = sync.applyReportAdd((latest && latest.data) || first, spec);
  if (again.error) return { error: again.error, status: 400 };
  await io.setDoc("otreps", reportId, again.next);
  let syncError = "", manpower = [], missing = [];
  try {
    const done = await runDates({
      dates: [date], dryRun: false, by: by, at: at, io: io,
      scope: { empIds: [empId], sourceReport: reportId, at: at, by: by },
    });
    missing = done.missing || [];
    const day = await io.getDoc("daily", sync.dailyDocId(date));
    manpower = sync.dailyOtPatches(day && day.data).filter(function (p) { return p && p.empId === empId; });
  } catch (err) {
    syncError = (err && err.message) || "Daily Manpower was not updated.";
  }
  const settings = await loadSettings(io);
  return {
    changed: true, reportId: reportId, empId: empId, date: date, row: again.row, report: again.next,
    counts: sync.reportCounts(again.next, settings),
    backup: Object.assign({ date: date, sourceId: reportId }, backup),
    manpower: manpower, missing: missing, syncError: syncError,
  };
}

/* the same reading as hr-payroll-sheet.js payKindOf */
function payKindOf(emp) {
  const p = String((emp && emp.payType) || "").toLowerCase();
  if (p === "weekly" || p === "week") return "weekly";
  if (p === "semi" || p === "semi-monthly" || p === "semimonthly") return "semi";
  return String((emp && emp.rateType) || "").toLowerCase() === "monthly" ? "semi" : "weekly";
}

function phoneOf(v) {
  if (!v || typeof v !== "object") return null;
  return { in: String(v.in || "").slice(0, 20), out: String(v.out || "").slice(0, 20) };
}

async function listRange(opts) {
  opts = opts || {};
  const dates = opts.dates || [];
  const io = opts.io;
  const docs = [];
  for (let i = 0; i < dates.length; i++) {
    const id = sync.dailyDocId(dates[i]);
    const doc = await io.getDoc("daily", id);
    if (doc && doc.data) docs.push(Object.assign({ id: id }, doc.data, { date: doc.data.date || dates[i] }));
  }
  const listed = sync.listOverrides(docs);
  let reportEdits = [];
  if (dates.length) {
    const byDay = await reportsForDates(dates, io);
    const reports = [];
    dates.forEach(function (d) {
      (byDay[d] || []).forEach(function (rep) { reports.push(rep); });
    });
    reportEdits = sync.listReportEdits(reports);
  }
  return {
    from: dates[0] || "",
    to: dates[dates.length - 1] || "",
    overrides: listed.overrides,
    reportEdits: reportEdits,
    audit: listed.audit,
    csv: sync.overridesCsv({
      overrides: listed.overrides,
      audit: listed.audit,
      reportEdits: reportEdits,
    }),
  };
}

function defaultIo() {
  return { getDoc: getDoc, setDoc: setDoc, listCollection: listCollection, rest: rest };
}

module.exports = {
  actorLabel: actorLabel,
  defaultIo: defaultIo,
  listRange: listRange,
  reportsForDates: reportsForDates,
  runClear: runClear,
  runDates: runDates,
  runOverride: runOverride,
  runReportAdd: runReportAdd,
  runReportEdit: runReportEdit,
};
