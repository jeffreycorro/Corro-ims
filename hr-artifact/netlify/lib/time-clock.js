"use strict";

/**
 * Phone time in / time out (2026-12-08e).
 *
 * Jeffrey, 8 Dec 2026: "i want employees can time in time out anywhere on
 * their phone using the link to time in and time out and just choose their
 * name, take a picture with the geo tag date and time".
 *
 * His choices (8 Dec 2026):
 * - One link for everyone. The worker picks their name and types their
 *   employee number, which must match the 201 file. No PIN.
 * - A punch away from the site is saved and flagged, never refused. HR pins
 *   each project on the map (Settings → Projects), radius 300 m unless set.
 * - Nothing reaches Daily Manpower or payroll until HR accepts it; Accept
 *   fills only empty time in / time out cells.
 * - The consent line sits under the buttons (English + Cebuano), no tick box.
 *
 * The time of a punch is the server's clock when it arrives, never the
 * phone's. The phone's own time and the stamp time are kept as evidence only.
 *
 * 2026-12-08j (Jeffrey, 8 Dec 2026: "Require + fix steps", then for sites
 * with no signal "Picture time, checked" and "Yes, works offline"):
 * - No location, no punch. GPS works with no signal; the page shows how to
 *   allow it on the worker's phone.
 * - A punch that reaches the server more than 10 minutes after its picture
 *   was made offline. It counts at the picture time: the phone's clock
 *   corrected by the server's clock from the last time the page had signal
 *   (takenAt). work_date follows the time that counts. punched_at stays the
 *   arrival. clock_check says whether that picture time can be trusted.
 *
 * 2026-12-15h (Jeffrey, 15 Dec 2026: "lets add a Time in Time out for
 * overtime ... so that we can also audit to match the reports"):
 * - Two more kinds, ot_in and ot_out. They are evidence for the overtime
 *   reports only: they never fill Daily Manpower and never pay. OT is still
 *   paid from the signed Morning OT Report.
 * - Overtime can end after midnight. An OT out belongs to the work date of
 *   the OT in it closes (otWorkDate), so the night stays one night.
 */

const crypto = require("crypto");
const sitePay = require("../../public/hr-project-pay"); /* 08o: Jeffrey's project alias list */

const KINDS = Object.freeze(["in", "out", "ot_in", "ot_out"]);
const OT_OPEN_MS = 18 * 3600 * 1000; /* an OT in older than this is not the one being closed */
const OT_OUT_NIGHT_HOUR = 6;         /* OT out with no OT in, before 6 AM: the night before */
const OT_IN_NIGHT_HOUR = 3;          /* OT in before 3 AM: the night before */
const STATUSES = Object.freeze(["New", "Accepted", "Rejected"]);
const DEFAULT_RADIUS_M = 300;
const MIN_PHOTO = 3000;
const MAX_PHOTO = 400000;
const CLIENT_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const JPEG_RE = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MANILA_MS = 8 * 3600 * 1000; /* Asia/Manila is UTC+8 all year */
const MAX_RANGE_DAYS = 62;
const LATE_MS = 10 * 60 * 1000;          /* later than this = sent from a phone with no signal */
const MAX_OFFLINE_MS = 7 * 86400 * 1000; /* older pictures fall back to the arrival time */
const CLOCK_SLACK_MS = 2 * 60 * 1000;    /* how far a phone clock may wander before HR is told */
/* Added by 20261208000003_hr_time_punches_offline.sql. A site whose table
   does not have them yet still saves punches, without these columns. */
const OFFLINE_COLUMNS = Object.freeze(["counted_at", "offline", "sent_phone_time", "clock_check"]);

function str(v) {
  return v == null ? "" : String(v);
}

/* "CCD1320", "1320" and "01320" are one number. */
function normNo(v) {
  return str(v).replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, "");
}

/* Jeffrey, 8 Dec 2026: "make employee number be automatic" — the page no
   longer asks for it; the number is taken from the 201 file, and HR checks
   the selfie against the 201 photo before Accept. A number that IS sent (a
   phone still showing the old page, or a punch it queued) is still checked. */
