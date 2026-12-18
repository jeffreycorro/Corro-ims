"use strict";

/**
 * Morning and afternoon site reports (build 2026-12-08l; files 2026-12-09d;
 * the date, the morning/afternoon match and HR's edits 2026-12-09g).
 *
 * A Morning or Afternoon report can be filed for today, or up to
 * LATE_OT_FILING_DAYS before today. A later day is filed late: it keeps
 * overtime (hours, task, times, who), needs a short reason, and is flagged
 * with who filed it and when. A future date is refused. If that overtime
 * date is already in a submitted or approved payroll, the late filing is
 * refused so the payroll is not changed.
 *
 * Jeffrey, 9 Dec 2026 (09g): "you cant choose a date" → today or yesterday,
 * a report for yesterday flagged as filed late; "when making morning report
 * you should match it. and note if theres no match or the person in the
 * morning report is not in the afternoon report" → the morning is matched
 * with the previous afternoon report of the site; "when someone files the
 * afternoon report, make sure that person is present in the daily manpower
 * for the day" → checked on the phone too; "let also HR edit the reports to
 * match" → who is here and the names, the phone's list kept in edits.
 *
 * Jeffrey, 8 Dec 2026: "how about filing of morning and afternoon report ...
 * QR also to make it easier for them where they can attach photos ... and hr
 * collates and makes the final reports". His choices:
 *   - each report holds the manpower list and the work done with photos;
 *   - one person files for each site (foreman, timekeeper or engineer);
 *   - the CORCONDEV Office files too (it is one more site on the list);
 *   - HR reviews, and Accept fills Daily Manpower; HR also prints a daily
 *     site report with every site's reports and photos.
 *
 * The phone page is corcondev-hr.netlify.app/report (no login, one link and
 * one QR for every site). This file is the pure part: who is on a site's
 * list, checking what the phone sent, the row, the receipt and HR's decision.
 * The time a report counts at follows the time clock's rule: a report sent
 * late from a phone with no signal counts at the time it was made
 * (lib/time-clock.js countedTime), and a phone clock that moved is flagged.
 */

const crypto = require("crypto");
const clock = require("./time-clock");

const PARTS = Object.freeze(["am", "pm"]);
const PART_LABEL = Object.freeze({ am: "Morning", pm: "Afternoon" });
const STATUSES = Object.freeze(["New", "Accepted", "Rejected"]);
const MAX_PHOTOS = 8;
/* 2026-12-09d: files beside the photos (Jeffrey, 9 Dec 2026: "can they
   attach attachments ?" → "Yes, add files"). PDF, Word, Excel, CSV or text,
   up to 3 in one report and 3 MB in all, so a report with 8 photos still
   goes in one request (Netlify takes at most 6 MB). Pictures go through the
   photo buttons, which stamp them. */
