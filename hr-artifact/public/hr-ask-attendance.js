/**
 * Roster-wide attendance ranking for Ask the records.
 * Loaded by claude-shim.js. Read-only: counts manpower rows already on file.
 * Does not write attendance, leave, discipline, or pay.
 *
 * attendance_for is one employee. A question such as "who has the most
 * present / least absence and tardiness" has no employee number, so that
 * tool was called with an empty target and the answer card never finished.
 * This ranks the roster in one pass instead.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) root.hrAskAttendance = api;
  if (typeof window !== "undefined" && window) window.hrAskAttendance = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  var ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

  function str(value) {
    return value == null ? "" : String(value).trim();
  }

  function iso(value) {
    var s = str(value);
    return ISO.test(s) ? s : "";
  }

  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }

  function monthLastDay(year, month) {
    /* month is 1–12. UTC day 0 of the next month is the last day of this one. */
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  function monthToDate(today) {
    var m = ISO.exec(iso(today));
    if (!m) return null;
    var y = Number(m[1]);
    var mo = Number(m[2]);
    var day = Number(m[3]);
    if (mo < 1 || mo > 12) return null;
    var last = monthLastDay(y, mo);
    if (day < 1 || day > last) return null;
    return {
      from: y + "-" + pad2(mo) + "-01",
      to: y + "-" + pad2(mo) + "-" + pad2(day),
    };
  }

  function longDate(value) {
    var m = ISO.exec(iso(value));
    if (!m) return str(value);
    return MONTHS[Number(m[2]) - 1] + " " + Number(m[3]) + ", " + m[1];
  }

  function rangeStatement(range) {
    var from = longDate(range.from);
    var to = longDate(range.to);
    var span = from === to ? from : from + " through " + to;
    if (range.defaulted) {
      return span + " (month to date — no dates were given, so this is the current month through today).";
    }
    return span + ".";
  }

  /**
   * Blank, "all", "everyone", or a whole question pasted in place of an
   * employee number. A real employee number or a short name is not roster-wide.
   */
  function isRosterWide(empNo) {
    var t = str(empNo).toLowerCase().replace(/\s+/g, " ");
    if (!t) return true;
    if (/^(all|everyone|everybody|roster|anyone|anybody|staff|employees?|who|company|people|\*|whole roster|all employees|all staff)$/.test(t)) {
      return true;
    }
    if (/^\d{2,6}$/.test(t)) return false;
    if (t.length >= 24 && /\b(attendance|absent|absence|tardy|tardiness|undertime|present)\b/.test(t)) {
      return true;
    }
    return false;
  }

  function resolveRange(input, today) {
    input = input || {};
    var from = iso(input.from);
    var to = iso(input.to);
    var swapped = false;
    if (from && to && from > to) {
      var tmp = from;
      from = to;
      to = tmp;
      swapped = true;
    }
    var fallback = monthToDate(today);
    var defaulted = false;
    if (!from && !to) {
      defaulted = true;
      if (fallback) {
        from = fallback.from;
        to = fallback.to;
      }
    } else if (!from && fallback) {
      from = fallback.from;
      if (to < from) from = to;
    } else if (!to) {
      to = fallback && fallback.to >= from ? fallback.to : from;
    }
    var range = { from: from, to: to, defaulted: defaulted, swapped: swapped };
    range.statement = from && to ? rangeStatement(range) : "No date range could be read.";
    return range;
  }

  function normSort(value) {
    var s = str(value).toLowerCase();
    if (!s || s === "best" || s === "complete" || s === "attendance") return "best";
    if (s.indexOf("present") >= 0) return "present";
    if (s.indexOf("absent") >= 0 || s.indexOf("absence") >= 0) return "absent";
    if (s.indexOf("tard") >= 0 || s.indexOf("late") >= 0) return "tardy";
    if (s.indexOf("under") >= 0) return "undertime";
    return "best";
  }

  function emptyCounts() {
    return {
      present: 0,
      onTime: 0,
      absent: 0,
      tardy: 0,
      tardyExcused: 0,
      undertime: 0,
      leave: 0,
      halfDay: 0,
      restDay: 0,
      holiday: 0,
      pending: 0,
      recordedDays: 0,
    };
  }

  function addDay(b, status, excused) {
    var st = str(status);
    b.recordedDays += 1;
    if (st === "Present") {
      b.present += 1;
      b.onTime += 1;
    } else if (st === "Present/Late") {
      b.present += 1;
      b.tardy += 1;
      if (excused === true) b.tardyExcused += 1;
    } else if (st === "Undertime") {
      b.present += 1;
      b.undertime += 1;
    } else if (st === "Absent") {
      b.absent += 1;
    } else if (st === "Leave" || st === "Leave with Pay") {
      b.leave += 1;
    } else if (st === "Half Day") {
      b.halfDay += 1;
    } else if (st === "Rest Day") {
      b.restDay += 1;
    } else if (st === "Regular Holiday" || st === "Special Holiday") {
      b.holiday += 1;
    } else if (st === "Has not yet arrived") {
      b.pending += 1;
    }
  }

  function finishPerson(b) {
    b.completeAttendance = b.present > 0 && b.absent === 0 && b.tardy === 0 && b.undertime === 0 && b.halfDay === 0;
    return b;
  }

  function byName(a, b) {
    var no = str(a.empNo).localeCompare(str(b.empNo));
    if (no) return no;
    return str(a.name).localeCompare(str(b.name));
  }

  function byBest(a, b) {
    if (a.completeAttendance !== b.completeAttendance) return a.completeAttendance ? -1 : 1;
    if (a.absent !== b.absent) return a.absent - b.absent;
    if (a.tardy !== b.tardy) return a.tardy - b.tardy;
    if (a.undertime !== b.undertime) return a.undertime - b.undertime;
    if (a.present !== b.present) return b.present - a.present;
    if (a.onTime !== b.onTime) return b.onTime - a.onTime;
    return byName(a, b);
  }

  function byPresent(a, b) {
    if (a.present !== b.present) return b.present - a.present;
    if (a.onTime !== b.onTime) return b.onTime - a.onTime;
    if (a.absent !== b.absent) return a.absent - b.absent;
    if (a.tardy !== b.tardy) return a.tardy - b.tardy;
    return byName(a, b);
  }

  function byAbsent(a, b) {
    if (a.absent !== b.absent) return a.absent - b.absent;
    if (a.present !== b.present) return b.present - a.present;
    return byName(a, b);
  }

  function byTardy(a, b) {
    if (a.tardy !== b.tardy) return a.tardy - b.tardy;
    if (a.absent !== b.absent) return a.absent - b.absent;
    if (a.present !== b.present) return b.present - a.present;
    return byName(a, b);
  }

  function byUndertime(a, b) {
    if (a.undertime !== b.undertime) return a.undertime - b.undertime;
    if (a.present !== b.present) return b.present - a.present;
    return byName(a, b);
  }

  function sorter(sort) {
    if (sort === "present") return byPresent;
    if (sort === "absent") return byAbsent;
    if (sort === "tardy") return byTardy;
    if (sort === "undertime") return byUndertime;
    return byBest;
  }

  function publicPerson(b, rank) {
    return {
      rank: rank,
      empNo: str(b.empNo),
      name: str(b.name),
      department: str(b.department),
      project: str(b.project),
      employmentStatus: str(b.employmentStatus) || "not set",
      present: b.present,
      onTime: b.onTime,
      absent: b.absent,
      tardy: b.tardy,
      tardyExcused: b.tardyExcused,
      undertime: b.undertime,
      leave: b.leave,
      halfDay: b.halfDay,
      recordedDays: b.recordedDays,
      completeAttendance: b.completeAttendance === true,
    };
  }

  function take(list, n) {
    return list.slice(0, n).map(function (p, i) {
      return publicPerson(p, i + 1);
    });
  }

  function clampLimit(value) {
    var n = Number(value);
    if (!Number.isFinite(n) || n < 1) return 20;
    if (n > 40) return 40;
    return Math.floor(n);
  }

  function dateOf(rec, key) {
    var d = iso(rec && rec.date);
    if (d) return d;
    var m = /^d(\d{4})(\d{2})(\d{2})$/.exec(str(key));
    if (!m) return "";
    return m[1] + "-" + m[2] + "-" + m[3];
  }

  function matchesFilter(emp, row, department, project) {
    if (department) {
      if (str(emp && emp.dept).toLowerCase() !== department) return false;
    }
    if (project) {
      var hay = (str(emp && emp.project) + " " + str(row && (row.site || row.project))).toLowerCase();
      if (hay.indexOf(project) < 0) return false;
    }
    return true;
  }

  function rankPeople(people, opts) {
    opts = opts || {};
    var sort = normSort(opts.sort);
    var limit = clampLimit(opts.limit);
    var ordered = people.slice().sort(sorter(sort));
    var byPresentList = people.slice().sort(byPresent);
    var byAbsentList = people.slice().sort(byAbsent);
    var byTardyList = people.slice().sort(byTardy);
    var byUnderList = people.slice().sort(byUndertime);
    var byAbsentDesc = people.slice().sort(function (a, b) {
      return byAbsent(b, a);
    });
    var byTardyDesc = people.slice().sort(function (a, b) {
      return byTardy(b, a);
    });
    var complete = people.filter(function (p) {
      return p.completeAttendance;
    }).sort(byPresent);
    var withAbsence = 0;
    var withTardy = 0;
    var withUndertime = 0;
    people.forEach(function (p) {
      if (p.absent) withAbsence += 1;
      if (p.tardy) withTardy += 1;
      if (p.undertime) withUndertime += 1;
    });
    return {
      sort: sort,
      peopleRanked: people.length,
      withAbsence: withAbsence,
      withTardiness: withTardy,
      withUndertime: withUndertime,
      completeCount: complete.length,
      ranked: take(ordered, limit),
      mostPresent: take(byPresentList, 8),
      leastAbsence: take(byAbsentList, 8),
      leastTardiness: take(byTardyList, 8),
      leastUndertime: take(byUnderList, 8),
      mostAbsence: take(byAbsentDesc, 5),
      mostTardiness: take(byTardyDesc, 5),
      completeAttendance: take(complete, 15),
      truncated: ordered.length > limit,
    };
  }

  /**
   * One pass over daily manpower. `daily` and `employees` are read only.
   * effectiveStatus should already turn an approved leave into Leave so it
   * is not counted as an absence. Days with no row are not present.
   */
  function emptyRank(range, note) {
    return {
      readOnly: true,
      changedRecords: false,
      range: {
        from: range.from || "",
        to: range.to || "",
        defaulted: range.defaulted === true,
        statement: range.statement || "No date range could be read.",
      },
      sort: "best",
      peopleRanked: 0,
      counts: { withAbsence: 0, withTardiness: 0, withUndertime: 0, completeAttendance: 0 },
      ranked: [],
      mostPresent: [],
      leastAbsence: [],
      leastTardiness: [],
      leastUndertime: [],
      mostAbsence: [],
      mostTardiness: [],
      completeAttendance: [],
      truncated: false,
      skippedNotOnRegister: 0,
      note: note,
    };
  }

  function rankFromDaily(opts) {
    opts = opts || {};
    var range = resolveRange(opts, opts.today);
    if (!range.from || !range.to) {
      return emptyRank(range, "No date range could be read. Nothing was changed.");
    }
    var daily = opts.daily && typeof opts.daily === "object" ? opts.daily : {};
    var employees = opts.employees && typeof opts.employees === "object" ? opts.employees : {};
    var department = str(opts.department).toLowerCase();
    var project = str(opts.project).toLowerCase();
    var buckets = Object.create(null);
    var seen = Object.create(null);
    var skippedNotOnRegister = 0;
    var keys = Object.keys(daily);
    for (var i = 0; i < keys.length; i++) {
      var rec = daily[keys[i]];
      if (!rec || typeof rec !== "object") continue;
      var date = dateOf(rec, keys[i]);
      if (!date) continue;
      if (range.from && date < range.from) continue;
      if (range.to && date > range.to) continue;
      var rows = rec.rows;
      if (!rows || typeof rows !== "object") continue;
      var ids = Object.keys(rows);
      for (var j = 0; j < ids.length; j++) {
        var id = ids[j];
        var row = rows[id];
        if (!row || typeof row !== "object") continue;
        var stamp = id + "|" + date;
        if (seen[stamp]) continue;
        seen[stamp] = 1;
        var emp = employees[id];
        if (!emp) {
          skippedNotOnRegister += 1;
          continue;
        }
        if (opts.beforeRehire) {
          try {
            if (opts.beforeRehire(emp, date)) continue;
          } catch (e) {
            continue;
          }
        }
        if (opts.rowShown) {
          try {
            if (opts.rowShown(id, date, row) === false) continue;
          } catch (e) {
            continue;
          }
        }
        if (!matchesFilter(emp, row, department, project)) continue;
        var raw = str(row.s || row.status);
        var reason = row.r != null ? row.r : row.reason;
        var status = raw;
        if (opts.effectiveStatus) {
          try {
            status = str(opts.effectiveStatus(id, date, raw, reason)) || raw;
          } catch (e2) {
            status = raw;
          }
        }
        var excused = null;
        if (opts.rowExcused) {
          try {
            excused = opts.rowExcused(row);
          } catch (e3) {
            excused = null;
          }
        }
        var b = buckets[id];
        if (!b) {
          b = emptyCounts();
          b.empNo = str(emp.empNo);
          b.name = str(emp.name) || "(no name on the 201)";
          b.department = str(emp.dept);
          b.project = str(emp.project);
          b.employmentStatus = str(emp.status) || "not set";
          buckets[id] = b;
        }
        addDay(b, status, excused);
      }
    }
    var people = Object.keys(buckets).map(function (id) {
      return finishPerson(buckets[id]);
    });
    var packed = rankPeople(people, opts);
    var note =
      "Read-only. Nothing was changed. Range used: " + range.statement +
      " present counts days marked Present, Present/Late, or Undertime. " +
      "onTime is Present only. tardy is a day marked Present/Late (tardyExcused is the excused ones). " +
      "undertime is a day marked Undertime. " +
      "An absence that effectiveStatus reports as Leave is leave, not an absence. " +
      "A day with no manpower row is not present and is not an absence. " +
      "completeAttendance means at least one day present and no absence, tardy, undertime, or half day in this range. " +
      "Name the employee number with each person. Minutes are not estimated.";
    if (!people.length) {
      note += " Nobody on the 201 register has a manpower row in this range.";
    }
    if (skippedNotOnRegister) {
      note += " " + skippedNotOnRegister + " day-row" + (skippedNotOnRegister === 1 ? "" : "s") +
        " had no 201 record and " + (skippedNotOnRegister === 1 ? "was" : "were") + " left out.";
    }
    return {
      readOnly: true,
      changedRecords: false,
      range: {
        from: range.from,
        to: range.to,
        defaulted: range.defaulted,
        statement: range.statement,
      },
      sort: packed.sort,
      peopleRanked: packed.peopleRanked,
      counts: {
        withAbsence: packed.withAbsence,
        withTardiness: packed.withTardiness,
        withUndertime: packed.withUndertime,
        completeAttendance: packed.completeCount,
      },
      ranked: packed.ranked,
      mostPresent: packed.mostPresent,
      leastAbsence: packed.leastAbsence,
      leastTardiness: packed.leastTardiness,
      leastUndertime: packed.leastUndertime,
      mostAbsence: packed.mostAbsence,
      mostTardiness: packed.mostTardiness,
      completeAttendance: packed.completeAttendance,
      truncated: packed.truncated,
      skippedNotOnRegister: skippedNotOnRegister,
      note: note,
    };
  }

  var ASK_ATTENDANCE_RULE =
    "A question about who has the most or least attendance, days present, absences, " +
    "tardiness, undertime, or complete attendance across the roster — and not one named " +
    "person — must call attendance_ranking once. Do not call attendance_for without an " +
    "employee number, and do not call it once per employee. State the date range in " +
    "range.statement. If range.defaulted is true, say the current month through today was " +
    "used because no dates were given. Name each employee number. A day with no manpower " +
    "row is not present. The ranking is read-only and changes nothing.";

  return {
    ASK_ATTENDANCE_RULE: ASK_ATTENDANCE_RULE,
    isRosterWide: isRosterWide,
    resolveRange: resolveRange,
    rankFromDaily: rankFromDaily,
    longDate: longDate,
  };
});