function empNoCheck(onFile, typed) {
  const want = normNo(onFile);
  const got = normNo(typed);
  if (!got) return { ok: true, unchecked: true };
  if (!want) return { ok: true, unchecked: true };
  if (got !== want) return { ok: false, code: "wrong_emp_no", error: "That employee number does not match the name you picked." };
  return { ok: true, unchecked: false };
}

/* ---- who is on the list: the same rules as index.html empSeparatedAsOf ---- */

function statusIsLive(s) {
  const t = str(s).trim();
  if (/^(probationary|regular|fixed-term|fixed term|consultant|active|contractual|seasonal)$/i.test(t)) return true;
  return /project[-\s]?based/i.test(t);
}

function statusIsSeparated(s) {
  const t = str(s).trim();
  if (!t) return false;
  if (/^(separated|resigned|terminated|awol|inactive|retired|deceased)$/i.test(t)) return true;
  if (/^eoc$/i.test(t)) return true;
  return /end\s*of\s*contract/i.test(t);
}

function day10(v) {
  const s = str(v).slice(0, 10);
  return DATE_RE.test(s) ? s : "";
}

/* known: the separated-roster.json entry for this employee number, if any. */
/* 2026-12-14b: a 201 record with only a name (no status, employee number,
   hire date or project) is an old 201 folder, not a worker. 61 such records
   (made 29 Sep - 4 Nov) sat on the phone time clock and, with no project,
   on every CORCONDEV Office site report. */
function emptyRecord(emp) {
  return !str(emp.status).trim() && !str(emp.empNo).trim() && !day10(emp.dateHired)
    && !str(emp.project).trim() && !day10(emp.rehireDate);
}

/* 2026-12-15i: on the phone list although the 201 file is empty. Jeffrey,
   15 Dec 2026: "add my name to the phone list so i can check". By id, and
   only for the phone clock: giving the 201 a status instead would also put
   him on the payroll and site report lists. */
const PHONE_ONLY_IDS = Object.freeze(["cfx-corrojeff"]);

function activeOn(emp, known, today) {
  if (!emp || typeof emp !== "object") return false;
  if (!str(emp.name).trim()) return false;
  if (emptyRecord(emp)) return false;
  const rehire = day10(emp.rehireDate);
  if (rehire && rehire <= today && !statusIsSeparated(emp.status)) return true;
  if (statusIsLive(emp.status)) return true;
  const sep = statusIsSeparated(emp.status);
  if (!sep && !known) return true;
  if (!sep && known) {
    const s = str(emp.status).trim();
    if (s && !/^(active|resigned|terminated|awol)$/i.test(s)) return true;
  }
  const on = day10(emp.separatedOn || (known && known.separatedOn));
  if (!on) return false;
  return today <= on; /* the last day is still a working day */
}

function lastFirst(name) {
  const s = str(name).replace(/\s+/g, " ").trim();
  if (!s) return { last: "", first: "" };
  if (s.indexOf(",") >= 0) {
    const p = s.split(",");
    return { last: p[0].trim(), first: p.slice(1).join(",").trim() };
  }
  const parts = s.split(" ");
  if (parts.length <= 1) return { last: s, first: "" };
  return { last: parts[parts.length - 1], first: parts.slice(0, -1).join(" ") };
}

function rosterName(name) {
  const p = lastFirst(name);
  return p.first ? p.last + ", " + p.first : p.last;
}

/* Employee ids carry the employee number (e1316), and the number is the
   worker's proof. The public list therefore uses an opaque id per person. */
function publicId(secret, empId) {
  return "p_" + crypto.createHmac("sha256", str(secret) || "hr-time-clock").update(str(empId), "utf8").digest("base64url").slice(0, 22);
}

/* The public list: an opaque id and the name. Never the 201 id, the
   employee number, rate or project. */
