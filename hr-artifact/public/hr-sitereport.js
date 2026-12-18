/**
 * Site Reports — HR's screen for the morning and afternoon site reports
 * (build 2026-12-08l).
 *
 * Jeffrey, 8 Dec 2026: "how about filing of morning and afternoon report ...
 * QR also to make it easier for them where they can attach photos ... and hr
 * collates and makes the final reports". One person per site (the CORCONDEV
 * Office included) files from corcondev-hr.netlify.app/report: who is at the
 * site, the work done and photos (netlify/functions/site-report.js).
 *
 * This screen pairs an Afternoon report (left) with the Morning report that
 * follows it (right). The morning is matched to its own afternoon first
 * (the plan ids it confirms, then the same filer), and to the site's only
 * afternoon in the 3 days before when that is unambiguous (Monday with
 * Saturday's, when Sunday has none). A different filer at the same site is
 * a separate card. Dates are labeled on both sides. A morning with no
 * afternoon report from the day before stands on its own.
 *
 * Each side lists only the people ticked present on that report (a present
 * head count, no absent names, and not the Daily Manpower roster). The
 * morning's overtime lines and the afternoon-vs-morning difference note may
 * still name the people they are about.
 *
 * What Accept writes:
 *   - Afternoon: attendance on Daily Manpower, as before. Ticked here:
 *     "Has not yet arrived" (or nothing) becomes Present, and an Absent this
 *     portal wrote earlier is undone. Not ticked: a blank or "Has not yet
 *     arrived" becomes Absent. Someone already Present is not flipped to
 *     Absent — HR sees both, and Present stays unless they pick the report.
 *     Anything HR set more precisely (late, undertime, half day, leave,
 *     holiday) is kept the same way. A person the report puts on another
 *     site is shown the same way. Accept writes through dailySave, so it
 *     lands in the day's edit log, and refuses a day Daily Manpower has not
 *     started.
 *   - Morning: attendance is not touched. Present stays Present, and nobody
 *     is marked Absent or moved to a site. Accept adds only that person's
 *     overtime from the morning report (the Morning OT Report), one person
 *     at a time or all who reported overtime. It is refused until the
 *     matching afternoon report exists and is not rejected. Accepting a
 *     person twice does not add the hours twice. The morning report is
 *     Accepted once every person who reported overtime has been accepted.
 *     If nobody reported overtime, Mark morning done closes the report.
 *     Before Accept, HR can change that person's start and until time. A
 *     reason is required, the hours are recalculated, and the edit is kept
 *     on the report. After Accept that row is locked.
 * Nothing reaches Daily Manpower until HR accepts.
 *
 * HR also prints the day's site report (every site's reports, names and
 * photos) and the A4 QR poster for /report.
 *
 * 2026-12-09d: a report can carry up to 3 files (PDF, Word, Excel, CSV or
 * text). They show under the photos as links (a PDF opens, the others
 * download under the name the phone sent) and by name on the printed day.
 *
 * Loaded by claude-shim.js. Does not rewrite the artifact.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrSiteReport = api;
  if (typeof window !== "undefined" && window && window.document) {
    window.hrSiteReport = api;
    var go = function () {
      try { api.attach(window); } catch (e) { /* the portal keeps working without it */ }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var API = "/.netlify/functions/site-report";
  /* A printed poster must point at the live site, whatever screen printed it. */
  var LIVE_REPORT = "https://corcondev-hr.netlify.app/report";
  var VIEW = "sitereports";
  var MANILA_MS = 8 * 3600 * 1000;
  var PART_LABEL = { am: "Morning", pm: "Afternoon" };
  var PRESENT_OK = /^(present|present\/late|undertime|half day)$/i;
  var PENDING = /^(has not yet arrived)?$/i;
  var AWAY_OK = /^(absent|leave|leave with pay|rest day|regular holiday|special holiday)$/i;

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function siteKey(name) { return str(name).trim().replace(/\s+/g, " ").toLowerCase(); }
  function digits(v) { return str(v).replace(/[^0-9]/g, ""); }
  function normPerson(v) { return str(v).toLowerCase().replace(/[.,]/g, "").replace(/\s+/g, " ").trim(); }
  function rowBlank(row) {
    if (!row || typeof row !== "object") return true;
    var st = str(row.s || row.status).trim();
    if (st && !/^present$/i.test(st)) return false;
    if (row.ot != null && str(row.ot).trim() !== "") return false;
    if (str(row.r || row.reason).trim()) return false;
    if (row.day != null && str(row.day).trim() !== "") return false;
    var hol = row.hol;
    if (hol != null && hol !== "" && hol !== 0 && hol !== "0" && hol !== false) return false;
    return true;
  }
  /* Same rule as netlify/lib/site-report.js manpowerKey. The id row wins
     when it holds real attendance. Otherwise one employee-number or exact
     name. Two matches are not used. */
  function manpowerKey(rows, emp, known) {
    rows = rows && typeof rows === "object" ? rows : {};
    var id = str(emp && (emp.id || emp.empId));
    var direct = id && Object.prototype.hasOwnProperty.call(rows, id) ? id : "";
    var ids = {};
    if (Array.isArray(known)) known.forEach(function (e) { if (e && e.id) ids[str(e.id)] = true; });
    else if (known && typeof known === "object") Object.keys(known).forEach(function (k) { if (known[k]) ids[str(k)] = true; });
    var no = digits(emp && emp.empNo);
    var name = normPerson(emp && emp.name);
    var hits = [];
    Object.keys(rows).forEach(function (k) {
      if (!k || k === id) return;
      if (ids[k]) return;
      var row = rows[k];
      if (!row || typeof row !== "object") return;
      var rowNo = digits(row.empNo || row.no);
      var keyNo = digits(k);
      var noHit = !!no && ((rowNo && rowNo === no) || (keyNo && keyNo === no));
      var nameHit = !!name && normPerson(row.name || row.empName) === name;
      if (noHit || nameHit) hits.push(k);
    });
    var uniq = [];
    hits.forEach(function (k) { if (uniq.indexOf(k) < 0) uniq.push(k); });
    if (direct && !rowBlank(rows[direct])) return direct;
    if (uniq.length > 1) return direct || "";
    if (uniq.length === 1) return uniq[0];
    return direct || "";
  }
  function applyAcceptRows(rec, set, employees) {
    var wrote = [];
    if (!rec) return wrote;
    rec.rows = rec.rows || {};
    Object.keys(set || {}).forEach(function (id) {
      var emp = (employees && employees[id]) || { id: id };
      if (!emp.id) emp.id = id;
      var key = manpowerKey(rec.rows, emp, employees);
      if (!key || !rec.rows[key]) return;
      rec.rows[key] = Object.assign({}, rec.rows[key], set[id]);
      wrote.push(key);
    });
    return wrote;
  }
  /* HR, 18 Dec 2026: "AOTP - 12.12.2026" beside "MOR - 12.13.2026". */
  function dotDate(date) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(date).slice(0, 10));
    return m ? m[2] + "." + m[3] + "." + m[1] : str(date);
  }
  function aotpLabel(date) { return date ? "AOTP - " + dotDate(date) : "AOTP"; }
  function morLabel(date) { return date ? "MOR - " + dotDate(date) : "MOR"; }
  function todayManila(now) {
    return new Date((now ? now.getTime() : Date.now()) + MANILA_MS).toISOString().slice(0, 10);
  }
  function addDays(date, n) {
    var t = Date.parse(date + "T00:00:00Z");
    return new Date(t + n * 86400000).toISOString().slice(0, 10);
  }
  function clockOf(iso) {
    var t = Date.parse(str(iso));
    if (!isFinite(t)) return "";
    var d = new Date(t + MANILA_MS);
    var h = d.getUTCHours(), m = d.getUTCMinutes();
    return (h % 12 === 0 ? 12 : h % 12) + ":" + (m < 10 ? "0" : "") + m + " " + (h < 12 ? "AM" : "PM");
  }
  function longDate(date) {
    var t = Date.parse(date + "T00:00:00Z");
    if (!isFinite(t)) return date;
    var d = new Date(t);
    var days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    var months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    return days[d.getUTCDay()] + ", " + months[d.getUTCMonth()] + " " + d.getUTCDate() + ", " + d.getUTCFullYear();
  }
  function timeOf(r) { return str(r && (r.counted_at || r.submitted_at)); }
  /* "20:30" → "8:30 PM" */
  function hm12(t) {
    var m = /^(\d\d):(\d\d)$/.exec(str(t));
    if (!m) return str(t);
    var h = Number(m[1]);
    return (h % 12 === 0 ? 12 : h % 12) + ":" + m[2] + " " + (h < 12 ? "AM" : "PM");
  }
  function hrs(n) { var x = Number(n) || 0; return (Math.round(x * 100) / 100) + " h"; }

  /* Who filed. An employee id wins; otherwise the name. "anon" groups only
     rows that name nobody, so two named filers are never one card. */
  function filerKey(r) {
    var id = str(r && r.filer_emp_id).trim().toLowerCase();
    if (id) return "id:" + id;
    var name = str(r && r.filer_name).trim().replace(/\s+/g, " ").toLowerCase();
    return name ? "name:" + name : "anon";
  }
  function sameFiler(a, b) {
    var ka = filerKey(a), kb = filerKey(b);
    return ka !== "anon" && ka === kb;
  }

  /* ---- one card per filer, site and day. A second filing by the same
     filer for the same part keeps that filer's latest. ---- */
  function groupReports(rows) {
    var by = {};
    (rows || []).forEach(function (r) {
      if (!r || !r.site || !r.work_date) return;
      var key = str(r.work_date).slice(0, 10) + "|" + siteKey(r.site) + "|" + filerKey(r);
      var g = by[key] || (by[key] = { key: key, date: str(r.work_date).slice(0, 10), site: str(r.site), filerKey: filerKey(r), reports: [] });
      g.reports.push(r);
    });
    return Object.keys(by).map(function (k) {
      var g = by[k];
      g.reports.sort(function (a, b) { return timeOf(a).localeCompare(timeOf(b)); });
      var live = g.reports.filter(function (r) { return r.status !== "Rejected"; });
      ["am", "pm"].forEach(function (p) {
        var mine = live.filter(function (r) { return r.part === p; });
        g[p] = mine.length ? mine[mine.length - 1] : null; /* this filer's latest */
        g[p + "Count"] = mine.length;
      });
      g.filer = str((g.pm && g.pm.filer_name) || (g.am && g.am.filer_name) || "");
      g.waiting = live.filter(function (r) { return r.status === "New"; });
      g.status = g.waiting.length ? "New" : live.some(function (r) { return r.status === "Accepted"; }) ? "Accepted" : "Rejected";
      return g;
    /* 2026-12-14c: oldest day first, so a day's afternoon (its overtime plan)
       is accepted before the next morning's report */
    }).sort(function (a, b) { return a.date.localeCompare(b.date) || a.site.localeCompare(b.site) || str(a.filer).localeCompare(str(b.filer)); });
  }

  /* Everyone on the site's reports that day: here in the morning, the
     afternoon, or both. null = not on that report (or no report). */
  function peopleOf(g) {
    var by = {};
    var order = [];
    ["am", "pm"].forEach(function (p) {
      var r = g[p];
      ((r && r.people) || []).forEach(function (x) {
        if (!x || !x.empId) return;
        if (!by[x.empId]) { by[x.empId] = { empId: x.empId, name: str(x.name), am: null, pm: null }; order.push(x.empId); }
        by[x.empId][p] = x.present === true;
      });
    });
    return order.map(function (id) {
      var p = by[id];
      p.here = p.am === true || p.pm === true;
      return p;
    }).sort(function (a, b) { return a.name.localeCompare(b.name); });
  }

  /* What the afternoon Accept writes on Daily Manpower. dmOf(empId) → {onDay, s, site}.
     2026-12-15a: the morning Accept writes no attendance. Only the afternoon
     report's people are considered, and only those ticked present are shown. */
  /* 2026-12-14c: "ADMINS" and "Admins 2" on Daily Manpower are the CORCONDEV
     Office the report names (Jeffrey's alias list, hr-project-pay
     paySiteForPin), so they are not a disagreement HR has to settle. */
  function samePlace(a, b, pin) {
    if (siteKey(a) === siteKey(b)) return true;
    if (typeof pin !== "function") return false;
    try {
      var pa = siteKey(pin(a));
      return !!pa && pa === siteKey(pin(b));
    } catch (e) { return false; }
  }
  function pinOf(host) {
    if (host && typeof host.paySiteForPin === "function") return host.paySiteForPin;
    return typeof paySiteForPin === "function" ? paySiteForPin : null; // eslint-disable-line no-undef
  }
  /* People ticked present on one report. Absent and unticked names are not listed. */
  function presentOf(r) {
    return ((r && r.people) || []).filter(function (p) { return p && p.empId && p.present === true; });
  }
  /* Attendance comes from the afternoon report only. */
  function afternoonPeople(g) {
    var by = {};
    var order = [];
    ((g && g.pm && g.pm.people) || []).forEach(function (x) {
      if (!x || !x.empId || by[x.empId]) return;
      by[x.empId] = { empId: x.empId, name: str(x.name), am: null, pm: x.present === true, here: x.present === true };
      order.push(x.empId);
    });
    return order.map(function (id) { return by[id]; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
  }
  function emptyPlan() { return { set: {}, conflicts: [], notOnDay: [], changes: [], kept: [] }; }
  function planAccept(g, dmOf, choice, pin) {
    if (!g || !g.pm) return emptyPlan();
    var ch = choice || {};
    var out = { set: {}, conflicts: [], notOnDay: [], changes: [], kept: [] };
    /* 09g: what an earlier Accept of this site and day wrote. The morning
       Accept marks the people not ticked Absent; when the afternoon report
       ticks them, that Absent was ours, not HR's: they become Present.
       ("when someone files the afternoon report, make sure that person is
       present in the daily manpower for the day") */
    var ours = {};
    (g.reports || []).forEach(function (r) {
      var set = r && r.status === "Accepted" && r.applied && r.applied.set;
      if (!set) return;
      Object.keys(set).forEach(function (id) { if (set[id] && set[id].s) ours[id] = str(set[id].s); });
    });
    afternoonPeople(g).forEach(function (p) {
      var dm = (dmOf && dmOf(p.empId)) || { onDay: false };
      if (!dm.onDay) { if (p.here) out.notOnDay.push(p.name); return; }
      var have = str(dm.s).trim();
      var set = {};
      var push = function (f, from, to) {
        var c = { empId: p.empId, name: p.name, f: f, have: from, report: to };
        out.conflicts.push(c);
        if (ch[p.empId + ":" + f] === "report") set[f] = to;
        else out.kept.push(c);
      };
      if (p.here) {
        if (PENDING.test(have)) set.s = "Present";
        else if (/^absent$/i.test(have) && /^absent$/i.test(ours[p.empId] || "")) set.s = "Present";
        else if (!PRESENT_OK.test(have)) push("s", have, "Present");
        var at = str(dm.site).trim();
        if (!at) set.site = g.site;
        else if (!samePlace(at, g.site, pin)) push("site", at, g.site);
      } else {
        /* 2026-12-18a: already Present (HR, a QR punch, or another filer's
           crew at this site) is not flipped to Absent because this report
           left them unticked. Blank / "Has not yet arrived" still becomes
           Absent. Present is a conflict and stays Present unless HR picks
           the report. */
        if (PENDING.test(have)) set.s = "Absent";
        else if (!AWAY_OK.test(have)) push("s", have, "Absent");
      }
      if (Object.keys(set).length) {
        out.set[p.empId] = set;
        out.changes.push({ empId: p.empId, name: p.name, text: (set.s ? (have || "blank") + " → " + set.s : "") + (set.s && set.site ? "; " : "") + (set.site ? "site → " + set.site : "") });
      }
    });
    return out;
  }

  /* 09g: the Manila date a report was made, and whether it was for an
     earlier day (filed late: the report date can be today or up to 2 days before) */
  function madeOn(r) {
    var t = Date.parse(str(r && (r.counted_at || r.submitted_at)));
    return isFinite(t) ? todayManila(new Date(t)) : "";
  }
  function filedLate(r) {
    var made = madeOn(r);
    return !!(r && made && str(r.work_date).slice(0, 10) < made);
  }
  function shortDate(date) {
    var t = Date.parse(date + "T00:00:00Z");
    if (!isFinite(t)) return date;
    var d = new Date(t);
    return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()] + " " + d.getUTCDate() + " "
      + ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  }
  function latestReport(list) {
    var best = null;
    (list || []).forEach(function (r) {
      var d = str(r.work_date).slice(0, 10);
      if (best) {
        var bd = str(best.work_date).slice(0, 10);
        if (d < bd || (d === bd && timeOf(r) <= timeOf(best))) return;
      }
      best = r;
    });
    return best;
  }
  /* The afternoon a morning is paired with. The plan the morning confirms
     (planIds → otp_<afternoon id>) first, then the same filer's latest
     afternoon in the 3 days before. The site's latest is used only when
     every candidate is that one filer. Two other filers are not a match. */
  function prevPmFor(g, rows) {
    if (!g) return null;
    var from = addDays(g.date, -3), to = addDays(g.date, -1);
    var cands = [];
    (rows || []).forEach(function (r) {
      if (!r || r.part !== "pm" || r.status === "Rejected" || siteKey(r.site) !== siteKey(g.site)) return;
      var d = str(r.work_date).slice(0, 10);
      if (d < from || d > to) return;
      cands.push(r);
    });
    if (!cands.length) return null;
    var am = g.am;
    var ids = (am && am.ot && am.ot.planIds) || [];
    if (ids.length) {
      var byPlan = cands.filter(function (r) { return r.id && ids.indexOf("otp_" + r.id) >= 0; });
      if (byPlan.length) return latestReport(byPlan);
    }
    if (am && filerKey(am) !== "anon") {
      var mine = cands.filter(function (r) { return sameFiler(r, am); });
      if (mine.length) return latestReport(mine);
    }
    var filers = {};
    cands.forEach(function (r) { filers[filerKey(r)] = true; });
    if (Object.keys(filers).length === 1) return latestReport(cands);
    return null;
  }
  /* Who was here in that afternoon and not ticked this morning, and the reverse */
  function matchOf(am, prev) {
    var then = {}, now = {};
    ((prev && prev.people) || []).forEach(function (x) { if (x && x.empId && x.present === true) then[x.empId] = x; });
    ((am && am.people) || []).forEach(function (x) { if (x && x.empId && x.present === true) now[x.empId] = x; });
    var gone = Object.keys(then).filter(function (id) { return !now[id]; }).map(function (id) { return str(then[id].name); }).sort();
    var fresh = Object.keys(now).filter(function (id) { return !then[id]; }).map(function (id) { return str(now[id].name); }).sort();
    return { gone: gone, fresh: fresh };
  }

  /* 2026-12-15a: one card is an afternoon (left) and the morning that follows
     it (right). The morning's prevPm is that afternoon. A morning with none
     stands alone. An afternoon no morning has claimed yet stands alone, so
     it can be accepted first. Oldest afternoon date first. */
  function pairReports(groups) {
    var ams = [];
    var pms = [];
    (groups || []).forEach(function (g) {
      if (g && g.am) ams.push(g);
      if (g && g.pm) pms.push(g);
    });
    ams.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.site.localeCompare(b.site); });
    var taken = {};
    var claimed = {};
    var cards = [];
    ams.forEach(function (mg) {
      var prev = mg.prevPm;
      var pmGroup = null;
      if (prev && prev.id) {
        for (var i = 0; i < pms.length; i++) if (pms[i].pm && pms[i].pm.id === prev.id) { pmGroup = pms[i]; break; }
      }
      var pmAccept = false;
      if (pmGroup) {
        taken[pmGroup.key] = true;
        if (!claimed[pmGroup.key]) { claimed[pmGroup.key] = true; pmAccept = true; }
      }
      var pmReport = pmGroup ? pmGroup.pm : (prev && prev.id ? prev : null);
      cards.push({
        site: mg.site,
        amGroup: mg,
        pmGroup: pmGroup,
        pmReport: pmReport,
        pmAccept: pmAccept,
        noAfternoon: prev === null,
        date: (pmReport && str(pmReport.work_date || pmReport.date).slice(0, 10)) || mg.date,
      });
    });
    pms.forEach(function (pg) {
      if (taken[pg.key]) return;
      cards.push({
        site: pg.site,
        amGroup: null,
        pmGroup: pg,
        pmReport: pg.pm,
        pmAccept: true,
        noAfternoon: false,
        date: pg.date,
      });
    });
    cards.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      var as = siteKey(a.site), bs = siteKey(b.site);
      if (as !== bs) return as < bs ? -1 : 1;
      var ao = a.amGroup ? 1 : 0, bo = b.amGroup ? 1 : 0;
      if (ao !== bo) return ao - bo;
      var ad = a.amGroup ? a.amGroup.date : a.date;
      var bd = b.amGroup ? b.amGroup.date : b.date;
      return ad < bd ? -1 : ad > bd ? 1 : 0;
    });
    return cards;
  }

  var MORNING_NEEDS_PM = "No afternoon report from the day before. File that afternoon report first. This morning report cannot be accepted until it is filed.";
  function morningBlock(g) {
    if (!g || !g.am) return "There is no morning report to accept.";
    if (g.prevPm === undefined) return "Refresh Site Reports before accepting this morning. The afternoon report from the day before has to be checked.";
    if (!g.prevPm || g.prevPm.status === "Rejected") return MORNING_NEEDS_PM;
    return "";
  }
  function otRowFor(am, empId) {
    var rows = (am && am.ot && am.ot.rows) || [];
    for (var i = 0; i < rows.length; i++) if (rows[i] && rows[i].empId === empId) return rows[i];
    return null;
  }
  /* One line per person HR accepts on the morning: present names, plus anyone
     the morning's overtime names who was not ticked. */
  function morningLine(am, empId, name) {
    var ot = otRowFor(am, empId);
    var hours = ot && ot.did ? (Math.round((Number(ot.hours) || 0) * 100) / 100) : 0;
    var start = ot && ot.did ? str(ot.start || (am.ot && am.ot.start) || "18:00") : "";
    var text = str(name);
    if (ot && ot.did) text += " — " + hours + " hrs OT (until " + hm12(ot.until) + ")";
    else if (ot && ot.did === false) text += " — no OT" + (ot.noReason ? " (" + ot.noReason + ")" : "");
    else text += " — no overtime reported";
    return {
      empId: empId, name: str(name), hours: hours, until: ot && ot.did ? str(ot.until) : "", start: start,
      did: !!(ot && ot.did), text: text,
      notOnPlan: !!(ot && ot.did && ot.planned === false),
      notInPlanReason: ot && ot.planned === false ? str(ot.notInPlanReason) : "",
      reportedUntil: ot && ot.reportedUntil ? str(ot.reportedUntil) : "",
      reportedStart: ot && ot.reportedStart ? str(ot.reportedStart) : "",
      timeEdit: ot && ot.timeEdit && ot.timeEdit.reason ? ot.timeEdit : null,
    };
  }
  /* People who reported overtime last night. Accept is only for these. */
  function otReporters(am) {
    return morningDuty(am).filter(function (p) { return p.did; });
  }
  function morningDuty(am) {
    var out = [];
    var seen = {};
    presentOf(am).forEach(function (p) {
      if (seen[p.empId]) return;
      seen[p.empId] = true;
      out.push(morningLine(am, p.empId, p.name));
    });
    ((am && am.ot && am.ot.rows) || []).forEach(function (r) {
      if (!r || !r.empId || seen[r.empId]) return;
      seen[r.empId] = true;
      out.push(morningLine(am, r.empId, r.name));
    });
    return out;
  }
  function morningHandled(S, am) {
    var ids = {};
    if (!am) return ids;
    if (am.status === "Accepted") {
      morningDuty(am).forEach(function (p) { ids[p.empId] = true; });
      return ids;
    }
    var doc = S && S.otreps && S.otreps["otr_" + am.id];
    ((doc && doc.rows) || []).forEach(function (r) { if (r && r.empId) ids[r.empId] = true; });
    ((doc && doc.handled) || []).forEach(function (id) { if (id) ids[id] = true; });
    ((am.applied && am.applied.handled) || []).forEach(function (id) { if (id) ids[id] = true; });
    return ids;
  }
  /* The Morning OT Report rows for these people, merged onto the report HR
     already accepted. acceptMorning loads otr_<morning id> from the shared
     store first, so this merge uses the current rows. A person already on
     it is not added again. */
  function morningOtFor(host, S, g, empIds, now) {
    var block = morningBlock(g);
    if (block) return { error: (g && g.site ? g.site + ": " : "") + block };
    var am = g.am;
    var reporters = otReporters(am);
    var want = {};
    var wanted = [];
    var list = empIds && empIds.length ? empIds : reporters.map(function (p) { return p.empId; });
    list.forEach(function (id) {
      if (!id || want[id]) return;
      if (!reporters.some(function (p) { return p.empId === id; })) return;
      want[id] = true;
      wanted.push(id);
    });
    if (!wanted.length) return { error: (g.site ? g.site + ": " : "") + "That person did not report overtime on this morning report." };
    var have = morningHandled(S, am);
    var already = [];
    var todo = [];
    wanted.forEach(function (id) { (have[id] ? already : todo).push(id); });
    var existing = (S.otreps || {})["otr_" + am.id] || null;
    if (!todo.length) return { error: "", doc: existing, addedEmpIds: [], alreadyEmpIds: already, syncDates: [], writeDoc: false, handled: Object.keys(have) };
    var ot = am.ot || {};
    var withOt = todo.filter(function (id) { return otRowFor(am, id); });
    var late = withOt.length ? closedLateOtError(S, am) : "";
    if (late) return { error: g.site + ": " + late };
    var planIds = ot.planIds || [];
    var plan = null;
    var plans = (S && S.otplans) || {};
    var reps = (S && S.otreps) || {};
    if (withOt.length && ot.kind === "confirm" && planIds.length) {
      var clash = Object.keys(reps).filter(function (k) {
        var rep = reps[k];
        return k !== "otr_" + am.id && rep && rep.planId && planIds.indexOf(rep.planId) >= 0;
      });
      if (clash.length) return { error: g.site + ": Overtime not added: the portal already has Morning OT Report " + clash.join(", ") + " for that plan. Compare it with this site report on the OT forms" };
      for (var i = 0; i < planIds.length && !plan; i++) if (plans[planIds[i]]) plan = Object.assign({ id: planIds[i] }, plans[planIds[i]]);
      if (!plan) return { error: g.site + ": the morning report confirms the overtime plan of " + longDate(ot.otDate) + ", which is not in the portal yet. Accept that afternoon's site report first (Site Reports, " + ot.otDate + "), then accept this one." };
    }
    var hr = whoIs(host || {});
    var nowIso = (now || new Date()).toISOString();
    var doc = existing ? JSON.parse(JSON.stringify(existing)) : null;
    if (withOt.length) {
      var fake = Object.assign({}, am, { ot: Object.assign({}, ot, { rows: (ot.rows || []).filter(function (r) { return r && withOt.indexOf(r.empId) >= 0; }) }) });
      var built = reportDoc(S, g, fake, plan, hr, nowIso);
      var rows = doc && Array.isArray(doc.rows) ? doc.rows.slice() : [];
      var seen = {};
      rows.forEach(function (r) { if (r && r.empId) seen[r.empId] = true; });
      built.rows.forEach(function (r) {
        if (!r || !r.empId || seen[r.empId]) return;
        seen[r.empId] = true;
        rows.push(r);
      });
      doc = Object.assign({}, built, { rows: rows });
      if (host && typeof host.hrOtValidateReport === "function") {
        var res = host.hrOtValidateReport(doc);
        if (res && res.ok === false) return { error: g.site + ": the Morning OT Report from the site report is not complete: " + (res.errors || []).join(" ") };
      }
    }
    todo.forEach(function (id) { have[id] = true; });
    var handled = Object.keys(have);
    if (doc) doc.handled = handled.slice();
    var syncDates = [];
    if (withOt.length && ot.kind === "confirm") {
      var day = str(ot.otDate).slice(0, 10);
      if (day) syncDates.push(day);
    }
    return { error: "", doc: doc, addedEmpIds: todo.slice(), alreadyEmpIds: already, syncDates: syncDates, writeDoc: withOt.length > 0, handled: handled };
  }

  function flagsFor(g, ctx) {
    var c = ctx || {};
    var out = [];
    ["am", "pm"].forEach(function (p) {
      var r = g[p];
      var label = PART_LABEL[p];
      if (!r) {
        if (p === "am" || g.date < (c.today || "") || (c.hour != null && c.hour >= 17)) out.push({ k: "missing", level: "warn", text: label + " report not filed" });
        return;
      }
      if (g[p + "Count"] > 1) out.push({ k: "repeat", level: "info", text: label + " filed " + g[p + "Count"] + " times — the latest is used" });
      if (filedLate(r)) {
        var lateWhy = str((r.ot || {}).lateReason);
        out.push({ k: "filed_late", level: "warn", text: label + ": filed late, on " + shortDate(madeOn(r)) + " " + clockOf(r.counted_at || r.submitted_at) + (lateWhy ? " — " + lateWhy : "") });
      }
      if (r.offline) out.push({ k: "offline", level: "info", text: label + ": no signal — made " + clockOf(r.counted_at) + ", sent " + clockOf(r.submitted_at) });
      var chk = str(r.clock_check);
      if (chk === "changed" || chk === "moved_back" || chk === "future") out.push({ k: "clock_changed", level: "bad", text: label + ": the phone's clock looks changed — check the time" });
      else if (chk === "no_sync" || chk === "too_old") out.push({ k: "clock_unchecked", level: "warn", text: label + ": the time is the phone's own clock" });
      var ot = r.ot || {};
      if (p === "am" && ot.kind === "confirm" && Array.isArray(ot.unanswered) && ot.unanswered.length) {
        out.push({ k: "ot_unanswered", level: "warn", text: "Morning: last night's OT plan not confirmed for " + ot.unanswered.map(function (x) { return x.name; }).join(", ") + " — Accept leaves them off the Morning OT Report" });
      }
      var m = Number(r.site_m), rad = Number(r.site_radius_m);
      if (r.site_m != null && isFinite(m) && isFinite(rad) && m > rad) out.push({ k: "away", level: "warn", text: label + ": filed " + (m >= 1000 ? (m / 1000).toFixed(1) + " km" : Math.round(m) + " m") + " from the site pin" });
    });
    /* 09g: "morning report is for the previous": matched with the last afternoon report */
    if (g.am && c.prevPm !== undefined) {
      if (!c.prevPm) out.push({ k: "no_prev_pm", level: "warn", text: "Morning: no afternoon report from the day before to match it with" });
      else {
        var mt = matchOf(g.am, c.prevPm);
        var on = shortDate(str(c.prevPm.work_date).slice(0, 10));
        if (mt.gone.length) out.push({ k: "prev_gone", level: "warn", text: "Here in the afternoon report of " + on + ", not ticked this morning: " + mt.gone.join(", ") });
        if (mt.fresh.length) out.push({ k: "prev_new", level: "warn", text: "Ticked this morning, not here in the afternoon report of " + on + ": " + mt.fresh.join(", ") });
        if (!mt.gone.length && !mt.fresh.length) out.push({ k: "prev_same", level: "info", text: "Morning matches the afternoon report of " + on });
      }
    }
    peopleOf(g).forEach(function (p) {
      if (p.am === true && p.pm === false) out.push({ k: "left", level: "warn", text: p.name + ": here in the morning, not in the afternoon" });
      if (p.am === false && p.pm === true) out.push({ k: "late", level: "info", text: p.name + ": came in the afternoon" });
    });
    return out;
  }

  /* ---- the portal side ---- */
  function bindStore(host) {
    var a = host && host.hrApprover;
    if (a && typeof a.bindStore === "function") return a.bindStore(host);
    if (host && host.__hrS) return host.__hrS;
    try {
      var s = host.document.createElement("script");
      s.textContent = "window.__hrS=S;";
      (host.document.documentElement || host.document.head).appendChild(s);
      if (s.parentNode) s.parentNode.removeChild(s);
    } catch (e) { /* not in the portal */ }
    return (host && host.__hrS) || {};
  }
  function state(S) {
    S.ui = S.ui || {};
    if (!S.ui.sr) S.ui.sr = { date: "", rows: [], photos: {}, files: {}, loadedFor: "", loading: false, error: "", show: "waiting", choice: {}, prev: [], edit: null, summary: null, want: "", waitingTotal: null, countAt: 0 };
    return S.ui.sr;
  }
  function toast(host, msg, kind) {
    if (host && typeof host.toast === "function") host.toast(msg, kind);
  }
  function rerender(host) {
    var S = bindStore(host);
    if (S.ui && S.ui.view === VIEW && typeof host.render === "function") host.render();
    else if (typeof host.renderNav === "function") host.renderNav();
  }
  function api(body) {
    return fetch(API, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      credentials: "same-origin",
      cache: "no-store",
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) throw new Error(j.error || "Site reports did not answer (" + res.status + ").");
        return j;
      });
    });
  }
  /* 2026-12-14c: "Waiting" is every waiting report, all days, oldest first;
     "One day" (show "all") is one day's reports, any status. */
  function wantOf(sr) { return sr.show === "all" ? (sr.date || todayManila()) : "waiting"; }
  function waitingGroups(rows) {
    return groupReports(rows).filter(function (g) { return g.status === "New"; }).length;
  }
  function load(host, date) {
    var S = bindStore(host);
    var sr = state(S);
    sr.date = date || sr.date || todayManila();
    var want = wantOf(sr);
    sr.want = want;
    sr.loading = true;
    sr.error = "";
    rerender(host);
    sr.edit = null;
    var body = want === "waiting" ? { action: "list", waiting: true, withPrev: true } : { action: "list", from: want, to: want, withPrev: true };
    return api(body).then(function (j) {
      if (sr.want !== want) return;
      sr.rows = j.rows || [];
      sr.photos = j.photos || {};
      sr.files = j.files || {};
      /* 09g: undefined = an older server that does not send them */
      sr.prev = Array.isArray(j.prev) ? j.prev : undefined;
      sr.loadedFor = want;
      if (want === "waiting") sr.waitingTotal = waitingGroups(sr.rows);
      sr.loading = false;
      rerender(host);
    }).catch(function (err) {
      if (sr.want !== want) return;
      sr.loading = false;
      sr.error = err.message;
      rerender(host);
    });
  }
  /* 14c: the menu count is every site and day still waiting, not one day's */
  function refreshCount(host) {
    var S = bindStore(host);
    var sr = state(S);
    sr.countAt = Date.now();
    return api({ action: "list", waiting: true, count: true }).then(function (j) {
      if (typeof j.count !== "number") return;
      sr.waitingTotal = j.count;
      if (typeof host.renderNav === "function") host.renderNav();
    }).catch(function () { /* signed out or offline: the next menu redraw after 5 minutes asks again */ });
  }

  /* Daily Manpower as it stands for one person that day. */
  function dmReader(host, S, date) {
    var rec = typeof host.dailyGet === "function" ? host.dailyGet(date) : null;
    return {
      rec: rec,
      of: function (empId) {
        var emp = (S.employees || {})[empId] || null;
        if (!rec || !emp) return { onDay: false, exists: !!rec };
        var key = manpowerKey(rec.rows || {}, emp, S.employees);
        var raw = key && rec.rows ? rec.rows[key] : null;
        var shown = raw;
        try { if (raw && typeof host.dailyRow === "function") shown = host.dailyRow(rec, emp) || raw; } catch (e) { /* raw row */ }
        var site = raw && raw.site;
        try { if (!site && typeof host.dailySiteOf === "function") site = host.dailySiteOf(rec, emp); } catch (e2) { /* none */ }
        return { onDay: !!raw, exists: true, s: str(shown && (shown.s || shown.status)), site: str(site), rowKey: key };
      },
    };
  }
  function groupsFor(host, S, sr) {
    var hour = new Date(Date.now() + MANILA_MS).getUTCHours();
    return groupReports(sr.rows).map(function (g) {
      var dm = dmReader(host, S, g.date);
      g.dmExists = !!dm.rec;
      g.dmOf = dm.of;
      g.plan = planAccept(g, dm.of, sr.choice, pinOf(host));
      g.prevPm = sr.prev === undefined ? undefined : prevPmFor(g, (sr.prev || []).concat(sr.rows || []));
      g.flags = flagsFor(g, { today: todayManila(), hour: hour, prevPm: g.prevPm });
      return g;
    });
  }

  function flagHtml(f) {
    var cls = f.level === "bad" ? "crit" : f.level === "warn" ? "warn" : "mut";
    return '<span class="pill ' + cls + '" style="white-space:normal;margin:2px 4px 2px 0;display:inline-block">' + esc(f.text) + "</span>";
  }
  /* 2026-12-09d: a report's files, as links HR opens or downloads */
  function sizeOf(n) {
    n = Number(n) || 0;
    return n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1048576).toFixed(1) + " MB";
  }
  function filesHtml(r, links) {
    var list = (r && Array.isArray(r.files) ? r.files : []).filter(function (f) { return f && f.path; });
    if (!list.length) return "";
    return '<div style="margin-top:6px">' + list.map(function (f) {
      var u = (links || {})[f.path];
      var label = esc(f.name || "file") + ' <span class="lbl">' + esc(sizeOf(f.bytes)) + "</span>";
      return '<div style="margin-top:2px">File: ' + (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + label + "</a>" : label + ' <span class="lbl">(link not ready, reload)</span>') + "</div>";
    }).join("") + "</div>";
  }
  function reportCell(r, photos, part, files, title, opts) {
    if (!r) return '<div class="lbl">' + esc(title || (PART_LABEL[part] + " report not filed")) + "</div>";
    var present = presentOf(r);
    var shots = (r.photo_paths || []).map(function (p, i) {
      var u = photos[p];
      return u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener" title="Photo ' + (i + 1) + '"><img src="' + esc(u) + '" alt="" style="width:74px;height:74px;object-fit:cover;border-radius:6px;border:1px solid var(--line,#ddd)"></a>' : "";
    }).join(" ");
    return '<div><b>' + esc(title || PART_LABEL[part]) + "</b> · " + esc(clockOf(r.counted_at || r.submitted_at))
      + (r.offline ? ' <span class="lbl">(no signal, sent ' + esc(clockOf(r.submitted_at)) + ")</span>" : "")
      + '<br><span class="lbl">by ' + esc(r.filer_name) + "</span>"
      + (filedLate(r) ? ' <span class="pill warn">filed late, ' + esc(shortDate(madeOn(r))) + "</span>" : "")
      + (filedLate(r) && str((r.ot || {}).lateReason) ? ' <span class="lbl">' + esc(str((r.ot || {}).lateReason)) + (str((r.ot || {}).filedBy) ? " · " + esc(str((r.ot || {}).filedBy)) : "") + "</span>" : "") + "</div>"
      + '<div style="margin:4px 0"><b>' + present.length + "</b>" + (part === "am" ? " present this morning" : " present") + "</div>"
      + (present.length ? "<div>" + esc(present.map(function (p) { return str(p.name); }).join("; ")) + "</div>" : "")
      + editsHtml(r)
      + (r.work_done ? '<div style="white-space:pre-wrap;margin:4px 0">' + esc(r.work_done) + "</div>" : '<div class="lbl">No work notes.</div>')
      + '<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px">' + (shots || '<span class="lbl">no photos</span>') + "</div>"
      + filesHtml(r, files)
      + ((opts && opts.skipOt) ? "" : otHtml(r.ot));
  }
  /* 08p: the overtime on a report, for the printed day */
  function otPrint(ot) {
    var o = ot || {};
    var rows = Array.isArray(o.rows) ? o.rows : [];
    if (o.kind === "plan" && rows.length) {
      return '<div style="margin-top:1mm"><b>Overtime tonight</b> from ' + esc(hm12(o.start)) + ": " + esc(rows.map(function (x) { return x.name + " until " + hm12(x.until); }).join("; ")) + ". Task: " + esc(o.task) + "</div>";
    }
    if (o.kind === "confirm" && rows.length) {
      return '<div style="margin-top:1mm"><b>Overtime last night</b>: ' + esc(rows.map(function (x) { return x.name + (x.did ? " until " + hm12(x.until) + " (" + hrs(x.hours) + ")" : " — no OT, " + x.noReason); }).join("; ")) + "</div>";
    }
    return "";
  }
  /* 08p: the overtime on a report */
  function otHtml(ot) {
    var o = ot || {};
    var rows = Array.isArray(o.rows) ? o.rows : [];
    if (o.kind === "plan" && rows.length) {
      return '<div style="margin-top:8px;padding:6px 8px;border-radius:6px;background:var(--bg2,#f4f6f9)"><b>Overtime tonight</b> from ' + esc(hm12(o.start))
        + "<br>" + rows.map(function (x) { return esc(x.name) + " until " + esc(hm12(x.until)) + " (" + esc(hrs(x.hours)) + ")"; }).join("<br>")
        + '<br><span class="lbl">Task:</span> ' + esc(o.task) + '<br><span class="lbl">Why:</span> ' + esc(o.reason) + "</div>";
    }
    if (o.kind === "confirm" && (rows.length || (o.unanswered || []).length)) {
      return '<div style="margin-top:8px;padding:6px 8px;border-radius:6px;background:var(--bg2,#f4f6f9)"><b>Overtime last night</b> (' + esc(longDate(o.otDate)) + ")<br>"
        + rows.map(function (x) {
          if (x.did) return esc(x.name) + ": did OT until " + esc(hm12(x.until)) + " (" + esc(hrs(x.hours)) + ")" + (x.planned ? "" : ' <span class="pill warn">not on the plan: ' + esc(x.notInPlanReason) + "</span>");
          return esc(x.name) + ': <span class="pill mut">no OT — ' + esc(x.noReason) + (x.noNote ? ": " + esc(x.noNote) : "") + "</span>";
        }).join("<br>")
        + ((o.unanswered || []).length ? '<br><span class="pill warn">not asked: ' + esc(o.unanswered.map(function (x) { return x.name; }).join(", ")) + "</span>" : "")
        + (o.description ? '<br><span class="lbl">Done:</span> ' + esc(o.description) : "") + "</div>";
    }
    return "";
  }
  function mark(v) { return v === true ? '<span class="pill ok">here</span>' : v === false ? '<span class="pill warn">not here</span>' : '<span class="lbl">—</span>'; }

  /* ---- 09g: HR's edits of who is on a report ---- */
  function diffPeople(before, after) {
    var b = {}, a = {};
    (before || []).forEach(function (x) { if (x && x.empId) b[x.empId] = x; });
    (after || []).forEach(function (x) { if (x && x.empId) a[x.empId] = x; });
    var out = { added: [], removed: [], ticked: [], unticked: [] };
    Object.keys(a).forEach(function (id) {
      if (!b[id]) out.added.push(str(a[id].name) + (a[id].present === true ? "" : " (not here)"));
      else if (b[id].present !== true && a[id].present === true) out.ticked.push(str(a[id].name));
      else if (b[id].present === true && a[id].present !== true) out.unticked.push(str(a[id].name));
    });
    Object.keys(b).forEach(function (id) { if (!a[id]) out.removed.push(str(b[id].name)); });
    return out;
  }
  function editsHtml(r) {
    var all = r && Array.isArray(r.edits) ? r.edits : [];
    var ed = all.filter(function (e) { return e && Array.isArray(e.before); });
    var otEd = all.filter(function (e) { return e && e.kind === "ot-time"; });
    if (!ed.length && !otEd.length) return "";
    var html = "";
    if (ed.length) {
      var last = ed[ed.length - 1] || {};
      var before = (ed[0] && ed[0].before) || [];
      var d = diffPeople(before, r.people || []);
      var bits = [];
      if (d.added.length) bits.push("added " + d.added.join(", "));
      if (d.removed.length) bits.push("removed " + d.removed.join(", "));
      if (d.ticked.length) bits.push("ticked " + d.ticked.join(", "));
      if (d.unticked.length) bits.push("unticked " + d.unticked.join(", "));
      var phoneHere = before.filter(function (x) { return x && x.present === true; }).length;
      html += '<div class="hint" style="margin-top:4px;font-size:12px">Edited by ' + esc(last.by || "HR") + ", " + esc(shortDate(madeOn({ counted_at: last.at }))) + " " + esc(clockOf(last.at))
        + (bits.length ? ". HR " + esc(bits.join("; ")) : "") + ". The phone sent " + phoneHere + " here of " + before.length + ".</div>";
    }
    otEd.forEach(function (e) {
      html += '<div class="hint" style="margin-top:4px;font-size:12px">OT time for ' + esc(e.name) + ": " + esc(hm12(e.before && e.before.until)) + " → " + esc(hm12(e.after && e.after.until))
        + (e.reason ? " (" + esc(e.reason) + ")" : "") + ". " + esc(e.by || "HR") + ", " + esc(shortDate(madeOn({ counted_at: e.at }))) + " " + esc(clockOf(e.at)) + ".</div>";
    });
    return html;
  }
  function empChoices(host, S) {
    var emps = S.employees || {};
    return Object.keys(emps).filter(function (id) {
      var e = emps[id];
      if (!e) return false;
      try { if (typeof host.employeeIsDeleted === "function" && host.employeeIsDeleted(e)) return false; } catch (x) { /* keep */ }
      return !(e.deleted === true || e.deleted === "true");
    }).map(function (id) { return { id: id, name: str(emps[id].name) }; })
      .sort(function (a, b) { return a.name.localeCompare(b.name); });
  }
  /* The draft: per waiting report, each person "here" | "away" | "off" (not on it) */
  function startEdit(host, key) {
    var f = findGroup(host, key);
    if (!f.g || f.g.status !== "New") return false;
    var ed = { key: key, parts: {}, names: {}, order: [] };
    ["am", "pm"].forEach(function (p) {
      var r = f.g[p];
      ((r && r.people) || []).forEach(function (x) {
        if (!x || !x.empId || ed.names[x.empId]) return;
        ed.names[x.empId] = str(x.name);
        ed.order.push(x.empId);
      });
    });
    ["am", "pm"].forEach(function (p) {
      var r = f.g[p];
      if (!r || r.status !== "New") { ed.parts[p] = null; return; }
      var on = {};
      ed.order.forEach(function (id) { on[id] = "off"; });
      (r.people || []).forEach(function (x) { if (x && x.empId) on[x.empId] = x.present === true ? "here" : "away"; });
      ed.parts[p] = { id: r.id, on: on };
    });
    if (!ed.parts.am && !ed.parts.pm) return false;
    f.sr.edit = ed;
    return true;
  }
  function addToEdit(sr, id, name) {
    var ed = sr.edit;
    if (!ed || !id || ed.names[id]) return;
    ed.names[id] = name;
    ed.order.push(id);
    ["am", "pm"].forEach(function (p) { if (ed.parts[p]) ed.parts[p].on[id] = "here"; });
  }
  function samePeople(a, b) {
    var key = function (list) { return (list || []).map(function (x) { return x.empId + ":" + (x.present === true); }).sort().join("|"); };
    return key(a) === key(b);
  }
  function saveEdit(host) {
    var S = bindStore(host);
    var sr = state(S);
    var ed = sr.edit;
    if (!ed) return Promise.resolve(false);
    var f = findGroup(host, ed.key);
    if (!f.g) { sr.edit = null; rerender(host); return Promise.resolve(false); }
    var jobs = [];
    var problem = "";
    ["am", "pm"].forEach(function (p) {
      var part = ed.parts[p];
      var r = f.g[p];
      if (!part || !r) return;
      if (r.id !== part.id) { problem = "A newer " + PART_LABEL[p].toLowerCase() + " report came in. Cancel and edit again."; return; }
      var people = ed.order.filter(function (id) { return part.on[id] === "here" || part.on[id] === "away"; })
        .map(function (id) { return { empId: id, present: part.on[id] === "here" }; });
      if (samePeople(r.people, people)) return;
      if (!people.length) { problem = "Keep at least one name on the " + PART_LABEL[p].toLowerCase() + " report."; return; }
      jobs.push({ id: r.id, people: people });
    });
    if (problem) { toast(host, problem, "err"); return Promise.resolve(false); }
    if (!jobs.length) { sr.edit = null; toast(host, "Nothing changed.", "ok"); rerender(host); return Promise.resolve(false); }
    var chain = Promise.resolve();
    jobs.forEach(function (job) {
      chain = chain.then(function () {
        return api({ action: "edit", id: job.id, people: job.people }).then(function (j) { if (j.row) mergeRows(sr, [j.row]); });
      });
    });
    return chain.then(function () {
      sr.edit = null;
      toast(host, f.g.site + ": saved. The phone's list is kept with the report.", "ok");
      rerender(host);
      return true;
    }).catch(function (err) {
      toast(host, err.message, "err");
      rerender(host);
      return false;
    });
  }
  function editSelect(p, id, v) {
    var opt = function (val, label) { return '<option value="' + val + '"' + (v === val ? " selected" : "") + ">" + label + "</option>"; };
    return '<select data-sr-ed-part="' + p + '" data-sr-ed-emp="' + esc(id) + '">' + opt("here", "here") + opt("away", "not here") + opt("off", "not on the report") + "</select>";
  }
  function editRows(host, S, g, ed) {
    var ids = ed.order.slice().sort(function (a, b) { return str(ed.names[a]).localeCompare(str(ed.names[b])); });
    var saved = {};
    peopleOf(g).forEach(function (p) { saved[p.empId] = p; });
    var rows = ids.map(function (id) {
      var dm = g.dmOf(id);
      var cell = function (p) {
        if (ed.parts[p]) return editSelect(p, id, ed.parts[p].on[id] || "off");
        return mark(saved[id] ? saved[id][p] : null);
      };
      return '<tr><td class="nm">' + esc(ed.names[id]) + "</td><td>" + cell("am") + "</td><td>" + cell("pm") + "</td>"
        + "<td>" + (dm.onDay ? esc(dm.s || "—") + '<br><span class="lbl">' + esc(dm.site || "") + "</span>" : '<span class="lbl">' + (g.dmExists ? "not on the day" : "day not started") + "</span>") + "</td>"
        + '<td><span class="lbl">after you save</span></td></tr>';
    }).join("");
    var have = {};
    ed.order.forEach(function (id) { have[id] = true; });
    var add = '<select data-sr-ed-add><option value="">Add a name…</option>' + empChoices(host, S).filter(function (e) { return !have[e.id]; }).map(function (e) {
      return '<option value="' + esc(e.id) + '">' + esc(e.name) + "</option>";
    }).join("") + "</select>";
    return { rows: rows, foot: '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">' + add
      + ' <button class="btn sm pri" data-sr-ed-save>Save the changes</button> <button class="btn sm" data-sr-ed-cancel>Cancel</button>'
      + '<span class="hint" style="font-size:12px">Only the waiting reports change. The phone\'s list is kept with the report.</span></div>' };
  }

  /* ---- 09g: what HR still adds on Daily Manpower by hand after Accept ---- */
  function acceptTodo(g) {
    var people = peopleOf(g);
    var items = [];
    if (g.plan.notOnDay.length) items.push({ k: "add", text: "Add to Daily Manpower " + shortDate(g.date) + " (on the site report, not on the day; Accept skipped them)", names: g.plan.notOnDay.slice() });
    var amOnly = people.filter(function (p) { return p.am === true && p.pm === false; }).map(function (p) { return p.name; });
    var pmOnly = people.filter(function (p) { return p.am === false && p.pm === true; }).map(function (p) { return p.name; });
    if (amOnly.length) items.push({ k: "am_only", text: "Here in the morning report only. Morning accept does not change attendance", names: amOnly });
    if (pmOnly.length) items.push({ k: "pm_only", text: "Here in the afternoon only: marked Present. Set Present/Late or Half day if so", names: pmOnly });
    var keptS = g.plan.kept.filter(function (c) { return c.f === "s"; });
    var keptSite = g.plan.kept.filter(function (c) { return c.f === "site"; });
    if (keptS.length) items.push({ k: "kept", text: "Kept as you had them; the report says otherwise. Check them", names: keptS.map(function (c) { return c.name + " (yours: " + (c.have || "blank") + "; report: " + c.report + ")"; }) });
    if (keptSite.length) items.push({ k: "kept_site", text: "Site kept as you had it; the report puts them at " + g.site, names: keptSite.map(function (c) { return c.name + " (yours: " + c.have + ")"; }) });
    return items;
  }
  function todoHtml(items, notes) {
    var list = (items || []).map(function (it) {
      return '<li style="margin:3px 0"><b>' + esc(it.text) + ":</b> " + esc((it.names || []).join("; ")) + "</li>";
    }).join("") + (notes || []).map(function (n) { return '<li style="margin:3px 0">' + esc(n) + "</li>"; }).join("");
    return list ? '<ul style="margin:6px 0 0 18px;padding:0">' + list + "</ul>" : '<div style="margin-top:6px">Nothing to add by hand: Daily Manpower matches the report.</div>';
  }
  function summaryHtml(sum) {
    return '<div class="card" style="margin-bottom:14px;border-color:var(--ok,#2a7)"><div class="card-h"><h3>Accepted: ' + esc(sum.site) + "</h3>"
      + '<span class="sub">' + esc(longDate(sum.date)) + " · " + (sum.changes ? sum.changes + " " + (sum.changes === 1 ? "change" : "changes") + " made on Daily Manpower" : "Daily Manpower already matched") + "</span>"
      + '<div style="margin-left:auto"><button class="btn sm" data-sr-sum-close>Close</button></div></div>'
      + '<div class="card-b"><b>What to do on Daily Manpower by hand</b>' + todoHtml(sum.items, sum.notes) + "</div></div>";
  }

  var HELP_PM = "Sets who was present today. Accept fills Daily Manpower.";
  var HELP_AM = "Confirms last night's overtime. Accept adds the hours; attendance is not changed.";
  function sideHelp(text) {
    return '<p class="hint" style="margin:0 0 8px">' + text + "</p>";
  }
  function minsOf(t) {
    var m = /^(\d\d):(\d\d)$/.exec(str(t));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }
  function hmOf(mins) {
    mins = ((mins % 1440) + 1440) % 1440;
    var h = Math.floor(mins / 60), mi = mins % 60;
    return (h < 10 ? "0" : "") + h + ":" + (mi < 10 ? "0" : "") + mi;
  }
  /* Half hours, 12:00 AM through 11:30 PM, the same list as the phone. */
  function startOptionsHtml(chosen) {
    var h = "";
    for (var m = 0; m < 24 * 60; m += 30) {
      var v = hmOf(m);
      h += '<option value="' + v + '"' + (v === chosen ? " selected" : "") + ">" + esc(hm12(v)) + "</option>";
    }
    return h;
  }
  /* Half hours from the start, up to 14 hours. The label shows the hours. */
  function untilOptionsHtml(from, chosen) {
    var s = minsOf(from);
    if (s == null) s = 18 * 60;
    var h = "";
    for (var k = 30; k <= 14 * 60; k += 30) {
      var v = hmOf(s + k);
      h += '<option value="' + v + '"' + (v === chosen ? " selected" : "") + ">" + esc(hm12(v)) + " (" + (k / 60) + " h)</option>";
    }
    return h;
  }
  function whenLabel(iso) {
    return shortDate(madeOn({ counted_at: iso })) + " " + clockOf(iso);
  }
  function choiceSelect(c, sr) {
    var pick = sr.choice[c.empId + ":" + c.f] === "report";
    var keep = c.f === "site" ? "site " + c.have : (c.have || "blank");
    var use = c.f === "site" ? "site " + c.report : c.report;
    return '<div style="margin-top:4px"><select data-sr-choice="' + esc(c.empId + ":" + c.f) + '">'
      + '<option value="keep"' + (pick ? "" : " selected") + ">Keep " + esc(keep) + "</option>"
      + '<option value="report"' + (pick ? " selected" : "") + ">Use the report: " + esc(use) + "</option></select></div>";
  }
  /* Afternoon Accept preview: only people ticked present. Unticked names are not listed.
     Site questions sit together under one heading. */
  function afternoonPreview(g, sr) {
    if (!g || !g.pm || !g.plan) return "";
    var present = {};
    presentOf(g.pm).forEach(function (p) { present[p.empId] = p; });
    var changeBy = {};
    (g.plan.changes || []).forEach(function (c) { if (present[c.empId]) changeBy[c.empId] = c; });
    var conflictsBy = {};
    (g.plan.conflicts || []).forEach(function (c) { if (present[c.empId]) (conflictsBy[c.empId] = conflictsBy[c.empId] || []).push(c); });
    var ids = Object.keys(present).filter(function (id) { return changeBy[id] || conflictsBy[id]; });
    ids.sort(function (a, b) { return str(present[a].name).localeCompare(str(present[b].name)); });
    var sites = [];
    var other = ids.map(function (id) {
      var all = conflictsBy[id] || [];
      all.forEach(function (c) { if (c.f === "site") sites.push(c); });
      var rest = all.filter(function (c) { return c.f !== "site"; });
      if (!changeBy[id] && !rest.length) return "";
      var change = changeBy[id] ? "<div><b>" + esc(changeBy[id].text) + "</b></div>" : "";
      return '<div style="margin-top:6px"><b>' + esc(present[id].name) + "</b>" + change + rest.map(function (c) { return choiceSelect(c, sr); }).join("") + "</div>";
    }).join("");
    if (!sites.length) return other;
    sites.sort(function (a, b) { return str(a.name).localeCompare(str(b.name)); });
    return other + '<div style="margin-top:10px"><b>These people are on another site in Daily Manpower — pick which site to keep</b>'
      + sites.map(function (c) {
        return '<div style="margin-top:6px"><b>' + esc(c.name) + "</b>" + choiceSelect(c, sr) + "</div>";
      }).join("") + "</div>";
  }
  function editNoteHtml(p) {
    if (!p.timeEdit) return "";
    var reportedUntil = p.reportedUntil || p.until;
    var reported = "reported " + hm12(reportedUntil);
    var to = hm12(p.until);
    if (p.reportedStart && p.start && p.reportedStart !== p.start) {
      reported = "reported " + hm12(p.reportedStart) + " to " + hm12(reportedUntil);
      to = hm12(p.start) + " to " + hm12(p.until);
    }
    return '<div class="lbl">' + esc(reported) + "</div>"
      + "<div>edited to " + esc(to) + " — reason " + esc(p.timeEdit.reason) + " (" + esc(p.timeEdit.by) + ", " + esc(whenLabel(p.timeEdit.at)) + ")</div>";
  }
  function timeEditor(am, p) {
    var start = p.start || "18:00";
    return '<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:4px">'
      + '<label class="lbl">From <select data-sr-ot-start="' + esc(p.empId) + '" aria-label="From">' + startOptionsHtml(start) + "</select></label>"
      + '<label class="lbl">Until <select data-sr-ot-until="' + esc(p.empId) + '" aria-label="Until">' + untilOptionsHtml(start, p.until) + "</select></label>"
      + '<input data-sr-ot-reason="' + esc(p.empId) + '" placeholder="Reason for the new time" maxlength="300" style="max-width:220px">'
      + '<button class="btn sm" data-sr-ot-save="' + esc(am.id) + '" data-sr-emp="' + esc(p.empId) + '">Save time</button>'
      + "</div>";
  }
  function morningIsBusy(S, am) {
    var id = am && am.id;
    var busy = S && S.ui && S.ui.sr && S.ui.sr.morningBusy;
    return !!(id && busy && busy[id]);
  }
  /* Morning: present count stays in the report cell. Accept rows are only people who did OT. */
  function morningSideHtml(S, g) {
    if (!g || !g.am) return '<div class="lbl">Morning report not filed yet</div>';
    var am = g.am;
    var block = am.status === "New" ? morningBlock(g) : "";
    var busy = morningIsBusy(S, am);
    var hold = !!(block || busy);
    var handled = morningHandled(S, am);
    var people = otReporters(am);
    var h = "";
    if (block) h += '<div class="pill warn" style="white-space:normal;display:inline-block;margin:4px 0">' + esc(block) + "</div>";
    if (busy) h += '<div class="lbl">Saving this morning report…</div>';
    if (am.ot && am.ot.description && people.length) h += '<div class="lbl" style="margin-top:6px">Done: ' + esc(am.ot.description) + "</div>";
    if (!people.length) {
      h += '<div style="margin-top:8px">No overtime last night</div>';
      if (am.status === "New") h += '<div style="margin-top:6px"><button class="btn sm pri" data-sr-ot-all="' + esc(g.key) + '"' + (hold ? " disabled" : "") + ">Mark morning done</button></div>";
      return h;
    }
    var open = people.filter(function (p) { return !handled[p.empId]; });
    if (am.status === "New" && open.length) {
      h += '<div style="margin:6px 0"><button class="btn sm pri" data-sr-ot-all="' + esc(g.key) + '"' + (hold ? " disabled" : "") + ">Accept all overtime</button></div>";
    }
    h += people.map(function (p) {
      var done = !!handled[p.empId];
      var btn = "";
      if (am.status === "New" && !done) btn = ' <button class="btn sm pri" data-sr-ot="' + esc(g.key) + '" data-sr-emp="' + esc(p.empId) + '"' + (hold ? " disabled" : "") + ">Accept</button>";
      else if (done) btn = ' <span class="pill ok">Accepted</span>';
      var plan = p.notOnPlan ? ' <span class="pill warn">not on the plan' + (p.notInPlanReason ? ": " + esc(p.notInPlanReason) : "") + "</span>" : "";
      var editor = am.status === "New" && !done ? timeEditor(am, p) : "";
      return '<div style="margin:8px 0" data-sr-ot-row="' + esc(p.empId) + '"><div>' + esc(p.text) + plan + btn + "</div>" + editNoteHtml(p) + editor + "</div>";
    }).join("");
    return h;
  }
  function sideActions(g, part) {
    if (!g) return "";
    var label = part === "pm" ? "afternoon" : "morning";
    var buttons = "";
    if (g.status === "New" && part === "pm") {
      buttons = '<button class="btn sm pri" data-sr-accept="' + esc(g.key) + '">Accept afternoon (fills Daily Manpower)</button>'
        + '<button class="btn sm" data-sr-edit="' + esc(g.key) + '">Edit afternoon</button>'
        + '<button class="btn sm" data-sr-reject="' + esc(g.key) + '">Reject afternoon</button>';
    } else if (g.status === "New") {
      buttons = '<button class="btn sm" data-sr-edit="' + esc(g.key) + '">Edit morning</button>'
        + '<button class="btn sm" data-sr-reject="' + esc(g.key) + '">Reject morning</button>';
    } else if (g.status === "Rejected") {
      buttons = '<button class="btn sm" data-sr-reopen="' + esc(g.key) + '">Reopen ' + label + "</button>";
    } else {
      var last = (g.reports || []).filter(function (r) { return r.status === "Accepted"; }).pop();
      buttons = '<span class="lbl">Accepted' + (last && (last.operator_name || last.decided_by) ? " by " + esc(last.operator_name && last.login_email ? last.operator_name + " · " + last.login_email : (last.operator_name || last.decided_by)) : "") + "</span>";
    }
    return '<div style="display:flex;flex-wrap:wrap;gap:6px;margin:0 0 8px">' + buttons + "</div>";
  }
  function pairCard(host, S, sr, card) {
    var pmG = card.pmGroup;
    var amG = card.amGroup;
    var pm = card.pmReport;
    var pmDate = pm ? str(pm.work_date || pm.date).slice(0, 10) : "";
    var amDate = (amG && amG.date) || (pmDate ? addDays(pmDate, 1) : "");
    var leftHead = '<div class="sr-pair-h">' + esc(aotpLabel(pmDate)) + "</div>";
    var rightHead = '<div class="sr-pair-h">' + esc(morLabel(amDate)) + "</div>";
    var leftBody = pm
      ? reportCell(pm, sr.photos, "pm", sr.files, "Afternoon · " + shortDate(pmDate))
      : '<div class="lbl">' + (card.noAfternoon ? "No afternoon report from the day before" : "Afternoon report not filed") + "</div>";
    if (pmG && card.pmAccept && pmG.pm && pmG.pm.status === "New") leftBody += afternoonPreview(pmG, sr);
    if (pmG && pmG.plan && pmG.plan.notOnDay.length && pmG.dmExists) leftBody += '<div class="lbl" style="margin-top:6px">Not on Daily Manpower that day (Accept skips them): ' + esc(pmG.plan.notOnDay.join(", ")) + "</div>";
    var rightBody = "";
    if (amG && amG.am) {
      rightBody = reportCell(amG.am, sr.photos, "am", sr.files, (pm ? "Morning after · " : "Morning · ") + shortDate(amG.date), { skipOt: true });
      rightBody += morningSideHtml(S, amG);
      var match = (amG.flags || []).filter(function (f) { return /^prev_|^no_prev/.test(f.k); });
      if (match.length) rightBody += '<div style="margin-top:8px">' + match.map(flagHtml).join("") + "</div>";
    } else rightBody = '<div class="lbl">Morning report not filed yet</div>';
    var flags = ((amG || pmG) && (amG || pmG).flags || []).filter(function (f) { return !/^prev_|^no_prev/.test(f.k); });
    var editG = null;
    if (sr.edit && pmG && sr.edit.key === pmG.key) editG = pmG;
    else if (sr.edit && amG && sr.edit.key === amG.key) editG = amG;
    var editing = editG ? editRows(host, S, editG, sr.edit) : null;
    var waiting = (pmG && pmG.pm && pmG.pm.status === "New" && card.pmAccept) || (amG && amG.am && amG.am.status === "New");
    var leftActs = "";
    var rightActs = "";
    if (!editing) {
      if (card.pmAccept && pmG) leftActs = sideActions(pmG, "pm");
      if (amG && (!pmG || amG.key !== pmG.key)) rightActs = sideActions(amG, "am");
    }
    var dayNote = ((pmG && !pmG.dmExists) || (amG && !amG.dmExists)) ? '<div class="lbl">day not started</div>' : "";
    var lastAccepted = pmG && (pmG.reports || []).filter(function (r) { return r.status === "Accepted" && r.applied && Array.isArray(r.applied.todo); }).pop();
    var todo = lastAccepted ? '<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:var(--bg2,#f5f6f8)"><b>Left for HR on Daily Manpower</b>' + todoHtml(lastAccepted.applied.todo, []) + "</div>" : "";
    var editingNote = editing ? '<div class="lbl" style="margin-top:10px">Editing who is here…</div>' : "";
    return '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>' + esc(card.site) + "</h3>" + '<span class="sub">' + esc(shortDate(card.date)) + "</span>"
      + '<span class="pill ' + (waiting ? "warn" : "ok") + '">' + (waiting ? "waiting" : "accepted") + "</span></div><div class=\"card-b\">"
      + '<div class="sr-aotp-mor">'
      + '<div class="sr-aotp-col" style="border:1px solid var(--line,#ddd);border-radius:8px;padding:10px">' + leftHead + sideHelp(HELP_PM) + leftActs + leftBody + "</div>"
      + '<div class="sr-aotp-col" style="border:1px solid var(--line,#ddd);border-radius:8px;padding:10px">' + rightHead + sideHelp(HELP_AM) + rightActs + rightBody + "</div></div>"
      + (flags.length ? '<div style="margin-top:8px">' + flags.map(flagHtml).join("") + "</div>" : "")
      + dayNote + todo + editingNote
      + (editing ? '<div class="tbl-wrap" style="margin-top:10px"><table class="tbl"><thead><tr><th>Name</th><th>Morning</th><th>Afternoon</th><th>Daily Manpower now</th><th>On Accept</th></tr></thead><tbody>' + editing.rows + "</tbody></table></div>" + editing.foot : "")
      + "</div></div>";
  }

  function viewHtml(host, S) {
    var sr = state(S);
    var date = sr.date || todayManila();
    var qr = host.hrQr;
    var link = reportLink(host);
    var qrBox = qr && typeof qr.svg === "function" ? qr.svg(link, { px: 132, title: "QR code: " + link }) : "";
    var want = wantOf(sr);
    var oneDay = want !== "waiting";
    var h = '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>Site Reports</h3><span class="sub">morning and afternoon, from the sites</span></div><div class="card-b">'
      /* 2026-12-14c: three steps; the rest folded away */
      + '<div class="note" style="margin-bottom:10px"><b>Nothing goes on Daily Manpower until you press Accept.</b> Each site\'s reporter files at <b>' + esc(link) + "</b>, morning and afternoon. The reports wait here for you."
      + '<ol style="margin:8px 0 4px 20px;padding:0">'
      + "<li><b>Start at the top.</b> The oldest day is first. Keep that order: a day's afternoon (its overtime plan) has to be accepted before the next morning.</li>"
      + "<li><b>Check the yellow lines.</b> The afternoon lists who is ticked present and what Accept would change. The morning lists last night's overtime. Names wrong? Press <b>Edit afternoon</b> or <b>Edit morning</b>.</li>"
      + "<li><b>Press Accept afternoon (fills Daily Manpower)</b> on the left. On the morning, press Accept beside someone who did overtime, or <b>Accept all overtime</b>. If nobody did, press <b>Mark morning done</b>.</li></ol>"
      + '<details><summary style="cursor:pointer">More: overtime, late reports, payroll</summary><div style="margin-top:6px">'
      + "The afternoon Accept marks someone not ticked Absent only when Daily Manpower is still blank or \"Has not yet arrived\". Someone already Present stays Present unless you pick the report's Absent. Someone ticked becomes Present where the day still has the default. Anything you set yourself (late, undertime, half day, leave) is kept. The morning Accept does not change Present or Absent. "
      + "<b>Overtime:</b> the afternoon report ticks who will work overtime tonight; its Accept makes the Afternoon OT Plan. The next morning lists who reported overtime. Accept on a person adds those hours (Accept all overtime does each of them), and the OT sync puts the hours on Daily Manpower. You can change a person's start or until time before Accept; a reason is required, and the hours are recalculated. Accepting a person again does not add the hours twice. "
      + "<b>Matching:</b> each morning sits beside the afternoon report it follows — the same filer's, or the only afternoon for that site when there is just one (Monday beside Saturday's). Names that differ are flagged in yellow. A morning with no afternoon report from the day before cannot be accepted until that afternoon is filed. "
      + "<b>Late:</b> a report sent for an earlier day (up to 2 days) is marked <i>filed late</i>, with the reason and who filed it. If its overtime date is already in a submitted or approved payroll, Accept will not change that payroll. "
      + "<b>Printed days:</b> on a Daily Manpower day already printed, Accept still saves, and the change is listed under Edits after the first print.</div></details></div>"
      + '<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">' + (qrBox ? '<div style="width:132px">' + qrBox + "</div>" : "")
      + '<div><button class="btn sm" data-sr-copy="' + esc(link) + '">Copy the site report link</button> <a class="btn sm" href="' + esc(link) + '" target="_blank" rel="noopener">Open it</a>'
      + '<div style="margin-top:8px"><button class="btn sm pri" data-sr-poster>Print the QR poster</button></div></div></div>'
      + '<div style="display:flex;gap:8px;align-items:center;margin-top:12px;flex-wrap:wrap">'
      + '<select data-sr-show><option value="waiting"' + (oneDay ? "" : " selected") + '>Waiting — all days</option><option value="all"' + (oneDay ? " selected" : "") + ">One day</option></select>"
      + (oneDay
        ? '<button class="btn sm" data-sr-day="-1">◀</button><input type="date" data-sr-date value="' + esc(date) + '" max="' + esc(todayManila()) + '"><button class="btn sm" data-sr-day="1"' + (date >= todayManila() ? " disabled" : "") + ">▶</button>"
          + '<button class="btn sm" data-sr-print>Print the day\'s site report</button>'
        : '<span class="hint" style="font-size:12px">To see or print one day, pick <b>One day</b>.</span>')
      + '<button class="btn sm" data-sr-refresh>Refresh</button></div></div></div>';
    if (sr.error) return h + '<div class="card"><div class="card-b" style="color:var(--err,#a33)">' + esc(sr.error) + "</div></div>";
    if (sr.loadedFor !== want) return h + '<div class="card"><div class="card-b">Loading…</div></div>';
    var groups = groupsFor(host, S, sr).filter(function (g) { return oneDay || g.status === "New"; });
    /* 09g: after Accept, what HR still does on Daily Manpower by hand */
    if (sr.summary && (!oneDay || sr.summary.date === date)) h += summaryHtml(sr.summary);
    if (!groups.length) return h + '<div class="card"><div class="card-b">' + (oneDay ? "No site reports for " + esc(longDate(date)) + "." : "Nothing waiting. Every site report so far is accepted or rejected.") + "</div></div>";
    if (!oneDay) {
      h += '<div class="lbl" style="margin:0 0 10px">' + groups.length + " site report" + (groups.length === 1 ? "" : "s") + " waiting, oldest first.</div>";
    }
    var cards = pairReports(groups);
    var day = "";
    cards.forEach(function (c) {
      if (!oneDay && c.date !== day) {
        day = c.date;
        var n = cards.filter(function (x) { return x.date === day; }).length;
        h += '<h4 style="margin:18px 0 8px">' + esc(longDate(day)) + ' <span class="lbl" style="font-weight:400">· ' + n + " site" + (n === 1 ? "" : "s") + "</span></h4>";
      }
      h += pairCard(host, S, sr, c);
    });
    return h;
  }

  /* One printed column: the people ticked present, not the absent names. */
  function printReportBit(r, label) {
    if (!r) return "<b>" + esc(label) + "</b> <i>not filed</i>";
    var names = presentOf(r);
    return "<b>" + esc(label) + "</b>"
      + " · " + esc(clockOf(r.counted_at || r.submitted_at)) + " · by " + esc(r.filer_name)
      + (filedLate(r) ? " · <i>filed late, " + esc(shortDate(madeOn(r))) + "</i>" : "")
      + (filedLate(r) && str((r.ot || {}).lateReason) ? " · " + esc(str((r.ot || {}).lateReason)) : "")
      + (Array.isArray(r.edits) && r.edits.length ? " · <i>names edited by HR</i>" : "")
      + (r.work_done ? '<div style="white-space:pre-wrap;margin-top:1mm">' + esc(r.work_done) + "</div>" : "")
      + '<div style="margin-top:1mm"><b>' + names.length + " present:</b> " + (names.length ? esc(names.map(function (p) { return p.name; }).join("; ")) : "—") + "</div>"
      + otPrint(r.ot)
      + (Array.isArray(r.files) && r.files.length ? '<div style="margin-top:1mm"><b>Files</b> (in the HR portal): ' + esc(r.files.map(function (f) { return f.name; }).join("; ")) + "</div>" : "");
  }
  function printPairBlock(site, left, right, leftReport, rightReport, photos, accepted) {
    var presentN = presentOf(leftReport).length + presentOf(rightReport).length;
    var body = '<div style="border:1px solid #000;margin:0 0 4mm;page-break-inside:avoid;break-inside:avoid">'
      + '<div style="background:#e8e8e8;padding:1.5mm 3mm;font-weight:700;font-size:11pt;border-bottom:1px solid #000">' + esc(site)
      + '<span style="float:right;font-weight:400;font-size:9pt">' + presentN + " present" + (accepted ? " · accepted by HR" : "") + "</span></div>"
      + '<table style="width:100%;border-collapse:collapse;font-size:9pt;table-layout:fixed"><tr>'
      + '<td style="vertical-align:top;padding:2mm 3mm;border-right:1px solid #000">' + left + "</td>"
      + '<td style="vertical-align:top;padding:2mm 3mm">' + right + "</td>"
      + "</tr></table>";
    var shots = [];
    [leftReport, rightReport].forEach(function (r) { ((r && r.photo_paths) || []).forEach(function (path) { if (photos[path]) shots.push(photos[path]); }); });
    if (shots.length) {
      body += '<div style="padding:1.5mm 3mm;border-top:1px solid #000;display:flex;flex-wrap:wrap;gap:1.5mm">'
        + shots.map(function (u) { return '<img src="' + esc(u) + '" alt="" style="width:43mm;height:32mm;object-fit:cover;border:1px solid #999">'; }).join("")
        + "</div>";
    }
    return body + "</div>";
  }
  /* ---- the day's site report, printed ---- */
  function printHtml(groups, photos, date, head) {
    var raw = groups || [];
    var paired = !!(raw[0] && Object.prototype.hasOwnProperty.call(raw[0], "pmAccept"));
    var list = paired ? raw.filter(function (c) {
      var pmOk = c.pmReport && c.pmReport.status !== "Rejected";
      var amOk = c.amGroup && c.amGroup.am && c.amGroup.status !== "Rejected";
      return pmOk || amOk;
    }) : raw.filter(function (g) { return g && g.status !== "Rejected"; });
    var body = (head || "")
      + '<div style="font-family:Arial,sans-serif;color:#000">'
      + '<div style="text-align:center;font-weight:800;font-size:15pt;margin:4mm 0 1mm">DAILY SITE REPORT</div>'
      + '<div style="text-align:center;font-size:10.5pt;margin-bottom:4mm">' + esc(longDate(date)) + " · " + list.length + " site" + (list.length === 1 ? "" : "s") + "</div>";
    if (!list.length) body += '<div style="text-align:center;font-size:10pt">No site reports for this day.</div>';
    list.forEach(function (g) {
      if (paired) {
        var pm = g.pmReport;
        var am = g.amGroup && g.amGroup.am;
        var pmDate = pm ? str(pm.work_date || pm.date).slice(0, 10) : "";
        var printAmDate = (g.amGroup && g.amGroup.date) || (pmDate ? addDays(pmDate, 1) : "");
        var left = pm ? printReportBit(pm, aotpLabel(pmDate) + " · Afternoon · " + shortDate(pmDate)) : "<b>" + esc(aotpLabel(pmDate)) + "</b> <i>" + (g.noAfternoon ? "No afternoon report from the day before" : "not filed") + "</i>";
        var right = am ? printReportBit(am, morLabel(g.amGroup.date) + " · " + (pm ? "Morning after · " : "Morning · ") + shortDate(g.amGroup.date)) : "<b>" + esc(morLabel(printAmDate)) + "</b> <i>not filed</i>";
        var accepted = (pm && pm.status === "Accepted") || (g.amGroup && g.amGroup.status === "Accepted");
        body += printPairBlock(g.site, left, right, pm, am, photos, accepted);
        return;
      }
      var pmR = g.pm;
      var amR = g.am;
      var leftG = printReportBit(pmR, "Afternoon · " + shortDate(g.date));
      var rightG = printReportBit(amR, "Morning · " + shortDate(g.date));
      body += printPairBlock(g.site, leftG, rightG, pmR, amR, photos, g.status === "Accepted");
    });
    body += '<table style="width:100%;margin-top:8mm;font-size:9.5pt;border-collapse:collapse"><tr>'
      + '<td style="width:50%;padding-right:10mm">Prepared by:<div style="border-bottom:1px solid #000;height:9mm"></div><div style="text-align:center">HR</div></td>'
      + '<td style="width:50%;padding-left:10mm">Noted by:<div style="border-bottom:1px solid #000;height:9mm"></div><div style="text-align:center">&nbsp;</div></td></tr></table></div>';
    return body;
  }
  function printDay(host) {
    var S = bindStore(host);
    var sr = state(S);
    var date = sr.date || todayManila();
    if (sr.show !== "all") { toast(host, "Pick One day to print a day's site report.", "err"); return Promise.resolve(false); }
    if (sr.loadedFor !== date) { toast(host, "Wait for the day to load, then print.", "err"); return Promise.resolve(false); }
    var groups = groupsFor(host, S, sr).filter(function (g) { return g.status !== "Rejected"; });
    var cards = pairReports(groups).filter(function (c) {
      var pmDate = c.pmReport ? str(c.pmReport.work_date || c.pmReport.date).slice(0, 10) : "";
      var amDate = c.amGroup ? c.amGroup.date : "";
      return pmDate === date || amDate === date;
    });
    var head = typeof host.pfHead === "function" ? host.pfHead() : "";
    var body = printHtml(cards, sr.photos, date, head);
    if (typeof host.printDoc !== "function") { toast(host, "Printing is not available on this screen.", "err"); return Promise.resolve(false); }
    /* the photos come from signed links: load them before the print dialog opens */
    var urls = [];
    body.replace(/<img src="([^"]+)"/g, function (_, u) { urls.push(u.replace(/&amp;/g, "&")); return _; });
    toast(host, "Getting " + urls.length + " photo" + (urls.length === 1 ? "" : "s") + " ready to print…", "ok");
    return Promise.all(urls.map(function (u) {
      return new Promise(function (resolve) {
        var img = new host.Image();
        var done = function () { resolve(); };
        img.onload = done;
        img.onerror = done;
        setTimeout(done, 15000);
        img.src = u;
      });
    })).then(function () { return host.printDoc("", body, "site-report"); });
  }

  /* ---- the QR poster ---- */
  function reportLink() { return LIVE_REPORT; }
  function posterHtml(link, qrSvg, head) {
    var steps = [
      ["Scan this code with your phone camera.", "I-scan kini gamit ang camera sa imong phone."],
      ["Pick your site and your name.", "Pilia ang imong site ug ang imong ngalan."],
      ["Choose Morning or Afternoon.", "Pilia ang Buntag o Hapon."],
      ["Tick who is at the site; add anyone missing.", "Tsekan kung kinsa ang naa sa site; i-add ang kulang."],
      ["Write the work done, add photos, then Send.", "Isulat ang trabaho, i-add ang mga litrato, dayon i-Send."],
    ];
    return (head || "")
      + '<div class="sr-poster" style="text-align:center;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111">'
      + '<div style="font-size:28pt;font-weight:800;letter-spacing:.02em;margin:4mm 0 0">SITE REPORT</div>'
      + '<div style="font-size:15pt;font-weight:700;margin:1mm 0 0">Morning and Afternoon</div>'
      + '<div style="font-size:13pt;font-style:italic;color:#444;margin:1mm 0 0">Report sa buntag ug hapon gikan sa site</div>'
      + '<div style="margin:4mm auto 1mm;width:72mm">' + qrSvg + "</div>"
      + '<div style="font-size:12.5pt;font-weight:600;margin:0 0 3.5mm">' + esc(link.replace(/^https?:\/\//, "")) + "</div>"
      + '<table style="margin:0 auto;border-collapse:collapse;text-align:left;font-size:12.5pt;max-width:160mm">'
      + steps.map(function (st, i) {
          return '<tr><td style="vertical-align:top;padding:1mm 4mm 1mm 0;font-weight:800;font-size:16pt">' + (i + 1) + "</td>"
            + '<td style="padding:1mm 0;line-height:1.3"><b>' + esc(st[0]) + '</b><br><i style="color:#444">' + esc(st[1]) + "</i></td></tr>";
        }).join("")
      + "</table>"
      + '<div style="font-size:9.5pt;color:#333;margin:4mm auto 0;max-width:170mm;line-height:1.4;text-align:left">'
      + '<div style="padding:2.5mm 3.5mm;border:1px solid #999;border-radius:2mm">'
      + "<b>One report from each site, every morning and every afternoon.</b> The foreman, timekeeper or engineer files it. "
      + "<b>No signal at the site?</b> Add this page to your Home Screen, then open it from the Home Screen once where there is signal. After that it opens with no signal and sends the report when the signal is back."
      + "<br><i>Usa ka report kada site, kada buntag ug kada hapon. Ang foreman, timekeeper o engineer ang mo-file. Walay signal sa site? I-add kini nga page sa imong Home Screen, dayon ablihi gikan sa Home Screen kausa kung naay signal. "
      + "Pagkahuman, maabli kini bisan walay signal ug ma-send ang report inig balik sa signal.</i></div>"
      + '<div style="margin-top:2.5mm;text-align:center">The names, photos and location are used for attendance, payroll and site records only (Data Privacy Act of 2012).'
      + "<br><i>Ang mga ngalan, litrato ug lokasyon gamiton lang para sa attendance, payroll ug rekord sa site.</i></div></div>"
      + "</div>";
  }
  function printPoster(host) {
    var qr = host.hrQr;
    if (!qr || typeof qr.svg !== "function") { toast(host, "The QR maker did not load. Reload the portal and try again.", "err"); return false; }
    var link = reportLink(host);
    var head = typeof host.pfHead === "function" ? host.pfHead() : "";
    var body = posterHtml(link, qr.svg(link, { px: 272, title: "QR code: " + link }), head); /* 72 mm */
    if (typeof host.printDoc === "function") return host.printDoc("", body, "site-report-poster");
    toast(host, "Printing is not available on this screen.", "err");
    return false;
  }

  /* ---- Accept / Reject ---- */
  function findGroup(host, key) {
    var S = bindStore(host);
    var sr = state(S);
    var hit = groupsFor(host, S, sr).filter(function (g) { return g.key === key; })[0];
    return { S: S, sr: sr, g: hit || null };
  }
  function writeDaily(host, g) {
    var ids = Object.keys(g.plan.set);
    if (!ids.length) return Promise.resolve(false);
    if (typeof host.dailySave !== "function" || typeof host.dailyGet !== "function") {
      return Promise.reject(new Error("Daily Manpower is not loaded. Reload the portal and try again."));
    }
    var base = host.dailyGet(g.date);
    if (!base) return Promise.reject(new Error("Daily Manpower for " + g.date + " is not started yet. Open that day on Daily Manpower first, then accept."));
    var rec = typeof host.clone === "function" ? host.clone(base) : JSON.parse(JSON.stringify(base));
    if (typeof host.persistRosterOnDay === "function") host.persistRosterOnDay(rec);
    var wrote = applyAcceptRows(rec, g.plan.set, (bindStore(host).employees) || {});
    if (!wrote.length) return Promise.resolve(false);
    return Promise.resolve(host.dailySave(rec, "site report — HR accepted " + g.site + " (" + wrote.length + " " + (wrote.length === 1 ? "person" : "people") + ")"))
      .then(function () { return true; });
  }
  /* Waiting reports on this card for one part. Another filer's report is a
     different card and is not included. */
  function waitingPartIds(g, part) {
    var who = g && g[part];
    return ((g && g.waiting) || []).filter(function (r) {
      return r && r.part === part && who && filerKey(r) === filerKey(who);
    }).map(function (r) { return r.id; });
  }
  function accept(host, key) {
    var f = findGroup(host, key);
    if (!f.g || f.g.status === "Rejected") return Promise.resolve(false);
    var g = f.g;
    var ids = waitingPartIds(g, "pm");
    if (!ids.length) {
      toast(host, g.site + ": " + (morningBlock(g) || "Accept the afternoon report here. The morning is accepted person by person."), "err");
      return Promise.resolve(false);
    }
    if (!g.dmExists) {
      toast(host, "Daily Manpower for " + g.date + " is not started yet. Open that day on Daily Manpower first, then accept.", "err");
      return Promise.resolve(false);
    }
    var otWork = otPlanForAccept(host, f.S, g, null, { skipMorning: true });
    if (otWork.error) { toast(host, otWork.error, "err"); return Promise.resolve(false); }
    var todo = acceptTodo(g);
    var wroteDaily = false;
    var otDone = { notes: [] };
    return writeDaily(host, g).then(function (wrote) {
      wroteDaily = wrote;
      return saveOt(host, f.S, otWork);
    }).then(function (done) {
      otDone = done;
      return api({
        action: "decide",
        ids: ids,
        status: "Accepted",
        applied: { date: g.date, site: g.site, set: g.plan.set, kept: g.plan.kept.map(function (c) { return { empId: c.empId, f: c.f, have: c.have }; }), notOnDay: g.plan.notOnDay.length, notOnDayNames: g.plan.notOnDay.slice(), todo: todo, wroteDaily: wroteDaily, ot: done.applied || null },
      });
    }).then(function (j) {
      mergeRows(f.sr, j.rows || []);
      if (f.sr.loadedFor !== "waiting") refreshCount(host);
      var n = Object.keys(g.plan.set).length;
      f.sr.summary = { site: g.site, date: g.date, items: todo, notes: otDone.notes.slice(), changes: n };
      if (f.sr.edit && f.sr.edit.key === g.key) f.sr.edit = null;
      toast(host, g.site + ": accepted — " + (n ? n + " " + (n === 1 ? "change" : "changes") + " on Daily Manpower" : "Daily Manpower already matched") + (todo.length ? ". See what to add by hand at the top." : "") + (otDone.notes.length ? ". " + otDone.notes.join(". ") : ""), "ok");
      rerender(host);
      return true;
    }).catch(function (err) {
      toast(host, err.message, "err");
      return false;
    });
  }

  /* Morning Accept: one person's overtime, or every person who reported
     overtime and is still open. Attendance is not written. A second accept
     of the same person does not add the hours again. The report is Accepted
     once every person who reported overtime has been accepted. If nobody
     did, Mark morning done closes it without writing hours. */
  function closeMorning(host, f, g, note) {
    var applied = { date: g.date, site: g.site, set: {}, handled: [], morning: true, todo: [], notOnDay: 0, notOnDayNames: [], wroteDaily: false, ot: null };
    var ids = waitingPartIds(g, "am");
    if (!ids.length) return Promise.resolve(false);
    return api({ action: "decide", ids: ids, status: "Accepted", applied: applied }).then(function (j) {
      if (j && j.rows) mergeRows(f.sr, j.rows);
      if (f.sr.loadedFor !== "waiting") refreshCount(host);
      toast(host, g.site + ": morning report accepted." + (note ? " " + note : ""), "ok");
      rerender(host);
      return true;
    }).catch(function (err) {
      toast(host, err.message, "err");
      return false;
    });
  }
  function saveOtTime(host, btn) {
    var rowEl = btn.closest && btn.closest("[data-sr-ot-row]");
    var reasonEl = rowEl && rowEl.querySelector("[data-sr-ot-reason]");
    var reason = reasonEl ? str(reasonEl.value).trim() : "";
    if (!reason) {
      toast(host, "Write a reason for the new overtime time.", "err");
      return Promise.resolve(false);
    }
    var startEl = rowEl.querySelector("[data-sr-ot-start]");
    var untilEl = rowEl.querySelector("[data-sr-ot-until]");
    return api({
      action: "edit-ot",
      id: btn.getAttribute("data-sr-ot-save"),
      empId: btn.getAttribute("data-sr-emp"),
      start: startEl ? startEl.value : "",
      until: untilEl ? untilEl.value : "",
      reason: reason,
    }).then(function (j) {
      var S = bindStore(host);
      if (j && j.row) mergeRows(state(S), [j.row]);
      toast(host, "Time saved. Accept will use these hours.", "ok");
      rerender(host);
      return true;
    }).catch(function (err) {
      toast(host, err.message, "err");
      return false;
    });
  }
  /* The shared Morning OT Report, so a second Accept merges onto the rows
     the server has now rather than a copy this screen loaded earlier. */
  function refreshMorningOt(host, S, am) {
    var id = "otr_" + (am && am.id);
    if (!am || !am.id) return Promise.resolve(null);
    var db = (S && S.db) || (host && host.db) || null;
    if (!db || typeof db.doc !== "function") return Promise.resolve(null);
    return Promise.resolve().then(function () { return db.doc("otreps/" + id).get(); }).then(function (snap) {
      if (!snap || snap.exists === false) return null;
      var data = typeof snap.data === "function" ? snap.data() : snap.data;
      if (!data || typeof data !== "object") return null;
      var doc = JSON.parse(JSON.stringify(data));
      if (!doc.id) doc.id = id;
      S.otreps = S.otreps || {};
      S.otreps[id] = doc;
      return doc;
    });
  }
  function releaseMorning(host, sr, busyId, value) {
    if (sr && sr.morningBusy) delete sr.morningBusy[busyId];
    rerender(host);
    return value;
  }
  function acceptMorning(host, key, empId) {
    var f = findGroup(host, key);
    if (!f.g || !f.g.am) return Promise.resolve(false);
    var g = f.g;
    var busyId = str(g.am.id || g.key);
    f.sr.morningBusy = f.sr.morningBusy || {};
    if (f.sr.morningBusy[busyId]) return Promise.resolve(false);
    if (g.am.status !== "New") {
      toast(host, g.site + ": this morning report is already accepted.", "ok");
      return Promise.resolve(false);
    }
    var block = morningBlock(g);
    if (block) { toast(host, g.site + ": " + block, "err"); return Promise.resolve(false); }
    var reporters = otReporters(g.am);
    f.sr.morningBusy[busyId] = true;
    rerender(host);
    var released = false;
    var finish = function (value) {
      if (released) return value;
      released = true;
      return releaseMorning(host, f.sr, busyId, value);
    };
    var fail = function (err) {
      toast(host, (err && err.message) || "The morning report did not save.", "err");
      return finish(false);
    };
    var run = (!empId && !reporters.length)
      ? closeMorning(host, f, g, "No overtime last night.")
      : refreshMorningOt(host, f.S, g.am).then(function () {
        var work = morningOtFor(host, f.S, g, empId ? [empId] : null, new Date());
        if (work.error) { toast(host, work.error, "err"); return false; }
        if (!work.addedEmpIds.length) {
          toast(host, g.site + ": already accepted.", "ok");
          return true;
        }
        var chain = work.writeDoc && work.doc
          ? saveOt(host, f.S, { plans: [], reports: [work.doc], syncDates: work.syncDates || [], notes: [] })
          : Promise.resolve({ notes: [], applied: null });
        return chain.then(function (done) {
          var handled = work.handled || [];
          g.am.applied = Object.assign({}, g.am.applied || {}, { handled: handled.slice(), set: {} });
          if (work.doc) {
            f.S.otreps = f.S.otreps || {};
            f.S.otreps[work.doc.id] = work.doc;
          }
          var doneMap = {};
          handled.forEach(function (id) { doneMap[id] = true; });
          var reportersNow = otReporters(g.am);
          var all = !reportersNow.length || reportersNow.every(function (p) { return doneMap[p.empId]; });
          var applied = { date: g.date, site: g.site, set: {}, handled: handled.slice(), morning: true, todo: [], notOnDay: 0, notOnDayNames: [], wroteDaily: false, ot: (done && done.applied) || null };
          var call = all
            ? api({ action: "decide", ids: waitingPartIds(g, "am"), status: "Accepted", applied: applied })
            : api({ action: "handled", id: g.am.id, empIds: handled });
          return call.then(function (j) {
            if (j && j.rows) mergeRows(f.sr, j.rows);
            else if (j && j.row) mergeRows(f.sr, [j.row]);
            if (f.sr.loadedFor !== "waiting") refreshCount(host);
            var who = work.addedEmpIds.length === 1 ? (morningDuty(g.am).filter(function (p) { return p.empId === work.addedEmpIds[0]; })[0] || {}).name : "";
            toast(host, g.site + ": " + (who ? who + " — overtime accepted" : "morning overtime accepted") + (all ? ". Morning report accepted." : ".") + ((done && done.notes && done.notes.length) ? " " + done.notes.join(". ") : ""), "ok");
            return true;
          });
        });
      });
    return Promise.resolve(run).then(finish, fail);
  }

  /* ---- 08p: overtime on Accept ----
     Afternoon report with OT ticked → an Afternoon OT Plan (otplans
     "otp_<report id>"). Morning report that confirms last night → a Morning OT
     Report (otreps "otr_<report id>") linked to that plan, then the OT sync
     (functions/ot-sync, the same as the nightly one) puts the hours on Daily
     Manpower. Daily Manpower's OT fields are written only by that sync: the
     portal's own save keeps them as they are (hr-ot-sync preserveDailyOt).
     The department head's tick is the person who filed from the site; HR's
     tick is the person who pressed Accept. */
  function whoIs(host) {
    try { if (typeof host.whoEdits === "function") return str(host.whoEdits()) || "HR"; } catch (e) { /* HR */ }
    return "HR";
  }
  function empNoOf(S, empId) {
    var e = (S.employees || {})[empId];
    return e ? str(e.empNo) : "";
  }
  function otDateOfSiteReport(r) {
    var ot = (r && r.ot) || {};
    if (ot.kind === "confirm") return str(ot.otDate).slice(0, 10);
    if (ot.kind === "plan") return str(r.work_date).slice(0, 10);
    return "";
  }
  /* A late report that would write overtime into a submitted or approved
     payroll is refused here, before Accept writes anything. */
  function closedLateOtError(S, r) {
    if (!r || !(filedLate(r) || (r.ot && r.ot.lateFiled))) return "";
    var date = otDateOfSiteReport(r);
    if (!date || typeof payrunBlockingLateOt !== "function") return "";
    var run = payrunBlockingLateOt(date, (S && S.payruns) || {});
    if (!run) return "";
    return typeof lateOtPayrunMessage === "function" ? lateOtPayrunMessage(date, run)
      : "This overtime date is in a payroll that is already submitted or approved. A late report can't change that payroll.";
  }
  function withLateFiling(doc, r) {
    var ot = (r && r.ot) || {};
    if (!ot.lateFiled) return doc;
    doc.lateFiled = true;
    doc.filedAt = str(ot.filedAt || r.submitted_at || r.counted_at);
    doc.filedBy = str(ot.filedBy || r.filer_name);
    doc.lateReason = str(ot.lateReason);
    return doc;
  }
  function planDoc(S, g, r, hr, nowIso) {
    var ot = r.ot || {};
    var doc = {
      id: "otp_" + r.id,
      otDate: str(r.work_date).slice(0, 10),
      site: g.site,
      department: "",
      deptHead: str(r.filer_name),
      rows: (ot.rows || []).map(function (x) {
        return { empId: x.empId, empNo: empNoOf(S, x.empId), name: str(x.name), task: str(ot.task), reason: str(ot.reason), description: "", expectedHours: Number(x.hours) || 0, timeFrom: str(x.start || ot.start), timeTo: str(x.until), noOt: false, noOtReason: "", noOtNote: "", proof: [] };
      }),
      noOt: false,
      deptSign: { signed: true, name: str(r.filer_name), at: str(r.counted_at || r.submitted_at), by: "Site report (phone)" },
      hrSign: { signed: true, name: hr, at: nowIso, by: hr },
      amendments: [],
      filedOn: str(r.work_date).slice(0, 10),
      filedBy: "Site report (phone): " + str(r.filer_name),
      source: { kind: "site-report", reportId: r.id, part: "pm" },
    };
    return withLateFiling(doc, r);
  }
  function reportDoc(S, g, r, plan, hr, nowIso) {
    var ot = r.ot || {};
    var onPlan = {};
    ((plan && plan.rows) || []).forEach(function (x) { if (x && x.empId) onPlan[x.empId] = true; });
    var others = (ot.planIds || []).filter(function (id) { return !plan || id !== plan.id; });
    var doc = {
      id: "otr_" + r.id,
      planId: plan ? plan.id : "",
      noPlan: !plan,
      otDate: str(ot.otDate).slice(0, 10),
      reportDate: str(r.work_date).slice(0, 10),
      site: (plan && plan.site) || g.site,
      deptHead: (plan && plan.deptHead) || str(r.filer_name),
      department: (plan && plan.department) || "",
      rows: (ot.rows || []).map(function (x) {
        var notIn = !plan || !onPlan[x.empId];
        var why = str(x.notInPlanReason) || (x.planned && others.length ? "On Afternoon OT Plan " + others.join(", ") : "");
        if (notIn && !why) why = "Not on an Afternoon OT Plan";
        return {
          empId: x.empId, empNo: empNoOf(S, x.empId), name: str(x.name),
          description: x.did ? str(ot.description) : "",
          hours: x.did ? Number(x.hours) || 0 : "",
          timeFrom: x.did ? str(x.start || ot.start) : "",
          timeTo: x.did ? str(x.until) : "",
          noOt: !x.did, noOtReason: x.did ? "" : str(x.noReason), noOtNote: x.did ? "" : str(x.noNote),
          notInPlan: notIn, notInPlanReason: notIn ? why : "",
          proof: [],
        };
      }),
      noOt: false,
      noOtReason: "",
      noOtNote: "",
      proofs: [],
      deptSign: { signed: true, name: str(r.filer_name), at: str(r.counted_at || r.submitted_at), by: "Site report (phone)" },
      hrSign: { signed: true, name: hr, at: nowIso, by: hr },
      amendments: [],
      filedOn: str(r.work_date).slice(0, 10),
      filedBy: "Site report (phone): " + str(r.filer_name),
      source: { kind: "site-report", reportId: r.id, part: "am" },
    };
    return withLateFiling(doc, r);
  }
  /* What Accept will save, worked out before anything is written. */
  function otPlanForAccept(host, S, g, now, opts) {
    var out = { plans: [], reports: [], syncDates: [], notes: [] };
    var hr = whoIs(host);
    var nowIso = (now || new Date()).toISOString();
    var plans = S.otplans || {};
    var reps = S.otreps || {};
    var pm = g.pm, am = g.am;
    var blocks = [];
    if (pm && pm.status === "New" && pm.ot && pm.ot.kind === "plan" && (pm.ot.rows || []).length && !plans["otp_" + pm.id]) {
      var blockPm = closedLateOtError(S, pm);
      if (blockPm) blocks.push(blockPm);
      else out.plans.push(planDoc(S, g, pm, hr, nowIso));
    }
    if (!(opts && opts.skipMorning) && am && am.status === "New" && am.ot && am.ot.kind === "confirm" && (am.ot.rows || []).length && !reps["otr_" + am.id]) {
      var ids = am.ot.planIds || [];
      /* 08q: one Morning OT Report per plan. A second one with other times
         is a second clock span to the OT sync: double pay. */
      var already = Object.keys(reps).filter(function (k) {
        var rep = reps[k];
        return k !== "otr_" + am.id && rep && rep.planId && ids.indexOf(rep.planId) >= 0;
      });
      if (already.length) {
        out.notes = ["Overtime not added: the portal already has Morning OT Report " + already.join(", ") + " for that plan. Compare it with this site report on the OT forms"];
      } else {
        var plan = null;
        for (var i = 0; i < ids.length && !plan; i++) if (plans[ids[i]]) plan = Object.assign({ id: ids[i] }, plans[ids[i]]);
        if (ids.length && !plan) {
          return { error: g.site + ": the morning report confirms the overtime plan of " + longDate(am.ot.otDate) + ", which is not in the portal yet. Accept that afternoon's site report first (Site Reports, " + am.ot.otDate + "), then accept this one." };
        }
        var blockAm = closedLateOtError(S, am);
        if (blockAm) blocks.push(blockAm);
        else {
          out.reports.push(reportDoc(S, g, am, plan, hr, nowIso));
          out.syncDates.push(str(am.ot.otDate).slice(0, 10));
        }
      }
    }
    if (blocks.length) return { error: g.site + ": " + blocks.join(" ") };
    var check = function (fnName, doc) {
      var fn = host[fnName];
      if (typeof fn !== "function") return "";
      var res = fn(doc);
      return res && res.ok === false ? (res.errors || []).join(" ") : "";
    };
    for (var a = 0; a < out.plans.length; a++) {
      var e1 = check("hrOtValidatePlan", out.plans[a]);
      if (e1) return { error: g.site + ": the Afternoon OT Plan from the site report is not complete: " + e1 };
    }
    for (var b = 0; b < out.reports.length; b++) {
      var e2 = check("hrOtValidateReport", out.reports[b]);
      if (e2) return { error: g.site + ": the Morning OT Report from the site report is not complete: " + e2 };
    }
    return out;
  }
  function postOtSync(host, body) {
    var f = host.fetch || fetch;
    return f.call(host, "/.netlify/functions/ot-sync", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) throw new Error(j.error || "The OT sync did not answer (" + res.status + ").");
        return j;
      });
    });
  }
  function saveOt(host, S, work) {
    var done = { notes: ((work && work.notes) || []).slice(), applied: null };
    if (!work || (!work.plans.length && !work.reports.length)) return Promise.resolve(done);
    if (typeof host.put !== "function") return Promise.reject(new Error("The portal's save is not loaded. Reload the portal and try again."));
    S.otplans = S.otplans || {};
    S.otreps = S.otreps || {};
    var applied = { plans: [], reports: [], sync: [] };
    var chain = Promise.resolve();
    work.plans.forEach(function (doc) {
      chain = chain.then(function () { return host.put("otplans", doc.id, doc); }).then(function (ok) {
        if (ok === false) throw new Error("The Afternoon OT Plan did not save to the shared store. The report is still waiting; press Accept again.");
        S.otplans[doc.id] = doc;
        applied.plans.push(doc.id);
        done.notes.push("Afternoon OT Plan made (" + doc.rows.length + " " + (doc.rows.length === 1 ? "person" : "people") + ")");
      });
    });
    work.reports.forEach(function (doc) {
      chain = chain.then(function () { return host.put("otreps", doc.id, doc); }).then(function (ok) {
        if (ok === false) throw new Error("The Morning OT Report did not save to the shared store. The report is still waiting; press Accept again.");
        S.otreps[doc.id] = doc;
        applied.reports.push(doc.id);
        var did = doc.rows.filter(function (x) { return !x.noOt; }).length;
        done.notes.push("Morning OT Report made (" + did + " did OT)");
      });
    });
    work.syncDates.forEach(function (date) {
      chain = chain.then(function () {
        return postOtSync(host, { op: "sync", from: date, to: date }).then(function (j) {
          var mine = {};
          work.reports.forEach(function (doc) { doc.rows.forEach(function (x) { mine[x.empId] = true; }); });
          var rec = typeof host.dailyGet === "function" ? host.dailyGet(date) : null;
          var onDay = [];
          (j.rows || []).forEach(function (row) {
            if (!mine[row.empId]) return;
            if (rec && rec.rows && rec.rows[row.empId]) {
              rec.rows[row.empId].otSynced = row.syncedHours;
              rec.rows[row.empId].ot = row.effectiveHours;
            }
            onDay.push({ empId: row.empId, hours: row.effectiveHours, overridden: !!row.overridden });
          });
          var paid = onDay.filter(function (x) { return x.hours > 0; }).length;
          applied.sync.push({ date: date, rows: onDay, missing: (j.missing || []).indexOf(date) >= 0 });
          if ((j.missing || []).indexOf(date) >= 0) done.notes.push("Daily Manpower for " + date + " is not started: the OT sync fills it once it is");
          else done.notes.push("OT hours on Daily Manpower " + date + ": " + paid + " " + (paid === 1 ? "person" : "people"));
        }, function (err) {
          /* the report is saved; the nightly sync (10 PM) will put the hours on */
          applied.sync.push({ date: date, error: err.message });
          done.notes.push("The OT sync did not run now (" + err.message + "); the 10 PM sync puts the hours on Daily Manpower");
        });
      });
    });
    return chain.then(function () { done.applied = applied; return done; });
  }
  function decideOnly(host, key, status) {
    var f = findGroup(host, key);
    if (!f.g) return Promise.resolve(false);
    var from = status === "New" ? "Rejected" : "New";
    var ids = f.g.reports.filter(function (r) { return r.status === from; }).map(function (r) { return r.id; });
    if (!ids.length) return Promise.resolve(false);
    return api({ action: "decide", ids: ids, status: status }).then(function (j) {
      mergeRows(f.sr, j.rows || []);
      if (f.sr.loadedFor !== "waiting") refreshCount(host);
      toast(host, f.g.site + ": " + (status === "Rejected" ? "rejected — nothing goes to Daily Manpower" : "back to waiting"), "ok");
      rerender(host);
      return true;
    }).catch(function (err) {
      toast(host, err.message, "err");
      return false;
    });
  }
  function mergeRows(sr, rows) {
    var by = {};
    rows.forEach(function (r) { by[r.id] = r; });
    sr.rows = sr.rows.map(function (r) { return by[r.id] ? Object.assign({}, r, by[r.id]) : r; });
  }
  function waitingCount(S) {
    var sr = S.ui && S.ui.sr;
    if (!sr) return 0;
    if (sr.loadedFor === "waiting" && sr.rows) return waitingGroups(sr.rows);
    return typeof sr.waitingTotal === "number" ? sr.waitingTotal : 0;
  }

  function ensureNav(host) {
    var doc = host.document;
    var nav = doc && doc.getElementById("nav");
    if (!nav) return;
    var S = bindStore(host);
    var btn = nav.querySelector('[data-nav="' + VIEW + '"]');
    if (!btn) {
      btn = doc.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-nav", VIEW);
      var after = nav.querySelector('[data-nav="timeclock"]') || nav.querySelector('[data-nav="daily"]');
      if (after && after.parentNode) after.parentNode.insertBefore(btn, after.nextSibling);
      else nav.appendChild(btn);
    }
    /* 14c: ask the server at most every 5 minutes while the list is not loaded */
    var sr0 = state(S);
    var origin = host.location && host.location.protocol;
    if (sr0.loadedFor !== "waiting" && /^https?:$/.test(str(origin)) && Date.now() - (sr0.countAt || 0) > 300000) refreshCount(host);
    var n = waitingCount(S);
    btn.className = "nav-i" + (S.ui && S.ui.view === VIEW ? " on" : "");
    btn.innerHTML = '<svg><use href="#i-doc"/></svg><span>Site Reports</span>' + (n ? '<span class="cnt">' + n + "</span>" : "");
  }

  /* Every Accept on this morning report, so a second click cannot start
     another save while the first one is still writing. */
  function lockMorningButtons(doc, key) {
    if (!doc || typeof doc.querySelectorAll !== "function" || !key) return;
    var mates = doc.querySelectorAll("[data-sr-ot], [data-sr-ot-all]");
    for (var i = 0; i < mates.length; i++) {
      var mate = mates[i];
      if ((mate.getAttribute("data-sr-ot") || mate.getAttribute("data-sr-ot-all")) === key) mate.disabled = true;
    }
  }
  function bindClicks(host) {
    if (host.__hrSiteReportClicks) return;
    host.__hrSiteReportClicks = true;
    var doc = host.document;
    doc.addEventListener("click", function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest("[data-sr-copy],[data-sr-poster],[data-sr-print],[data-sr-day],[data-sr-refresh],[data-sr-accept],[data-sr-ot],[data-sr-ot-all],[data-sr-ot-save],[data-sr-reject],[data-sr-reopen],[data-sr-edit],[data-sr-ed-save],[data-sr-ed-cancel],[data-sr-sum-close]") : null;
      if (!t) return;
      var S = bindStore(host);
      var sr = state(S);
      if (t.hasAttribute("data-sr-copy")) {
        var link = t.getAttribute("data-sr-copy");
        var nav = host.navigator;
        if (nav && nav.clipboard && nav.clipboard.writeText) {
          nav.clipboard.writeText(link).then(function () { toast(host, "Link copied: " + link, "ok"); }, function () { toast(host, link, "ok"); });
        } else toast(host, link, "ok");
        return;
      }
      if (t.hasAttribute("data-sr-poster")) { printPoster(host); return; }
      if (t.hasAttribute("data-sr-print")) { printDay(host); return; }
      if (t.hasAttribute("data-sr-day")) {
        var next = addDays(sr.date || todayManila(), Number(t.getAttribute("data-sr-day")) || 0);
        if (next > todayManila()) return;
        load(host, next);
        return;
      }
      if (t.hasAttribute("data-sr-refresh")) { load(host, sr.date || todayManila()); return; }
      /* 09g */
      if (t.hasAttribute("data-sr-edit")) { if (startEdit(host, t.getAttribute("data-sr-edit"))) rerender(host); return; }
      if (t.hasAttribute("data-sr-ed-cancel")) { sr.edit = null; rerender(host); return; }
      if (t.hasAttribute("data-sr-sum-close")) { sr.summary = null; rerender(host); return; }
      if (t.disabled) return;
      t.disabled = true;
      var done = function () { t.disabled = false; };
      if (t.hasAttribute("data-sr-accept")) accept(host, t.getAttribute("data-sr-accept")).then(done, done);
      else if (t.hasAttribute("data-sr-ot-save")) saveOtTime(host, t).then(done, done);
      else if (t.hasAttribute("data-sr-ot")) {
        lockMorningButtons(doc, t.getAttribute("data-sr-ot"));
        acceptMorning(host, t.getAttribute("data-sr-ot"), t.getAttribute("data-sr-emp")).then(done, done);
      } else if (t.hasAttribute("data-sr-ot-all")) {
        lockMorningButtons(doc, t.getAttribute("data-sr-ot-all"));
        acceptMorning(host, t.getAttribute("data-sr-ot-all")).then(done, done);
      }
      else if (t.hasAttribute("data-sr-reject")) decideOnly(host, t.getAttribute("data-sr-reject"), "Rejected").then(done, done);
      else if (t.hasAttribute("data-sr-reopen")) decideOnly(host, t.getAttribute("data-sr-reopen"), "New").then(done, done);
      else if (t.hasAttribute("data-sr-ed-save")) saveEdit(host).then(done, done);
    });
    doc.addEventListener("change", function (ev) {
      var t = ev.target;
      if (!t || !t.hasAttribute) return;
      var S = bindStore(host);
      var sr = state(S);
      if (t.hasAttribute("data-sr-date")) {
        var d = str(t.value).slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) load(host, d);
      } else if (t.hasAttribute("data-sr-show")) {
        sr.show = t.value === "all" ? "all" : "waiting";
        load(host, sr.date || todayManila());
      } else if (t.hasAttribute("data-sr-ot-start")) {
        var box = t.closest && t.closest("[data-sr-ot-row]");
        var until = box && box.querySelector("[data-sr-ot-until]");
        if (until) until.innerHTML = untilOptionsHtml(t.value, until.value);
      } else if (t.hasAttribute("data-sr-choice")) {
        sr.choice[t.getAttribute("data-sr-choice")] = t.value;
        rerender(host);
      } else if (t.hasAttribute("data-sr-ed-part")) {
        /* 09g: no redraw, so the next pick is one tap */
        var part = sr.edit && sr.edit.parts[t.getAttribute("data-sr-ed-part")];
        if (part) part.on[t.getAttribute("data-sr-ed-emp")] = t.value;
      } else if (t.hasAttribute("data-sr-ed-add")) {
        var id = t.value;
        var e = (S.employees || {})[id];
        if (id && e) { addToEdit(sr, id, str(e.name)); rerender(host); }
      }
    });
  }

  function attach(host) {
    host = host || (typeof window !== "undefined" ? window : null);
    if (!host || host.__hrSiteReportAttached) return apiObj;
    if (typeof host.renderNav === "function" && !host.renderNav._hrSiteReport) {
      var origNav = host.renderNav;
      host.renderNav = function () {
        var out = origNav.apply(this, arguments);
        try { ensureNav(host); } catch (e) { /* nav still drawn */ }
        return out;
      };
      host.renderNav._hrSiteReport = true;
    }
    if (typeof host.go === "function" && !host.go._hrSiteReport) {
      var origGo = host.go;
      host.go = function (view) {
        if (view === VIEW) {
          var S = bindStore(host);
          S.ui = S.ui || {};
          S.ui.view = VIEW;
          var sr = state(S);
          if (typeof host.scrollTo === "function") host.scrollTo(0, 0);
          load(host, sr.date || todayManila());
          return;
        }
        return origGo.apply(this, arguments);
      };
      host.go._hrSiteReport = true;
    }
    if (typeof host.render === "function" && !host.render._hrSiteReport) {
      var origRender = host.render;
      host.render = function () {
        var S = bindStore(host);
        if (S.ui && S.ui.view === VIEW) {
          if (typeof host.renderNav === "function") host.renderNav();
          if (typeof host.setCrumb === "function") host.setCrumb("Site Reports", "Payroll");
          var view = host.document.getElementById("view");
          if (view) {
            try { view.innerHTML = viewHtml(host, S); }
            catch (err) { view.innerHTML = '<div class="card"><div class="card-b">The site reports screen did not draw: ' + esc(err && err.message) + "</div></div>"; }
          }
          if (typeof host.wire === "function") { try { host.wire(); } catch (e) { /* this screen wires itself */ } }
          return;
        }
        return origRender.apply(this, arguments);
      };
      host.render._hrSiteReport = true;
    }
    bindClicks(host);
    try { ensureNav(host); } catch (e) { /* drawn on the next renderNav */ }
    host.__hrSiteReportAttached = true;
    apiObj.attached = true;
    return apiObj;
  }

  var apiObj = {
    attached: false,
    attach: attach,
    LIVE_REPORT: LIVE_REPORT,
    clockOf: clockOf,
    filesHtml: filesHtml,
    acceptTodo: acceptTodo,
    diffPeople: diffPeople,
    editsHtml: editsHtml,
    filedLate: filedLate,
    flagsFor: flagsFor,
    filerKey: filerKey,
    groupReports: groupReports,
    waitingPartIds: waitingPartIds,
    matchOf: matchOf,
    morningBlock: morningBlock,
    morningDuty: morningDuty,
    morningLine: morningLine,
    morningOtFor: morningOtFor,
    acceptMorning: acceptMorning,
    pairReports: pairReports,
    aotpLabel: aotpLabel,
    morLabel: morLabel,
    dotDate: dotDate,
    manpowerKey: manpowerKey,
    applyAcceptRows: applyAcceptRows,
    presentOf: presentOf,
    prevPmFor: prevPmFor,
    longDate: longDate,
    otHtml: otHtml,
    otPlanForAccept: otPlanForAccept,
    planDoc: planDoc,
    reportDoc: reportDoc,
    saveOt: saveOt,
    peopleOf: peopleOf,
    planAccept: planAccept,
    samePlace: samePlace,
    waitingCount: waitingCount,
    load: load,
    posterHtml: posterHtml,
    printHtml: printHtml,
    reportLink: reportLink,
    todayManila: todayManila,
    viewHtml: viewHtml,
  };
  return apiObj;
});
