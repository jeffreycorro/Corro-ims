/**
 * OT Reports filing page.
 * Afternoon plans are stored in "otplans" and Morning Reports in "otreps",
 * in the same shape the existing editors, Daily Manpower OT sync, and
 * Edit OT already read. Attachments are extra fields on that document.
 * They do not change print gates, payroll, or which signature counts.
 */
(function (root) {
  "use strict";

  var REASONS = ["Weather", "Materials/Equipment", "Other"];
  var pendingFiles = [];

  /* the 201 name box of index.html; a plain box only where the page around it is missing (tests) */
  function namePick(id, value, opt) {
    if (typeof window !== "undefined" && typeof window.namePick === "function") return window.namePick(id, value, opt);
    return '<input' + (id ? ' id="' + esc(id) + '"' : "") + ((opt && opt.attrs) || "") + ' value="' + esc(value || "") + '"' + (opt && opt.lock ? " readonly" : "") + ">";
  }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function clone(v) {
    return JSON.parse(JSON.stringify(v == null ? null : v));
  }

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  function dayOf(v) {
    return String(v || "").slice(0, 10);
  }

  function isoOk(v) {
    return /^\d{4}-\d{2}-\d{2}$/.test(dayOf(v));
  }

  function today() {
    if (typeof TODAY === "string" && isoOk(TODAY)) return dayOf(TODAY);
    var t = new Date();
    return t.getFullYear() + "-" + pad(t.getMonth() + 1) + "-" + pad(t.getDate());
  }

  function addDays(d, n) {
    var t = new Date(dayOf(d) + "T00:00:00");
    if (isNaN(t.getTime())) return "";
    t.setDate(t.getDate() + n);
    return t.getFullYear() + "-" + pad(t.getMonth() + 1) + "-" + pad(t.getDate());
  }

  function dotDate(date) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayOf(date));
    return m ? m[2] + "." + m[3] + "." + m[1] : dayOf(date);
  }
  function aotpLabel(date) { return date ? "AOTP - " + dotDate(date) : "AOTP"; }
  function morLabel(date) { return date ? "MOR - " + dotDate(date) : "MOR"; }
  function isSundayIso(date) {
    var d = dayOf(date);
    var t = Date.parse(d + "T00:00:00Z");
    return /^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(t) && new Date(t).getUTCDay() === 0;
  }
  var SUNDAY_NOTE = "Sunday 8:00 AM–5:00 PM is regular attendance (Present) — only file OT for hours beyond 5:00 PM (beyond 8h).";
  var SUNDAY_OT_MESSAGE = "Sunday 8:00 AM–5:00 PM is regular attendance (Present). File overtime only for hours after 5:00 PM.";
  function clockMins(v) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(v || "").trim());
    if (!m) return null;
    var h = Number(m[1]);
    var mi = Number(m[2]);
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }
  function sundayOtAdjust(date, start, until, present) {
    var a0 = clockMins(start);
    var b0 = clockMins(until);
    var plain = 0;
    if (a0 != null && b0 != null && a0 !== b0) {
      var span = b0 - a0;
      if (span < 0) span += 1440;
      plain = round2(span / 60);
    }
    if (!isSundayIso(date) || !present || a0 == null || b0 == null || a0 === b0) {
      return { start: start || "", until: until || "", hours: plain, clipped: false };
    }
    var a = a0;
    var b = b0;
    if (b < a) b += 1440;
    var from = 8 * 60;
    var to = 17 * 60;
    function overlap(x, y, c, d) {
      var lo = Math.max(x, c);
      var hi = Math.min(y, d);
      return hi > lo ? hi - lo : 0;
    }
    var cut = overlap(a, b, from, to) + overlap(a, b, from + 1440, to + 1440);
    var left = (b - a) - cut;
    if (left <= 0) return { error: SUNDAY_OT_MESSAGE };
    var startsInside = a < to && a >= from;
    var endsAfter = b > to;
    var endsInside = b <= to && b > from;
    return {
      start: cut > 0 && endsAfter && startsInside ? "17:00" : String(start || ""),
      until: cut > 0 && endsInside && a < from ? "08:00" : String(until || ""),
      hours: round2(left / 60),
      clipped: cut > 0,
    };
  }
  function markedSundayPresent(ctx, empId, date) {
    var pack = ctxOrState(ctx);
    var S = pack.S || state();
    var rec = S && S.daily && S.daily["d" + String(date || "").replace(/-/g, "")];
    var row = rec && rec.rows && rec.rows[empId];
    if (!row) return false;
    return /^(present|present\/late|undertime)$/i.test(String(row.s || row.status || "").trim());
  }

  function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  function state() {
    if (typeof S !== "undefined" && S) return S;
    return root.__hrOtFilingState || { employees: {}, otplans: {}, otreps: {}, settings: {}, ui: {} };
  }

  function ctxOrState(ctx) {
    if (ctx && ctx.S) return ctx;
    return { S: state() };
  }

  function kindOf(doc) {
    if (!doc || typeof doc !== "object") return "report";
    if (typeof hrOtDocKind === "function") return hrOtDocKind(doc) === "plan" ? "plan" : "report";
    if (doc.kind === "plan" || doc.kind === "afternoon") return "plan";
    if (doc.kind === "report" || doc.kind === "morning" || doc.reportDate || doc.planId || doc.noPlan) return "report";
    return "plan";
  }

  function plans(ctx) {
    if (typeof hrOtPlans === "function") return hrOtPlans(ctxOrState(ctx));
    var S = (ctx && ctx.S) || state();
    return Object.keys(S.otplans || {}).map(function (id) {
      var p = S.otplans[id];
      return p && (p.id ? p : Object.assign({ id: id }, p));
    }).filter(Boolean);
  }

  function reports(ctx) {
    if (typeof hrOtReports === "function") return hrOtReports(ctxOrState(ctx));
    var S = (ctx && ctx.S) || state();
    return Object.keys(S.otreps || {}).map(function (id) {
      var p = S.otreps[id];
      return p && (p.id ? p : Object.assign({ id: id }, p));
    }).filter(Boolean);
  }

  function rowsOf(doc) {
    if (typeof hrOtRowsOf === "function") return hrOtRowsOf(doc);
    if (!doc || !Array.isArray(doc.rows)) return [];
    return doc.rows.filter(Boolean).map(function (r) { return Object.assign({}, r); });
  }

  function hoursOf(row) {
    if (typeof hrOtHoursOf === "function") return hrOtHoursOf(row);
    var n = Number(row && (row.hours != null && String(row.hours).trim() !== "" ? row.hours : row.expectedHours));
    return Number.isFinite(n) && n > 0 ? round2(n) : 0;
  }

  function confirmedHours(report, row) {
    if (typeof hrOtRowConfirmedHours === "function") return hrOtRowConfirmedHours(report, row);
    if (!report || !row || report.noOt || row.noOt) return 0;
    return hoursOf(row);
  }

  function bothSigned(doc) {
    return signaturesOn(doc);
  }

  function countsForOt(doc, ctx) {
    var settings = ((ctx && ctx.S && ctx.S.settings) || state().settings || {});
    if (root.hrOtSync && typeof root.hrOtSync.reportCounts === "function") {
      return root.hrOtSync.reportCounts(doc, settings);
    }
    return signaturesOn(doc);
  }

  function signaturesOn(doc) {
    return !!(doc && doc.deptSign && doc.deptSign.signed && doc.hrSign && doc.hrSign.signed);
  }

  function sitesMatch(a, b) {
    if (root.hrOtSync && typeof root.hrOtSync.sitesMatch === "function") return root.hrOtSync.sitesMatch(a, b);
    function key(s) {
      return String(s || "").replace(/[\u00A0\u2007\u202F]/g, " ").trim().toLowerCase()
        .replace(/[-–—_/.,]+/g, " ").replace(/\s+/g, " ").trim();
    }
    var x = key(a), y = key(b);
    if (!x || !y) return true;
    return x === y;
  }

  function siteKey(s) {
    return String(s || "").replace(/[\u00A0\u2007\u202F]/g, " ").trim().toLowerCase()
      .replace(/[-–—_/.,]+/g, " ").replace(/\s+/g, " ").trim();
  }

  function attachmentsOf(doc) {
    var list = [];
    var raw = doc && doc.attachments;
    if (!Array.isArray(raw)) return list;
    raw.forEach(function (file) {
      if (!file || typeof file !== "object") return;
      var url = String(file.url || file.link || "").trim();
      if (!url) return;
      list.push({
        url: url,
        title: String(file.title || file.name || "Attachment"),
        on: dayOf(file.on || ""),
        by: String(file.by || ""),
        mime: String(file.mime || file.contentMimeType || "")
      });
    });
    return list;
  }

  function attachmentLabel(doc) {
    var list = attachmentsOf(doc);
    if (!list.length) return "no attachment";
    return list.length === 1 ? "1 attachment" : String(list.length) + " attachments";
  }

  function addAttachment(list, file) {
    var out = attachmentsOf({ attachments: list });
    var url = String((file && (file.url || file.link)) || "").trim();
    if (!url) return out;
    if (out.some(function (f) { return f.url === url; })) return out;
    out.push({
      url: url,
      title: String((file && (file.title || file.name)) || "Attachment"),
      on: dayOf((file && file.on) || today()),
      by: String((file && file.by) || ""),
      mime: String((file && (file.mime || file.contentMimeType)) || "")
    });
    return out;
  }

  function roster(ctx) {
    var box = ctxOrState(ctx);
    if (typeof hrOtActiveRoster === "function") {
      try {
        var live = hrOtActiveRoster(box);
        if (Array.isArray(live) && live.length) return live.filter(function (e) { return e && e.id; });
      } catch (e) {}
    }
    var S = box.S || {};
    return Object.keys(S.employees || {}).map(function (id) {
      var e = S.employees[id];
      if (!e) return null;
      return e.id ? e : Object.assign({ id: id }, e);
    }).filter(Boolean);
  }

  function personOf(empId, ctx) {
    var S = ctxOrState(ctx).S || {};
    var e = (S.employees && S.employees[empId]) || {};
    return {
      empId: empId || "",
      empNo: e.empNo || "",
      name: e.name || ""
    };
  }

  function onRoster(empId, ctx) {
    if (typeof hrOtOnRoster === "function") return hrOtOnRoster(empId, ctxOrState(ctx));
    var S = ctxOrState(ctx).S || {};
    return !!(empId && S.employees && S.employees[empId]);
  }

  function siteList(ctx) {
    var names = [];
    if (typeof otFormSites === "function") {
      try { names = otFormSites(); } catch (e) { names = []; }
    }
    if ((!names || !names.length) && typeof hrOtSiteList === "function") {
      var base = typeof dailySites === "function" ? dailySites() : [];
      names = hrOtSiteList(base);
    }
    if (!names || !names.length) {
      names = ["Banawa"];
      plans(ctx).concat(reports(ctx)).forEach(function (doc) {
        if (doc && doc.site) names.push(doc.site);
      });
    }
    var seen = {}, out = [];
    names.forEach(function (s) {
      var name = String(s || "").trim();
      if (!name || seen[name]) return;
      seen[name] = 1;
      out.push(name);
    });
    out.sort(function (a, b) {
      return String(a).localeCompare(String(b), "en", { numeric: true, sensitivity: "variant" });
    });
    return out;
  }

  function weekStart(d) {
    var t = new Date(dayOf(d) + "T00:00:00");
    if (isNaN(t.getTime())) return "";
    var back = (t.getDay() - 4 + 7) % 7;
    t.setDate(t.getDate() - back);
    return t.getFullYear() + "-" + pad(t.getMonth() + 1) + "-" + pad(t.getDate());
  }

  function semiPeriod(d) {
    var t = new Date(dayOf(d) + "T00:00:00");
    if (isNaN(t.getTime())) return { from: "", to: "" };
    var day = t.getDate();
    var y = t.getFullYear();
    var m = t.getMonth();
    function iso(yy, mm, dd) {
      var x = new Date(yy, mm, dd);
      return x.getFullYear() + "-" + pad(x.getMonth() + 1) + "-" + pad(x.getDate());
    }
    if (day >= 13 && day <= 27) return { from: iso(y, m, 13), to: iso(y, m, 27) };
    if (day > 27) return { from: iso(y, m, 28), to: iso(y, m + 1, 12) };
    return { from: iso(y, m - 1, 28), to: iso(y, m, 12) };
  }

  /* Same Thursday–Wednesday week and 13–27 / 28–12 semi-monthly windows
     payroll already uses. A live payPeriod() wins when the page has loaded it. */
  function cutoff(kind, anchor) {
    var k = kind === "semi" || kind === "semi-monthly" || kind === "semimonthly" ? "semi" : "weekly";
    var day = isoOk(anchor) ? dayOf(anchor) : today();
    if (typeof payPeriod === "function") {
      try {
        var live = payPeriod(k, day);
        if (live && isoOk(live.from) && isoOk(live.to)) {
          return { kind: k, from: dayOf(live.from), to: dayOf(live.to) };
        }
      } catch (e) {}
    }
    if (k === "weekly") {
      var from = weekStart(day);
      return { kind: k, from: from, to: addDays(from, 6) };
    }
    var semi = semiPeriod(day);
    return { kind: "semi", from: semi.from, to: semi.to };
  }

  function signBlock(on, name, prev, who, when) {
    var prior = prev && typeof prev === "object" ? prev : {};
    var signed = !!on;
    if (!signed) return { signed: false, name: String(name || "").trim(), at: "", by: "" };
    if (prior.signed) {
      return {
        signed: true,
        name: String(name || prior.name || "").trim(),
        at: prior.at || "",
        by: prior.by || ""
      };
    }
    return {
      signed: true,
      name: String(name || "").trim(),
      at: String(when || new Date().toISOString()),
      by: String(who || "HR")
    };
  }

  function newId(kind) {
    if (typeof uid === "function") return uid(kind === "plan" ? "otp" : "otr");
    return (kind === "plan" ? "otp" : "otr") + Math.random().toString(36).slice(2, 10);
  }

  function normalizeRow(row, kind, wholeNoOt, ctx) {
    var src = row || {};
    var empId = String(src.empId || "").trim();
    var who = personOf(empId, ctx);
    var noOt = !!(wholeNoOt || src.noOt);
    var out = {
      empId: empId,
      empNo: who.empNo || src.empNo || "",
      name: who.name || src.name || "",
      timeFrom: String(src.timeFrom || ""),
      timeTo: String(src.timeTo || ""),
      noOt: noOt
    };
    if (Array.isArray(src.otEditLog) && src.otEditLog.length) out.otEditLog = src.otEditLog.map(function (x) { return Object.assign({}, x); });
    if (src.added && typeof src.added === "object") out.added = Object.assign({}, src.added); /* 15h: who added them, and why */
    if (Array.isArray(src.proof)) out.proof = src.proof.map(function (x) { return Object.assign({}, x); });
    if (kind === "plan") {
      out.task = String(src.task || (noOt ? "No OT" : "")).trim();
      out.reason = String(src.reason || (noOt ? (src.noOtReason || "No OT") : "")).trim();
      out.expectedHours = src.expectedHours != null && String(src.expectedHours).trim() !== "" ? src.expectedHours : (src.hours != null ? src.hours : "");
      out.hours = src.hours != null ? src.hours : "";
      if (noOt) out.noOt = true;
      return out;
    }
    out.hours = src.hours != null ? src.hours : "";
    out.description = String(src.description || (noOt ? "No OT" : "")).trim();
    out.noOtReason = String(src.noOtReason || "");
    out.noOtNote = String(src.noOtNote || "");
    out.notInPlanReason = String(src.notInPlanReason || "");
    return out;
  }

  function build(input, ctx) {
    var src = input || {};
    var kind = src.kind === "plan" || src.kind === "afternoon" ? "plan" : "report";
    var existing = src.existing && typeof src.existing === "object" ? src.existing : null;
    var who = String(src.by || "HR");
    var when = String(src.at || new Date().toISOString());
    var whole = !!src.noOt;
    var rows = (src.rows || []).map(function (r) { return normalizeRow(r, kind, whole, ctx); });
    var doc = {
      id: String(src.id || (existing && existing.id) || newId(kind)),
      kind: kind,
      otDate: dayOf(src.otDate),
      site: String(src.site || "").trim(),
      department: String(src.department || (existing && existing.department) || "").trim(),
      deptHead: String(src.deptHead || "").trim(),
      rows: rows,
      noOt: whole,
      deptSign: signBlock(src.deptSigned != null ? src.deptSigned : (src.deptSign && src.deptSign.signed),
        src.deptName != null ? src.deptName : (src.deptSign && src.deptSign.name) || src.deptHead,
        (existing && existing.deptSign) || src.deptSign, who, when),
      hrSign: signBlock(src.hrSigned != null ? src.hrSigned : (src.hrSign && src.hrSign.signed),
        src.hrName != null ? src.hrName : (src.hrSign && src.hrSign.name),
        (existing && existing.hrSign) || src.hrSign, who, when),
      attachments: attachmentsOf({ attachments: src.attachments }),
      amendments: existing && Array.isArray(existing.amendments) ? existing.amendments.map(function (a) { return Object.assign({}, a); }) : [],
      filedOn: (existing && existing.filedOn) || dayOf(src.filedOn || today()),
      filedBy: (existing && existing.filedBy) || who
    };
    if (kind === "plan") {
      doc.rows.forEach(function (r) { if (whole) r.noOt = true; });
      return doc;
    }
    doc.reportDate = dayOf(src.reportDate || today());
    doc.planId = src.noPlan ? "" : String(src.planId || "");
    doc.noPlan = !!src.noPlan || !doc.planId;
    doc.noOtReason = String(src.noOtReason || "");
    doc.noOtNote = String(src.noOtNote || "");
    doc.proofs = existing && Array.isArray(existing.proofs) ? existing.proofs.map(function (p) { return Object.assign({}, p); }) : [];
    ["signedCopy", "signedLink", "signedBy", "signedAt", "signedOn", "signedStatus", "signedTitle"].forEach(function (k) {
      if (existing && existing[k] != null && existing[k] !== "") doc[k] = clone(existing[k]);
    });
    if (whole) {
      doc.rows.forEach(function (r) {
        r.noOt = true;
        r.noOtReason = r.noOtReason || doc.noOtReason;
        r.noOtNote = r.noOtNote || doc.noOtNote;
      });
    }
    return doc;
  }

  function validate(doc, ctx) {
    var kind = kindOf(doc);
    var errors = [];
    if (!isoOk(doc && doc.otDate)) errors.push("Choose the date.");
    if (!String((doc && doc.site) || "").trim()) errors.push("Choose the project or site.");
    if (!String((doc && doc.deptHead) || "").trim()) errors.push("Name the department head.");
    if (kind === "report" && !attachmentsOf(doc).length) {
      errors.push("A Morning Report needs at least one attachment.");
    }
    var seen = {};
    rowsOf(doc).forEach(function (r, i) {
      var n = i + 1;
      if (!r || !r.empId) {
        errors.push("Row " + n + " needs an employee from the list.");
        return;
      }
      if (seen[r.empId]) errors.push("Row " + n + " repeats an employee. One row each.");
      seen[r.empId] = 1;
      if (!onRoster(r.empId, ctx)) errors.push("Row " + n + " is not on the employee list.");
    });
    if (!rowsOf(doc).length) errors.push("Add at least one employee from the list.");
    var prepared = doc;
    if (kind === "plan" && typeof hrOtValidatePlan === "function") {
      var planRes = hrOtValidatePlan(doc, ctxOrState(ctx));
      if (planRes && planRes.plan) prepared = planRes.plan;
      if (planRes && !planRes.ok) errors = errors.concat(planRes.errors || []);
    }
    if (kind === "report" && typeof hrOtValidateReport === "function") {
      var repRes = hrOtValidateReport(doc, ctxOrState(ctx));
      if (repRes && repRes.report) prepared = repRes.report;
      if (repRes && !repRes.ok) errors = errors.concat(repRes.errors || []);
    }
    if (prepared && prepared !== doc && !prepared.attachments && doc.attachments) prepared.attachments = doc.attachments;
    if (isSundayIso(doc && doc.otDate)) {
      var sunDoc = prepared && prepared.rows ? prepared : doc;
      if (sunDoc === doc) sunDoc = clone(doc);
      (sunDoc.rows || []).forEach(function (r, i) {
        if (!r || r.noOt || sunDoc.noOt) return;
        var present = markedSundayPresent(ctx, r.empId, doc.otDate);
        var adj = sundayOtAdjust(doc.otDate, r.timeFrom, r.timeTo, present);
        if (adj.error) errors.push("Row " + (i + 1) + ": " + adj.error);
        else if (present && adj.clipped) {
          r.timeFrom = adj.start;
          r.timeTo = adj.until;
          r.hours = adj.hours;
          if (r.expectedHours != null && String(r.expectedHours) !== "") r.expectedHours = adj.hours;
          prepared = sunDoc;
        }
      });
    }
    var uniq = [];
    errors.forEach(function (e) { if (uniq.indexOf(e) < 0) uniq.push(e); });
    return { ok: uniq.length === 0, errors: uniq, doc: prepared };
  }

  function inWindow(date, from, to) {
    var d = dayOf(date);
    if (!isoOk(d)) return false;
    if (from && d < dayOf(from)) return false;
    if (to && d > dayOf(to)) return false;
    return true;
  }

  function displayName(empId, fallback, ctx) {
    var who = personOf(empId, ctx);
    var name = who.name || (fallback && (fallback.name || fallback.empName)) || empId || "";
    if (typeof flipName === "function" && who.name) {
      try { return flipName(who.name); } catch (e) {}
    }
    return name;
  }

  function summary(ctx, filter) {
    var from = dayOf(filter && filter.from);
    var to = dayOf(filter && filter.to);
    var map = {};
    function slot(site, empId, row) {
      var key = siteKey(site) + "|" + empId;
      if (!map[key]) {
        var who = personOf(empId, ctx);
        map[key] = {
          site: String(site || "—"),
          empId: empId,
          empNo: (row && row.empNo) || who.empNo || "",
          name: displayName(empId, row, ctx),
          planHours: 0,
          reportHours: 0,
          countedHours: 0
        };
      }
      return map[key];
    }
    plans(ctx).forEach(function (plan) {
      if (!inWindow(plan.otDate, from, to)) return;
      rowsOf(plan).forEach(function (row) {
        if (!row || !row.empId) return;
        if (plan.noOt || row.noOt) return;
        slot(plan.site, row.empId, row).planHours = round2(slot(plan.site, row.empId, row).planHours + hoursOf(row));
      });
    });
    reports(ctx).forEach(function (rep) {
      if (!inWindow(rep.otDate, from, to)) return;
      var counts = countsForOt(rep, ctx);
      rowsOf(rep).forEach(function (row) {
        if (!row || !row.empId) return;
        var hrs = confirmedHours(rep, row);
        var box = slot(rep.site, row.empId, row);
        box.reportHours = round2(box.reportHours + hrs);
        if (counts) box.countedHours = round2(box.countedHours + hrs);
      });
    });
    var rows = Object.keys(map).map(function (k) { return map[k]; });
    rows.sort(function (a, b) {
      return String(a.site).localeCompare(String(b.site), "en") || String(a.name).localeCompare(String(b.name), "en");
    });
    return { from: from, to: to, kind: (filter && filter.kind) || "range", rows: rows };
  }

  function reportsForPlan(plan, ctx) {
    if (!plan) return [];
    return reports(ctx).filter(function (rep) {
      if (!rep) return false;
      if (plan.id && rep.planId && rep.planId === plan.id) return true;
      if (rep.planId && rep.planId !== plan.id) return false;
      return dayOf(rep.otDate) === dayOf(plan.otDate) && sitesMatch(rep.site, plan.site);
    }).map(function (rep) {
      return { report: rep, suggested: !(plan.id && rep.planId === plan.id) };
    });
  }

  function planActual(ctx, filter) {
    var from = dayOf(filter && filter.from);
    var to = dayOf(filter && filter.to);
    return plans(ctx).filter(function (plan) { return inWindow(plan.otDate, from, to); }).map(function (plan) {
      var hits = reportsForPlan(plan, ctx);
      var people = {};
      function slot(empId, row) {
        if (!people[empId]) {
          people[empId] = {
            empId: empId,
            name: displayName(empId, row, ctx),
            planHours: 0,
            reportHours: 0
          };
        }
        return people[empId];
      }
      rowsOf(plan).forEach(function (row) {
        if (!row || !row.empId || plan.noOt || row.noOt) return;
        var box = slot(row.empId, row);
        box.planHours = round2(box.planHours + hoursOf(row));
      });
      hits.forEach(function (hit) {
        rowsOf(hit.report).forEach(function (row) {
          if (!row || !row.empId) return;
          var box = slot(row.empId, row);
          box.reportHours = round2(box.reportHours + confirmedHours(hit.report, row));
        });
      });
      return {
        planId: plan.id || "",
        otDate: dayOf(plan.otDate),
        site: plan.site || "",
        deptHead: plan.deptHead || "",
        reports: hits.map(function (hit) {
          return {
            id: hit.report.id || "",
            suggested: hit.suggested,
            otDate: dayOf(hit.report.otDate),
            reportDate: dayOf(hit.report.reportDate) || addDays(dayOf(plan.otDate), 1),
          };
        }),
        people: Object.keys(people).map(function (id) { return people[id]; }).sort(function (a, b) {
          return String(a.name).localeCompare(String(b.name), "en");
        })
      };
    });
  }

  function linkReport(report, plan) {
    var next = clone(report || {});
    next.planId = plan && plan.id ? plan.id : "";
    next.noPlan = !next.planId;
    if (plan) {
      if (!next.site) next.site = plan.site || "";
      if (!next.deptHead) next.deptHead = plan.deptHead || "";
      if (!next.department) next.department = plan.department || "";
    }
    return next;
  }

  function csvCell(v) {
    var s = String(v == null ? "" : v);
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function summaryCsv(pack) {
    var rows = (pack && pack.rows) || [];
    var lines = [[
      "Project", "Employee no", "Name", "Plan hours", "Morning hours", "Hours that count", "From", "To"
    ].join(",")];
    rows.forEach(function (r) {
      lines.push([
        r.site, r.empNo, r.name, r.planHours, r.reportHours, r.countedHours, pack.from, pack.to
      ].map(csvCell).join(","));
    });
    return lines.join("\r\n") + "\r\n";
  }

  function filings(ctx) {
    var out = [];
    plans(ctx).forEach(function (doc) { out.push({ kind: "plan", doc: doc }); });
    reports(ctx).forEach(function (doc) { out.push({ kind: "report", doc: doc }); });
    out.sort(function (a, b) {
      var da = dayOf(a.doc.otDate), db = dayOf(b.doc.otDate);
      if (da !== db) return da < db ? 1 : -1;
      return String(b.doc.id || "").localeCompare(String(a.doc.id || ""));
    });
    return out;
  }

  function typeLabel(kind) {
    return kind === "plan" ? "Afternoon Plan" : "Morning Report";
  }

  function filingHours(kind, doc) {
    var n = 0;
    rowsOf(doc).forEach(function (row) {
      if (kind === "plan") {
        if (!doc.noOt && !row.noOt) n += hoursOf(row);
      } else n += confirmedHours(doc, row);
    });
    return round2(n);
  }

  function attachmentHtml(doc) {
    var list = attachmentsOf(doc);
    if (!list.length) return '<span class="lbl" data-otf-none="1">no attachment</span>';
    return list.map(function (file) {
      return '<div><a class="btn sm" href="' + esc(file.url) + '" target="_blank" rel="noopener noreferrer">View / download</a> '
        + '<span class="lbl">' + esc(file.title || "Attachment") + "</span></div>";
    }).join("");
  }

  function signHtml(doc) {
    var dept = doc && doc.deptSign && doc.deptSign.signed ? "Dept head" : "Dept head open";
    var hr = doc && doc.hrSign && doc.hrSign.signed ? "HR" : "HR open";
    var cls = signaturesOn(doc) ? "ok" : "warn";
    return '<span class="pill ' + cls + '">' + esc(dept + " · " + hr) + "</span>";
  }

  function peopleHtml(doc) {
    return rowsOf(doc).map(function (r) {
      return esc(displayName(r.empId, r));
    }).filter(Boolean).join(", ") || "—";
  }

  function options(list, selected, blank) {
    var html = '<option value="">' + esc(blank || "—") + "</option>";
    list.forEach(function (item) {
      var value = typeof item === "string" ? item : item.value;
      var label = typeof item === "string" ? item : item.label;
      html += '<option value="' + esc(value) + '"' + (String(selected || "") === String(value) ? " selected" : "") + ">"
        + esc(label) + "</option>";
    });
    return html;
  }

  function empOptions(selected, ctx) {
    var people = roster(ctx).slice().sort(function (a, b) {
      return String(a.name || "").localeCompare(String(b.name || ""), "en");
    });
    return options(people.map(function (e) {
      return { value: e.id, label: (e.empNo ? e.empNo + " · " : "") + (e.name || e.id) };
    }), selected, "— select employee —");
  }

  function reasonOptions(selected) {
    return options(REASONS, selected, "");
  }

  function rowHtml(row, i, kind, locked, ctx) {
    var r = row || {};
    var ro = locked ? " readonly" : "";
    var dis = locked ? " disabled" : "";
    var extra = kind === "plan"
      ? '<td><input data-otf-task value="' + esc(r.task || "") + '" placeholder="Task" style="width:120px"' + ro + "></td>"
        + '<td><input data-otf-reason value="' + esc(r.reason || "") + '" placeholder="Reason" style="width:120px"' + ro + "></td>"
      : '<td><input data-otf-desc value="' + esc(r.description || "") + '" placeholder="What happened" style="width:140px">'
        + '<input data-otf-extra value="' + esc(r.notInPlanReason || "") + '" placeholder="Not on the plan" style="width:140px;margin-top:4px"></td>'
        + "<td>" + '<select data-otf-why' + dis + ">" + reasonOptions(r.noOtReason) + "</select>"
        + '<input data-otf-note value="' + esc(r.noOtNote || "") + '" placeholder="Note if Other" style="width:110px;margin-top:4px"></td>';
    return '<tr data-i="' + i + '">'
      + "<td><select data-otf-emp" + dis + ">" + empOptions(r.empId, ctx) + "</select></td>"
      + extra
      + '<td><input data-otf-hours type="number" step="0.5" min="0" value="' + esc(r.hours != null && String(r.hours) !== "" ? r.hours : (r.expectedHours != null ? r.expectedHours : "")) + '" style="width:72px"' + ro + "></td>"
      + '<td><input data-otf-from type="time" value="' + esc(r.timeFrom || "") + '"' + ro + "></td>"
      + '<td><input data-otf-to type="time" value="' + esc(r.timeTo || "") + '"' + ro + "></td>"
      + '<td><label><input type="checkbox" data-otf-noot' + (r.noOt ? " checked" : "") + dis + "> No OT</label></td>"
      + '<td><button type="button" class="btn sm danger" data-otf-rm="' + i + '"' + dis + ">Remove</button></td>"
      + "</tr>";
  }

  function listHtml(model) {
    var rows = model.filings || [];
    var html = '<div class="card"><div class="card-h"><h3>Filings</h3><span class="lbl">' + rows.length + " on file</span></div><div class=\"card-b\">";
    if (!rows.length) {
      html += '<div class="empty">No OT filing yet. File an Afternoon Plan or a Morning Report.</div>';
    } else {
      html += '<div class="tw"><table><thead><tr><th>Type</th><th>Date</th><th>Project / site</th><th>Department head</th><th>People</th><th class="num">Hours</th><th>Signatures</th><th>Attachments</th><th></th></tr></thead><tbody>';
      rows.forEach(function (item) {
        var doc = item.doc;
        html += "<tr><td>" + esc(typeLabel(item.kind)) + "</td>"
          + '<td class="mono">' + esc(doc.otDate || "") + "</td>"
          + "<td>" + esc(doc.site || "—") + "</td>"
          + "<td>" + esc(doc.deptHead || "—") + "</td>"
          + "<td>" + peopleHtml(doc) + "</td>"
          + '<td class="num">' + esc(String(filingHours(item.kind, doc))) + "</td>"
          + "<td>" + signHtml(doc) + "</td>"
          + "<td>" + attachmentHtml(doc) + "</td>"
          + '<td style="white-space:nowrap">'
          + '<button class="btn sm" type="button" data-otf-open="' + esc(doc.id) + '" data-otf-kind="' + esc(item.kind) + '">Open</button> '
          + '<button class="btn sm" type="button" data-otf-edit="' + esc(doc.id) + '" data-otf-kind="' + esc(item.kind) + '">Edit</button>'
          + (item.kind === "plan" ? ' <button class="btn sm" type="button" data-otf-morning="' + esc(doc.id) + '">Morning report</button>' : "")
          + "</td></tr>";
      });
      html += "</tbody></table></div>";
    }
    html += "</div></div>";
    return html;
  }

  function editHtml(model) {
    var draft = model.draft || { kind: "report", rows: [], attachments: [] };
    var kind = draft.kind === "plan" ? "plan" : "report";
    var locked = !!draft.signedLock;
    var sites = (model.sites || []).slice();
    if (draft.site && sites.indexOf(draft.site) < 0) sites.push(draft.site);
    var planChoices = (model.planChoices || []).map(function (p) {
      return { value: p.id, label: (p.otDate || "") + " · " + (p.site || "Plan") + " · " + (p.deptHead || "") };
    });
    var head = kind === "plan"
      ? "<th>Employee</th><th>Task</th><th>Reason</th><th>OT hours</th><th>Start</th><th>End</th><th>No OT</th><th></th>"
      : "<th>Employee</th><th>What happened</th><th>No OT reason</th><th>OT hours</th><th>Start</th><th>End</th><th>No OT</th><th></th>";
    var rows = (draft.rows && draft.rows.length) ? draft.rows : [];
    var body = rows.length
      ? rows.map(function (r, i) { return rowHtml(r, i, kind, locked, model.ctx); }).join("")
      : '<tr><td colspan="8"><span class="lbl">No one added yet. Add a row and pick the employee from the list.</span></td></tr>';
    var files = attachmentsOf(draft);
    var fileHtml = files.length ? files.map(function (file) {
      return '<div><a href="' + esc(file.url) + '" target="_blank" rel="noopener noreferrer">View / download</a> '
        + esc(file.title || "Attachment")
        + ' <button type="button" class="btn sm danger" data-otf-drop="' + esc(file.url) + '">Remove</button></div>';
    }).join("") : '<div class="lbl" data-otf-none="1">no attachment</div>';
    var pending = (model.pendingNames || []).map(function (name) {
      return '<div class="lbl">Ready to store: ' + esc(name) + "</div>";
    }).join("");
    return '<div class="card"><div class="card-h"><h3>' + (draft.id ? "Edit filing" : "New filing") + "</h3></div><div class=\"card-b stack\">"
      + '<div class="row">'
      + '<div class="f" style="width:200px"><label>Type</label><select id="otf-kind"' + (draft.id ? " disabled" : "") + ">"
      + '<option value="plan"' + (kind === "plan" ? " selected" : "") + ">Afternoon Plan</option>"
      + '<option value="report"' + (kind === "report" ? " selected" : "") + ">Morning Report</option>"
      + "</select></div>"
      + '<div class="f" style="width:160px"><label>Date</label><input id="otf-date" type="date" value="' + esc(draft.otDate || "") + '"></div>'
      + (isSundayIso(draft.otDate) ? '<div class="note" id="otf-sun" style="flex-basis:100%">' + esc(SUNDAY_NOTE) + "</div>" : "")
      + (kind === "report" ? '<div class="f" style="width:160px"><label>Report date</label><input id="otf-rdate" type="date" value="' + esc(draft.reportDate || "") + '"></div>' : "")
      + '<div class="f" style="width:220px"><label>Project / site</label><select id="otf-site">' + options(sites, draft.site, "— select site —") + "</select></div>"
      + '<div class="f" style="width:200px"><label>Department head</label>' + namePick("otf-head", draft.deptHead) + '</div>'
      + '<div class="f" style="width:180px"><label>Department</label><input id="otf-dept" value="' + esc(draft.department || "") + '"></div>'
      + "</div>"
      + (kind === "report"
        ? '<div class="row"><div class="f" style="width:320px"><label>Afternoon plan</label><select id="otf-plan">' + options(planChoices, draft.planId, "— none —") + "</select></div>"
          + '<label style="align-self:end"><input type="checkbox" id="otf-noplan"' + (draft.noPlan ? " checked" : "") + "> No plan for this overtime</label></div>"
        : "")
      + '<label><input type="checkbox" id="otf-noot"' + (draft.noOt ? " checked" : "") + (locked ? " disabled" : "") + "> No OT for the whole filing</label>"
      + (kind === "report"
        ? '<div class="row"><div class="f" style="width:220px"><label>Reason for whole filing</label><select id="otf-why">' + reasonOptions(draft.noOtReason) + "</select></div>"
          + '<div class="f" style="width:260px"><label>Note (required for Other)</label><input id="otf-note" value="' + esc(draft.noOtNote || "") + '"></div></div>'
        : "")
      + '<div class="tw"><table><thead><tr>' + head + '</tr></thead><tbody id="otf-rows">' + body + "</tbody></table></div>"
      + '<div class="row"><button class="btn sm" type="button" id="otf-add"' + (locked ? " disabled" : "") + ">Add employee</button></div>"
      + '<div class="f"><label>Attachments' + (kind === "report" ? " (required for a Morning Report)" : "") + "</label>"
      + fileHtml + pending
      + '<input id="otf-files" type="file" multiple accept="image/*,.pdf,.jpg,.jpeg,.png,.webp,.heic,application/pdf">'
      + '<input id="otf-link" type="url" placeholder="or paste a Google Drive link" value="' + esc(draft.link || "") + '">'
      + '<span class="hint">Scans, PDFs, and photos. Stored the same way as a 201 file upload: Google Drive, or the private file bucket when Drive refuses, and the link is kept on this filing.</span></div>'
      + '<div class="row">'
      + '<label><input type="checkbox" id="otf-dsign"' + (draft.deptSigned ? " checked" : "") + (locked ? " disabled" : "") + "> Department head signed</label>"
      + namePick("otf-dname", draft.deptName || draft.deptHead, { lock: locked })
      + '<label><input type="checkbox" id="otf-hrsign"' + (draft.hrSigned ? " checked" : "") + (locked ? " disabled" : "") + "> HR signed</label>"
      + namePick("otf-hname", draft.hrName, { lock: locked })
      + "</div>"
      + '<div class="note">Signed by both the department head and HR is what counts for Daily Manpower OT. A Morning Report filed here is stored with the other morning reports.</div>'
      + (locked ? '<div class="note">This Morning Report is signed. Start, end, and hours stay as they are. Use Edit OT on the open filing for one person. A reason is required, and both signatures stay.</div>' : "")
      + '<div class="note" id="otf-err" style="border-left-color:var(--crit)"' + (model.error ? "" : " hidden") + ">" + esc(model.error || "") + "</div>"
      + '<div class="row"><button class="btn" type="button" id="otf-cancel">Cancel</button>'
      + '<button class="btn pri" type="button" id="otf-save">Save filing</button></div>'
      + "</div></div>";
  }

  function summaryHtml(model) {
    var pack = model.summary || { rows: [], from: "", to: "" };
    var filter = model.filter || {};
    var html = '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>Summary</h3>'
      + '<span class="lbl">' + esc(pack.from || "") + " → " + esc(pack.to || "") + "</span></div><div class=\"card-b\">";
    html += '<div class="row" style="margin-bottom:10px">'
      + '<div class="f" style="width:220px"><label>Show</label><select id="otf-mode">'
      + '<option value="range"' + (filter.mode !== "weekly" && filter.mode !== "semi" ? " selected" : "") + ">Date range</option>"
      + '<option value="weekly"' + (filter.mode === "weekly" ? " selected" : "") + ">Weekly cutoff</option>"
      + '<option value="semi"' + (filter.mode === "semi" ? " selected" : "") + ">Semi-monthly cutoff</option>"
      + "</select></div>"
      + '<div class="f" style="width:160px"><label>Cutoff date</label><input id="otf-anchor" type="date" value="' + esc(filter.anchor || "") + '"></div>'
      + '<div class="f" style="width:160px"><label>From</label><input id="otf-from" type="date" value="' + esc(pack.from || "") + '"' + (filter.mode === "range" ? "" : " readonly") + "></div>"
      + '<div class="f" style="width:160px"><label>To</label><input id="otf-to" type="date" value="' + esc(pack.to || "") + '"' + (filter.mode === "range" ? "" : " readonly") + "></div>"
      + '<button class="btn" type="button" id="otf-csv">CSV</button>'
      + "</div>";
    html += '<div class="note" style="margin-bottom:10px">Hours are grouped by project and name. Plan hours are the afternoon filing. Morning hours leave out No OT. Hours that count are the morning hours Daily Manpower already uses: both signatures, and the signed copy only when that setting is on.</div>';
    html += '<div class="tw"><table><thead><tr><th>Project</th><th>Employee no</th><th>Name</th><th class="num">Plan hours</th><th class="num">Morning hours</th><th class="num">Hours that count</th></tr></thead><tbody>';
    if (!(pack.rows || []).length) html += '<tr><td colspan="6"><span class="lbl">No OT hours in this window.</span></td></tr>';
    (pack.rows || []).forEach(function (r) {
      html += "<tr><td>" + esc(r.site) + "</td><td class=\"mono\">" + esc(r.empNo || "—") + "</td><td>" + esc(r.name) + "</td>"
        + '<td class="num">' + esc(String(r.planHours)) + "</td>"
        + '<td class="num">' + esc(String(r.reportHours)) + "</td>"
        + '<td class="num">' + esc(String(r.countedHours)) + "</td></tr>";
    });
    html += "</tbody></table></div></div></div>";
    html += '<div class="card"><div class="card-h"><h3>Plan vs actual</h3></div><div class="card-b">';
    var pairs = model.pairs || [];
    if (!pairs.length) html += '<div class="empty">No afternoon plan in this window.</div>';
    pairs.forEach(function (pair) {
      var linked = (pair.reports || []).filter(function (r) { return !r.suggested; });
      var suggested = (pair.reports || []).filter(function (r) { return r.suggested; });
      var morDate = "";
      (pair.reports || []).forEach(function (r) { if (!morDate && r.reportDate) morDate = r.reportDate; });
      if (!morDate) morDate = addDays(pair.otDate, 1);
      html += '<div class="sr-aotp-mor" data-otf-pair="' + esc(pair.planId || pair.otDate) + '" style="margin:10px 0">';
      html += '<div class="sr-aotp-col" style="border:1px solid var(--line,#ddd);border-radius:8px;padding:10px">';
      html += '<div class="sr-pair-h">' + esc(aotpLabel(pair.otDate)) + "</div>";
      html += '<div class="lbl">' + esc(pair.site || "—") + "</div>";
      html += '<div class="tw"><table><thead><tr><th>Name</th><th class="num">Plan hours</th></tr></thead><tbody>';
      if (!(pair.people || []).length) html += '<tr><td colspan="2"><span class="lbl">No hours on this plan.</span></td></tr>';
      (pair.people || []).forEach(function (p) {
        html += "<tr><td>" + esc(p.name) + "</td><td class=\"num\">" + esc(String(p.planHours)) + "</td></tr>";
      });
      html += "</tbody></table></div></div>";
      html += '<div class="sr-aotp-col" style="border:1px solid var(--line,#ddd);border-radius:8px;padding:10px">';
      html += '<div class="sr-pair-h">' + esc(morLabel(morDate)) + "</div>";
      html += '<div class="lbl">' + (linked.length ? "Linked morning report" : "No morning report linked yet") + "</div>";
      suggested.forEach(function (rep) {
        html += '<div class="row"><span class="lbl">Matching morning report ' + esc(rep.id) + "</span>"
          + '<button class="btn sm" type="button" data-otf-link="' + esc(rep.id) + '" data-otf-plan="' + esc(pair.planId) + '">Link</button></div>';
      });
      html += '<div class="tw"><table><thead><tr><th>Name</th><th class="num">Morning hours</th></tr></thead><tbody>';
      if (!(pair.people || []).length) html += '<tr><td colspan="2"><span class="lbl">No morning hours yet.</span></td></tr>';
      (pair.people || []).forEach(function (p) {
        html += "<tr><td>" + esc(p.name) + "</td><td class=\"num\">" + esc(String(p.reportHours)) + "</td></tr>";
      });
      html += "</tbody></table></div></div></div>";
    });
    html += "</div></div>";
    return html;
  }

  function detailHtml(model) {
    var doc = model.detail;
    if (!doc) return "";
    var kind = model.detailKind === "plan" ? "plan" : "report";
    var html = '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>' + esc(typeLabel(kind)) + "</h3>"
      + "<span class=\"lbl\">" + esc(doc.otDate || "") + " · " + esc(doc.site || "") + "</span></div><div class=\"card-b stack\">";
    html += "<div><b>Department head</b> " + esc(doc.deptHead || "—") + "</div>";
    html += "<div>" + signHtml(doc) + "</div>";
    html += "<div><b>Attachments</b> " + attachmentHtml(doc) + "</div>";
    html += '<div class="tw"><table><thead><tr><th>Employee</th><th>Hours</th><th>Start</th><th>End</th><th>No OT</th><th></th></tr></thead><tbody>';
    rowsOf(doc).forEach(function (r) {
      var hrs = kind === "plan" ? (doc.noOt || r.noOt ? 0 : hoursOf(r)) : confirmedHours(doc, r);
      var edit = kind === "report" && signaturesOn(doc)
        ? ' <button class="btn sm" type="button" data-ot-edit="' + esc(doc.id) + '" data-ot-emp="' + esc(r.empId) + '">Edit OT</button>'
        : "";
      html += "<tr><td>" + esc(displayName(r.empId, r)) + "</td><td class=\"num\">" + esc(String(hrs)) + "</td>"
        + "<td>" + esc(r.timeFrom || "—") + "</td><td>" + esc(r.timeTo || "—") + "</td>"
        + "<td>" + (r.noOt || doc.noOt ? "No OT" : "—") + "</td><td>" + edit + "</td></tr>";
    });
    html += "</tbody></table></div>";
    html += '<div class="row"><button class="btn" type="button" id="otf-back">Back</button>'
      + '<button class="btn" type="button" data-otf-edit="' + esc(doc.id) + '" data-otf-kind="' + kind + '">Edit</button></div>';
    html += "</div></div>";
    return html;
  }

  function pageHtml(model) {
    model = model || {};
    var tab = model.tab || "list";
    var html = '<div class="row" style="margin-bottom:12px">'
      + '<button class="btn pri" type="button" id="otf-new">New filing</button>'
      + '<button class="btn' + (tab === "list" ? " pri" : "") + '" type="button" data-otf-tab="list">Filings</button>'
      + '<button class="btn' + (tab === "summary" ? " pri" : "") + '" type="button" data-otf-tab="summary">Summary</button>'
      + (root.hrOtMatch ? '<button class="btn' + (tab === "match" ? " pri" : "") + '" type="button" data-otf-tab="match">Match with phone</button>' : "")
      + "</div>"
      + '<div class="note" style="margin-bottom:12px">File the Afternoon Overtime Plan and the Morning OT Report for one project and one date. '
      + "Pick each person from the employee list. Hours, start, and end are on the row, or mark No OT. "
      + "A Morning Report needs at least one scan, PDF, or photo. A filing that has none shows no attachment. "
      + "Both the department head and HR signatures are what counts for OT.</div>";
    if (tab === "edit") html += editHtml(model);
    else if (tab === "summary") html += summaryHtml(model);
    else if (tab === "match" && root.hrOtMatch) html += root.hrOtMatch.tabHtml(root);
    else html += detailHtml(model) + listHtml(model);
    return html;
  }

  function blankDraft(kind, ctx) {
    var S = ctxOrState(ctx).S || {};
    var hrName = (S.settings && (S.settings.hrStaff || S.settings.hrHead)) || "";
    return {
      kind: kind === "plan" ? "plan" : "report",
      otDate: (S.ui && S.ui.dailyDate) || today(),
      reportDate: today(),
      site: "",
      department: "",
      deptHead: "",
      rows: [{ empId: "", hours: "", timeFrom: "", timeTo: "", noOt: false, task: "", reason: "", description: "" }],
      noOt: false,
      noOtReason: "",
      noOtNote: "",
      planId: "",
      noPlan: kind !== "plan",
      attachments: [],
      deptSigned: false,
      deptName: "",
      hrSigned: false,
      hrName: hrName,
      link: ""
    };
  }

  function draftFromDoc(doc, kind) {
    var k = kind || kindOf(doc);
    var rows = rowsOf(doc).map(function (r) {
      return {
        empId: r.empId || "",
        empNo: r.empNo || "",
        name: r.name || "",
        hours: r.hours != null && String(r.hours) !== "" ? r.hours : (r.expectedHours != null ? r.expectedHours : ""),
        expectedHours: r.expectedHours,
        timeFrom: r.timeFrom || "",
        timeTo: r.timeTo || "",
        noOt: !!r.noOt,
        task: r.task || "",
        reason: r.reason || "",
        description: r.description || "",
        noOtReason: r.noOtReason || "",
        noOtNote: r.noOtNote || "",
        notInPlanReason: r.notInPlanReason || "",
        otEditLog: r.otEditLog || [],
        added: r.added || null,
        proof: r.proof || []
      };
    });
    return {
      id: doc.id,
      existing: doc,
      kind: k,
      otDate: doc.otDate || "",
      reportDate: doc.reportDate || "",
      site: doc.site || "",
      department: doc.department || "",
      deptHead: doc.deptHead || "",
      rows: rows,
      noOt: !!doc.noOt,
      noOtReason: doc.noOtReason || "",
      noOtNote: doc.noOtNote || "",
      planId: doc.planId || "",
      noPlan: !!(doc.noPlan || !doc.planId),
      attachments: attachmentsOf(doc),
      deptSigned: !!(doc.deptSign && doc.deptSign.signed),
      deptName: (doc.deptSign && doc.deptSign.name) || doc.deptHead || "",
      hrSigned: !!(doc.hrSign && doc.hrSign.signed),
      hrName: (doc.hrSign && doc.hrSign.name) || "",
      link: "",
      signedLock: k === "report" && signaturesOn(doc)
    };
  }

  function findDoc(kind, id, ctx) {
    var list = kind === "plan" ? plans(ctx) : reports(ctx);
    var hit = null;
    list.forEach(function (doc) { if (!hit && doc.id === id) hit = doc; });
    return hit;
  }

  function ensureUi() {
    var S = state();
    S.ui = S.ui || {};
    if (!S.ui.otFile) {
      var day = today();
      var week = cutoff("weekly", day);
      S.ui.otFile = {
        tab: "list",
        mode: "range",
        from: week.from,
        to: week.to,
        anchor: day,
        draft: null,
        editing: "",
        detailId: "",
        detailKind: "",
        error: ""
      };
    }
    return S.ui.otFile;
  }

  function currentFilter(ui) {
    var mode = ui.mode === "weekly" || ui.mode === "semi" ? ui.mode : "range";
    if (mode === "range") return { mode: mode, kind: "range", from: ui.from, to: ui.to, anchor: ui.anchor };
    var window = cutoff(mode, ui.anchor || today());
    return { mode: mode, kind: window.kind, from: window.from, to: window.to, anchor: ui.anchor || today() };
  }

  function planChoices(date, ctx) {
    var d = dayOf(date);
    if (typeof hrOtPlansForDate === "function") return hrOtPlansForDate(d, ctxOrState(ctx));
    return plans(ctx).filter(function (p) { return dayOf(p.otDate) === d; });
  }

  function modelFromState() {
    var ui = ensureUi();
    var filter = currentFilter(ui);
    var ctx = { S: state() };
    var model = {
      tab: ui.tab || "list",
      error: ui.error || "",
      filter: filter,
      summary: summary(ctx, filter),
      pairs: planActual(ctx, filter),
      filings: filings(ctx),
      sites: siteList(ctx),
      ctx: ctx,
      pendingNames: pendingFiles.map(function (f) { return f.name || "file"; }),
      draft: ui.draft,
      detail: null,
      detailKind: ui.detailKind || ""
    };
    if (ui.tab === "edit" && ui.draft) {
      model.planChoices = planChoices(ui.draft.otDate, ctx);
    }
    if (ui.detailId) {
      model.detail = findDoc(ui.detailKind, ui.detailId, ctx);
      model.detailKind = ui.detailKind;
    }
    return model;
  }

  function paint() {
    if (typeof root.setCrumb === "function") {
      root.setCrumb("OT Reports", "Payroll · afternoon plan and morning report");
    }
    return pageHtml(modelFromState());
  }

  function val(id) {
    var el = typeof document !== "undefined" && document.getElementById && document.getElementById(id);
    return el ? String(el.value || "") : "";
  }

  function checked(id) {
    var el = typeof document !== "undefined" && document.getElementById && document.getElementById(id);
    return !!(el && el.checked);
  }

  function captureDraft() {
    var ui = ensureUi();
    if (ui.tab !== "edit" || !ui.draft) return;
    if (typeof document === "undefined" || !document.getElementById || !document.getElementById("otf-kind")) return;
    var draft = ui.draft;
    if (!draft.id) draft.kind = val("otf-kind") === "plan" ? "plan" : "report";
    draft.otDate = val("otf-date");
    if (draft.kind === "report") draft.reportDate = val("otf-rdate");
    draft.site = val("otf-site");
    draft.deptHead = val("otf-head");
    draft.department = val("otf-dept");
    draft.noOt = checked("otf-noot");
    draft.noOtReason = val("otf-why");
    draft.noOtNote = val("otf-note");
    draft.planId = val("otf-plan");
    draft.noPlan = draft.kind === "report" ? checked("otf-noplan") || !draft.planId : false;
    draft.deptSigned = checked("otf-dsign");
    draft.deptName = val("otf-dname");
    draft.hrSigned = checked("otf-hrsign");
    draft.hrName = val("otf-hname");
    draft.link = val("otf-link");
    var box = document.getElementById("otf-rows");
    if (!box) return;
    draft.rows = Array.prototype.map.call(box.querySelectorAll("tr[data-i]"), function (tr) {
      function g(sel) {
        var el = tr.querySelector(sel);
        return el ? el.value : "";
      }
      var prev = {};
      var i = Number(tr.getAttribute("data-i"));
      if (draft.rows && draft.rows[i]) prev = draft.rows[i];
      return {
        empId: g("[data-otf-emp]"),
        hours: g("[data-otf-hours]"),
        timeFrom: g("[data-otf-from]"),
        timeTo: g("[data-otf-to]"),
        noOt: !!(tr.querySelector("[data-otf-noot]") && tr.querySelector("[data-otf-noot]").checked),
        task: g("[data-otf-task]"),
        reason: g("[data-otf-reason]"),
        description: g("[data-otf-desc]"),
        noOtReason: g("[data-otf-why]"),
        noOtNote: g("[data-otf-note]"),
        notInPlanReason: (tr.querySelector("[data-otf-extra]") ? tr.querySelector("[data-otf-extra]").value : (prev.notInPlanReason || "")),
        otEditLog: prev.otEditLog || [],
        added: prev.added || null,
        proof: prev.proof || [],
        empNo: prev.empNo || "",
        name: prev.name || ""
      };
    });
  }

  function captureFilter() {
    var ui = ensureUi();
    if (typeof document === "undefined" || !document.getElementById || !document.getElementById("otf-mode")) return;
    ui.mode = val("otf-mode") || ui.mode;
    ui.anchor = val("otf-anchor") || ui.anchor;
    if (ui.mode === "range") {
      ui.from = val("otf-from") || ui.from;
      ui.to = val("otf-to") || ui.to;
    } else {
      var window = cutoff(ui.mode, ui.anchor || today());
      ui.from = window.from;
      ui.to = window.to;
    }
  }

  function redraw() {
    if (typeof root.render === "function") root.render();
  }

  function fail(message) {
    var ui = ensureUi();
    ui.error = message || "";
    var el = typeof document !== "undefined" && document.getElementById && document.getElementById("otf-err");
    if (el) {
      el.hidden = !message;
      el.textContent = message || "";
      return;
    }
    redraw();
  }

  function durable(url) {
    var link = String(url || "").trim();
    if (typeof durableDriveUrl === "function") {
      var next = durableDriveUrl(link);
      if (next) link = next;
    }
    if (typeof isEphemeralUrl === "function" && isEphemeralUrl(link)) return "";
    return link;
  }

  async function storeFiles(files) {
    var stored = [];
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      if (!file) continue;
      if (typeof storeOtFile !== "function") throw new Error("File storage is not available.");
      var out = await storeOtFile(file);
      if (!out || !out.url) throw new Error("The file was stored without a link.");
      stored.push({ url: out.url, title: out.title || file.name || "Attachment", on: today(), by: typeof whoEdits === "function" ? whoEdits() : "HR", mime: file.type || "" });
    }
    return stored;
  }

  async function saveDraft() {
    captureDraft();
    var ui = ensureUi();
    var draft = ui.draft;
    if (!draft) return;
    var files = attachmentsOf(draft);
    try {
      var uploaded = await storeFiles(pendingFiles);
      uploaded.forEach(function (file) { files = addAttachment(files, file); });
      var link = durable(draft.link);
      if (draft.link && !link) {
        fail("That link will not last. Paste the Google Drive file link.");
        return;
      }
      if (link) files = addAttachment(files, { url: link, title: "Drive link", on: today(), by: typeof whoEdits === "function" ? whoEdits() : "HR" });
    } catch (err) {
      fail((err && err.message) || "The file could not be stored.");
      return;
    }
    var actor = typeof whoEdits === "function" ? whoEdits() : "HR";
    var doc = build(Object.assign({}, draft, { attachments: files, by: actor, existing: draft.existing || null }), { S: state() });
    var res = validate(doc, { S: state() });
    if (!res.ok) {
      fail(res.errors.join(" "));
      return;
    }
    var saved = res.doc;
    var coll = saved.kind === "plan" || kindOf(saved) === "plan" ? "otplans" : "otreps";
    var S = state();
    var prior = (S[coll] && S[coll][saved.id]) || draft.existing || null;
    if (prior && typeof hrOtWithAmendment === "function") {
      saved = hrOtWithAmendment(saved, prior, actor, new Date().toISOString());
    }
    if (coll === "otreps" && prior && root.hrOtSync && root.hrOtSync.preserveSignedReport) {
      var kept = root.hrOtSync.preserveSignedReport(prior, saved);
      saved.rows = kept.rows;
      saved.deptSign = kept.deptSign;
      saved.hrSign = kept.hrSign;
      if (kept.attachments) saved.attachments = kept.attachments;
      ["signedCopy", "signedLink", "signedBy", "signedAt", "signedOn", "signedStatus", "signedTitle"].forEach(function (k) {
        if (Object.prototype.hasOwnProperty.call(kept, k)) saved[k] = kept[k];
      });
    }
    if (coll === "otplans") {
      delete saved.reportDate;
      delete saved.planId;
      delete saved.noPlan;
      delete saved.noOtReason;
      delete saved.noOtNote;
      delete saved.proofs;
    }
    S[coll] = S[coll] || {};
    S[coll][saved.id] = saved;
    try {
      if (typeof put === "function") {
        var ok = await put(coll, saved.id, saved);
        if (ok === false) {
          fail("The filing was not saved.");
          return;
        }
      }
    } catch (err) {
      fail((err && err.message) || "The filing was not saved.");
      return;
    }
    pendingFiles = [];
    ui.tab = "list";
    ui.draft = null;
    ui.error = "";
    ui.detailId = saved.id;
    ui.detailKind = coll === "otplans" ? "plan" : "report";
    if (typeof toast === "function") toast(coll === "otplans" ? "Afternoon OT plan saved." : "Morning OT report saved.", "ok");
    redraw();
    /* The doc is already stored. A signed Morning OT Report syncs that date
       now; a failure only toasts. The nightly sync is the backup. */
    if (coll === "otreps") {
      try { await queueSignedOtSync(saved); }
      catch (err) { /* queueSignedOtSync already keeps the saved doc */ }
    }
  }

  function queueSignedOtSync(saved) {
    if (!saved || !signaturesOn(saved)) return Promise.resolve(null);
    var date = dayOf(saved.otDate);
    if (!isoOk(date)) return Promise.resolve(null);
    var f = (root && typeof root.fetch === "function") ? root.fetch : (typeof fetch === "function" ? fetch : null);
    if (!f) return Promise.resolve(null);
    return Promise.resolve().then(function () {
      return f.call(root, "/.netlify/functions/ot-sync", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ op: "sync", from: date, to: date }),
      });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) throw new Error((j && j.error) || ("The OT sync did not answer (" + res.status + ")."));
        return j;
      });
    }).catch(function (err) {
      if (typeof toast === "function") toast("The OT sync did not run now (" + ((err && err.message) || "it did not answer") + "); the nightly sync puts the hours on Daily Manpower.", "err");
      return null;
    });
  }

  async function linkPair(reportId, planId) {
    var S = state();
    var report = S.otreps && S.otreps[reportId];
    var plan = S.otplans && S.otplans[planId];
    if (!report || !plan) {
      if (typeof toast === "function") toast("That plan or report is not on file.", "err");
      return;
    }
    var next = linkReport(report, plan);
    if (typeof hrOtWithAmendment === "function") {
      next = hrOtWithAmendment(next, report, typeof whoEdits === "function" ? whoEdits() : "HR", new Date().toISOString());
    }
    if (root.hrOtSync && root.hrOtSync.preserveSignedReport) {
      var kept = root.hrOtSync.preserveSignedReport(report, next);
      next.rows = kept.rows;
      next.deptSign = kept.deptSign;
      next.hrSign = kept.hrSign;
      if (kept.attachments) next.attachments = kept.attachments;
    }
    var res = typeof hrOtValidateReport === "function" ? hrOtValidateReport(next, { S: S }) : { ok: true };
    if (res && res.ok === false) {
      if (typeof toast === "function") toast((res.errors || []).join(" "), "err");
      return;
    }
    S.otreps[next.id] = next;
    if (typeof put === "function") await put("otreps", next.id, next);
    if (typeof toast === "function") toast("Morning report linked to the afternoon plan.", "ok");
    redraw();
  }

  function downloadCsv() {
    var text = summaryCsv(modelFromState().summary);
    if (typeof document === "undefined" || !document.createElement) return text;
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    a.download = "ot-reports.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    return text;
  }

  function openNew(kind, seed) {
    pendingFiles = [];
    var ui = ensureUi();
    var draft = blankDraft(kind || "report");
    if (seed) Object.assign(draft, seed);
    ui.tab = "edit";
    ui.draft = draft;
    ui.error = "";
    ui.detailId = "";
    redraw();
  }

  function openEdit(kind, id) {
    var doc = findDoc(kind, id);
    if (!doc) return;
    pendingFiles = [];
    var ui = ensureUi();
    ui.tab = "edit";
    ui.draft = draftFromDoc(doc, kind);
    ui.error = "";
    ui.detailId = "";
    redraw();
  }

  function onClick(ev) {
    var t = ev.target && ev.target.closest ? ev.target : null;
    if (!t || !t.closest) return;
    if (t.closest("#otf-new")) {
      openNew("report");
      return;
    }
    var tab = t.closest("[data-otf-tab]");
    if (tab) {
      captureFilter();
      var ui = ensureUi();
      ui.tab = tab.getAttribute("data-otf-tab") || "list";
      ui.error = "";
      if (ui.tab !== "edit") ui.draft = null;
      redraw();
      return;
    }
    var open = t.closest("[data-otf-open]");
    if (open) {
      var uiOpen = ensureUi();
      uiOpen.detailId = open.getAttribute("data-otf-open");
      uiOpen.detailKind = open.getAttribute("data-otf-kind") || "report";
      uiOpen.tab = "list";
      redraw();
      return;
    }
    var edit = t.closest("[data-otf-edit]");
    if (edit) {
      openEdit(edit.getAttribute("data-otf-kind") || "report", edit.getAttribute("data-otf-edit"));
      return;
    }
    var morning = t.closest("[data-otf-morning]");
    if (morning) {
      var plan = findDoc("plan", morning.getAttribute("data-otf-morning"));
      if (!plan) return;
      var rows = rowsOf(plan).map(function (r) {
        return {
          empId: r.empId,
          hours: r.expectedHours || r.hours || "",
          timeFrom: r.timeFrom || "",
          timeTo: r.timeTo || "",
          description: r.task ? (r.task + (r.reason ? " — " + r.reason : "")) : "",
          noOt: !!(plan.noOt || r.noOt)
        };
      });
      openNew("report", {
        kind: "report",
        otDate: plan.otDate,
        site: plan.site,
        deptHead: plan.deptHead,
        department: plan.department || "",
        planId: plan.id,
        noPlan: false,
        deptName: plan.deptHead || "",
        rows: rows
      });
      return;
    }
    if (t.closest("#otf-add")) {
      captureDraft();
      ensureUi().draft.rows.push({ empId: "", hours: "", timeFrom: "", timeTo: "", noOt: false, task: "", reason: "", description: "" });
      redraw();
      return;
    }
    var rm = t.closest("[data-otf-rm]");
    if (rm) {
      captureDraft();
      ensureUi().draft.rows.splice(Number(rm.getAttribute("data-otf-rm")), 1);
      redraw();
      return;
    }
    var drop = t.closest("[data-otf-drop]");
    if (drop) {
      captureDraft();
      var url = drop.getAttribute("data-otf-drop");
      var draft = ensureUi().draft;
      draft.attachments = attachmentsOf(draft).filter(function (file) { return file.url !== url; });
      redraw();
      return;
    }
    if (t.closest("#otf-cancel") || t.closest("#otf-back")) {
      pendingFiles = [];
      var uiCancel = ensureUi();
      uiCancel.tab = "list";
      uiCancel.draft = null;
      uiCancel.error = "";
      if (t.closest("#otf-back")) uiCancel.detailId = "";
      redraw();
      return;
    }
    if (t.closest("#otf-save")) {
      saveDraft();
      return;
    }
    if (t.closest("#otf-csv")) {
      captureFilter();
      downloadCsv();
      return;
    }
    var link = t.closest("[data-otf-link]");
    if (link) {
      linkPair(link.getAttribute("data-otf-link"), link.getAttribute("data-otf-plan"));
      return;
    }
    var editOt = t.closest("[data-ot-edit]");
    if (editOt && typeof openOtReportHourEdit === "function") {
      openOtReportHourEdit(editOt.getAttribute("data-ot-edit"), editOt.getAttribute("data-ot-emp"));
    }
  }

  function onChange(ev) {
    var t = ev.target;
    if (!t) return;
    if (t.id === "otf-files") {
      pendingFiles = pendingFiles.concat(Array.prototype.slice.call(t.files || []));
      t.value = "";
      captureDraft();
      redraw();
      return;
    }
    if (t.id === "otf-kind" || t.id === "otf-date" || t.id === "otf-plan" || t.id === "otf-noplan") {
      captureDraft();
      var draft = ensureUi().draft;
      if (t.id === "otf-plan" && draft && draft.planId) draft.noPlan = false;
      if (t.id === "otf-noplan" && draft && draft.noPlan) draft.planId = "";
      redraw();
      return;
    }
    if (t.id === "otf-mode" || t.id === "otf-anchor" || t.id === "otf-from" || t.id === "otf-to") {
      captureFilter();
      redraw();
    }
  }

  function wireFiling() {
    var view = typeof document !== "undefined" && document.getElementById && document.getElementById("view");
    if (!view || view.__otfWired) return;
    view.__otfWired = true;
    view.addEventListener("click", onClick);
    view.addEventListener("change", onChange);
  }

  function injectNav() {
    if (typeof document === "undefined" || !document.getElementById) return;
    var nav = document.getElementById("nav");
    if (!nav || nav.querySelector('[data-nav="otfile"]')) return;
    var after = nav.querySelector('[data-nav="otrep"]') || nav.querySelector('[data-nav="otplan"]');
    var b = document.createElement("button");
    var view = state().ui && state().ui.view;
    b.className = "nav-i" + (view === "otfile" ? " on" : "");
    b.setAttribute("data-nav", "otfile");
    b.type = "button";
    b.innerHTML = '<svg><use href="#i-clock"/></svg><span>OT Reports</span>';
    if (after && after.parentNode) after.parentNode.insertBefore(b, after.nextSibling);
    else nav.appendChild(b);
  }

  function wrapRender() {
    if (typeof root.render !== "function" || root.render.__hrOtFiling) return;
    var orig = root.render;
    function wrapped() {
      var S = state();
      var view = S.ui && S.ui.view;
      if (view === "otfile") {
        try { if (typeof root.captureDailyForm === "function") root.captureDailyForm(); } catch (e) {}
        if (typeof root.renderNav === "function") root.renderNav();
        try { injectNav(); } catch (e2) {}
        var box = document.getElementById("view");
        if (box) {
          box.innerHTML = paint();
          try { wireFiling(); } catch (e3) {}
        }
        try { if (typeof root.enqueueDailySave === "function") root.enqueueDailySave(""); } catch (e4) {}
        return;
      }
      var out = orig.apply(this, arguments);
      try { injectNav(); } catch (e5) {}
      return out;
    }
    wrapped.__hrOtFiling = true;
    root.render = wrapped;
  }

  function boot() {
    if (root.__hrOtFilingBoot) return true;
    if (typeof root.render !== "function") return false;
    root.__hrOtFilingBoot = true;
    wrapRender();
    try { injectNav(); } catch (e) {}
    return true;
  }

  var api = {
    addAttachment: addAttachment,
    attachmentLabel: attachmentLabel,
    attachmentsOf: attachmentsOf,
    bothSigned: bothSigned,
    build: build,
    cutoff: cutoff,
    draftFromDoc: draftFromDoc,
    filings: filings,
    kindOf: kindOf,
    linkReport: linkReport,
    openNew: openNew,
    pageHtml: pageHtml,
    paint: paint,
    planActual: planActual,
    aotpLabel: aotpLabel,
    morLabel: morLabel,
    dotDate: dotDate,
    isSundayIso: isSundayIso,
    sundayOtAdjust: sundayOtAdjust,
    sundayNote: function () { return SUNDAY_NOTE; },
    reportsForPlan: reportsForPlan,
    signBlock: signBlock,
    summary: summary,
    summaryCsv: summaryCsv,
    saveDraft: saveDraft,
    validate: validate
  };

  root.hrOtFiling = api;
  if (typeof module === "object" && module.exports) module.exports = api;

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
    else boot();
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