function rosterOf(employees, opts) {
  const o = opts || {};
  const pid = function (id) { return o.secret === undefined ? str(id) : publicId(o.secret, id); };
  const dead = o.tombstones || {};
  const sep = o.sepRoster || {};
  const today = o.today;
  const out = [];
  (employees || []).forEach(function (e) {
    if (!e || !e.id || dead[e.id]) return;
    if (e.deleted === true || e.deleted === "true") return;
    const known = sep[normNo(e.empNo)] || null;
    const also = (o.also || []).indexOf(str(e.id)) >= 0 && str(e.name).trim() && emptyRecord(e);
    if (!also && !activeOn(e, known, today)) return;
    out.push({ id: pid(e.id), empId: str(e.id), name: rosterName(e.name) });
  });
  out.sort(function (a, b) {
    return a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.id.localeCompare(b.id);
  });
  return out;
}

function sepRosterMap(data) {
  const map = {};
  ((data && data.employees) || []).forEach(function (row) {
    const no = normNo(row && row.empNo);
    if (no) map[no] = { separatedOn: str(row.separatedOn) };
  });
  return map;
}

/* ---- time: the server's clock, in Manila ---- */

function manilaParts(date) {
  const d = new Date(date.getTime() + MANILA_MS);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    h: d.getUTCHours(),
    min: d.getUTCMinutes(),
  };
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function manilaDate(date) {
  const p = manilaParts(date);
  return p.y + "-" + pad(p.m) + "-" + pad(p.d);
}

/* Daily Manpower writes times as "7:52 AM". */
function manilaClock(date) {
  const p = manilaParts(date);
  const ap = p.h < 12 ? "AM" : "PM";
  const h = p.h % 12 === 0 ? 12 : p.h % 12;
  return h + ":" + pad(p.min) + " " + ap;
}

function isoOrEmpty(v) {
  const t = Date.parse(str(v));
  return Number.isFinite(t) ? new Date(t).toISOString() : "";
}

/* ---- place ---- */

function num(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function validLatLng(lat, lng) {
  return lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
}

function metersBetween(a, b) {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const s = Math.sin(dLat / 2) * Math.sin(dLat / 2)
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(s))));
}

/* Projects HR pinned in Settings → Projects: {name, lat, lng, radius}. */
function pinnedSites(projects) {
  const out = [];
  (projects || []).forEach(function (p) {
    if (!p || typeof p !== "object") return;
    const lat = num(p.lat);
    const lng = num(p.lng);
    if (!validLatLng(lat, lng)) return;
    if (/^closed$/i.test(str(p.status).trim())) return;
    const r = num(p.radius);
    out.push({ name: str(p.name), lat: lat, lng: lng, radius: r && r > 0 ? r : DEFAULT_RADIUS_M });
  });
  return out;
}

/* 08n (Jeffrey, 8 Dec 2026: "yes you can warn them for the distance"):
   the phone warns a worker who is far from their own site before they tap.
   Their site is where Daily Manpower last put them, else their 201 project,
   the same rule the site report uses. The punch is still never refused. */
function siteKey(name) {
  return str(name).trim().replace(/\s+/g, " ").toLowerCase();
}

function siteFor(emp, dayRow) {
  const fromDay = dayRow && typeof dayRow === "object" ? str(dayRow.site).trim() : "";
  /* 08o: an old name ("ADMINS", "Tawason") means the project it was renamed to */
  return sitePay.paySiteForPin(fromDay || str(emp && emp.project)).slice(0, 160);
}

/* The pins the phone checks against, kept on the phone for no-signal sites. */
function rosterSites(sites) {
  const r5 = function (v) { return Math.round(v * 1e5) / 1e5; };
  return (sites || []).map(function (s) {
    return { name: str(s.name).slice(0, 160), lat: r5(s.lat), lng: r5(s.lng), radius: Math.round(s.radius) };
  });
}

function nearestSite(sites, lat, lng) {
  if (!validLatLng(lat, lng)) return null;
  let best = null;
  (sites || []).forEach(function (s) {
    const m = metersBetween({ lat: lat, lng: lng }, s);
    if (!best || m < best.meters) best = { name: s.name, meters: m, radius: s.radius };
  });
  return best;
}

/* ---- the punch ---- */