const MAX_FILES = 3;
const MAX_FILES_BYTES = 3 * 1024 * 1024;
const MIN_FILE_BYTES = 8;
const FILE_KINDS = Object.freeze({
  pdf: { type: "application/pdf", label: "PDF" },
  doc: { type: "application/msword", label: "Word" },
  docx: { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "Word" },
  xls: { type: "application/vnd.ms-excel", label: "Excel" },
  xlsx: { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", label: "Excel" },
  csv: { type: "text/csv", label: "CSV" },
  txt: { type: "text/plain", label: "text" },
});
const FILE_TYPES = Object.freeze(Object.keys(FILE_KINDS).map(function (k) { return FILE_KINDS[k].type; }).filter(function (t, i, a) { return a.indexOf(t) === i; }));
const FILE_DATA_RE = /^data:[^;,]{0,120}(?:;[^;,]{0,60})*;base64,([A-Za-z0-9+/]*={0,2})$/;
const MAX_WORK = 2000;
const MAX_PEOPLE = 400;
/* One window for a late Morning or Afternoon report. Today, or this many
   days before today. The phone page uses the same number. */
const LATE_OT_FILING_DAYS = 2;
const LATE_REASON_MIN = 3;
const CLIENT_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const OFFICE = "CORCONDEV Office";

function str(v) {
  return v == null ? "" : String(v);
}

/* Site names are compared without case or doubled spaces; the stored name is
   the project's own spelling. */
function siteKey(name) {
  return str(name).trim().replace(/\s+/g, " ").toLowerCase();
}
function digits(v) {
  return str(v).replace(/[^0-9]/g, "");
}
function normPerson(v) {
  return str(v).toLowerCase().replace(/[.,]/g, "").replace(/\s+/g, " ").trim();
}
/* A default Present shell is not a filed row. A real status, hours, reason,
   day credit or premium is. Site alone is where they stand, not attendance. */
function rowBlank(row) {
  if (!row || typeof row !== "object") return true;
  const st = str(row.s || row.status).trim();
  if (st && !/^present$/i.test(st)) return false;
  if (row.ot != null && str(row.ot).trim() !== "") return false;
  if (str(row.r || row.reason).trim()) return false;
  if (row.day != null && str(row.day).trim() !== "") return false;
  const hol = row.hol;
  if (hol != null && hol !== "" && hol !== 0 && hol !== "0" && hol !== false) return false;
  return true;
}
/* The Daily Manpower row for this person. The employee id wins when that row
   holds real attendance. Otherwise the unique employee-number key, or the
   unique exact name. Two matches are not a guess — a worker must not land
   on someone else's row. */
function manpowerKey(rows, emp, known) {
  rows = rows && typeof rows === "object" ? rows : {};
  const id = str(emp && (emp.id || emp.empId));
  const direct = id && Object.prototype.hasOwnProperty.call(rows, id) ? id : "";
  const ids = {};
  if (Array.isArray(known)) known.forEach(function (e) { if (e && e.id) ids[str(e.id)] = true; });
  else if (known && typeof known === "object") Object.keys(known).forEach(function (k) { if (known[k]) ids[str(k)] = true; });
  const no = digits(emp && emp.empNo);
  const name = normPerson(emp && emp.name);
  const hits = [];
  Object.keys(rows).forEach(function (k) {
    if (!k || k === id) return;
    if (ids[k]) return;
    const row = rows[k];
    if (!row || typeof row !== "object") return;
    const rowNo = digits(row.empNo || row.no);
    const keyNo = digits(k);
    const noHit = !!no && ((rowNo && rowNo === no) || (keyNo && keyNo === no));
    const nameHit = !!name && normPerson(row.name || row.empName) === name;
    if (noHit || nameHit) hits.push(k);
  });
  const uniq = [];
  hits.forEach(function (k) { if (uniq.indexOf(k) < 0) uniq.push(k); });
  if (direct && !rowBlank(rows[direct])) return direct;
  /* Two aliases are not a guess, even when only one of them looks "filed". */
  if (uniq.length > 1) return direct || "";
  if (uniq.length === 1) return uniq[0];
  return direct || "";
}
function isSundayIso(date) {
  const d = str(date).slice(0, 10);
  const t = Date.parse(d + "T00:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(t) && new Date(t).getUTCDay() === 0;
}
const SUNDAY_OT_MESSAGE = "Sunday 8:00 AM–5:00 PM is regular attendance (Present). File overtime only for hours after 5:00 PM.";
/* When this person is Present on a Sunday, hours inside 8:00 AM–5:00 PM are
   the regular day, not overtime. A span that is only that window is refused.
   A longer span keeps the hours outside it. Weekdays are unchanged. */
function sundayOtAdjust(date, start, until, present) {
  const s = otTime(start);
  const u = otTime(until);
  const plain = s && u ? otHours(s, u) : 0;
  if (!isSundayIso(date) || !present || !s || !u) return { start: s || str(start), until: u || str(until), hours: plain, clipped: false };
  const a0 = otMinutes(s);
  let b0 = otMinutes(u);
  if (a0 == null || b0 == null || a0 === b0) return { start: s, until: u, hours: 0, clipped: false };
  let a = a0;
  let b = b0;
  if (b < a) b += 1440;
  const from = 8 * 60;
  const to = 17 * 60;
  const overlap = function (x, y, c, d) {
    const lo = Math.max(x, c);
    const hi = Math.min(y, d);
    return hi > lo ? hi - lo : 0;
  };
  const cut = overlap(a, b, from, to) + overlap(a, b, from + 1440, to + 1440);
  const left = (b - a) - cut;
  if (left <= 0) return { error: SUNDAY_OT_MESSAGE };
  const hm = function (mins) {
    const h = Math.floor(mins / 60);
    const mi = mins % 60;
    return (h < 10 ? "0" : "") + h + ":" + (mi < 10 ? "0" : "") + mi;
  };
  const startsInside = a < to && a >= from;
  const endsAfter = b > to;
  const endsInside = b <= to && b > from;
  return {
    start: cut > 0 && endsAfter && startsInside ? hm(to) : s,
    until: cut > 0 && endsInside && a < from ? hm(from) : u,
    hours: Math.round(left / 60 * 100) / 100,
    clipped: cut > 0,
  };
}

/* The sites on the phone's list: every project not Closed, the office
   included (it is a project in Settings → Projects). */
function activeSites(projects) {
  const seen = {};
  const out = [];
  (projects || []).forEach(function (p) {
    if (!p || typeof p !== "object") return;
    if (/^closed$/i.test(str(p.status).trim())) return;
    if (p.deleted === true || p.deleted === "true") return;
    const name = str(p.name).trim().replace(/\s+/g, " ");
    if (!name || seen[siteKey(name)]) return;
    seen[siteKey(name)] = true;
    out.push(name);
  });
  if (!seen[siteKey(OFFICE)]) out.push(OFFICE);
  out.sort(function (a, b) { return a.localeCompare(b, "en", { sensitivity: "base" }); });
  return out;
}

function findSite(sites, name) {
  const k = siteKey(name);
  if (!k) return "";
  for (let i = 0; i < (sites || []).length; i++) if (siteKey(sites[i]) === k) return sites[i];
  return "";
}

/* Who the filer sees ticked for a site: the people Daily Manpower has there
   on the latest day it has (a person moved to another site stays where HR
   put them), else their 201 project; plus anyone who timed in today with the
   phone clock at that site. Only an opaque id and the name go to the phone.
   2026-12-14b: someone with no Daily Manpower site and no 201 project is on
   no site's list (the filer can still add them by name); they used to land
   on the CORCONDEV Office list, ~112 names with most unticked. */
function crewOf(o) {
  const site = siteKey(o.site);
  const dayRows = (o.day && o.day.rows) || {};
  const emps = {};
  (o.employees || []).forEach(function (e) { if (e && e.id) emps[e.id] = e; });
  const punchedIn = {};
  const punchedHere = {};
  (o.punches || []).forEach(function (p) {
    if (!p || p.kind !== "in") return;
    punchedIn[p.emp_id] = true;
    if (siteKey(p.near_site) === site) punchedHere[p.emp_id] = true;
  });
  const out = [];
  (o.list || []).forEach(function (r) {
    const e = emps[r.empId] || {};
    /* The day's site may be stored under the employee number or the printed
       name. Using only the id used to put them on their 201 project instead. */
    const key = manpowerKey(dayRows, { id: r.empId, empNo: e.empNo, name: e.name || r.name }, o.employees);
    const row = key ? dayRows[key] : null;
    const where = (row && row.site) || e.project || "";
    /* 08o: "ADMINS" is CORCONDEV Office, "Tawason" is Tawason Yard 2 (the alias list) */
    const here = !!where && siteKey(clock.sitePin(where)) === siteKey(clock.sitePin(o.site));
    if (!here && !punchedHere[r.empId]) return;
    out.push({ id: r.id, name: r.name, timedIn: !!punchedIn[r.empId], fromElsewhere: !here });
  });
  out.sort(function (a, b) { return a.name.localeCompare(b.name, "en", { sensitivity: "base" }); });
  return out;
}

function reportId(clientId) {
  const c = str(clientId).trim();
  if (!CLIENT_ID_RE.test(c)) return "";
  return "sr_" + crypto.createHash("sha256").update("hr-site-report:" + c, "utf8").digest("hex").slice(0, 32);
}

function fail(code, error) {
  return { status: 400, error: { code: code, error: error } };
}

/* ---- 2026-12-09g: the date, the match and HR's edits ---- */

/* asked = the date the phone picked ("" = today); made = the Manila date the
   report was made (lib/time-clock countedTime). Today, or up to
   LATE_OT_FILING_DAYS before that. A future date is refused. */
function workDateOf(asked, made) {
  const m = str(made).trim().slice(0, 10);
  const a = str(asked).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(m)) return fail("bad_date", "Pick a report date.");
  if (!a || a === m) return { date: m, late: false };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a)) return fail("bad_date", "Pick a report date.");
  if (a > m) return fail("bad_date", "A report can't be for a future date.");
  const oldest = addDays(m, -LATE_OT_FILING_DAYS);
  if (a < oldest) return fail("bad_date", "Pick a date from today back " + LATE_OT_FILING_DAYS + " days.");
  return { date: a, late: true };
}

/* A late filing needs a short reason. On time, no reason. */
function lateReasonOf(raw, late) {
  if (!late) return { reason: "" };
  const reason = otText(raw);
  if (reason.length < LATE_REASON_MIN) return fail("late_reason", "A late report needs a short reason.");
  return { reason: reason };
}

/* submitted or approved (including the older finalized wording). A draft,
   a returned run, and a run with no status are not closed. */
function payRunClosedStatus(run) {
  const s = str(run && run.status).trim().toLowerCase();
  if (s === "submitted" || s === "submitted for approval") return "submitted";
  if (s === "approved" || s === "finalized" || s === "approved/finalized") return "approved";
  return "";
}

/* The overtime date a late report would write. Afternoon: the report's day
   (overtime that night). Morning: the night the report confirms. No overtime
   on the report means nothing to block. */
function otDatesToGuard(part, workDate, ot) {
  const o = ot || {};
  const dates = [];
  if (part === "pm" && o.kind === "plan" && Array.isArray(o.rows) && o.rows.length) dates.push(str(workDate).slice(0, 10));
  if (part === "am" && o.kind === "confirm") {
    const d = str(o.otDate).slice(0, 10);
    const has = (Array.isArray(o.rows) && o.rows.length) || (Array.isArray(o.unanswered) && o.unanswered.length);
    if (d && has) dates.push(d);
  }
  return dates;
}

/* runs is an array of payrun documents, or the portal's {id: run} map.
   null when the date is not inside a submitted or approved run. */
