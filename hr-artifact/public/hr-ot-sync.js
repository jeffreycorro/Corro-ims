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

  /* A Morning OT Report counts when both in-portal signatures are on:
     deptSign.signed (department head) and hrSign.signed (HR).
     The uploaded scan is required only when otSignedCopyRequired is on. */
  function reportCounts(doc, settings) {
    if (!doc || typeof doc !== "object") return false;
    if (!signBlockOn(doc.deptSign) || !signBlockOn(doc.hrSign)) return false;
    if (copyRequired(settings) && !signedCopyOnFile(doc)) return false;
    return true;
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

  function planDaySync(daily, reports, date, employees, settings) {
    var day = dayOf(date);
    if (!daily || typeof daily !== "object") {
      return { missing: true, changed: false, next: null, rows: [], date: day };
    }
    var next = clone(daily);
    next.rows = next.rows && typeof next.rows === "object" ? next.rows : {};
    var rows = [];
    var changed = false;
    Object.keys(next.rows).forEach(function (key) {
      var row = next.rows[key];
      if (!row || typeof row !== "object" || Array.isArray(row)) return;
      var synced = syncedHoursFor(reports, day, key, row, next.rows, settings);
      var applied = applySynced(row, synced);
      if (applied.changed) changed = true;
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
    var header = ["employee", "empId", "date", "site", "syncedHours", "overrideHours", "effectiveHours", "oldHours", "reason", "by", "at", "cleared"];
    var lines = [header.join(",")];
    (list.overrides || []).forEach(function (row) {
      lines.push([
        row.employee, row.empId, row.date, row.site, row.syncedHours, row.overrideHours,
        row.effectiveHours, row.oldHours, row.reason, row.by, row.at, "",
      ].map(csvCell).join(","));
    });
    (list.audit || []).forEach(function (row) {
      lines.push([
        row.employee, row.empId, row.date, row.site, row.syncedHours, row.newHours,
        row.newHours == null ? row.syncedHours : row.newHours, row.oldHours, row.reason, row.by, row.at,
        row.cleared ? "cleared" : "audit",
      ].map(csvCell).join(","));
    });
    return lines.join("\n") + "\n";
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
    clearOverride: clearOverride,
    dailyDocId: dailyDocId,
    dayOf: dayOf,
    eachDate: eachDate,
    effectiveOt: effectiveOt,
    isoOk: isoOk,
    listOverrides: listOverrides,
    overridesCsv: overridesCsv,
    planDaySync: planDaySync,
    preserveDailyOt: preserveDailyOt,
    reportCounts: reportCounts,
    round2: round2,
    siteKey: siteKey,
    sitesMatch: sitesMatch,
    syncedHoursFor: syncedHoursFor,
  };
});
