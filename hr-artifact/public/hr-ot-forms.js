/**
 * Afternoon OT Plan and Morning OT Report.
 * Loaded before the in-page engine. Does not rewrite payroll, attendance,
 * *Touched overrides, or old OT requests.
 *
 * Planned hours are not reported OT. Only Morning Report rows that are not
 * marked No OT count. Daily Manpower OT remains the number payroll pays.
 * Old OT requests are not read here.
 */
"use strict";

var HR_OT_CANCEL_REASONS = ["Weather", "Materials/Equipment", "Other"];

function hrOtState(ctx) {
  if (ctx && ctx.S) return ctx.S;
  if (typeof S !== "undefined" && S) return S;
  return { employees: {}, daily: {}, otplans: {}, otreps: {}, settings: {} };
}

function hrOtClone(v) {
  return JSON.parse(JSON.stringify(v == null ? null : v));
}

function hrOtPlans(ctx) {
  var S = hrOtState(ctx);
  return Object.keys(S.otplans || {}).map(function (id) {
    var p = S.otplans[id];
    if (!p || typeof p !== "object") return null;
    return p.id ? p : Object.assign({ id: id }, p);
  }).filter(Boolean);
}

function hrOtReports(ctx) {
  var S = hrOtState(ctx);
  return Object.keys(S.otreps || {}).map(function (id) {
    var p = S.otreps[id];
    if (!p || typeof p !== "object") return null;
    return p.id ? p : Object.assign({ id: id }, p);
  }).filter(Boolean);
}

function hrOtDay(v) {
  return String(v || "").slice(0, 10);
}