function lateOtPayrunBlock(date, runs) {
  const day = str(date).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const list = Array.isArray(runs) ? runs : Object.keys(runs || {}).map(function (k) {
    const run = runs[k];
    return run && typeof run === "object" ? Object.assign({ id: run.id || k }, run) : null;
  });
  for (let i = 0; i < list.length; i++) {
    const run = list[i];
    const closed = payRunClosedStatus(run);
    if (!closed) continue;
    const from = str(run.from).slice(0, 10);
    const to = str(run.to).slice(0, 10);
    if (from && to && day >= from && day <= to) {
      return fail("payrun_closed", "This overtime date (" + day + ") is in a payroll that is already " + closed
        + " (" + from + " to " + to + "). A late report can't change that payroll.");
    }
  }
  return null;
}

/* Afternoon reports a morning can be matched with: the site's non-rejected
   afternoon reports in the 3 days before `date` (Monday → Saturday's when
   Sunday has none). */
function prevPmCands(o) {
  const from = addDays(o.date, -OT_LOOKBACK_DAYS);
  const to = addDays(o.date, -1);
  const out = [];
  (o.reports || []).forEach(function (r) {
    if (!r || r.part !== "pm" || r.status === "Rejected" || !sameSite(r.site, o.site)) return;
    const d = str(r.work_date).slice(0, 10);
    if (d < from || d > to) return;
    out.push({
      id: str(r.id),
      date: d,
      at: str(r.counted_at || r.submitted_at),
      filer: str(r.filer_name),
      filerEmpId: str(r.filer_emp_id),
      filerKey: filerKey(r),
      people: Array.isArray(r.people) ? r.people : [],
    });
  });
  return out;
}
function latestPm(list) {
  let best = null;
  (list || []).forEach(function (r) {
    if (best && (r.date < best.date || (r.date === best.date && r.at <= best.at))) return;
    best = r;
  });
  return best;
}
/* The afternoon this morning is matched with. The filer's own report first
   (o.filerEmpId / o.filerName), or the report they picked (o.reportId).
   With no filer, the site's latest, as before. When the filer has none and
   more than one other filer filed, null — the phone lists those to pick. */
function prevPmOf(o) {
  const cands = prevPmCands(o);
  if (!cands.length) return null;
  const want = str(o && o.reportId);
  if (want) {
    const hit = cands.filter(function (r) { return r.id === want; })[0];
    if (hit) return hit;
  }
  const fk = askedFilerKey(o);
  if (fk) {
    const mine = cands.filter(function (r) { return r.filerKey === fk; });
    if (mine.length) return latestPm(mine);
    const filers = {};
    cands.forEach(function (r) { filers[r.filerKey || r.id] = true; });
    if (Object.keys(filers).length === 1) return latestPm(cands);
    return null;
  }
  return latestPm(cands);
}
/* One open afternoon per filer (that filer's latest), so the phone can
   confirm someone else's plan. */
function prevPmChoices(o) {
  const by = {};
  prevPmCands(o).forEach(function (r) {
    const k = r.filerKey || r.id;
    const prev = by[k];
    if (!prev || r.date > prev.date || (r.date === prev.date && r.at >= prev.at)) by[k] = r;
  });
  return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) {
    return a.at.localeCompare(b.at) || a.id.localeCompare(b.id);
  });
}

/* For the phone: opaque ids only. A person no longer on the list keeps the
   name with no id. */
function prevPmForPhone(prev, list) {
  if (!prev) return null;
  const byEmp = {};
  (list || []).forEach(function (p) { byEmp[p.empId] = p; });
  return {
    date: prev.date,
    filer: prev.filer,
    people: prev.people.filter(function (x) { return x && x.empId; }).map(function (x) {
      const hit = byEmp[x.empId];
      return { id: hit ? hit.id : "", name: hit ? hit.name : str(x.name), present: x.present === true };
    }),
  };
}

/* Daily Manpower words: what counts as marked present for the phone's check
   (the same as HR's Accept: public/hr-sitereport.js PRESENT_OK, PENDING). */
const DM_PRESENT_RE = /^(|present|present\/late|undertime|half day|has not yet arrived)$/i;

/* Each crew person on that day's Daily Manpower: "ok" (marked present, or
   the day's default), "not" (marked otherwise: absent, leave, holiday; the
   phone is not told which), "missing" (not on the day). started = HR has
   opened that day. day = store.latestDay(date) */
function dmCheckOf(day, date) {
  const started = !!(day && day.id === "d" + str(date).replace(/-/g, ""));
  const rows = (started && day.rows) || {};
  return {
    started: started,
    of: function (empId) {
      if (!started) return "";
      const row = rows[empId];
      if (!row) return "missing";
      const st = str(row.s).trim();
      /* A blank Sunday is off. It is not the weekday "not yet marked, still here". */
      if (isSundayIso(date) && !st) return "off";
      return DM_PRESENT_RE.test(st) ? "ok" : "not";
    },
  };
}

const MAX_EDITS_KEPT = 10;

/* Keep the phone's people list (the first edit whose before is an array) and
   the latest entries. OT-time edits share this log. */
function keepEdits(edits) {
  if (!edits || edits.length <= MAX_EDITS_KEPT) return edits || [];
  let head = 0;
  for (let i = 0; i < edits.length; i++) {
    if (Array.isArray(edits[i] && edits[i].before)) { head = i; break; }
  }
  const first = edits[head];
  const rest = edits.filter(function (_, i) { return i !== head; });
  return [first].concat(rest.slice(Math.max(0, rest.length - (MAX_EDITS_KEPT - 1))));
}

/* HR changes who is on a report and who is here, before Accept. body =
   {people: [{empId, present}]}; ctx.employees = {empId: {name, deleted}}.
   The phone's list stays in edits[0].before. */
function editPeople(row, body, ctx, who, now) {
  if (!row) return { status: 404, error: { code: "not_found", error: "That report is not there any more. Refresh." } };
  if (row.status !== "New") return fail("not_waiting", "Only a waiting report can be edited. Reopen it first.");
  const emps = (ctx && ctx.employees) || {};
  const sent = Array.isArray(body && body.people) ? body.people.slice(0, MAX_PEOPLE) : [];
  /* a name already on the report stays even if it has left the 201 since;
     a name HR adds must be in the 201 */
  const had = {};
  (Array.isArray(row.people) ? row.people : []).forEach(function (p) { if (p && p.empId) had[p.empId] = str(p.name); });
  const seen = {};
  const people = [];
  for (let i = 0; i < sent.length; i++) {
    const empId = str(sent[i] && sent[i].empId).slice(0, 40);
    if (!empId || seen[empId]) continue;
    const e = emps[empId];
    const name = e && !e.deleted ? str(e.name) : had[empId];
    if (name == null) return fail("bad_person", "Someone added is not in the 201. Refresh and try again.");
    seen[empId] = true;
    people.push({ empId: empId, name: name, present: sent[i].present === true });
  }
  if (!people.length) return fail("no_people", "Keep at least one name on the report.");
  const ot = row.ot || {};
  if (ot.kind === "plan") {
    const here = {};
    people.forEach(function (p) { if (p.present) here[p.empId] = true; });
    const off = (ot.rows || []).filter(function (x) { return x && x.empId && !here[x.empId]; });
    if (off.length) return fail("bad_ot", off.map(function (x) { return x.name; }).join(", ") + (off.length === 1 ? " is" : " are") + " on tonight's overtime on this report. Keep them ticked here, or reject the report.");
  }
  const before = Array.isArray(row.people) ? row.people : [];
  const key = function (list) { return list.map(function (p) { return p.empId + ":" + (p.present === true); }).sort().join("|"); };
  if (key(before) === key(people)) return fail("no_change", "Nothing changed.");
  const edits = keepEdits((Array.isArray(row.edits) ? row.edits : []).concat([Object.assign({
    at: (now || new Date()).toISOString(),
    before: before,
    after: people,
  }, whoStamp(who))]));
  const present = people.filter(function (p) { return p.present; }).length;
  return { status: 200, patch: { people: people, present_count: present, absent_count: people.length - present, edits: edits } };
}

