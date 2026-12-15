/**
 * Daily Manpower OT sync.
 * Signed Morning OT Reports (collection "otreps") are the source of OT hours.
 * An override on the manpower row wins over the synced number.
 * This file does not read the network and does not write a document.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrOtSync = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var OT_FIELDS = ["ot", "otHours", "overtime", "otSynced", "otOverride", "otAudit"];

  function round2(n) {
    return Math.round(Number(n) * 100) / 100;
  }

  function numOrNull(v) {
    if (v == null || String(v).trim() === "") return null;
    var n = Number(v);
    return Number.isFinite(n) ? round2(n) : null;
  }

  function sameNum(a, b) {
    var x = numOrNull(a);
    var y = numOrNull(b);
    if (x == null || y == null) return x == null && y == null;
    return x === y;
  }

  function dayOf(v) {
    var m = String(v || "").trim().match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : "";
  }

  function isoOk(v) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
  }

  function dailyDocId(date) {
    return "d" + dayOf(date).replace(/-/g, "");
  }

  function addIsoDays(iso, n) {
    var d = dayOf(iso);
    if (!d) return "";
    var p = d.split("-").map(Number);
    var dt = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    dt.setUTCDate(dt.getUTCDate() + Number(n || 0));
    return dt.toISOString().slice(0, 10);
  }

  function eachDate(from, to, cap) {
    var start = dayOf(from);
    var end = dayOf(to || from);
    var out = [];
    var limit = cap || 120;
    if (!start || !end) return out;
    if (end < start) {
      var swap = start;
      start = end;
      end = swap;
    }
    var d = start;
    var guard = 0;
    while (d <= end && guard < limit) {
      out.push(d);
      d = addIsoDays(d, 1);
      guard += 1;
    }
    return out;
  }

  /* "Danao SPLPA", "Danao-SPLPA", and "DANAO  SPLPA" are the same area. */
  function siteKey(s) {
    return String(s || "")
      .replace(/[\u00A0\u2007\u202F]/g, " ")
      .trim()
      .toLowerCase()
      .replace(/[-–—_/.,]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function sitesMatch(reportSite, rowSite) {
    var a = siteKey(reportSite);
    var b = siteKey(rowSite);
    if (!a || !b) return true;
    return a === b;
  }

  function digits(v) {
    return String(v || "").replace(/\D/g, "").replace(/^0+/, "");
  }

  /* Same truthiness the portal uses for settings flags. A missing key stays off. */
  function flagOn(v) {
    return v === true || v === 1 || v === "1"
      || String(v).toLowerCase() === "true"
      || String(v).toLowerCase() === "on"
      || String(v).toLowerCase() === "yes";
  }

  function signBlockOn(block) {
    return !!(block && typeof block === "object" && flagOn(block.signed));
  }

  function signedCopyOnFile(doc) {
    if (!doc || typeof doc !== "object") return false;
    var pack = doc.signedCopy && typeof doc.signedCopy === "object" ? doc.signedCopy : null;
    var url = String((pack && pack.url) || doc.signedLink || "").trim();
    return !!url;
  }

  /* Settings otSignedCopyRequired. Missing or off means a scan is not required.
     This matches hrOtSignedCopyRequired in the portal. */
  function copyRequired(settings) {
    if (!settings || typeof settings !== "object") return false;
    if (!Object.prototype.hasOwnProperty.call(settings, "otSignedCopyRequired")) return false;
    return flagOn(settings.otSignedCopyRequired);
  }

  /* "Signed copy received / Confirmed" — the words stored when HR uploads
     the signed scan (hr-ot-forms.js). The scan confirms the report even
     when the portal's HR tick (hrSign) was left off. */
  var SIGNED_COPY_STATUS = "signed copy received / confirmed";
  function signedCopyReceived(doc) {
    if (!doc || typeof doc !== "object") return false;
    if (signedCopyOnFile(doc)) return true;
    var pack = doc.signedCopy && typeof doc.signedCopy === "object" ? doc.signedCopy : null;
    var status = String((pack && pack.status) || doc.signedStatus || "").trim().toLowerCase();
    return status === SIGNED_COPY_STATUS;
  }

  /* Both portal ticks. The uploaded scan is required on top of them only
     when otSignedCopyRequired is on. Editing a report still needs this. */
  function portalSigned(doc, settings) {
    if (!doc || typeof doc !== "object") return false;
    if (!signBlockOn(doc.deptSign) || !signBlockOn(doc.hrSign)) return false;
    if (copyRequired(settings) && !signedCopyOnFile(doc)) return false;
    return true;
  }

  /* Hours count when the portal ticks are on, or when HR has received the
     signed scan (hrSign may still be off). A re-sync must not treat that
     scan as zero. */
  function reportCounts(doc, settings) {
    if (portalSigned(doc, settings)) return true;
    return signedCopyReceived(doc);
  }

  function clockMinutes(v) {
    var s = String(v || "").trim();
    if (!s) return null;
    var ampm = /am|pm/i.exec(s);
    var hm = /(\d{1,2})(?::(\d{2}))?/.exec(s);
    if (!hm) return null;
    var h = Number(hm[1]);
    var mi = Number(hm[2] || 0);
    if (ampm) {
      var ap = ampm[0].toLowerCase();
      if (ap === "pm" && h < 12) h += 12;
      if (ap === "am" && h === 12) h = 0;
    }
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }

  function clockHours(from, to) {
    var a = clockMinutes(from);
    var b = clockMinutes(to);
    if (a == null || b == null || a === b) return 0;
    var mins = b - a;
    if (mins < 0) mins += 1440;
    return round2(mins / 60);
  }

  function hoursOf(row) {
    if (!row) return 0;
    var typed = row.hours != null && String(row.hours).trim() !== "" ? row.hours : row.expectedHours;
    var n = numOrNull(typed);
    if (n != null && n > 0) return n;
    var c = clockHours(row.timeFrom, row.timeTo);
    return c > 0 ? c : 0;
  }

  function rowsOf(doc) {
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
      hours: doc.hours,
      expectedHours: doc.expectedHours,
      timeFrom: doc.timeFrom || "",
      timeTo: doc.timeTo || "",
      noOt: !!doc.noOt,
      otEditLog: Array.isArray(doc.otEditLog) ? doc.otEditLog : [],
    });
    return rows;
  }

  function isNoOt(report, row) {
    return !!(report && row && (report.noOt || row.noOt));
  }

  function samePerson(reportRow, key, dailyRow) {
    var id = String((reportRow && reportRow.empId) || "").trim();
    var keyId = String(key || "");
    if (id && (id === keyId || (dailyRow && String(dailyRow.empId || "") === id))) return true;
    if (id && id !== keyId && !(dailyRow && String(dailyRow.empId || "") === id)) return false;
    var no = digits(reportRow && reportRow.empNo);
    if (!no) return false;
    if (dailyRow && digits(dailyRow.empNo) && digits(dailyRow.empNo) === no) return true;
    if (!id && digits(keyId) === no) return true;
    return false;
  }

  function cellHours(row) {
    if (!row) return null;
    var raw = row.ot != null && String(row.ot).trim() !== "" ? row.ot
      : row.otHours != null && String(row.otHours).trim() !== "" ? row.otHours
      : row.overtime != null && String(row.overtime).trim() !== "" ? row.overtime
      : null;
    return numOrNull(raw);
  }

  /* Effective hours: override if present, otherwise the synced report hours,
     otherwise the stored cell (days not synced yet). */
  function effectiveOt(row) {
    if (!row || typeof row !== "object") {
      return { hours: 0, kind: "none", synced: null, override: null };
    }
    var override = null;
    var ov = row.otOverride;
    if (ov && typeof ov === "object") override = numOrNull(ov.hours);
    if (override != null && override < 0) override = null;
    var synced = null;
    if (Object.prototype.hasOwnProperty.call(row, "otSynced")) synced = numOrNull(row.otSynced);
    if (override != null) {
      return { hours: override, kind: "override", synced: synced, override: override };
    }
    if (synced != null) {
      return { hours: synced < 0 ? 0 : synced, kind: "synced", synced: synced < 0 ? 0 : synced, override: null };
    }
    var cell = cellHours(row);
    var hours = cell != null && cell >= 0 ? cell : 0;
    return { hours: hours, kind: "cell", synced: null, override: null };
  }

  function shiftOf(row) {
    var from = clockMinutes(row && row.timeFrom);
    var to = clockMinutes(row && row.timeTo);
    var span = from != null && to != null && from !== to ? from + "-" + to : "";
    return { span: span, hours: hoursOf(row) };
  }

  /* Two filings of one shift (two plan ids, same clock span or the same
     hours when one filing has no clock) count once. Different spans add,
     including 18:00–22:00 plus 22:00–23:00. */
  function sameShift(a, b) {
    if (a.span && b.span) return a.span === b.span;
    if (!a.span && !b.span) return a.hours === b.hours;
    return a.hours > 0 && a.hours === b.hours;
  }

  function personSiteKeys(allRows, targetKey, targetRow) {
    var seen = {};
    var probe = {
      empId: (targetRow && targetRow.empId) || targetKey,
      empNo: targetRow && targetRow.empNo,
    };
    Object.keys(allRows || {}).forEach(function (k) {
      var row = allRows[k];
      if (!row || typeof row !== "object" || Array.isArray(row)) return;
      var same = String(k) === String(targetKey) || samePerson(probe, k, row) || samePerson(row, targetKey, targetRow);
      if (!same) return;
      seen[siteKey(row.site) || ""] = 1;
    });
    return Object.keys(seen);
  }

  function syncedHoursFor(reports, date, key, dailyRow, allRows, settings) {
    var day = dayOf(date);
    var soleSite = personSiteKeys(allRows, key, dailyRow).length <= 1;
    var shifts = [];
    (reports || []).forEach(function (rep) {
      if (!rep || dayOf(rep.otDate) !== day || !reportCounts(rep, settings)) return;
      rowsOf(rep).forEach(function (rr) {
        if (!rr || !samePerson(rr, key, dailyRow)) return;
        if (!soleSite && !sitesMatch(rep.site, dailyRow && dailyRow.site)) return;
        if (isNoOt(rep, rr)) return;
        var shift = shiftOf(rr);
        if (!(shift.hours > 0)) return;
        var dup = false;
        for (var i = 0; i < shifts.length; i++) {
          if (sameShift(shifts[i], shift)) { dup = true; break; }
        }
        if (!dup) shifts.push(shift);
      });
    });
    var n = 0;
    shifts.forEach(function (s) { n += s.hours; });
    return round2(n);
  }

  function personName(key, row, reports, date, employees) {
    var e = employees && (employees[key] || (row && row.empId && employees[row.empId]));
    if (e && e.name) return String(e.name);
    if (row && row.name) return String(row.name);
    var found = "";
    var day = dayOf(date);
    (reports || []).forEach(function (rep) {
      if (found || !rep || dayOf(rep.otDate) !== day) return;
      rowsOf(rep).forEach(function (rr) {
        if (!found && rr && rr.name && samePerson(rr, key, row)) found = String(rr.name);
      });
    });
    return found || String(key || "");
  }

  function clone(v) {
    return JSON.parse(JSON.stringify(v == null ? null : v));
  }

  function applySynced(row, synced) {
    var before = effectiveOt(row);
    var override = before.kind === "override" ? before.override : null;
    var effective = override != null ? override : synced;
    var changed = false;
    var hadSynced = Object.prototype.hasOwnProperty.call(row, "otSynced") && numOrNull(row.otSynced) != null;
    if (!hadSynced || !sameNum(row.otSynced, synced)) {
      row.otSynced = synced;
      changed = true;
    }
    if (!sameNum(row.ot, effective) || numOrNull(row.ot) == null) {
      if (!(numOrNull(row.ot) != null && sameNum(row.ot, effective))) {
        row.ot = effective;
        changed = true;
      }
    }
    ["otHours", "overtime"].forEach(function (k) {
      if (row[k] == null || String(row[k]).trim() === "") return;
      if (!sameNum(row[k], effective)) {
        row[k] = effective;
        changed = true;
      }
    });
    return {
      changed: changed,
      oldHours: before.hours,
      newHours: effective,
      syncedHours: synced,
      overrideHours: override,
      effectiveHours: effective,
    };
  }

  function reportEmpIds(report) {
    var ids = [];
    rowsOf(report).forEach(function (rr) {
      var id = String((rr && rr.empId) || "").trim();
      if (id && ids.indexOf(id) < 0) ids.push(id);
    });
    return ids;
  }

  /* scope.empIds, when set, is the people on the one report that triggered
     this re-sync. Everyone else on the day is left as stored: their hours
     from another report, a received signed scan, or a number typed on the
     sheet are not rewritten. */
  function rowInScope(key, row, empIds) {
    if (!empIds) return true;
    var i;
    for (i = 0; i < empIds.length; i++) {
      var id = String(empIds[i] || "");
      if (!id) continue;
      if (String(key) === id) return true;
      if (row && String(row.empId || "") === id) return true;
      if (samePerson({ empId: id }, key, row)) return true;
    }
    return false;
  }

  function showOt(v) {
    if (v == null || v === "") return "";
    return String(v);
  }

  function sourceIdsFor(reports, date, key, row, settings, scope) {
    if (scope && scope.sourceReport) return [String(scope.sourceReport)];
    var day = dayOf(date);
    var ids = [];
    (reports || []).forEach(function (rep) {
      if (!rep || dayOf(rep.otDate) !== day || !reportCounts(rep, settings)) return;
      var hit = false;
      rowsOf(rep).forEach(function (rr) {
        if (rr && samePerson(rr, key, row) && !isNoOt(rep, rr)) hit = true;
      });
      var id = String(rep.id || "");
      if (hit && id && ids.indexOf(id) < 0) ids.push(id);
    });
    return ids;
  }

  /* Same shape as the Daily Manpower change log (index.html dailySave):
     newest first, capped, and only fields that actually changed. */
  function appendOtSyncLog(next, changes, scope) {
    if (!changes.length) return;
    var source = scope && scope.sourceReport ? String(scope.sourceReport) : "";
    var listed = [];
    changes.forEach(function (c) {
      String(c.sourceReport || "").split(",").forEach(function (id) {
        id = id.trim();
        if (id && listed.indexOf(id) < 0) listed.push(id);
      });
    });
    if (!source && listed.length === 1) source = listed[0];
    var why = source ? "OT re-sync from " + source : "OT re-sync";
    if (!source && listed.length > 1) why = "OT re-sync from " + listed.join(", ");
    var entry = {
      at: scope && scope.at ? String(scope.at) : "",
      by: scope && scope.by ? String(scope.by) : "OT sync",
      why: why,
      n: changes.length,
      ch: changes.slice(0, 40),
      sourceReport: source || listed.join(", "),
    };
    var log = Array.isArray(next.log) ? next.log.slice() : [];
    log.unshift(entry);
    if (log.length > 60) log.length = 60;
    next.log = log;
  }

  function planDaySync(daily, reports, date, employees, settings, scope) {
    var day = dayOf(date);
    if (!daily || typeof daily !== "object") {
      return { missing: true, changed: false, next: null, rows: [], date: day };
    }
    scope = scope || {};
    var limit = Array.isArray(scope.empIds) ? scope.empIds : null;
    var next = clone(daily);
    next.rows = next.rows && typeof next.rows === "object" ? next.rows : {};
    var rows = [];
    var changed = false;
    var logChanges = [];
    Object.keys(next.rows).forEach(function (key) {
      var row = next.rows[key];
      if (!row || typeof row !== "object" || Array.isArray(row)) return;
      if (!rowInScope(key, row, limit)) return;
      var beforeOt = row.ot;
      var synced = syncedHoursFor(reports, day, key, row, next.rows, settings);
      var applied = applySynced(row, synced);
      if (applied.changed) changed = true;
      var from = showOt(beforeOt);
      var to = showOt(row.ot);
      if (from !== to) {
        var sources = sourceIdsFor(reports, day, key, row, settings, scope);
        logChanges.push({
          id: String(key),
          f: "ot",
          from: from,
          to: to,
          sourceReport: sources.join(", "),
        });
      }
      rows.push({
        employee: personName(key, row, reports, day, employees),
        empId: String(key),
        date: day,
        site: String(row.site || ""),
        oldHours: applied.oldHours,
        newHours: applied.newHours,
        syncedHours: applied.syncedHours,
        overrideHours: applied.overrideHours,
        effectiveHours: applied.effectiveHours,
        overridden: applied.overrideHours != null,
      });
    });
    appendOtSyncLog(next, logChanges, scope);
    return { missing: false, changed: changed, next: next, rows: rows, date: day };
  }

  function findRowKey(rows, empId) {
    var id = String(empId || "").trim();
    if (!id || !rows) return "";
    if (rows[id] && typeof rows[id] === "object") return id;
    var keys = Object.keys(rows);
    for (var i = 0; i < keys.length; i++) {
      var row = rows[keys[i]];
      if (row && String(row.empId || "") === id) return keys[i];
    }
    return "";
  }

  function publicOt(row) {
    var out = {};
    if (!row) return out;
    OT_FIELDS.forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(row, k)) out[k] = row[k];
    });
    return out;
  }

  function applyOverride(daily, spec) {
    spec = spec || {};
    var reason = String(spec.reason || "").trim();
    if (!reason) return { error: "A reason is required." };
    if (reason.length > 500) return { error: "Reason must be 500 characters or fewer." };
    var hours = numOrNull(spec.hours);
    if (hours == null || hours < 0) return { error: "Override hours must be a number, 0 or more." };
    if (!daily || typeof daily !== "object") return { error: "No Daily Manpower report for that date." };
    var next = clone(daily);
    next.rows = next.rows && typeof next.rows === "object" ? next.rows : {};
    var key = findRowKey(next.rows, spec.empId);
    if (!key) return { error: "That person is not on this day's manpower report." };
    var row = next.rows[key];
    var before = effectiveOt(row);
    var prev = row.otOverride;
    if (prev && typeof prev === "object" && sameNum(prev.hours, hours) && String(prev.reason || "").trim() === reason) {
      return { changed: false, next: next, row: publicOt(row), empId: key };
    }
    var at = String(spec.at || "");
    var by = String(spec.by || "");
    var audit = Array.isArray(row.otAudit) ? row.otAudit.slice() : [];
    audit.push({
      at: at,
      by: by,
      oldHours: before.hours,
      newHours: hours,
      syncedHours: before.synced,
      reason: reason,
      cleared: false,
    });
    row.otAudit = audit;
    row.otOverride = {
      hours: hours,
      reason: reason,
      by: by,
      at: at,
      oldHours: before.hours,
    };
    row.ot = hours;
    ["otHours", "overtime"].forEach(function (k) {
      if (row[k] != null && String(row[k]).trim() !== "") row[k] = hours;
    });
    return { changed: true, next: next, row: publicOt(row), empId: key };
  }

  function clearOverride(daily, spec) {
    spec = spec || {};
    var reason = String(spec.reason || "").trim();
    if (!reason) return { error: "A reason is required." };
    if (!daily || typeof daily !== "object") return { error: "No Daily Manpower report for that date." };
    var next = clone(daily);
    next.rows = next.rows && typeof next.rows === "object" ? next.rows : {};
    var key = findRowKey(next.rows, spec.empId);
    if (!key) return { error: "That person is not on this day's manpower report." };
    var row = next.rows[key];
    var ov = row.otOverride;
    if (!ov || typeof ov !== "object" || numOrNull(ov.hours) == null) {
      return { error: "No override on this row." };
    }
    var before = effectiveOt(row);
    var restored = before.synced != null ? before.synced : (numOrNull(ov.oldHours) != null ? numOrNull(ov.oldHours) : 0);
    var audit = Array.isArray(row.otAudit) ? row.otAudit.slice() : [];
    audit.push({
      at: String(spec.at || ""),
      by: String(spec.by || ""),
      oldHours: before.hours,
      newHours: null,
      syncedHours: before.synced,
      reason: reason,
      cleared: true,
    });
    row.otAudit = audit;
    delete row.otOverride;
    row.ot = restored;
    ["otHours", "overtime"].forEach(function (k) {
      if (row[k] != null && String(row[k]).trim() !== "") row[k] = restored;
    });
    return { changed: true, next: next, row: publicOt(row), empId: key };
  }

  function listOverrides(docs) {
    var overrides = [];
    var audit = [];
    (docs || []).forEach(function (doc) {
      var data = doc && doc.data && doc.data.rows ? doc.data : doc;
      if (!data || typeof data !== "object") return;
      var date = dayOf(data.date || (doc && doc.date) || "");
      var rows = data.rows || {};
      Object.keys(rows).forEach(function (key) {
        var row = rows[key];
        if (!row || typeof row !== "object") return;
        var eff = effectiveOt(row);
        var ov = row.otOverride;
        if (ov && typeof ov === "object" && numOrNull(ov.hours) != null) {
          overrides.push({
            type: "Daily Manpower override",
            employee: personName(key, row, [], date, null),
            empId: String(key),
            date: date,
            site: String(row.site || ""),
            syncedHours: eff.synced,
            overrideHours: eff.override,
            effectiveHours: eff.hours,
            oldHours: numOrNull(ov.oldHours),
            reason: String(ov.reason || ""),
            by: String(ov.by || ""),
            at: String(ov.at || ""),
          });
        }
        (Array.isArray(row.otAudit) ? row.otAudit : []).forEach(function (entry) {
          if (!entry || typeof entry !== "object") return;
          audit.push({
            type: "Daily Manpower override",
            employee: personName(key, row, [], date, null),
            empId: String(key),
            date: date,
            site: String(row.site || ""),
            oldHours: numOrNull(entry.oldHours),
            newHours: entry.newHours == null || entry.newHours === "" ? null : numOrNull(entry.newHours),
            syncedHours: numOrNull(entry.syncedHours),
            reason: String(entry.reason || ""),
            by: String(entry.by || ""),
            at: String(entry.at || ""),
            cleared: !!entry.cleared,
          });
        });
      });
    });
    return { overrides: overrides, audit: audit };
  }

  function csvCell(v) {
    var s = v == null ? "" : String(v);
    if (/[",\n\r]/.test(s) || /^[=+\-@]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function overridesCsv(list) {
    var header = [
      "type", "employee", "empId", "date", "site",
      "syncedHours", "overrideHours", "effectiveHours", "oldHours", "newHours",
      "oldStart", "oldEnd", "newStart", "newEnd",
      "reason", "by", "at", "cleared", "reportId",
    ];
    var lines = [header.join(",")];
    function push(cells) {
      lines.push(cells.map(csvCell).join(","));
    }
    (list.overrides || []).forEach(function (row) {
      push([
        row.type || "Daily Manpower override",
        row.employee, row.empId, row.date, row.site,
        row.syncedHours, row.overrideHours, row.effectiveHours, row.oldHours, "",
        "", "", "", "",
        row.reason, row.by, row.at, "", "",
      ]);
    });
    (list.reportEdits || []).forEach(function (row) {
      push([
        "report edit",
        row.employee, row.empId, row.date, row.site,
        row.newHours, "", row.newHours, row.oldHours, row.newHours,
        row.oldStart, row.oldEnd, row.newStart, row.newEnd,
        row.reason, row.by, row.at, "", row.reportId || "",
      ]);
    });
    (list.audit || []).forEach(function (row) {
      push([
        row.type || "Daily Manpower override",
        row.employee, row.empId, row.date, row.site,
        row.syncedHours, row.newHours,
        row.newHours == null ? row.syncedHours : row.newHours,
        row.oldHours, row.newHours == null ? "" : row.newHours,
        "", "", "", "",
        row.reason, row.by, row.at,
        row.cleared ? "cleared" : "audit",
        "",
      ]);
    });
    return lines.join("\n") + "\n";
  }

  /* Fields on one Morning OT Report row that a signed-report edit may change.
     A later generic save of that signed report puts these back. */
  var ROW_OT_FIELDS = ["timeFrom", "timeTo", "hours", "expectedHours", "otEditLog"];

  function timeField(v) {
    if (v == null) return { skip: true, value: "" };
    var s = String(v).trim();
    if (!s) return { skip: false, value: "" };
    if (clockMinutes(s) == null) return { error: "Use a time such as 18:00 or 6:00 PM." };
    return { skip: false, value: s };
  }

  function typedKey(v) {
    if (v == null || String(v).trim() === "") return "";
    var n = numOrNull(v);
    return n == null ? "x" : String(n);
  }

  /* The rows array as stored, or the older one-employee document. */
  function actualRows(doc) {
    var raw = doc && doc.rows;
    if (Array.isArray(raw)) return { list: raw, mode: "array" };
    if (raw && typeof raw === "object") return { list: [raw], mode: "object" };
    if (doc && doc.empId) return { list: [doc], mode: "flat" };
    return { list: [], mode: "array" };
  }

  function matchIndexes(list, empId) {
    var id = String(empId || "").trim();
    var hits = [];
    if (!id) return hits;
    list.forEach(function (r, i) {
      if (!r || typeof r !== "object") return;
      var rid = String(r.empId || "").trim();
      if (rid && rid === id) hits.push(i);
      else if (!rid && digits(r.empNo) && digits(r.empNo) === digits(id)) hits.push(i);
    });
    return hits;
  }

  function reportRowPatch(row) {
    return {
      empId: String((row && row.empId) || ""),
      timeFrom: String((row && row.timeFrom) || ""),
      timeTo: String((row && row.timeTo) || ""),
      hours: row && row.hours != null ? row.hours : "",
      otEditLog: Array.isArray(row && row.otEditLog) ? row.otEditLog : [],
    };
  }

  /* Change one person's start, end, and/or hours on a signed Morning OT Report.
     Typed hours win when they are more than 0. Otherwise the clock span is used.
     Signatures on the report are not rewritten. */
  function applyReportOtEdit(report, spec, settings) {
    spec = spec || {};
    if (!report || typeof report !== "object") return { error: "That Morning OT Report is not on file." };
    if (!portalSigned(report, settings)) return { error: "Edit OT is only for a signed Morning OT Report." };
    var reason = String(spec.reason || "").trim();
    if (!reason) return { error: "A reason is required." };
    if (reason.length > 500) return { error: "Reason must be 500 characters or fewer." };
    var empId = String(spec.empId || "").trim();
    if (!empId) return { error: "empId is required." };
    var date = dayOf(report.otDate);
    if (!isoOk(date)) return { error: "This report has no OT date." };

    var from = timeField(Object.prototype.hasOwnProperty.call(spec, "timeFrom") ? spec.timeFrom : null);
    if (from.error) return { error: "OT start: " + from.error };
    var to = timeField(Object.prototype.hasOwnProperty.call(spec, "timeTo") ? spec.timeTo : null);
    if (to.error) return { error: "OT end: " + to.error };
    var hoursGiven = Object.prototype.hasOwnProperty.call(spec, "hours");
    if (hoursGiven && spec.hours != null && String(spec.hours).trim() !== "") {
      var parsed = numOrNull(spec.hours);
      if (parsed == null || parsed < 0) {
        return { error: "Hours must be a number, 0 or more, or blank so the clock span is used." };
      }
    }

    var next = clone(report);
    var found = actualRows(next);
    var hits = matchIndexes(found.list, empId);
    if (!hits.length) return { error: "That person is not on this Morning OT Report." };
    if (hits.length > 1) return { error: "That person is on this report more than once." };
    var row = found.list[hits[0]];
    var oldStart = String(row.timeFrom || "");
    var oldEnd = String(row.timeTo || "");
    var oldTyped = typedKey(row.hours);
    var oldHours = hoursOf(row);

    if (!from.skip) row.timeFrom = from.value;
    if (!to.skip) row.timeTo = to.value;
    if (hoursGiven) {
      if (spec.hours == null || String(spec.hours).trim() === "") row.hours = "";
      else row.hours = numOrNull(spec.hours);
    }

    var newStart = String(row.timeFrom || "");
    var newEnd = String(row.timeTo || "");
    var newHours = hoursOf(row);
    if (oldStart === newStart && oldEnd === newEnd && oldTyped === typedKey(row.hours) && oldHours === newHours) {
      return {
        changed: false,
        next: next,
        date: date,
        empId: String(row.empId || empId),
        row: reportRowPatch(row),
        entry: null,
      };
    }

    var entry = {
      at: String(spec.at || ""),
      by: String(spec.by || ""),
      reason: reason,
      oldStart: oldStart,
      oldEnd: oldEnd,
      oldHours: oldHours,
      newStart: newStart,
      newEnd: newEnd,
      newHours: newHours,
    };
    var log = Array.isArray(row.otEditLog) ? row.otEditLog.slice() : [];
    log.push(entry);
    row.otEditLog = log;
    return {
      changed: true,
      next: next,
      date: date,
      empId: String(row.empId || empId),
      row: reportRowPatch(row),
      entry: entry,
    };
  }

  /* 2026-12-15h: put a person the report left out on a Morning OT Report
     (Jeffrey: "for reports for now that are not matching , let Catherine Largo
     add in the report"). One row per person. Signatures are not rewritten.
     Who added them, when and why stay on the row and in the amendments.
     spec: {empId, empNo, name, timeFrom, timeTo, hours, description, reason,
     by, at, onPlan, phone: {in, out}} */
  function applyReportAdd(report, spec) {
    spec = spec || {};
    if (!report || typeof report !== "object") return { error: "That Morning OT Report is not on file." };
    var date = dayOf(report.otDate);
    if (!isoOk(date)) return { error: "This report has no OT date." };
    if (flagOn(report.noOt)) return { error: "This report says No OT for everyone. Open it and change that first." };
    var empId = String(spec.empId || "").trim();
    if (!empId || !String(spec.name || "").trim()) return { error: "Pick the person from the employee list." };
    var reason = String(spec.reason || "").trim();
    if (!reason) return { error: "A reason is required." };
    if (reason.length > 500) return { error: "Reason must be 500 characters or fewer." };
    var description = String(spec.description || "").trim();
    if (!description) return { error: "Write what work they did." };
    if (description.length > 500) return { error: "The work must be 500 characters or fewer." };
    var from = timeField(spec.timeFrom);
    var to = timeField(spec.timeTo);
    if (from.error) return { error: "OT start: " + from.error };
    if (to.error) return { error: "OT end: " + to.error };
    if (!from.value || !to.value) return { error: "Fill the OT start and the OT end." };
    var span = clockHours(from.value, to.value);
    if (!(span > 0)) return { error: "The OT end must be after the OT start." };
    var hours = spec.hours == null || String(spec.hours).trim() === "" ? span : numOrNull(spec.hours);
    if (hours == null || !(hours > 0)) return { error: "Hours must be a number more than 0." };
    if (round2(hours) > span) return { error: "Hours cannot be more than the start and end give (" + span + ")." };
    if (hours > 16) return { error: "That is more than 16 hours. Check the start and end." };

    var next = clone(report);
    var found = actualRows(next);
    if (found.mode !== "array") return { error: "This is an old one-person report. File a new report for this person." };
    if (matchIndexes(found.list, empId).length) return { error: "That person is already on this report. Change their time there." };
    var row = {
      empId: empId,
      empNo: String(spec.empNo || ""),
      name: String(spec.name).trim(),
      description: description,
      hours: round2(hours),
      timeFrom: from.value,
      timeTo: to.value,
      noOt: false,
      noOtReason: "",
      noOtNote: "",
      notInPlan: !spec.onPlan,
      notInPlanReason: spec.onPlan ? "" : reason,
      proof: [],
      added: { by: String(spec.by || ""), at: String(spec.at || ""), reason: reason, phone: spec.phone || null },
    };
    next.rows = found.list.concat([row]);
    var log = Array.isArray(next.amendments) ? next.amendments.slice() : [];
    log.push({
      at: row.added.at,
      by: row.added.by,
      what: "Added " + row.name + ": " + row.timeFrom + " to " + row.timeTo + ", " + row.hours + " h. Reason: " + reason,
    });
    next.amendments = log;
    return { changed: true, next: next, date: date, empId: empId, row: row };
  }

  function copyOwned(src, dest, keys) {
    keys.forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(src, k)) dest[k] = clone(src[k]);
      else delete dest[k];
    });
  }

  /* A later save that does not mention attachments keeps the files already
     stored. Sending attachments, including an empty list, replaces them.
     This does not change which reports count for OT. */
  function keepListedAttachments(prev, next) {
    if (!next || typeof next !== "object" || Array.isArray(next)) return next;
    if (!prev || typeof prev !== "object" || Array.isArray(prev)) return next;
    if (Object.prototype.hasOwnProperty.call(next, "attachments")) return next;
    if (!Array.isArray(prev.attachments)) return next;
    var copy = Object.assign({}, next);
    copy.attachments = clone(prev.attachments);
    return copy;
  }

  /* A generic save of a signed Morning OT Report keeps both signatures and
     each existing person's OT entry. Edit OT writes those fields itself. */
  function preserveSignedReport(existing, incoming) {
    if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return incoming;
    var prev = existing && typeof existing === "object" && !Array.isArray(existing) ? existing : null;
    if (!prev || !signBlockOn(prev.deptSign) || !signBlockOn(prev.hrSign)) {
      return keepListedAttachments(prev, incoming);
    }
    var next = Object.assign({}, incoming);
    next.deptSign = clone(prev.deptSign);
    next.hrSign = clone(prev.hrSign);
    if (signedCopyOnFile(prev) && !signedCopyOnFile(next)) {
      ["signedCopy", "signedLink", "signedBy", "signedAt", "signedOn", "signedStatus", "signedTitle"].forEach(function (k) {
        if (prev[k] != null && prev[k] !== "") next[k] = clone(prev[k]);
      });
    }
    var map = {};
    actualRows(prev).list.forEach(function (r) {
      if (r && r.empId) map[String(r.empId)] = r;
    });
    function restore(row) {
      if (!row || typeof row !== "object" || Array.isArray(row)) return row;
      var old = map[String(row.empId || "")];
      if (!old) return row;
      var copy = Object.assign({}, row);
      copyOwned(old, copy, ROW_OT_FIELDS);
      return copy;
    }
    if (Array.isArray(next.rows)) next.rows = next.rows.map(restore);
    else if (next.rows && typeof next.rows === "object") next.rows = restore(next.rows);
    else if (prev.empId && String(next.empId || "") === String(prev.empId)) copyOwned(prev, next, ROW_OT_FIELDS);
    return keepListedAttachments(prev, next);
  }

  function listReportEdits(reports) {
    var out = [];
    (reports || []).forEach(function (rep) {
      var data = rep && rep.data && typeof rep.data === "object" && !Array.isArray(rep.data) ? rep.data : rep;
      if (!data || typeof data !== "object") return;
      var date = dayOf(data.otDate);
      var site = String(data.site || "");
      var reportId = String((rep && rep.id) || data.id || "");
      rowsOf(data).forEach(function (row) {
        if (!row) return;
        var log = Array.isArray(row.otEditLog) ? row.otEditLog : [];
        log.forEach(function (entry) {
          if (!entry || typeof entry !== "object") return;
          out.push({
            type: "report edit",
            reportId: reportId,
            employee: String(row.name || row.empId || ""),
            empId: String(row.empId || ""),
            date: date,
            site: site,
            oldStart: String(entry.oldStart || ""),
            oldEnd: String(entry.oldEnd || ""),
            oldHours: numOrNull(entry.oldHours),
            newStart: String(entry.newStart || ""),
            newEnd: String(entry.newEnd || ""),
            newHours: numOrNull(entry.newHours),
            reason: String(entry.reason || ""),
            by: String(entry.by || ""),
            at: String(entry.at || ""),
          });
        });
      });
    });
    return out;
  }

  function dailyOtPatches(daily) {
    var rows = daily && daily.rows;
    if (!rows || typeof rows !== "object" || Array.isArray(rows)) return [];
    return Object.keys(rows).map(function (key) {
      var row = rows[key];
      if (!row || typeof row !== "object" || Array.isArray(row)) return null;
      return Object.assign({ empId: String(key) }, publicOt(row));
    }).filter(Boolean);
  }

  /* Portal saves may change attendance. They may not change OT hours,
     the synced value, an override, or the append-only audit. */
  function preserveDailyOt(existing, incoming) {
    if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return incoming;
    var prev = existing && typeof existing === "object" && !Array.isArray(existing) ? existing : {};
    var next = Object.assign({}, incoming);
    var prevRows = prev.rows && typeof prev.rows === "object" && !Array.isArray(prev.rows) ? prev.rows : {};
    if (!next.rows || typeof next.rows !== "object" || Array.isArray(next.rows)) return next;
    var rows = {};
    Object.keys(next.rows).forEach(function (id) {
      var inc = next.rows[id];
      if (!inc || typeof inc !== "object" || Array.isArray(inc)) {
        rows[id] = inc;
        return;
      }
      var copy = Object.assign({}, inc);
      var old = prevRows[id] && typeof prevRows[id] === "object" && !Array.isArray(prevRows[id]) ? prevRows[id] : null;
      OT_FIELDS.forEach(function (k) {
        if (old && Object.prototype.hasOwnProperty.call(old, k)) copy[k] = old[k];
        else delete copy[k];
      });
      rows[id] = copy;
    });
    next.rows = rows;
    return next;
  }

  return {
    OT_FIELDS: OT_FIELDS,
    addIsoDays: addIsoDays,
    applyOverride: applyOverride,
    applyReportOtEdit: applyReportOtEdit,
    clearOverride: clearOverride,
    dailyDocId: dailyDocId,
    dailyOtPatches: dailyOtPatches,
    dayOf: dayOf,
    eachDate: eachDate,
    effectiveOt: effectiveOt,
    isoOk: isoOk,
    listOverrides: listOverrides,
    listReportEdits: listReportEdits,
    overridesCsv: overridesCsv,
    planDaySync: planDaySync,
    reportEmpIds: reportEmpIds,
    signedCopyReceived: signedCopyReceived,
    preserveDailyOt: preserveDailyOt,
    applyReportAdd: applyReportAdd,
    preserveSignedReport: preserveSignedReport,
    reportCounts: reportCounts,
    round2: round2,
    siteKey: siteKey,
    sitesMatch: sitesMatch,
    syncedHoursFor: syncedHoursFor,
  };
});