function hrOtInWindow(date, ctx) {
  var d = hrOtDay(date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  if (typeof payAuditInWindow === "function") return payAuditInWindow(d, ctx || {});
  if (ctx && ctx.from && d < hrOtDay(ctx.from)) return false;
  if (ctx && ctx.to && d > hrOtDay(ctx.to)) return false;
  return true;
}

function hrOtDates(from, to) {
  var a = hrOtDay(from), b = hrOtDay(to || from);
  if (typeof otEachDate === "function") return otEachDate(a, b);
  var out = [];
  if (!a || !b || a > b) return out;
  var d = a, guard = 0;
  while (d <= b && guard < 400) {
    out.push(d);
    var t = new Date(d + "T00:00:00");
    t.setDate(t.getDate() + 1);
    d = t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0");
    guard++;
  }
  return out;
}

function hrOtSiteList(sites) {
  var names = [], seen = {};
  (sites || []).forEach(function (s) {
    var name = String(s || "").trim();
    if (!name || seen[name]) return;
    seen[name] = 1;
    names.push(name);
  });
  if (!seen.Banawa) names.push("Banawa");
  names.sort(function (a, b) {
    return String(a).localeCompare(String(b), "en", { numeric: true, sensitivity: "variant" });
  });
  return names;
}

function hrOtClockMinutes(v) {
  if (typeof clockMinutes === "function") {
    var got = clockMinutes(v);
    if (got != null) return got;
  }
  var s = String(v || "").trim();
  if (!s) return null;
  var ampm = /am|pm/i.exec(s);
  var hm = /(\d{1,2})(?::(\d{2}))?/.exec(s);
  if (!hm) return null;
  var h = Number(hm[1]), mi = Number(hm[2] || 0);
  if (ampm) {
    var ap = ampm[0].toLowerCase();
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
  }
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}

function hrOtClockHours(from, to) {
  if (typeof otHoursFromClock === "function") {
    var n = otHoursFromClock(from, to);
    if (n != null && n > 0) return n;
  }
  var a = hrOtClockMinutes(from), b = hrOtClockMinutes(to);
  if (a == null || b == null || a === b) return 0;
  var mins = b - a;
  if (mins < 0) mins += 1440;
  return Math.round((mins / 60) * 100) / 100;
}

function hrOtNum(v) {
  if (v == null || String(v).trim() === "") return null;
  var n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/* Typed hours win. Otherwise the clock span, including overnight. */
function hrOtHoursOf(row) {
  if (!row) return 0;
  var typed = row.hours != null && String(row.hours).trim() !== "" ? row.hours : row.expectedHours;
  var n = hrOtNum(typed);
  if (n != null && n > 0) return n;
  var c = hrOtClockHours(row.timeFrom, row.timeTo);
  return c > 0 ? c : 0;
}

/* Read rows for display and checks. A saved one-employee record may be a
   single rows entry, or the older shape with empId on the document and no
   rows array. This does not write the document back. */
function hrOtRowsOf(doc) {
  var rows = [];
  if (!doc || typeof doc !== "object") return rows;
  var raw = doc.rows;
  if (raw && !Array.isArray(raw) && typeof raw === "object") raw = [raw];
  if (Array.isArray(raw) && raw.length) {
    raw.forEach(function (r) {
      if (!r) return;
      if (typeof r === "string") rows.push({ empId: r });
      else rows.push(Object.assign({}, r));
    });
    if (rows.length) return rows;
  }
  if (!doc.empId) return rows;
  rows.push({
    empId: doc.empId,
    empNo: doc.empNo || "",
    name: doc.name || "",
    task: doc.task || "",
    reason: doc.reason || "",
    description: doc.description || "",
    expectedHours: doc.expectedHours,
    hours: doc.hours,
    timeFrom: doc.timeFrom || "",
    timeTo: doc.timeTo || "",
    noOt: !!doc.noOt,
    noOtReason: doc.noOtReason || "",
    noOtNote: doc.noOtNote || "",
    notInPlanReason: doc.notInPlanReason || "",
    proof: Array.isArray(doc.proof) ? doc.proof.slice() : [],
    otEditLog: Array.isArray(doc.otEditLog) ? doc.otEditLog.slice() : []
  });
  return rows;
}

/* Add several roster ids as their own rows. Skips blanks and anyone already
   on the form. Does not mutate the rows it was given. */
function hrOtAppendEmployees(rows, ids, blank) {
  var out = hrOtRowsOf({ rows: rows || [] });
  var seen = {};
  out.forEach(function (r) { if (r && r.empId) seen[r.empId] = 1; });
  (ids || []).forEach(function (id) {
    id = String(id || "").trim();
    if (!id || seen[id]) return;
    seen[id] = 1;
    var row = Object.assign({}, blank || {});
    row.empId = id;
    if (Array.isArray(row.proof)) row.proof = [];
    out.push(row);
  });
  return out;
}

function hrOtFindPlan(id, ctx) {
  if (!id) return null;
  var S = hrOtState(ctx);
  var p = (S.otplans || {})[id];
  if (p) return p.id ? p : Object.assign({ id: id }, p);
  var hit = null;
  hrOtPlans(ctx).forEach(function (plan) { if (!hit && plan.id === id) hit = plan; });
  return hit;
}

function hrOtEmpOnPlan(plan, empId) {
  if (!plan || !empId) return false;
  return hrOtRowsOf(plan).some(function (r) { return r && r.empId === empId; });
}

function hrOtPersonNotOnPlan(report, empId, ctx) {
  if (!report || !empId) return false;
  if (report.noPlan || !report.planId) return true;
  var plan = hrOtFindPlan(report.planId, ctx);
  if (!plan) return true;
  return !hrOtEmpOnPlan(plan, empId);
}

function hrOtOnRoster(empId, ctx) {
  var S = hrOtState(ctx);
  return !!(empId && S.employees && S.employees[empId]);
}

function hrOtActiveRoster(ctx) {
  if (typeof atWork === "function" && !(ctx && ctx.roster)) {
    try {
      var live = atWork();
      if (Array.isArray(live)) return live.filter(Boolean);
    } catch (e) {}
  }
  if (ctx && Array.isArray(ctx.roster)) return ctx.roster.filter(Boolean);
  var S = hrOtState(ctx);
  return Object.keys(S.employees || {}).map(function (id) { return S.employees[id]; }).filter(Boolean);
}

function hrOtPrepareReport(report, ctx) {
  var next = hrOtClone(report || {});
  next.rows = hrOtRowsOf(next).map(function (r) { return Object.assign({}, r); });
  if (next.noOt) {
    next.rows.forEach(function (r) {
      r.noOt = true;
      r.noOtReason = r.noOtReason || next.noOtReason || "";
      r.noOtNote = r.noOtNote || next.noOtNote || "";
    });
  }
  next.rows.forEach(function (r) {
    r.notInPlan = hrOtPersonNotOnPlan(next, r.empId, ctx);
  });
  return next;
}

function hrOtReasonOk(reason, note) {
  if (HR_OT_CANCEL_REASONS.indexOf(reason) < 0) return "Choose Weather, Materials/Equipment, or Other.";
  if (reason === "Other" && !String(note || "").trim()) return "Other needs a note.";
  return "";
}

function hrOtValidatePlan(plan, ctx) {
  var errors = [];
  plan = plan || {};
  if (!hrOtDay(plan.otDate)) errors.push("Choose the OT date.");
  if (!String(plan.site || "").trim()) errors.push("Choose the site.");
  if (!String(plan.deptHead || "").trim()) errors.push("Name the department head.");
  if (!hrOtRowsOf(plan).length) errors.push("Add at least one employee from the roster.");
  var seen = {};
  hrOtRowsOf(plan).forEach(function (r, i) {
    var n = i + 1;
    if (!r || !r.empId) { errors.push("Row " + n + " needs an employee from the roster."); return; }
    if (seen[r.empId]) errors.push("Row " + n + " repeats an employee. One row each.");
    seen[r.empId] = 1;
    if (!hrOtOnRoster(r.empId, ctx)) errors.push("Row " + n + " is not on the roster.");
    if (!String(r.task || "").trim()) errors.push("Row " + n + " needs the task.");
    if (!String(r.reason || "").trim()) errors.push("Row " + n + " needs the reason.");
    if (!r.noOt && !(hrOtHoursOf(r) > 0)) errors.push("Row " + n + " needs expected hours or a time range.");
  });
  return { ok: errors.length === 0, errors: errors, plan: plan };
}

function hrOtValidateReport(report, ctx) {
  var next = hrOtPrepareReport(report, ctx);
  var errors = [];
  if (!hrOtDay(next.otDate)) errors.push("Choose the OT date.");
  if (!hrOtDay(next.reportDate)) errors.push("Choose the report date.");
  if (!next.noPlan && !next.planId) errors.push("Link an Afternoon Plan, or mark this report as no plan.");
  if (next.noOt) {
    var whole = hrOtReasonOk(next.noOtReason, next.noOtNote);
    if (whole) errors.push("No OT for the whole plan: " + whole);
  }
  if (!hrOtRowsOf(next).length) errors.push("Add at least one employee from the roster.");
  var seen = {};
  hrOtRowsOf(next).forEach(function (r, i) {
    var n = i + 1;
    if (!r || !r.empId) { errors.push("Row " + n + " needs an employee from the roster."); return; }
    if (seen[r.empId]) errors.push("Row " + n + " repeats an employee. One row each.");
    seen[r.empId] = 1;
    if (!hrOtOnRoster(r.empId, ctx)) errors.push("Row " + n + " is not on the roster.");
    if (r.notInPlan && !String(r.notInPlanReason || "").trim()) {
      errors.push("Row " + n + " is not on the Afternoon Plan. A reason is required.");
    }
    if (r.noOt || next.noOt) {
      var why = hrOtReasonOk(r.noOtReason || next.noOtReason, r.noOtNote || next.noOtNote);
      if (why) errors.push("Row " + n + " No OT: " + why);
    } else {
      if (!(hrOtHoursOf(r) > 0)) errors.push("Row " + n + " needs actual hours or a time range, or No OT.");
      if (!String(r.description || "").trim()) errors.push("Row " + n + " needs a description of what happened.");
    }
  });
  return { ok: errors.length === 0, errors: errors, report: next };
}

function hrOtDescribeChange(before, after) {
  before = before || {};
  after = after || {};
  var bits = [];
  function ch(label, a, b) {
    if (String(a || "") === String(b || "")) return;
    bits.push(label + ": " + (a || "—") + " → " + (b || "—"));
  }
  ch("OT date", before.otDate, after.otDate);
  ch("Report date", before.reportDate, after.reportDate);
  ch("Site", before.site, after.site);
  ch("Department", before.department, after.department);
  ch("Department head", before.deptHead, after.deptHead);
  ch("Plan", before.planId, after.planId);
  if (!!before.noPlan !== !!after.noPlan) bits.push(after.noPlan ? "Marked no plan" : "Linked to a plan");
  if (!!before.noOt !== !!after.noOt) bits.push(after.noOt ? "Marked whole plan No OT" : "Cleared whole plan No OT");
  ch("No OT reason", before.noOtReason, after.noOtReason);
  ch("No OT note", before.noOtNote, after.noOtNote);
  var bmap = {}, amap = {};
  hrOtRowsOf(before).forEach(function (r) { if (r && r.empId) bmap[r.empId] = r; });
  hrOtRowsOf(after).forEach(function (r) { if (r && r.empId) amap[r.empId] = r; });
  Object.keys(amap).forEach(function (id) {
    if (!bmap[id]) bits.push("Added " + (amap[id].name || id));
  });
  Object.keys(bmap).forEach(function (id) {
    if (!amap[id]) bits.push("Removed " + (bmap[id].name || id));
  });
  Object.keys(amap).forEach(function (id) {
    if (!bmap[id]) return;
    var a = amap[id], b = bmap[id], who = a.name || b.name || id;
    if (String(b.expectedHours == null ? "" : b.expectedHours) !== String(a.expectedHours == null ? "" : a.expectedHours)) {
      bits.push("Expected hours for " + who + ": " + (b.expectedHours || "—") + " → " + (a.expectedHours || "—"));
    }
    if (String(b.hours == null ? "" : b.hours) !== String(a.hours == null ? "" : a.hours)) {
      bits.push("Hours for " + who + ": " + (b.hours || "—") + " → " + (a.hours || "—"));
    }
    if ((b.timeFrom || "") !== (a.timeFrom || "") || (b.timeTo || "") !== (a.timeTo || "")) {
      bits.push("Time for " + who + ": " + (b.timeFrom || "—") + "–" + (b.timeTo || "—") + " → " + (a.timeFrom || "—") + "–" + (a.timeTo || "—"));
    }
    if ((b.task || "") !== (a.task || "")) bits.push("Task for " + who + " changed");
    if ((b.reason || "") !== (a.reason || "")) bits.push("Reason for " + who + " changed");
    if ((b.description || "") !== (a.description || "")) bits.push("Description for " + who + " changed");
    if (!!b.noOt !== !!a.noOt) bits.push(a.noOt ? ("No OT for " + who) : ("Cleared No OT for " + who));
    if ((b.noOtReason || "") !== (a.noOtReason || "")) bits.push("No OT reason for " + who + ": " + (a.noOtReason || "—"));
    if ((b.notInPlanReason || "") !== (a.notInPlanReason || "")) bits.push("Not-in-plan reason for " + who + " changed");
  });
  var bs = before.deptSign && before.deptSign.signed, asg = after.deptSign && after.deptSign.signed;
  if (!!bs !== !!asg) bits.push(asg ? "Department head signed" : "Department head signature cleared");
  var bh = before.hrSign && before.hrSign.signed, ah = after.hrSign && after.hrSign.signed;
  if (!!bh !== !!ah) bits.push(ah ? "HR signed" : "HR signature cleared");
  return bits;
}

function hrOtWithAmendment(after, before, who, when) {
  var next = hrOtClone(after || {});
  next.amendments = ((before && before.amendments) || []).map(function (a) { return Object.assign({}, a); });
  if (!before) return next;
  var what = hrOtDescribeChange(before, next);
  if (!what.length) return next;
  next.amendments.push({ at: String(when || ""), by: String(who || ""), what: what.join("; ") });
  return next;
}

function hrOtReportRowsFor(empId, date, ctx) {
  var d = hrOtDay(date), out = [];
  hrOtReports(ctx).forEach(function (rep) {
    if (hrOtDay(rep.otDate) !== d) return;
    hrOtRowsOf(rep).forEach(function (row) {
      if (row && row.empId === empId) out.push({ report: rep, row: row });
    });
  });
  return out;
}

function hrOtPlanRowsFor(empId, date, ctx) {
  var d = hrOtDay(date), out = [];
  hrOtPlans(ctx).forEach(function (plan) {
    if (hrOtDay(plan.otDate) !== d) return;
    hrOtRowsOf(plan).forEach(function (row) {
      if (row && row.empId === empId) out.push({ plan: plan, row: row });
    });
  });
  return out;
}

function hrOtRowIsNoOt(report, row) {
  return !!(report && row && (report.noOt || row.noOt));
}

function hrOtRowReason(report, row) {
  return String((row && row.noOtReason) || (report && report.noOtReason) || "");
}

function hrOtRowNote(report, row) {
  return String((row && row.noOtNote) || (report && report.noOtNote) || "");
}

function hrOtRowConfirmedHours(report, row) {
  if (!report || !row || hrOtRowIsNoOt(report, row)) return 0;
  return hrOtHoursOf(row);
}

/* Morning Report hours that were not cancelled. Plan hours are ignored. */
function hrOtReportedHours(empId, date, ctx) {
  var n = 0;
  hrOtReportRowsFor(empId, date, ctx).forEach(function (hit) {
    n += hrOtRowConfirmedHours(hit.report, hit.row);
  });
  return Math.round(n * 100) / 100;
}

function hrOtReportConfirms(empId, date, site, ctx) {
  return hrOtReportedHours(empId, date, ctx) > 0;
}

function hrOtPaySource(empId, date, site) {
  var id = "", proof = "", hours = hrOtReportedHours(empId, date);
  if (!(hours > 0)) return null;
  var signed = false;
  hrOtReportRowsFor(empId, date).forEach(function (hit) {
    if (!(hrOtRowConfirmedHours(hit.report, hit.row) > 0)) return;
    if (!id) id = hit.report.id || "";
    if (hrOtSignedCopyReceived(hit.report)) signed = true;
    var list = (hit.row.proof && hit.row.proof.length) ? hit.row.proof : (hit.report.proofs || []);
    if (!proof && list[0] && list[0].url) proof = list[0].url;
  });
  return {
    id: id,
    confirmed: true,
    proofUrl: proof,
    hours: hours,
    signedCopy: signed,
    needsSignedCopy: !signed
  };
}

function hrOtDailyRec(date, ctx) {
  var S = hrOtState(ctx);
  var id = "d" + hrOtDay(date).replace(/-/g, "");
  var rec = (S.daily || {})[id];
  if (rec) return rec;
  var found = null;
  Object.keys(S.daily || {}).forEach(function (k) {
    var r = S.daily[k];
    if (!found && r && hrOtDay(r.date) === hrOtDay(date)) found = r;
  });
  return found;
}

function hrOtDmPeople(date, ctx) {
  var rec = hrOtDailyRec(date, ctx);
  if (!rec || !rec.rows) return [];
  var out = [], seen = {};
  Object.keys(rec.rows).forEach(function (k) {
    var row = rec.rows[k];
    if (!row || typeof row !== "object") return;
    var empId = k;
    if (typeof payAuditEmpId === "function") empId = payAuditEmpId(k, row) || k;
    if (!empId || seen[empId]) return;
    seen[empId] = 1;
    var hours = 0;
    if (typeof payrollOtParts === "function") {
      hours = Number(payrollOtParts(Object.assign({ date: hrOtDay(date) }, rec), empId, row).hours) || 0;
    } else {
      var raw = row.ot != null && String(row.ot).trim() !== "" ? row.ot : row.otHours;
      var n = Number(raw);
      hours = Number.isFinite(n) && n > 0 ? n : 0;
    }
    out.push({ empId: empId, hours: hours, row: row, site: (row && row.site) || "" });
  });
  return out;
}

function hrOtDmHours(empId, date, ctx) {
  var hit = null;
  hrOtDmPeople(date, ctx).forEach(function (p) { if (p.empId === empId) hit = p; });
  return hit ? hit.hours : 0;
}

function hrOtPerson(empId, fallback, ctx) {
  var S = hrOtState(ctx);
  var e = (S.employees && S.employees[empId]) || {};
  return {
    empId: empId || "",
    empNo: e.empNo || (fallback && fallback.empNo) || "",
    name: e.name || (fallback && (fallback.name || fallback.empName)) || empId || ""
  };
}

function hrOtPush(out, seen, check, who, date, details) {
  var key = check + "|" + (who.empId || "") + "|" + date;
  if (seen[key]) return;
  seen[key] = 1;
  out.push(Object.assign({}, who, { date: date, details: details }));
}

function hrOtAuditDmDiffers(ctx) {
  var out = [], seen = {};
  hrOtReports(ctx).forEach(function (rep) {
    var date = hrOtDay(rep.otDate);
    if (!hrOtInWindow(date, ctx)) return;
    hrOtRowsOf(rep).forEach(function (row) {
      if (!row || !row.empId || hrOtRowIsNoOt(rep, row)) return;
      var reported = hrOtReportedHours(row.empId, date, ctx);
      if (!(reported > 0)) return;
      var dm = hrOtDmHours(row.empId, date, ctx);
      if (Math.abs(dm - reported) <= 0.009) return;
      hrOtPush(out, seen, "diff", hrOtPerson(row.empId, row, ctx), date,
        "Daily Manpower " + dm + " h, Morning Report " + reported + " h. Payroll pays the Daily Manpower number.");
    });
  });
  return out;
}

function hrOtAuditPlanNoReport(ctx) {
  var out = [], seen = {};
  hrOtPlans(ctx).forEach(function (plan) {
    var date = hrOtDay(plan.otDate);
    if (!hrOtInWindow(date, ctx)) return;
    hrOtRowsOf(plan).forEach(function (row) {
      if (!row || !row.empId) return;
      if (hrOtReportRowsFor(row.empId, date, ctx).length) return;
      hrOtPush(out, seen, "miss", hrOtPerson(row.empId, row, ctx), date,
        "Report missing. Afternoon Plan is on file and this person has no Morning Report.");
    });
  });
  return out;
}

function hrOtAuditReportNoPlan(ctx) {
  var out = [], seen = {};
  hrOtReports(ctx).forEach(function (rep) {
    var date = hrOtDay(rep.otDate);
    if (!hrOtInWindow(date, ctx)) return;
    if (!(rep.noPlan || !rep.planId)) return;
    hrOtRowsOf(rep).forEach(function (row) {
      if (!row || !row.empId) return;
      hrOtPush(out, seen, "noplan", hrOtPerson(row.empId, row, ctx), date,
        "Morning Report filed with no Afternoon Plan.");
    });
  });
  return out;
}

function hrOtAuditHoursAfterNoOt(ctx) {
  var out = [], seen = {};
  hrOtReports(ctx).forEach(function (rep) {
    var date = hrOtDay(rep.otDate);
    if (!hrOtInWindow(date, ctx)) return;
    hrOtRowsOf(rep).forEach(function (row) {
      if (!row || !row.empId || !hrOtRowIsNoOt(rep, row)) return;
      var dm = hrOtDmHours(row.empId, date, ctx);
      if (!(dm > 0)) return;
      var reason = hrOtRowReason(rep, row) || "no reason recorded";
      var note = hrOtRowNote(rep, row);
      hrOtPush(out, seen, "after", hrOtPerson(row.empId, row, ctx), date,
        "No OT (" + reason + (note ? "; " + note : "") + "). Daily Manpower still has " + dm + " h.");
    });
  });
  return out;
}

function hrOtAuditDmNoForm(ctx) {
  var out = [], seen = {};
  var dates = {};
  hrOtDmDates(ctx).forEach(function (d) { dates[d] = 1; });
  Object.keys(dates).forEach(function (date) {
    if (!hrOtInWindow(date, ctx)) return;
    hrOtDmPeople(date, ctx).forEach(function (p) {
      if (!(p.hours > 0)) return;
      if (hrOtPlanRowsFor(p.empId, date, ctx).length) return;
      if (hrOtReportRowsFor(p.empId, date, ctx).length) return;
      hrOtPush(out, seen, "dmnone", hrOtPerson(p.empId, p.row, ctx), date,
        "Paid " + p.hours + " h on Daily Manpower. No Afternoon Plan and no Morning Report.");
    });
  });
  return out;
}

function hrOtDmDates(ctx) {
  var S = hrOtState(ctx);
  var out = [], seen = {};
  Object.keys(S.daily || {}).forEach(function (k) {
    var rec = S.daily[k];
    var d = "";
    if (typeof payAuditDayOf === "function") d = payAuditDayOf(rec, k);
    else if (rec && rec.date) d = hrOtDay(rec.date);
    else {
      var m = String(k).match(/^d(\d{4})(\d{2})(\d{2})$/);
      if (m) d = m[1] + "-" + m[2] + "-" + m[3];
    }
    if (d && !seen[d]) { seen[d] = 1; out.push(d); }
  });
  return out;
}

function hrOtAuditNotRoster(ctx) {
  var out = [], seen = {};
  function consider(empId, row, date, where) {
    if (!empId || !hrOtInWindow(date, ctx)) return;
    if (hrOtOnRoster(empId, ctx)) return;
    hrOtPush(out, seen, "roster", hrOtPerson(empId, row, ctx), date,
      "Named on the " + where + " but not on the roster.");
  }
  hrOtPlans(ctx).forEach(function (plan) {
    hrOtRowsOf(plan).forEach(function (row) {
      if (row) consider(row.empId, row, hrOtDay(plan.otDate), "Afternoon Plan");
    });
  });
  hrOtReports(ctx).forEach(function (rep) {
    hrOtRowsOf(rep).forEach(function (row) {
      if (row) consider(row.empId, row, hrOtDay(rep.otDate), "Morning Report");
    });
  });
  return out;
}

function hrOtHoliday(date, ctx) {
  if (ctx && typeof ctx.holidayOn === "function") return ctx.holidayOn(date);
  if (typeof holidayOn === "function") {
    try { return holidayOn(date); } catch (e) { return null; }
  }
  return null;
}

function hrOtHolCode(row) {
  if (typeof holCode === "function") return holCode(row);
  var h = row && row.hol;
  if (h === 2 || h === "2" || h === 100 || h === "100") return 2;
  if (h === 1 || h === true || h === "1" || h === 0.3 || h === "0.3" || h === "30") return 1;
  return 0;
}

function hrOtAuditRestDay(ctx) {
  var out = [], seen = {}, dates = {};
  hrOtDmDates(ctx).forEach(function (d) { dates[d] = 1; });
  hrOtPlans(ctx).forEach(function (p) { dates[hrOtDay(p.otDate)] = 1; });
  hrOtReports(ctx).forEach(function (r) { dates[hrOtDay(r.otDate)] = 1; });
  Object.keys(dates).forEach(function (date) {
    if (!hrOtInWindow(date, ctx)) return;
    var dow = new Date(date + "T00:00:00").getDay();
    var hol = hrOtHoliday(date, ctx);
    if (dow !== 0 && !hol) return;
    var why = dow === 0 ? "Sunday" : (hol.n || "Holiday");
    var people = {};
    hrOtDmPeople(date, ctx).forEach(function (p) { if (p.hours > 0) people[p.empId] = p; });
    hrOtReports(ctx).forEach(function (rep) {
      if (hrOtDay(rep.otDate) !== date) return;
      hrOtRowsOf(rep).forEach(function (row) {
        if (!row || !row.empId) return;
        if (hrOtReportedHours(row.empId, date, ctx) > 0) people[row.empId] = people[row.empId] || { empId: row.empId, row: row, hours: 0 };
      });
    });
    Object.keys(people).forEach(function (empId) {
      var rec = hrOtDailyRec(date, ctx);
      var row = null;
      if (rec && rec.rows) {
        if (rec.rows[empId]) row = rec.rows[empId];
        else {
          Object.keys(rec.rows).forEach(function (k) {
            if (row) return;
            var id = typeof payAuditEmpId === "function" ? (payAuditEmpId(k, rec.rows[k]) || k) : k;
            if (id === empId) row = rec.rows[k];
          });
        }
      }
      if (hrOtHolCode(row) > 0) return;
      var dm = hrOtDmHours(empId, date, ctx);
      var reported = hrOtReportedHours(empId, date, ctx);
      if (!(dm > 0) && !(reported > 0)) return;
      hrOtPush(out, seen, "rest", hrOtPerson(empId, people[empId].row, ctx), date,
        why + " overtime. Rest-day premium is still As is. This does not change the premium.");
    });
  });
  return out;
}

function hrOtAuditCancelled(ctx) {
  var out = [], seen = {};
  hrOtReports(ctx).forEach(function (rep) {
    var date = hrOtDay(rep.otDate);
    if (!hrOtInWindow(date, ctx)) return;
    hrOtRowsOf(rep).forEach(function (row) {
      if (!row || !row.empId || !hrOtRowIsNoOt(rep, row)) return;
      var reason = hrOtRowReason(rep, row) || "no reason recorded";
      var note = hrOtRowNote(rep, row);
      hrOtPush(out, seen, "cancel", hrOtPerson(row.empId, row, ctx), date,
        "Plan cancelled (" + reason + ")." + (note ? " " + note : ""));
    });
  });
  return out;
}

function hrOtAuditNotInPlan(ctx) {
  var out = [], seen = {};
  hrOtReports(ctx).forEach(function (rep) {
    var date = hrOtDay(rep.otDate);
    if (!hrOtInWindow(date, ctx)) return;
    if (rep.noPlan || !rep.planId) return;
    hrOtRowsOf(rep).forEach(function (row) {
      if (!row || !row.empId) return;
      if (!hrOtPersonNotOnPlan(rep, row.empId, ctx)) return;
      hrOtPush(out, seen, "extra", hrOtPerson(row.empId, row, ctx), date,
        "Not on the Afternoon Plan. Reason: " + (row.notInPlanReason || "—") + ". This does not block pay.");
    });
  });
  return out;
}

function hrOtAuditChecks() {
  return [
    { id: "ot_dm_differs_report", severity: "review",
      description: "Daily Manpower OT hours are not the hours confirmed on the Morning Report.",
      run: hrOtAuditDmDiffers },
    { id: "ot_plan_no_report", severity: "review",
      description: "Afternoon Plan has no Morning Report.",
      run: hrOtAuditPlanNoReport },
    { id: "ot_report_no_plan", severity: "review",
      description: "Morning Report was filed with no Afternoon Plan.",
      run: hrOtAuditReportNoPlan },
    { id: "ot_hours_after_no_ot", severity: "review",
      description: "Daily Manpower OT was entered after No OT.",
      run: hrOtAuditHoursAfterNoOt },
    { id: "ot_dm_no_plan_or_report", severity: "review",
      description: "Daily Manpower OT has no Afternoon Plan and no Morning Report.",
      run: hrOtAuditDmNoForm },
    { id: "ot_employee_not_roster", severity: "review",
      description: "A name on an overtime form is not on the roster.",
      run: hrOtAuditNotRoster },
    { id: "ot_rest_day_premium", severity: "review",
      description: "Sunday or holiday overtime needs a rest-day premium check.",
      run: hrOtAuditRestDay },
    { id: "ot_plan_cancelled", severity: "info",
      description: "Plan cancelled (reason).",
      run: hrOtAuditCancelled },
    { id: "ot_not_in_plan", severity: "review",
      description: "Morning Report includes someone who was not on the Afternoon Plan.",
      run: hrOtAuditNotInPlan }
  ];
}

function hrOtAuditRun(ctx) {
  ctx = ctx || {};
  return hrOtAuditChecks().map(function (c) {
    var rows = (c.run(ctx) || []).map(function (r) {
      var key = (typeof payAuditItemKey === "function")
        ? payAuditItemKey(c.id, r.empId, r.date)
        : c.id + "|" + (r.empId || "") + "|" + hrOtDay(r.date);
      var rev = (ctx.reviews || {})[key] || null;
      return Object.assign({}, r, { key: key, review: rev });
    });
    return { id: c.id, description: c.description, severity: c.severity, count: rows.length, rows: rows };
  });
}

/* Hours that count on the forms for one person: Morning Report hours when a
   report row exists (No OT is zero), otherwise that person's plan hours. */
function hrOtPersonFormHours(empId, date, ctx) {
  var d = hrOtDay(date);
  if (!empId) return 0;
  var onReport = false, reported = 0;
  hrOtReports(ctx).forEach(function (rep) {
    if (hrOtDay(rep.otDate) !== d) return;
    hrOtRowsOf(rep).forEach(function (row) {
      if (!row || row.empId !== empId) return;
      onReport = true;
      reported += hrOtRowConfirmedHours(rep, row);
    });
  });
  if (onReport) return Math.round(reported * 100) / 100;
  var planned = 0;
  hrOtPlans(ctx).forEach(function (plan) {
    if (hrOtDay(plan.otDate) !== d || plan.noOt) return;
    hrOtRowsOf(plan).forEach(function (row) {
      if (!row || row.empId !== empId || row.noOt) return;
      planned += hrOtHoursOf(row);
    });
  });
  return Math.round(planned * 100) / 100;
}

function hrOtFormHoursOn(date, ctx) {
  var d = hrOtDay(date), seen = {}, n = 0;
  hrOtReports(ctx).forEach(function (rep) {
    if (hrOtDay(rep.otDate) !== d) return;
    hrOtRowsOf(rep).forEach(function (row) {
      if (!row || !row.empId) return;
      seen[row.empId] = 1;
      n += hrOtRowConfirmedHours(rep, row);
    });
  });
  hrOtPlans(ctx).forEach(function (plan) {
    if (hrOtDay(plan.otDate) !== d || plan.noOt) return;
    hrOtRowsOf(plan).forEach(function (row) {
      if (!row || !row.empId || row.noOt || seen[row.empId]) return;
      n += hrOtHoursOf(row);
    });
  });
  return Math.round(n * 100) / 100;
}

function hrOtZeroDmDays(from, to, ctx) {
  var out = [];
  hrOtDates(from, to).forEach(function (date) {
    var ids = {};
    hrOtReports(ctx).forEach(function (rep) {
      if (hrOtDay(rep.otDate) !== date) return;
      hrOtRowsOf(rep).forEach(function (row) { if (row && row.empId) ids[row.empId] = row; });
    });
    hrOtPlans(ctx).forEach(function (plan) {
      if (hrOtDay(plan.otDate) !== date) return;
      hrOtRowsOf(plan).forEach(function (row) {
        if (row && row.empId && !ids[row.empId]) ids[row.empId] = row;
      });
    });
    var people = [];
    Object.keys(ids).forEach(function (empId) {
      var formHours = hrOtPersonFormHours(empId, date, ctx);
      var dm = hrOtDmHours(empId, date, ctx);
      if (!(formHours > 0) || dm > 0) return;
      var who = hrOtPerson(empId, ids[empId], ctx);
      people.push({ empId: empId, name: who.name, empNo: who.empNo, formHours: formHours, dmOt: dm });
    });
    if (!people.length) return;
    var formHours = 0;
    people.forEach(function (p) { formHours += p.formHours; });
    out.push({
      date: date,
      formHours: Math.round(formHours * 100) / 100,
      dmOt: 0,
      people: people
    });
  });
  return out;
}

function hrOtEsc(s) {
  if (typeof esc === "function") return esc(s);
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

function hrOtZeroDmWarningHtml(from, to, ctx) {
  var days = hrOtZeroDmDays(from, to, ctx);
  if (!days.length) return "";
  var bits = [];
  days.forEach(function (d) {
    (d.people || [{ name: "", formHours: d.formHours }]).forEach(function (p) {
      var who = p.name || p.empId || "";
      if (p.empNo) who = p.empNo + " " + who;
      bits.push(hrOtEsc(d.date) + (who ? " " + hrOtEsc(who) : "")
        + " (" + hrOtEsc(String(p.formHours)) + " h on the forms, Daily Manpower OT 0)");
    });
  });
  return '<div class="note" id="pay-ot-zero-dm" style="border-left:4px solid var(--crit);background:#fde8e8;margin:0 0 12px;padding:10px 12px">'
    + "<b>Overtime on the forms, zero Daily Manpower OT.</b> "
    + "Payroll pays the Daily Manpower OT number. "
    + bits.join("; ")
    + ". Each person is listed on their own. Approval is not blocked."
    + "</div>";
}

function hrOtAddProof(list, file) {
  var out = (list || []).slice();
  if (!file || !file.url) return out;
  if (out.some(function (f) { return f && f.url === file.url; })) return out;
  out.push({ url: file.url, title: file.title || "", on: file.on || "" });
  return out;
}

function hrOtPlansForDate(date, ctx) {
  var d = hrOtDay(date);
  return hrOtPlans(ctx).filter(function (p) { return hrOtDay(p.otDate) === d; });
}

/* Printable overtime form, and the signed scan that confirms it.
   Building the sheet does not write the plan or the report.
   Uploading a scan is a separate step and is the only thing that
   records "Signed copy received / Confirmed". */
var HR_OT_SIGNED_STATUS = "Signed copy received / Confirmed";

function hrOtDocKind(doc) {
  if (!doc || typeof doc !== "object") return "report";
  if (doc.kind === "plan" || doc.kind === "afternoon") return "plan";
  if (doc.kind === "report" || doc.kind === "morning") return "report";
  if (doc.reportDate || doc.planId || doc.noPlan) return "report";
  return "plan";
}

function hrOtPreparedBy(doc, ctx) {
  doc = doc || {};
  var name = String(doc.preparedBy || doc.filedBy || "").trim();
  if (!name && doc.deptSign && doc.deptSign.name) name = String(doc.deptSign.name).trim();
  if (!name) name = String(doc.deptHead || "").trim();
  if (!name) {
    var S = hrOtState(ctx);
    var st = S.settings || {};
    name = String(st.hrStaff || st.hrHead || "").trim();
  }
  return name;
}

function hrOtFormLines(doc, kind, ctx) {
  var afternoon = kind === "plan" || kind === "afternoon";
  return hrOtRowsOf(doc).map(function (r) {
    var who = hrOtPerson(r.empId, r, ctx);
    var reason = "";
    if (afternoon) {
      reason = [r.task, r.reason].filter(function (x) { return String(x || "").trim(); }).join(" — ");
    } else if (hrOtRowIsNoOt(doc, r)) {
      reason = "No OT: " + (hrOtRowReason(doc, r) || "—");
      var note = hrOtRowNote(doc, r);
      if (note) reason += " (" + note + ")";
    } else {
      reason = [r.reason, r.description, r.task].filter(function (x) { return String(x || "").trim(); })[0] || "";
    }
    var hours = afternoon ? hrOtHoursOf(r) : hrOtRowConfirmedHours(doc, r);
    return {
      empId: who.empId,
      empNo: who.empNo,
      name: who.name,
      timeFrom: String(r.timeFrom || "").trim(),
      timeTo: String(r.timeTo || "").trim(),
      hours: hours,
      reason: reason
    };
  });
}

function hrOtFormModel(doc, kind, ctx) {
  doc = doc || {};
  kind = kind || hrOtDocKind(doc);
  var afternoon = kind === "plan" || kind === "afternoon";
  var site = String(doc.site || doc.project || "").trim();
  if (!site && doc.planId) {
    var plan = hrOtFindPlan(doc.planId, ctx);
    if (plan && plan.site) site = String(plan.site).trim();
  }
  return {
    kind: afternoon ? "afternoon" : "morning",
    title: afternoon ? "AFTERNOON OVERTIME PLAN" : "MORNING OVERTIME REPORT",
    date: hrOtDay(doc.otDate),
    reportDate: afternoon ? "" : hrOtDay(doc.reportDate),
    site: site,
    project: site,
    preparedBy: hrOtPreparedBy(doc, ctx),
    lines: hrOtFormLines(doc, afternoon ? "plan" : "report", ctx),
    approvedBy: ""
  };
}

function hrOtPreparedSig(name, ctx) {
  if (typeof companySigForChain !== "function") return "";
  var role = "HR Staff";
  if (typeof hrStaffName === "function") {
    var staff = hrStaffName();
    if (name && staff && typeof namesClose === "function" && !namesClose(name, staff)) role = "";
  }
  if (!role) return "";
  try { return companySigForChain("Prepared by:", name, role) || ""; }
  catch (e) { return ""; }
}

/* Company header, the overtime date, the site, every person on the form,
   start and end, hours and reason, who prepared it, and a blank Approved-by
   line. The approved line is not stamped: the paper is signed and uploaded. */
function hrOtFormHtml(doc, kind, ctx) {
  var m = hrOtFormModel(doc, kind, ctx);
  var escFn = hrOtEsc;
  var head = "";
  if (typeof pfHead === "function") head = pfHead();
  else {
    var S = hrOtState(ctx);
    var co = (S.settings && S.settings.company) || "CORRO CONSTRUCTION DEVELOPMENT AND TRADE CORPORATION";
    head = '<div class="pf-head">' + escFn(co) + "</div>";
  }
  var body = m.lines.map(function (line) {
    var who = line.name || "";
    if (line.empNo) who = line.empNo + "  " + who;
    return "<tr><td>" + escFn(who) + "</td><td>" + escFn(line.timeFrom || "—")
      + "</td><td>" + escFn(line.timeTo || "—") + "</td><td>" + escFn(String(line.hours))
      + "</td><td>" + escFn(line.reason || "") + "</td></tr>";
  }).join("");
  if (!body) body = '<tr><td colspan="5">&nbsp;</td></tr>';
  var prep = hrOtPreparedSig(m.preparedBy, ctx);
  var prepInk = prep
    ? '<img class="pf-esig" data-ot-prepared-sig="1" src="' + escFn(prep) + '" alt="Prepared by">'
    : "&nbsp;";
  return head
    + '<div class="pf-title">' + escFn(m.title) + "</div>"
    + '<table class="kvt">'
    + "<tr><td>Date</td><td>:</td><td>" + escFn(m.date || "") + "</td></tr>"
    + (m.reportDate ? "<tr><td>Report date</td><td>:</td><td>" + escFn(m.reportDate) + "</td></tr>" : "")
    + "<tr><td>Site / Project</td><td>:</td><td>" + escFn(m.site || "") + "</td></tr>"
    + "</table>"
    + '<table class="pf-t"><thead><tr><th>Employee</th><th>OT start</th><th>OT end</th><th>Hours</th><th>Reason</th></tr></thead><tbody>'
    + body + "</tbody></table>"
    + '<table class="pf-sign" data-ot-prepared="1"><tr><td class="who">Prepared by</td></tr><tr><td class="ink">'
    + prepInk + "</td></tr><tr><td><span class=\"nm\">" + escFn(m.preparedBy || "")
    + '</span><span class="rl">Prepared by</span></td></tr></table>'
    + '<table class="pf-sign" data-ot-approved="blank"><tr><td class="who">Approved by</td></tr>'
    + '<tr><td class="ink">&nbsp;</td></tr>'
    + '<tr><td><span class="nm">&nbsp;</span><span class="rl">Signature over printed name</span></td></tr>'
    + '<tr><td style="text-align:left;font-size:10px">Date: ______________</td></tr></table>';
}

function hrOtSignedCopyOf(doc) {
  if (!doc || typeof doc !== "object") return null;
  var pack = doc.signedCopy && typeof doc.signedCopy === "object" ? doc.signedCopy : null;
  var url = String((pack && pack.url) || doc.signedLink || "").trim();
  if (!url) return null;
  return {
    url: url,
    title: String((pack && pack.title) || doc.signedTitle || ""),
    by: String((pack && pack.by) || doc.signedBy || ""),
    at: String((pack && pack.at) || doc.signedAt || ""),
    on: String((pack && pack.on) || doc.signedOn || ""),
    status: HR_OT_SIGNED_STATUS
  };
}

function hrOtSignedCopyReceived(doc) {
  return !!hrOtSignedCopyOf(doc);
}

/* A new document. The plan or report it was given is not changed,
   and its rows, hours, and No OT marks are copied as they are. */
function hrOtWithSignedCopy(doc, file, who, when) {
  var next = hrOtClone(doc || {});
  var url = String((file && file.url) || "").trim();
  if (!url) return next;
  var at = String(when || (file && file.at) || "");
  var on = String((file && file.on) || at.slice(0, 10) || "");
  var by = String(who || (file && file.by) || "");
  next.signedCopy = {
    url: url,
    title: String((file && (file.title || file.name)) || ""),
    by: by,
    at: at,
    on: on,
    status: HR_OT_SIGNED_STATUS
  };
  next.signedLink = url;
  next.signedTitle = next.signedCopy.title;
  next.signedBy = by;
  next.signedAt = at;
  next.signedOn = on;
  next.signedStatus = HR_OT_SIGNED_STATUS;
  return next;
}

/* Morning Report hours count here only when that report's signed copy is on file.
   A report with no signed copy does not confirm. Plan hours never confirm. */
function hrOtSignedCopyConfirms(empId, date, site, ctx) {
  var d = hrOtDay(date);
  var ok = false;
  hrOtReports(ctx).forEach(function (rep) {
    if (ok || hrOtDay(rep.otDate) !== d || !hrOtSignedCopyReceived(rep)) return;
    hrOtRowsOf(rep).forEach(function (row) {
      if (ok || !row || row.empId !== empId) return;
      if (hrOtRowConfirmedHours(rep, row) > 0) ok = true;
    });
  });
  return ok;
}

function hrOtFlagOn(v) {
  return v === true || v === 1 || v === "1"
    || String(v).toLowerCase() === "true"
    || String(v).toLowerCase() === "on"
    || String(v).toLowerCase() === "yes";
}

/* Default off. A missing key stays off, so a settings document saved
   before this flag existed keeps the waiver. */
function hrOtSignedCopyRequired(ctx) {
  var st = (hrOtState(ctx).settings) || {};
  if (!Object.prototype.hasOwnProperty.call(st, "otSignedCopyRequired")) return false;
  return hrOtFlagOn(st.otSignedCopyRequired);
}

/* Late Morning OT Reports and Afternoon OT Plans in this pay period, for the
   approver. A report filed on its own day is not listed. */
function hrLateOtReviewHtml(from, to, ctx) {
  var rows = [];
  function take(doc, kind) {
    if (!doc || !hrOtFlagOn(doc.lateFiled)) return;
    var d = hrOtDay(doc.otDate);
    if (!d) return;
    if (from && d < hrOtDay(from)) return;
    if (to && d > hrOtDay(to)) return;
    rows.push({ doc: doc, kind: kind, date: d });
  }
  hrOtPlans(ctx).forEach(function (p) { take(p, "Afternoon OT Plan"); });
  hrOtReports(ctx).forEach(function (r) { take(r, "Morning OT Report"); });
  if (!rows.length) return "";
  rows.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  var h = '<div class="note" id="pay-late-ot" style="border-left-color:var(--warn);margin-bottom:12px"><b>Late overtime filing.</b> ';
  rows.forEach(function (item, i) {
    var doc = item.doc;
    var when = String(doc.filedAt || "").replace("T", " ").slice(0, 16);
    if (i) h += " ";
    h += hrOtEsc(item.kind) + " for " + hrOtEsc(item.date) + " was filed late"
      + (when ? " at " + hrOtEsc(when) : "")
      + (doc.filedBy ? " by " + hrOtEsc(doc.filedBy) : "")
      + (doc.lateReason ? " — " + hrOtEsc(doc.lateReason) : "")
      + ".";
  });
  h += "</div>";
  return h;
}