/* HR changes one person's overtime start or until on a waiting morning
   report, before that person is accepted. A reason is required. Hours are
   recalculated. The phone's times stay on the row (reported*) and in edits. */
function editOtTime(row, body, who, now) {
  if (!row) return { status: 404, error: { code: "not_found", error: "That report is not there any more. Refresh." } };
  if (row.status !== "New") return fail("not_waiting", "Only a waiting report can be edited. Reopen it first.");
  if (row.part !== "am") return fail("bad_ot", "Only a morning report's overtime time can be edited.");
  const ot = row.ot && typeof row.ot === "object" ? row.ot : null;
  if (!ot || ot.kind !== "confirm" || !Array.isArray(ot.rows)) return fail("bad_ot", "This morning report has no overtime to edit.");
  const empId = str(body && body.empId).slice(0, 40);
  const idx = ot.rows.findIndex(function (r) { return r && r.empId === empId && r.did === true; });
  if (idx < 0) return fail("bad_ot", "That person did not report overtime on this morning report.");
  const handled = row.applied && Array.isArray(row.applied.handled) ? row.applied.handled : [];
  if (handled.indexOf(empId) >= 0) return fail("ot_locked", "That overtime is already accepted and cannot be changed.");
  const reason = otText(body && body.reason);
  if (!reason) return fail("ot_reason", "Write a reason for the new overtime time.");
  const cur = ot.rows[idx];
  const prevStart = otTime(cur.start) || otTime(ot.start) || OT_START;
  const sentStart = body && body.start != null && str(body.start).trim();
  const start = sentStart ? halfHour(body.start) : prevStart;
  if (sentStart && !start) return fail("bad_ot", "Pick the start time from the half-hour list.");
  const until = halfHour(body && body.until);
  if (!until) return fail("bad_ot", "Pick the until time from the half-hour list.");
  const hours = otHours(start, until);
  const name = str(cur.name) || "This person";
  if (!(hours > 0)) return fail("bad_ot", name + " until " + until + " is the start time. Pick a later time.");
  if (hours > OT_DONE_MAX_HOURS) return fail("bad_ot", name + " until " + until + " is more than " + OT_DONE_MAX_HOURS + " hours.");
  const prevUntil = otTime(cur.until);
  const prevHours = Math.round((Number(cur.hours) || 0) * 100) / 100;
  if (start === prevStart && until === prevUntil && hours === prevHours) return fail("no_change", "Nothing changed.");
  const at = (now || new Date()).toISOString();
  const stamp = whoStamp(who);
  const by = stamp.by;
  const nextRow = Object.assign({}, cur, {
    start: start,
    until: until,
    hours: hours,
    reportedUntil: cur.reportedUntil || cur.until,
    reportedStart: cur.reportedStart || prevStart,
    reportedHours: cur.reportedHours != null && cur.reportedHours !== "" ? cur.reportedHours : cur.hours,
    timeEdit: { reason: reason, by: by, at: at },
  });
  const rows = ot.rows.slice();
  rows[idx] = nextRow;
  const entry = Object.assign({
    at: at,
    kind: "ot-time",
    empId: empId,
    name: str(cur.name),
    reason: reason,
    before: { start: prevStart, until: str(cur.until), hours: Number(cur.hours) || 0 },
    after: { start: start, until: until, hours: hours },
  }, stamp);
  return {
    status: 200,
    patch: {
      ot: Object.assign({}, ot, { rows: rows }),
      edits: keepEdits((Array.isArray(row.edits) ? row.edits : []).concat([entry])),
    },
  };
}

/* ---- files (2026-12-09d) ---- */

/* "Delivery receipt (DR 0412).pdf": the name HR sees and downloads, with no
   folder, control or odd characters; the extension says the kind. */