function decodePhoto(dataUrl) {
  const m = JPEG_RE.exec(str(dataUrl));
  if (!m) return { error: { code: "no_photo", error: "Take your picture first." } };
  const bytes = Buffer.from(m[1], "base64");
  if (bytes.length < MIN_PHOTO) return { error: { code: "no_photo", error: "The picture did not come through. Take it again." } };
  if (bytes.length > MAX_PHOTO) return { error: { code: "too_large", error: "The picture is too large. Take it again." } };
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return { error: { code: "no_photo", error: "That is not a camera picture. Take it again." } };
  return { bytes: bytes };
}

function punchId(clientId) {
  const c = str(clientId).trim();
  if (!CLIENT_ID_RE.test(c)) return "";
  return "tp_" + crypto.createHash("sha256").update("hr-time-clock:" + c, "utf8").digest("hex").slice(0, 32);
}

function clientIp(headers) {
  const h = headers || {};
  const pick = h["x-nf-client-connection-ip"] || h["X-Nf-Client-Connection-Ip"] || h["x-forwarded-for"] || h["X-Forwarded-For"] || "";
  return str(pick).split(",")[0].trim();
}

function isOtKind(kind) {
  return kind === "ot_in" || kind === "ot_out";
}

function dayBefore(day) {
  return new Date(Date.parse(day + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
}

/* The work date of an overtime punch. lastIns: that person's latest OT ins
   that HR has not rejected ({work_date, counted_at, punched_at}). */
function otWorkDate(kind, at, lastIns) {
  const day = manilaDate(at);
  const hour = manilaParts(at).h;
  if (kind === "ot_in") return hour < OT_IN_NIGHT_HOUR ? dayBefore(day) : day;
  let open = null;
  (lastIns || []).forEach(function (r) {
    const t = Date.parse(str(r && (r.counted_at || r.punched_at)));
    const d = day10(r && r.work_date);
    if (!isFinite(t) || !d || t > at.getTime() || at.getTime() - t > OT_OPEN_MS) return;
    if (!open || t > open.t) open = { t: t, day: d };
  });
  if (open) return open.day;
  return hour < OT_OUT_NIGHT_HOUR ? dayBefore(day) : day;
}

/* Check what the phone sent and build the row. The photo is uploaded by
   the caller to photo_path; the row is written after the upload. */
function punchRow(input, emp, meta, now, sites, otIns) {
  const body = input || {};
  const kind = str(body.kind).toLowerCase();
  if (KINDS.indexOf(kind) < 0) return { status: 400, error: { code: "bad_kind", error: "Tap Time in, Time out, OT in or OT out." } };
  const id = punchId(body.clientId);
  if (!id) return { status: 400, error: { code: "bad_request", error: "Open the time clock page again and retry." } };
  if (!emp) return { status: 404, error: { code: "not_found", error: "Your name is not on the list. Ask HR." } };
  const check = empNoCheck(emp.empNo, body.empNo);
  if (!check.ok) return { status: 403, error: { code: check.code, error: check.error } };
  const photo = decodePhoto(body.photo);
  if (photo.error) return { status: 400, error: photo.error };

  let lat = num(body.lat);
  let lng = num(body.lng);
  let accuracy = num(body.accuracy);
  if (!validLatLng(lat, lng)) {
    return { status: 400, error: { code: "no_location", error: "Turn on Location (GPS) and allow it for this page, then try again. I-on ang Location ug tugoti kini nga page." } };
  }
  if (accuracy != null) accuracy = Math.max(0, Math.round(accuracy));
  const gpsError = "";
  const near = nearestSite(sites, lat, lng);

  const at = now || new Date();
  const counted = countedTime(at, body);
  const day = isOtKind(kind) ? otWorkDate(kind, counted.at, otIns) : manilaDate(counted.at);
  const row = {
    id: id,
    emp_id: str(emp.id),
    emp_no: str(emp.empNo).slice(0, 40),
    emp_name: rosterName(emp.name).slice(0, 160),
    emp_project: str(emp.project).slice(0, 160),
    no_check: !!check.unchecked,
    kind: kind,
    punched_at: at.toISOString(),
    work_date: day,
    counted_at: counted.at.toISOString(),
    offline: counted.offline,
    sent_phone_time: isoOrEmpty(body.sentAt) || null,
    clock_check: counted.check,
    taken_at: isoOrEmpty(body.takenAt) || null,
    phone_time: isoOrEmpty(body.phoneTime) || null,
    lat: lat,
    lng: lng,
    accuracy_m: accuracy,
    gps_error: gpsError,
    near_site: near ? near.name.slice(0, 160) : "",
    near_site_m: near ? near.meters : null,
    near_site_radius_m: near ? near.radius : null,
    photo_path: day + "/" + id + ".jpg",
    photo_bytes: photo.bytes.length,
    ip: str(meta && meta.ip).slice(0, 80),
    user_agent: str(meta && meta.userAgent).slice(0, 400),
    status: "New",
  };
  return { status: 200, row: row, photo: photo.bytes };
}

/* The time a punch counts at. Online: when it arrived. Sent late from a
   phone with no signal: when the picture was taken (takenAt, already on the
   server's clock), unless that time cannot be right. check:
     ""          nothing to say
     "no_sync"   the page never reached the server before the punch, so the
                 picture time is the phone's own clock
     "changed"   the phone's clock moved between the punch and sending it
     "moved_back" the clock went back while the page was open
     "future"    the picture time is after the arrival: arrival used
     "too_old"   sent more than 7 days later: arrival used */
function countedTime(arrival, body) {
  const b = body || {};
  const got = arrival.getTime();
  const taken = Date.parse(str(b.takenAt));
  if (!isFinite(taken) || got - taken <= LATE_MS) {
    return { at: arrival, offline: false, check: isFinite(taken) && taken - got > CLOCK_SLACK_MS ? "future" : "" };
  }
  if (got - taken > MAX_OFFLINE_MS) return { at: arrival, offline: true, check: "too_old" };
  return { at: new Date(taken), offline: true, check: clockCheck(arrival, b) };
}

function clockCheck(arrival, body) {
  const c = (body && body.clock) || {};
  if (c.synced === false) return "no_sync";
  /* offset at the punch (picture time − phone time) vs at sending (arrival − phone time) */
  const taken = Date.parse(str(body.takenAt));
  const phone = Date.parse(str(body.phoneTime));
  const sent = Date.parse(str(body.sentAt));
  if (isFinite(taken) && isFinite(phone) && isFinite(sent)) {
    const atPunch = taken - phone;
    const atSend = arrival.getTime() - sent;
    if (Math.abs(atPunch - atSend) > CLOCK_SLACK_MS) return "changed";
  }
  /* same page since the last server contact: the phone clock must not run
     slower than the page's own steady timer (a sleeping phone only makes
     the timer slower, never the clock) */
  const pe = num(c.perfElapsed), ce = num(c.phoneElapsed);
  if (c.sameSession && pe != null && ce != null && ce - pe < -CLOCK_SLACK_MS) return "moved_back";
  return "";
}

/* A table without the 08j columns: PostgREST names the missing column. */
function missingColumn(err) {
  const d = (err && err.details) || {};
  const text = str(d.message || (err && err.message));
  return d.code === "PGRST204" || d.code === "42703" || /column/i.test(text) && /(could not find|does not exist)/i.test(text);
}
/* The table still has the old kind check (20261215000003 not run yet). */
function kindNotReady(err) {
  const d = (err && err.details) || {};
  return d.code === "23514" || /hr_time_punches_kind/.test(str(d.message || (err && err.message)));
}
function withoutOfflineColumns(row) {
  const out = Object.assign({}, row);
  OFFLINE_COLUMNS.forEach(function (k) { delete out[k]; });
  return out;
}

/* What the phone sees after a punch. clock is the time that counts. */
function receipt(row) {
  const counted = row.counted_at ? new Date(row.counted_at) : new Date(row.punched_at);
  return {
    ok: true,
    id: str(row.id),
    kind: str(row.kind),
    at: str(row.counted_at || row.punched_at),
    clock: manilaClock(counted),
    arrived: str(row.punched_at),
    arrivedClock: manilaClock(new Date(row.punched_at)),
    offline: !!row.offline,
    date: str(row.work_date),
    name: str(row.emp_name),
    empNo: str(row.emp_no),
  };
}

/* ---- HR side ---- */

function rangeOf(body, now) {
  const today = manilaDate(now || new Date());
  let from = day10(body && body.from) || today;
  let to = day10(body && body.to) || from;
  if (to < from) { const t = from; from = to; to = t; }
  const span = (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000;
  if (span > MAX_RANGE_DAYS) return { error: { code: "range_too_long", error: "Pick at most " + MAX_RANGE_DAYS + " days." } };
  return { from: from, to: to };
}

function decision(body, who, now) {
  const status = str(body && body.status);
  if (["Accepted", "Rejected", "New"].indexOf(status) < 0) {
    return { error: { code: "bad_status", error: "Accept or reject." } };
  }
  const ids = Array.isArray(body.ids) ? body.ids.map(str).filter(function (x) { return /^tp_[0-9a-f]{32}$/.test(x); }).slice(0, 200) : [];
  if (!ids.length) return { error: { code: "bad_request", error: "Which punches?" } };
  let applied = body.applied && typeof body.applied === "object" && !Array.isArray(body.applied) ? body.applied : {};
  if (JSON.stringify(applied).length > 4000) applied = { note: "too long to keep" };
  const reopen = status === "New";
  const decidedBy = reopen ? "" : str(who && (who.email || who.name || who.sub)).slice(0, 160);
  return {
    ids: ids,
    /* Accept/Reject only a punch still waiting; New only re-opens a rejected one. */
    from: reopen ? "Rejected" : "New",
    patch: {
      status: status,
      decided_at: reopen ? null : (now || new Date()).toISOString(),
      decided_by: decidedBy,
      login_email: reopen ? "" : str(who && (who.login_email || who.email || "")).slice(0, 160),
      operator_emp_id: reopen ? "" : str(who && who.operator_emp_id).slice(0, 48),
      operator_name: reopen ? "" : str(who && who.operator_name).slice(0, 160),
      decision_note: str(body.note).slice(0, 400),
      applied: reopen ? {} : applied,
    },
  };
}

/* Columns HR reads. Not the IP or browser: those stay in the table for a dispute. */
const BASE_LIST_COLUMNS = [
  "id", "emp_id", "emp_no", "emp_name", "emp_project", "no_check", "kind", "punched_at", "work_date",
  "taken_at", "phone_time", "lat", "lng", "accuracy_m", "gps_error", "near_site", "near_site_m",
  "near_site_radius_m", "photo_path", "status", "decided_at", "decided_by", "decision_note", "applied",
];
const LIST_COLUMNS = BASE_LIST_COLUMNS.concat(OFFLINE_COLUMNS);

module.exports = {
  BASE_LIST_COLUMNS,
  CLOCK_SLACK_MS,
  DEFAULT_RADIUS_M,
  KINDS,
  LATE_MS,
  LIST_COLUMNS,
  OFFLINE_COLUMNS,
  clockCheck,
  countedTime,
  isOtKind,
  kindNotReady,
  otWorkDate,
  missingColumn,
  withoutOfflineColumns,
  MAX_PHOTO,
  STATUSES,
  activeOn,
  PHONE_ONLY_IDS,
  emptyRecord,
  clientIp,
  decision,
  decodePhoto,
  empNoCheck,
  isoOrEmpty,
  manilaClock,
  manilaDate,
  metersBetween,
  nearestSite,
  normNo,
  num,
  pinnedSites,
  punchId,
  publicId,
  punchRow,
  rangeOf,
  receipt,
  rosterName,
  rosterOf,
  rosterSites,
  siteFor,
  siteKey,
  sitePin: sitePay.paySiteForPin,
  sepRosterMap,
  statusIsLive,
  statusIsSeparated,
  validLatLng,
};
