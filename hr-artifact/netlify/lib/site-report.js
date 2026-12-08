"use strict";

/**
 * Morning and afternoon site reports (build 2026-12-08l).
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
const MAX_WORK = 2000;
const MAX_PEOPLE = 400;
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
   phone clock at that site. Only an opaque id and the name go to the phone. */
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
    const row = dayRows[r.empId];
    const where = (row && row.site) || e.project || OFFICE;
    /* 08o: "ADMINS" is CORCONDEV Office, "Tawason" is Tawason Yard 2 (the alias list) */
    const here = siteKey(clock.sitePin(where)) === siteKey(clock.sitePin(o.site));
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

/* Check what the phone sent and build the row. ctx:
     filer   the roster entry of the person filing ({id, empId, name}) or null
     byPid   opaque id → roster entry, for the people ticked
     sites   the active site names
     pins    pinnedSites(projects)
     meta    {ip, userAgent}
   The photos are uploaded by the caller to photo_paths, then the row is
   written. */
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

  const at = now || new Date();
  const counted = clock.countedTime(at, b);
  const day = clock.manilaDate(counted.at);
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
    ip: str(meta.ip).slice(0, 64),
    user_agent: str(meta.userAgent).slice(0, 300),
  };
  return { status: 200, row: row, photos: photos };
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
    clock: clock.manilaClock(counted),
    arrivedClock: clock.manilaClock(new Date(row.submitted_at)),
    offline: !!row.offline,
    present: Number(row.present_count) || 0,
    absent: Number(row.absent_count) || 0,
    photos: Array.isArray(row.photo_paths) ? row.photo_paths.length : 0,
    filer: str(row.filer_name),
  };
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
    patch: {
      status: status,
      decided_at: reopen ? null : (now || new Date()).toISOString(),
      decided_by: reopen ? "" : str(who && (who.email || who.name || who.sub)).slice(0, 160),
      decision_note: str(body.note).slice(0, 400),
      applied: reopen ? {} : applied,
    },
  };
}

/* Columns HR reads. Not the IP or browser: those stay in the table for a dispute. */
const LIST_COLUMNS = [
  "id", "work_date", "part", "site", "filer_emp_id", "filer_name", "people", "present_count", "absent_count",
  "work_done", "photo_paths", "lat", "lng", "accuracy_m", "site_m", "site_radius_m", "submitted_at", "counted_at",
  "offline", "clock_check", "status", "decided_at", "decided_by", "decision_note", "applied",
];

module.exports = {
  LIST_COLUMNS,
  MAX_PHOTOS,
  MAX_WORK,
  OFFICE,
  PARTS,
  PART_LABEL,
  STATUSES,
  activeSites,
  crewOf,
  decision,
  findSite,
  receipt,
  reportId,
  reportRow,
  siteKey,
};