function fileName(raw) {
  let n = str(raw).split(/[\\/]/).pop().normalize("NFC");
  n = n.replace(/[\u0000-\u001f\u007f<>:"|?*;]+/g, " ").replace(/\s+/g, " ").trim();
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(n);
  const ext = m ? m[1].toLowerCase() : "";
  let stem = m ? n.slice(0, -m[0].length).trim() : n;
  if (stem.length > 90) stem = stem.slice(0, 90).trim();
  if (!stem) stem = "file";
  return { name: ext ? stem + "." + ext : stem, ext: ext };
}

function hasBytes(buf, text, limit) {
  return buf.subarray(0, limit || buf.length).indexOf(Buffer.from(text, "latin1")) >= 0;
}

/* The kind comes from the extension, and the first bytes have to agree: a
   renamed picture or program is refused, whatever the phone called it. */
function fileKindOf(ext, buf) {
  const kind = FILE_KINDS[ext];
  if (!kind) return null;
  const head = buf.subarray(0, 8);
  const ole = head.length >= 8 && head.equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  const zip = buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
  if (ext === "pdf") return hasBytes(buf, "%PDF-", 1024) ? kind : null;
  if (ext === "doc" || ext === "xls") return ole ? kind : null;
  if (ext === "docx") return zip && hasBytes(buf, "word/") ? kind : null;
  if (ext === "xlsx") return zip && hasBytes(buf, "xl/") ? kind : null;
  /* csv and txt: plain text, no zero bytes */
  return buf.indexOf(0) < 0 ? kind : null;
}

/* raw = [{name, data: data URL}] from the phone →
   {files: [{name, ext, type, bytes}]} or a 400 */
function filesOf(raw) {
  if (raw == null) return { files: [] };
  if (!Array.isArray(raw)) return fail("bad_file", "The files did not come through. Add them again.");
  if (raw.length > MAX_FILES) return fail("too_many_files", "At most " + MAX_FILES + " files in one report.");
  const out = [];
  let total = 0;
  for (let i = 0; i < raw.length; i++) {
    const f = raw[i] || {};
    const label = "File " + (i + 1) + ": ";
    const nm = fileName(f.name);
    if (!FILE_KINDS[nm.ext]) {
      return fail("bad_file", label + "only PDF, Word, Excel, CSV or text files. Add pictures with Take photo or From gallery.");
    }
    const m = FILE_DATA_RE.exec(str(f.data));
    if (!m) return fail("bad_file", label + "it did not come through. Add it again.");
    const bytes = Buffer.from(m[1], "base64");
    if (bytes.length < MIN_FILE_BYTES) return fail("bad_file", label + "it is empty. Add it again.");
    total += bytes.length;
    if (total > MAX_FILES_BYTES) return fail("files_too_large", "The files are more than 3 MB in all. Send a smaller file, or take photos of the pages instead.");
    const kind = fileKindOf(nm.ext, bytes);
    if (!kind) return fail("bad_file", label + nm.name + " is not a real " + FILE_KINDS[nm.ext].label + " file. Save it again and add it, or take a photo of it.");
    out.push({ name: nm.name, ext: nm.ext, type: kind.type, bytes: bytes });
  }
  return { files: out };
}

/* Check what the phone sent and build the row. ctx:
     filer   the roster entry of the person filing ({id, empId, name}) or null
     byPid   opaque id → roster entry, for the people ticked
     sites   the active site names
     pins    pinnedSites(projects)
     meta    {ip, userAgent}
   The photos are uploaded by the caller to photo_paths and the files
   (2026-12-09d) to files[].path, then the row is written. */
function reportRow(body, ctx, now) {
  const b = body || {};
  const c = ctx || {};
  const id = reportId(b.clientId);
  if (!id) return fail("bad_request", "Reload the page and try again.");
  const part = str(b.part);
  if (PARTS.indexOf(part) < 0) return fail("bad_part", "Pick Morning or Afternoon.");
  const site = findSite(c.sites, b.site);
  if (!site) return fail("bad_site", "Pick your site from the list. If it is not there, ask HR.");
  if (!c.filer) return { status: 404, error: { code: "not_found", error: "Your name is not on the list. Ask HR." } };

  const seen = {};
  const people = [];
  (Array.isArray(b.people) ? b.people : []).slice(0, MAX_PEOPLE).forEach(function (p) {
    const pid = str(p && p.id).slice(0, 40);
    const hit = (c.byPid || {})[pid];
    if (!hit || seen[hit.empId]) return;
    seen[hit.empId] = true;
    people.push({ empId: hit.empId, name: hit.name, present: p.present === true });
  });
  if (!people.length) return fail("no_people", "Tick who is at the site. Add the names that are missing.");

  const work = str(b.work).trim().slice(0, MAX_WORK);
  const shots = Array.isArray(b.photos) ? b.photos : [];
  if (!shots.length) return fail("no_photo", "Add at least one photo of the site or the crew.");
  if (shots.length > MAX_PHOTOS) return fail("too_many_photos", "At most " + MAX_PHOTOS + " photos in one report.");
  const photos = [];
  for (let i = 0; i < shots.length; i++) {
    const d = clock.decodePhoto(shots[i]);
    if (d.error) return fail(d.error.code, "Photo " + (i + 1) + ": " + d.error.error.replace("Take your picture first.", "it did not come through.").replace(/Take it again\.$/, "Add it again."));
    photos.push(d.bytes);
  }
  const attached = filesOf(b.files);
  if (attached.status) return attached;

  const at = now || new Date();
  const counted = clock.countedTime(at, b);
  /* The report is for the day it is made, or up to LATE_OT_FILING_DAYS before. */
  const when = workDateOf(b.forDate, clock.manilaDate(counted.at));
  if (when.status) return when;
  const day = when.date;
  const why = lateReasonOf(b.lateReason, when.late);
  if (why.status) return why;
  /* 08p: overtime tonight (afternoon) or last night (morning). A late report
     keeps the same hours, task, times and names as one filed on the day. */
  const otMade = part === "pm" ? otPlanOf(b.ot, c, people, day) : otConfirmOf(b.ot, c, day, c.lastNight);
  if (otMade.status) return otMade;
  if (when.late) {
    const dates = otDatesToGuard(part, day, otMade.ot);
    for (let i = 0; i < dates.length; i++) {
      const blocked = lateOtPayrunBlock(dates[i], c.payruns);
      if (blocked) return blocked;
    }
  }
  const ot = {
    ot: when.late ? Object.assign({}, otMade.ot, {
      lateFiled: true,
      filedAt: at.toISOString(),
      filedBy: str(c.filer && c.filer.name),
      lateReason: why.reason,
    }) : otMade.ot,
  };
  const lat = clock.num(b.lat);
  const lng = clock.num(b.lng);
  const hasFix = clock.validLatLng(lat, lng);
  const pin = (c.pins || []).filter(function (p) { return siteKey(p.name) === siteKey(site); })[0] || null;
  const present = people.filter(function (p) { return p.present; }).length;
  const meta = c.meta || {};
  const row = {
    id: id,
    work_date: day,
    part: part,
    site: site,
    filer_emp_id: c.filer.empId,
    filer_name: c.filer.name,
    people: people,
    present_count: present,
    absent_count: people.length - present,
    work_done: work,
    photo_paths: photos.map(function (_, i) { return day + "/" + id + "-" + (i + 1) + ".jpg"; }),
    files: attached.files.map(function (f, i) {
      return { path: day + "/" + id + "-f" + (i + 1) + "." + f.ext, name: f.name, type: f.type, bytes: f.bytes.length };
    }),
    lat: hasFix ? lat : null,
    lng: hasFix ? lng : null,
    accuracy_m: hasFix ? clock.num(b.accuracy) : null,
    site_m: hasFix && pin ? clock.metersBetween({ lat: lat, lng: lng }, pin) : null,
    site_radius_m: pin ? pin.radius : null,
    submitted_at: at.toISOString(),
    counted_at: counted.at.toISOString(),
    offline: counted.offline,
    clock_check: counted.check,
    sent_phone_time: clock.isoOrEmpty(b.sentAt) || null,
    status: "New",
    decided_at: null,
    decided_by: "",
    decision_note: "",
    applied: {},
    ot: ot.ot,
    ip: str(meta.ip).slice(0, 64),
    user_agent: str(meta.userAgent).slice(0, 300),
  };
  return { status: 200, row: row, photos: photos, files: attached.files };
}

/* ---- overtime (build 2026-12-08p) ----
   Jeffrey, 8 Dec 2026: "just let them choose person who will OT ?", then his
   pick "Pick tonight, confirm AM": the afternoon report ticks who will do OT
   tonight (until what time, the task, the reason) and HR's Accept makes the
   Afternoon OT Plan; the next morning's report says who really did OT and
   until when (filled in from the plan) and HR's Accept makes the Morning OT
   Report, whose hours reach Daily Manpower through the OT sync. */
const OT_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const OT_REASONS = Object.freeze(["Weather", "Materials/Equipment", "Other"]);
/* 09g: "most of the time 5-6 is break" — 6 PM when the phone sends no start.
   2026-12-14b: a start may be any time of day. An until earlier than the
   start is after midnight. The 12 h plan cap and the 14 h done cap stay. */
const OT_START = "18:00";
const OT_PLAN_MAX_HOURS = 12;
const OT_DONE_MAX_HOURS = 14;
const OT_LOOKBACK_DAYS = 3;
const OT_TEXT = 300;

function otTime(v) {
  const s = str(v).trim();
  return OT_TIME_RE.test(s) ? s : "";
}
/* The phone's start and until lists are half hours only (12:00 AM–11:30 PM). */
function halfHour(v) {
  const t = otTime(v);
  if (!t) return "";
  const min = Number(t.slice(3, 5));
  return min === 0 || min === 30 ? t : "";
}
function otMinutes(t) {
  const m = OT_TIME_RE.exec(str(t));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
/* From start to until; an until before the start is after midnight. */
function otHours(start, until) {
  const a = otMinutes(start), b = otMinutes(until);
  if (a == null || b == null || a === b) return 0;
  let mins = b - a;
  if (mins < 0) mins += 1440;
  return Math.round(mins / 60 * 100) / 100;
}
function otText(v) {
  return str(v).trim().replace(/\s+/g, " ").slice(0, OT_TEXT);
}
function addDays(date, n) {
  return new Date(Date.parse(date + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
}
function sameSite(a, b) {
  return !!siteKey(a) && siteKey(clock.sitePin(a)) === siteKey(clock.sitePin(b));
}

/* Who filed a report. An employee id wins; otherwise the name. Empty when
   the row has neither, so two unnamed rows are not treated as one person. */
function filerKey(r) {
  const id = str(r && r.filer_emp_id).trim().toLowerCase();
  if (id) return "id:" + id;
  const name = str(r && r.filer_name).trim().replace(/\s+/g, " ").toLowerCase();
  return name ? "name:" + name : "";
}
function askedFilerKey(o) {
  const id = str(o && o.filerEmpId).trim().toLowerCase();
  if (id) return "id:" + id;
  const name = str(o && o.filerName).trim().replace(/\s+/g, " ").toLowerCase();
  return name ? "name:" + name : "";
}
function nameOf(c, empId) {
  const hit = ((c && c.list) || []).filter(function (p) { return p.empId === empId; })[0];
  return hit ? hit.name : "";
}

/* Afternoon: who will do OT tonight. Only people ticked as here can be on it.
   raw = {start, task, reason, people:[{id, until}]} */
function otPlanOf(raw, ctx, people, workDate) {
  const r = raw && typeof raw === "object" ? raw : {};
  const picked = Array.isArray(r.people) ? r.people.slice(0, MAX_PEOPLE) : [];
  if (!picked.length) return { ot: {} };
  const start = otTime(r.start) || OT_START;
  if (r.start != null && str(r.start).trim() && !otTime(r.start)) return fail("bad_ot", "Overtime: pick the start time from the list.");
  const task = otText(r.task);
  const reason = otText(r.reason);
  if (!task) return fail("bad_ot", "Overtime: write the task for tonight.");
  if (!reason) return fail("bad_ot", "Overtime: write why overtime is needed.");
  const here = {};
  (people || []).forEach(function (p) { if (p.present) here[p.empId] = p; });
  const seen = {};
  const rows = [];
  for (let i = 0; i < picked.length; i++) {
    const hit = ((ctx && ctx.byPid) || {})[str(picked[i] && picked[i].id).slice(0, 40)];
    if (!hit || seen[hit.empId]) continue;
    seen[hit.empId] = true;
    if (!here[hit.empId]) return fail("bad_ot", "Overtime: " + hit.name + " is not ticked as here.");
    const until = otTime(picked[i].until);
    if (!until) return fail("bad_ot", "Overtime: pick until what time for " + hit.name + ".");
    const rawHours = otHours(start, until);
    if (!(rawHours > 0)) return fail("bad_ot", "Overtime: " + hit.name + " until " + until + " is the start time. Pick a later time.");
    /* Ticked on this report means they will be Present. On a Sunday that
       makes 8:00 AM–5:00 PM the regular day, so those hours are not OT. */
    const adj = sundayOtAdjust(workDate, start, until, true);
    if (adj.error) return fail("bad_ot", "Overtime: " + hit.name + " — " + adj.error);
    if (!(adj.hours > 0)) return fail("bad_ot", "Overtime: " + hit.name + " until " + until + " is the start time. Pick a later time.");
    if (adj.hours > OT_PLAN_MAX_HOURS) return fail("bad_ot", "Overtime: " + hit.name + " until " + until + " is more than " + OT_PLAN_MAX_HOURS + " hours.");
    const line = { empId: hit.empId, name: hit.name, until: adj.until || until, hours: adj.hours };
    if (adj.start && adj.start !== start) line.start = adj.start;
    rows.push(line);
  }
  if (!rows.length) return { ot: {} };
  return { ot: { kind: "plan", start: start, task: task, reason: reason, rows: rows } };
}

/* Last night's plan for a site, for the morning report: an afternoon report
   that planned OT in the 3 days before `date`, or an Afternoon OT Plan HR
   made in the portal. o = {reports, plans, confirmed, site, date, filerEmpId,
   filerName, planId}: reports = site reports of those days (afternoon plans
   and morning confirmations); plans = otplans documents; confirmed = the
   planIds of Morning OT Reports already in the portal.
   08q: a plan is skipped once it is answered — a Morning OT Report has it,
   or a morning site report after it has passed (that morning was the one to
   confirm it). Asking again would make a second Morning OT Report, and the
   OT sync adds a second clock span: double pay.
   When several filers each filed an afternoon plan, the filer's own plan is
   the one confirmed. o.planId picks another filer's still-open plan. With
   no filer and no pick, the latest afternoon on the latest day is used, and
   HR's own plans on that day are added, as before. */
function openNightCands(o) {
  const from = addDays(o.date, -OT_LOOKBACK_DAYS);
  const to = addDays(o.date, -1);
  const done = {};
  (o.confirmed || []).forEach(function (id) { if (id) done[str(id)] = true; });
  let lastMorning = "";
  (o.reports || []).forEach(function (r) {
    if (!r || r.part !== "am" || r.status === "Rejected" || !sameSite(r.site, o.site)) return;
    const d = str(r.work_date).slice(0, 10);
    if (d < from || d > to) return;
    if (d > lastMorning) lastMorning = d;
    ((r.ot && r.ot.planIds) || []).forEach(function (id) { done[str(id)] = true; });
  });
  const cands = [];
  (o.reports || []).forEach(function (r) {
    if (!r || r.part !== "pm" || r.status === "Rejected") return;
    const d = str(r.work_date).slice(0, 10);
    if (d < from || d > to || !sameSite(r.site, o.site)) return;
    const ot = r.ot || {};
    if (ot.kind !== "plan" || !Array.isArray(ot.rows) || !ot.rows.length) return;
    cands.push({
      date: d, at: str(r.counted_at || r.submitted_at), id: "otp_" + r.id, start: ot.start || OT_START,
      task: ot.task || "", rows: ot.rows, phone: true, reportId: str(r.id),
      filer: str(r.filer_name), filerEmpId: str(r.filer_emp_id), filerKey: filerKey(r),
    });
  });
  (o.plans || []).forEach(function (p) {
    if (!p || typeof p !== "object") return;
    if (p.source && p.source.kind === "site-report") return; /* the afternoon report above */
    const d = str(p.otDate).slice(0, 10);
    if (d < from || d > to || !sameSite(p.site, o.site)) return;
    const rows = (Array.isArray(p.rows) ? p.rows : []).filter(function (x) { return x && x.empId && !x.noOt; }).map(function (x) {
      return { empId: str(x.empId), name: str(x.name), until: otTime(x.timeTo), hours: Number(x.expectedHours) || otHours(otTime(x.timeFrom) || OT_START, otTime(x.timeTo)) || 0, start: otTime(x.timeFrom) };
    });
    if (!rows.length || p.noOt) return;
    cands.push({ date: d, at: str(p.filedOn), id: str(p.id), start: (rows[0] && rows[0].start) || OT_START, task: "", rows: rows, phone: false, reportId: "", filer: "", filerEmpId: "", filerKey: "" });
  });
  return cands.filter(function (c) { return !done[c.id] && c.date >= lastMorning; });
}
function nightFrom(phones, hrs) {
  const used = (phones || []).concat(hrs || []);
  if (!used.length) return null;
  const seen = {};
  const rows = [];
  used.forEach(function (c) {
    c.rows.forEach(function (x) {
      if (!x.empId || seen[x.empId]) return;
      seen[x.empId] = true;
      rows.push({ empId: x.empId, name: x.name, until: x.until || "", hours: Number(x.hours) || 0, start: x.start || c.start });
    });
  });
  const phone = phones && phones[0];
  return {
    otDate: used[0].date,
    start: used[0].start,
    task: (phone && phone.task) || "",
    planIds: used.map(function (c) { return c.id; }),
    rows: rows,
    reportId: phone ? phone.reportId : "",
    filer: phone ? phone.filer : "",
    filerEmpId: phone ? phone.filerEmpId : "",
    filerKey: phone ? phone.filerKey : "",
  };
}
/* One choice per filer (that filer's latest afternoon plan). HR's own plan
   is folded into that choice only when it is the only phone plan that day;
   otherwise it is its own choice. */
function nightChoices(open) {
  const phones = [];
  const byFiler = {};
  (open || []).filter(function (c) { return c.phone; }).slice().sort(function (a, b) { return a.at.localeCompare(b.at); }).forEach(function (p) {
    const k = p.filerKey || p.id;
    byFiler[k] = p;
  });
  Object.keys(byFiler).map(function (k) { return byFiler[k]; }).sort(function (a, b) { return a.at.localeCompare(b.at); }).forEach(function (p) { phones.push(p); });
  const hrs = (open || []).filter(function (c) { return !c.phone; });
  const choices = [];
  const used = {};
  phones.forEach(function (p) {
    const sameDay = phones.filter(function (x) { return x.date === p.date; });
    const hrSame = sameDay.length === 1 ? hrs.filter(function (h) { return h.date === p.date; }) : [];
    hrSame.forEach(function (h) { used[h.id] = true; });
    const night = nightFrom([p], hrSame);
    if (night) choices.push(night);
  });
  hrs.forEach(function (h) {
    if (used[h.id]) return;
    const night = nightFrom([], [h]);
    if (night) choices.push(night);
  });
  return choices;
}
function nightChoicesOf(o) {
  return nightChoices(openNightCands(o || {}));
}
function lastNightOf(o) {
  const open = openNightCands(o || {});
  if (!open.length) return null;
  const choices = nightChoices(open);
  const want = str(o && o.planId);
  if (want) {
    const hit = choices.filter(function (c) { return (c.planIds || []).indexOf(want) >= 0; })[0];
    if (hit) return hit;
  }
  const fk = askedFilerKey(o);
  if (fk) {
    const mine = choices.filter(function (c) { return c.filerKey === fk; });
    if (mine.length) return mine[mine.length - 1];
    if (choices.length === 1) return choices[0];
    return null;
  }
  const day = open.map(function (c) { return c.date; }).sort().pop();
  const onDay = open.filter(function (c) { return c.date === day; });
  const phone = onDay.filter(function (c) { return c.phone; }).sort(function (a, b) { return a.at.localeCompare(b.at); }).pop();
  return nightFrom(phone ? [phone] : [], onDay.filter(function (c) { return !c.phone; }));
}

/* Morning: who really did OT last night. raw = {description, people:[{id,
   did, until, noReason, noNote, notInPlanReason}]}. The planned people come
   from lastNight (worked out on the server, not taken from the phone); the
   phone can add someone who did OT without being on the plan, with a reason. */
function otConfirmOf(raw, ctx, workDate, lastNight) {
  const r = raw && typeof raw === "object" ? raw : {};
  const c = ctx || {};
  const plan = lastNight && Array.isArray(lastNight.rows) && lastNight.rows.length ? lastNight : null;
  const sent = {};
  (Array.isArray(r.people) ? r.people.slice(0, MAX_PEOPLE) : []).forEach(function (p) {
    const hit = (c.byPid || {})[str(p && p.id).slice(0, 40)];
    if (hit && !sent[hit.empId]) sent[hit.empId] = { p: p, hit: hit };
  });
  if (!plan && !Object.keys(sent).length) return { ot: {} };
  const start = (plan && plan.start) || OT_START;
  const otDate = plan ? plan.otDate : addDays(workDate, -1);
  const rows = [];
  const planned = {};
  const check = function (empId, name, p, onPlan, from) {
    const did = p && p.did === true;
    const row = { empId: empId, name: name, planned: onPlan, did: did, until: "", hours: 0, noReason: "", noNote: "", notInPlanReason: "" };
    if (did) {
      row.until = otTime(p.until);
      if (!row.until) return fail("bad_ot", "Overtime last night: until what time did " + name + " work?");
      row.start = from || start;
      const present = !!(c.sundayPresent && c.sundayPresent[empId]);
      const adj = sundayOtAdjust(otDate, row.start, row.until, present);
      if (adj.error) return fail("bad_ot", "Overtime last night: " + name + " — " + adj.error);
      row.start = adj.start || row.start;
      row.until = adj.until || row.until;
      row.hours = adj.hours;
      if (!(row.hours > 0)) return fail("bad_ot", "Overtime last night: " + name + " until " + row.until + " is the start time. Pick a later time.");
      if (row.hours > OT_DONE_MAX_HOURS) return fail("bad_ot", "Overtime last night: " + name + " until " + row.until + " is more than " + OT_DONE_MAX_HOURS + " hours.");
      if (!onPlan) {
        row.notInPlanReason = otText(p.notInPlanReason);
        if (!row.notInPlanReason) return fail("bad_ot", "Overtime last night: " + name + " was not on the plan. Say why.");
      }
    } else {
      if (!onPlan) return null;
      if (!p || p.did !== false) return fail("bad_ot", "Overtime last night: did " + name + " work overtime? Pick Yes or No.");
      row.noReason = OT_REASONS.indexOf(str(p.noReason)) >= 0 ? str(p.noReason) : "";
      if (!row.noReason) return fail("bad_ot", "Overtime last night: why did " + name + " not work overtime?");
      row.noNote = otText(p.noNote);
      if (row.noReason === "Other" && !row.noNote) return fail("bad_ot", "Overtime last night: write the reason for " + name + ".");
    }
    return row;
  };
  /* a planned person the phone never asked about (a report made with no
     signal before the plan reached the phone) is left for HR, not refused:
     a refused report that waited on the phone would be lost */
  const unanswered = [];
  if (plan) {
    for (let i = 0; i < plan.rows.length; i++) {
      const x = plan.rows[i];
      planned[x.empId] = true;
      const got = sent[x.empId];
      const name = (got && got.hit.name) || x.name || nameOf(c, x.empId) || x.empId;
      if (!got) { unanswered.push({ empId: x.empId, name: name }); continue; }
      const row = check(x.empId, name, got.p, true, x.start);
      if (row && row.status) return row;
      if (row) rows.push(row);
    }
  }
  const extra = Object.keys(sent).filter(function (id) { return !planned[id]; });
  for (let i = 0; i < extra.length; i++) {
    const got = sent[extra[i]];
    /* 09g: someone not on the plan says when they started */
    const row = check(got.hit.empId, got.hit.name, got.p, false, otTime(got.p && got.p.start) || start);
    if (row && row.status) return row;
    if (row) rows.push(row);
  }
  if (!rows.length && !unanswered.length) return { ot: {} };
  const description = otText(r.description);
  if (rows.some(function (x) { return x.did; }) && !description) return fail("bad_ot", "Overtime last night: write what was done.");
  return { ot: { kind: "confirm", otDate: otDate, start: start, description: description, planIds: plan ? plan.planIds.slice(0, 5) : [], rows: rows, unanswered: unanswered } };
}

/* What the phone shows for last night: public ids, never employee ids. */
function lastNightForPhone(lastNight, list) {
  if (!lastNight) return null;
  const byEmp = {};
  (list || []).forEach(function (p) { byEmp[p.empId] = p; });
  const rows = lastNight.rows.map(function (x) {
    const p = byEmp[x.empId];
    return p ? { id: p.id, name: p.name, until: x.until, hours: x.hours } : null;
  }).filter(Boolean);
  if (!rows.length) return null;
  return {
    otDate: lastNight.otDate,
    start: lastNight.start,
    task: lastNight.task,
    planId: (lastNight.planIds && lastNight.planIds[0]) || "",
    people: rows,
  };
}

function receipt(row) {
  const counted = new Date(row.counted_at || row.submitted_at);
  return {
    ok: true,
    id: str(row.id),
    part: str(row.part),
    partLabel: PART_LABEL[row.part] || "",
    site: str(row.site),
    date: str(row.work_date),
    /* a report for an earlier day, within LATE_OT_FILING_DAYS */
    late: str(row.work_date) < clock.manilaDate(counted),
    lateFiled: !!(row.ot && row.ot.lateFiled),
    lateReason: str(row.ot && row.ot.lateReason),
    filedAt: str((row.ot && row.ot.filedAt) || row.submitted_at),
    filedBy: str((row.ot && row.ot.filedBy) || row.filer_name),
    clock: clock.manilaClock(counted),
    arrivedClock: clock.manilaClock(new Date(row.submitted_at)),
    offline: !!row.offline,
    present: Number(row.present_count) || 0,
    absent: Number(row.absent_count) || 0,
    photos: Array.isArray(row.photo_paths) ? row.photo_paths.length : 0,
    files: Array.isArray(row.files) ? row.files.length : 0,
    filer: str(row.filer_name),
    ot: otSummary(row.ot),
  };
}

/* "3 on overtime tonight" / "2 did overtime last night, 1 did not" */
function otSummary(ot) {
  const o = ot || {};
  const rows = Array.isArray(o.rows) ? o.rows : [];
  if (o.kind === "plan" && rows.length) return rows.length + " on overtime tonight";
  if (o.kind === "confirm" && rows.length) {
    const did = rows.filter(function (x) { return x.did; }).length;
    return did + " did overtime last night" + (rows.length > did ? ", " + (rows.length - did) + " did not" : "");
  }
  return "";
}

/* HR accepted some people on a morning report. Status stays New until every
   person is handled; Accept then uses decision(). handled ids merge. */
function handledOf(row, empIds) {
  if (!row) return { status: 404, error: { code: "not_found", error: "That report is not on file." } };
  if (row.status !== "New") return { status: 400, error: { code: "not_waiting", error: "That report is not waiting." } };
  const prev = row.applied && typeof row.applied === "object" && !Array.isArray(row.applied) ? row.applied : {};
  const seen = {};
  const ids = [];
  (Array.isArray(prev.handled) ? prev.handled : []).concat(Array.isArray(empIds) ? empIds : []).forEach(function (id) {
    const s = str(id);
    if (!s || seen[s]) return;
    seen[s] = true;
    ids.push(s);
  });
  return { status: 200, patch: { applied: Object.assign({}, prev, { handled: ids.slice(0, 400) }) } };
}

function decision(body, who, now) {
  const status = str(body && body.status);
  if (STATUSES.indexOf(status) < 0) return { error: { code: "bad_status", error: "Accept or reject." } };
  const ids = Array.isArray(body.ids) ? body.ids.map(str).filter(function (x) { return /^sr_[0-9a-f]{32}$/.test(x); }).slice(0, 50) : [];
  if (!ids.length) return { error: { code: "bad_request", error: "Which reports?" } };
  let applied = body.applied && typeof body.applied === "object" && !Array.isArray(body.applied) ? body.applied : {};
  if (JSON.stringify(applied).length > 8000) applied = { note: "too long to keep" };
  const reopen = status === "New";
  return {
    ids: ids,
    from: reopen ? "Rejected" : "New",
    patch: Object.assign({
      status: status,
      decided_at: reopen ? null : (now || new Date()).toISOString(),
      decided_by: reopen ? "" : str(who && (who.email || who.name || who.sub)).slice(0, 160),
      decision_note: str(body.note).slice(0, 400),
      applied: reopen ? {} : applied,
    }, reopen ? { login_email: "", operator_emp_id: "", operator_name: "" } : {
      login_email: str(who && (who.login_email || who.email || "")).slice(0, 160),
      operator_emp_id: str(who && who.operator_emp_id).slice(0, 48),
      operator_name: str(who && who.operator_name).slice(0, 160),
    }),
  };
}

/* Login email stays in `by` (what older screens show). The operator is extra. */
function whoStamp(who) {
  const out = { by: str(who && (who.email || who.name || who.sub)).slice(0, 160) || "HR" };
  const login = str(who && (who.login_email || who.email)).slice(0, 160);
  const opName = str(who && who.operator_name).slice(0, 160);
  const opId = str(who && who.operator_emp_id).slice(0, 48);
  if (login) out.login_email = login;
  if (opName) out.operator_name = opName;
  if (opId) out.operator_emp_id = opId;
  return out;
}

/* Columns HR reads. Not the IP or browser: those stay in the table for a dispute. */
const LIST_COLUMNS = [
  "id", "work_date", "part", "site", "filer_emp_id", "filer_name", "people", "present_count", "absent_count",
  "work_done", "photo_paths", "lat", "lng", "accuracy_m", "site_m", "site_radius_m", "submitted_at", "counted_at",
  "offline", "clock_check", "status", "decided_at", "decided_by", "decision_note", "applied", "ot", "files", "edits",
];
/* 09g: before migration 20261209000002 the table has no edits column */
const NO_EDITS_LIST_COLUMNS = LIST_COLUMNS.filter(function (c) { return c !== "edits"; });
/* 2026-12-09d: before migration 20261209000001 the table has no files column */
const NO_FILES_LIST_COLUMNS = NO_EDITS_LIST_COLUMNS.filter(function (c) { return c !== "files"; });
/* 08p: before migration 20261208000006 the table has no ot column either */
const BASE_LIST_COLUMNS = NO_FILES_LIST_COLUMNS.filter(function (c) { return c !== "ot"; });

/* Which new column a "column not found" error is about: "files", "ot", "edits" or "". */
function missingColumnName(err) {
  const d = (err && err.details) || {};
  const text = str(d.message || (err && err.message));
  const m = /'(files|ot|edits)' column|column [a-z_]*\.?(files|ot|edits)\b/i.exec(text);
  return m ? (m[1] || m[2]).toLowerCase() : "";
}

module.exports = {
  BASE_LIST_COLUMNS,
  FILE_KINDS,
  FILE_TYPES,
  LIST_COLUMNS,
  MAX_FILES,
  MAX_FILES_BYTES,
  NO_EDITS_LIST_COLUMNS,
  NO_FILES_LIST_COLUMNS,
  OT_REASONS,
  OT_START,
  MAX_PHOTOS,
  MAX_WORK,
  LATE_OT_FILING_DAYS,
  LATE_REASON_MIN,
  OFFICE,
  PARTS,
  PART_LABEL,
  STATUSES,
  activeSites,
  crewOf,
  decision,
  isSundayIso,
  manpowerKey,
  sundayOtAdjust,
  SUNDAY_OT_MESSAGE,
  dmCheckOf,
  editPeople,
  editOtTime,
  handledOf,
  fileKindOf,
  fileName,
  filesOf,
  filerKey,
  findSite,
  lastNightForPhone,
  lastNightOf,
  nightChoicesOf,
  lateOtPayrunBlock,
  lateReasonOf,
  otDatesToGuard,
  payRunClosedStatus,
  missingColumnName,
  otConfirmOf,
  otHours,
  otPlanOf,
  otSummary,
  prevPmChoices,
  prevPmForPhone,
  prevPmOf,
  receipt,
  reportId,
  reportRow,
  siteKey,
  workDateOf,
};
