/**
 * Phone Time Clock — HR's review screen (2026-12-08e).
 *
 * Workers punch on corcondev-hr.netlify.app/clock: name, selfie, GPS, and the
 * server's time (netlify/functions/time-clock.js). Since 2026-12-08i the
 * employee number is not typed: it comes from the 201 file (Jeffrey, 8 Dec
 * 2026: "make employee number be automatic"), so the selfie beside the 201
 * photo is how HR knows the right person punched.
 *
 * Since 2026-12-08j a punch needs a location, and a punch sent late from a
 * phone with no signal counts at its picture time (counted_at; for a row
 * saved before the 08j columns existed, worked out the same way from
 * taken_at and punched_at). HR sees "no signal" with both times, and a red
 * flag when the phone's clock looks changed (clock_check).
 * This screen lists those punches by day and site with the photo, a map link
 * and flags. Jeffrey, 8 Dec 2026: nothing reaches Daily Manpower or payroll
 * until HR accepts; Accept fills only an empty time in / time out cell, and
 * where a time is already typed HR sees both and picks one. A punch away from
 * the site is flagged, never refused; HR pins each project in
 * Settings → Projects (radius 300 m unless set).
 *
 * Accept writes through dailySave (index.html), the one way a day is written,
 * so the change lands in the day's edit log like any HR edit. It refuses a
 * day Daily Manpower has not started, a person not on that day, and a
 * session that may not edit time in / time out.
 *
 * The screen also shows the 201 photo beside each selfie, and prints the A4
 * QR poster for the sites (one link, one QR for everyone; hr-qr.js).
 *
 * Loaded by claude-shim.js. Does not rewrite the artifact.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrTimeClock = api;
  if (typeof window !== "undefined" && window && window.document) {
    window.hrTimeClock = api;
    var go = function () {
      try { api.attach(window); } catch (e) { /* the portal keeps working without it */ }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var API = "/.netlify/functions/time-clock";
  /* A printed poster must point at the live site, whatever screen printed it. */
  var LIVE_CLOCK = "https://corcondev-hr.netlify.app/clock";
  var VIEW = "timeclock";
  var DEFAULT_RADIUS_M = 300;
  var WEAK_GPS_M = 100;
  var LATE_UPLOAD_MIN = 10;
  var MANILA_MS = 8 * 3600 * 1000;
  var WORKING = /^(present|present\/late|undertime|half day|regular holiday)?$/i;

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function num(v) {
    if (v == null || v === "") return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }

  /* ---- pins: "10.2951, 123.8912" or a Google Maps link ---- */
  function okLatLng(lat, lng) {
    return lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
  }
  function parsePin(text) {
    var s = str(text).trim();
    if (!s) return null;
    try { s = decodeURIComponent(s); } catch (e) { /* keep as typed */ }
    var pats = [
      /!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/,              /* place data: the pin itself */
      /[?&](?:q|query|ll|destination|center)=(-?\d{1,3}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/,
      /\/place\/(-?\d{1,3}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/,
      /@(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/,                   /* map view centre */
      /^\s*\(?(-?\d{1,3}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)\)?\s*$/,
    ];
    for (var i = 0; i < pats.length; i++) {
      var m = pats[i].exec(s);
      if (!m) continue;
      var lat = Number(m[1]), lng = Number(m[2]);
      if (okLatLng(lat, lng)) return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 };
    }
    return null;
  }
  function pinError(text) {
    if (/goo\.gl|maps\.app/i.test(str(text))) {
      return "That is a short Google Maps link. Open it, long-press the pin, and copy the two numbers it shows (like 10.2951, 123.8912).";
    }
    return "Paste a Google Maps link or the two numbers of the pin, like 10.2951, 123.8912.";
  }
  function pinText(p) {
    return p && okLatLng(num(p.lat), num(p.lng)) ? num(p.lat).toFixed(6) + ", " + num(p.lng).toFixed(6) : "";
  }
  function mapUrl(lat, lng) {
    return "https://www.google.com/maps?q=" + encodeURIComponent(lat + "," + lng);
  }
  function metersBetween(a, b) {
    var R = 6371000, rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2)
      + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(s))));
  }

  /* ---- time, in Manila ---- */
  function manilaShift(iso) {
    var t = Date.parse(str(iso));
    return isFinite(t) ? new Date(t + MANILA_MS) : null;
  }
  function dayOf(iso) {
    var d = manilaShift(iso);
    return d ? d.toISOString().slice(0, 10) : "";
  }
  function todayManila(now) {
    return new Date((now ? now.getTime() : Date.now()) + MANILA_MS).toISOString().slice(0, 10);
  }
  /* Daily Manpower's own spelling: "7:52 AM" */
  function clockOf(iso) {
    var d = manilaShift(iso);
    if (!d) return "";
    var h = d.getUTCHours(), m = d.getUTCMinutes();
    return (h % 12 === 0 ? 12 : h % 12) + ":" + String(m).padStart(2, "0") + " " + (h < 12 ? "AM" : "PM");
  }
  /* Same reading as index.html clockMinutes. */
  function clockMinutes(raw) {
    var s = str(raw).trim().toLowerCase().replace(/\./g, "").replace(/\s+/g, " ");
    if (!s) return null;
    var m = s.match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm|nn)?$/);
    if (!m) return null;
    var h = Number(m[1]), min = m[2] == null ? 0 : Number(m[2]), ap = m[3] || "";
    if (ap === "nn") { h = 12; ap = "pm"; }
    if (ap === "am") { if (h === 12) h = 0; } else if (ap === "pm") { if (h < 12) h += 12; }
    if (h === 24 && min === 0) h = 0;
    if (h > 23 || min > 59 || h < 0) return null;
    return h * 60 + min;
  }
  function sameClock(a, b) {
    var x = clockMinutes(a), y = clockMinutes(b);
    return x != null && x === y;
  }
  /* The time a punch counts at: counted_at, or for a row without it, the
     picture time when it arrived more than 10 minutes late. */
  function isOffline(p) {
    if (!p) return false;
    if (p.offline === true) return true;
    if (p.offline === false && p.counted_at) return false;
    var taken = Date.parse(str(p.taken_at)), got = Date.parse(str(p.punched_at));
    return isFinite(taken) && isFinite(got) && got - taken > LATE_UPLOAD_MIN * 60000 && got - taken <= 7 * 86400000;
  }
  function timeOf(p) {
    if (!p) return "";
    if (p.counted_at) return str(p.counted_at);
    return isOffline(p) ? str(p.taken_at) : str(p.punched_at);
  }
  function addDays(day, n) {
    var t = Date.parse(day + "T00:00:00Z");
    return isFinite(t) ? new Date(t + n * 86400000).toISOString().slice(0, 10) : day;
  }

  /* ---- punches → one line per person per day ---- */
  var KIND_LABEL = { "in": "Time in", "out": "Time out", "ot_in": "OT in", "ot_out": "OT out" };
  function isOtPunch(p) { return !!p && (p.kind === "ot_in" || p.kind === "ot_out"); }

  function groupPunches(rows) {
    var map = {};
    var order = [];
    (rows || []).forEach(function (r) {
      if (!r || !r.emp_id) return;
      var date = str(r.work_date).slice(0, 10) || dayOf(timeOf(r));
      var key = date + "|" + r.emp_id;
      if (!map[key]) {
        map[key] = { key: key, date: date, empId: str(r.emp_id), name: str(r.emp_name), empNo: str(r.emp_no), project: str(r.emp_project), punches: [] };
        order.push(key);
      }
      map[key].punches.push(r);
    });
    return order.map(function (k) {
      var g = map[k];
      g.punches.sort(function (a, b) { return timeOf(a).localeCompare(timeOf(b)); });
      var live = g.punches.filter(function (p) { return p.status !== "Rejected"; });
      var ins = live.filter(function (p) { return p.kind === "in"; });
      var outs = live.filter(function (p) { return p.kind === "out"; });
      /* 2026-12-15h: overtime taps. Proof for the OT reports; they never
         become the day's time in or time out. */
      g.otIns = live.filter(function (p) { return p.kind === "ot_in"; });
      g.otOuts = live.filter(function (p) { return p.kind === "ot_out"; });
      g.otIn = g.otIns[0] || null;
      g.otOut = g.otOuts.length ? g.otOuts[g.otOuts.length - 1] : null;
      g.ins = ins;
      g.outs = outs;
      g.firstIn = ins[0] || null;
      g.lastOut = outs.length ? outs[outs.length - 1] : null;
      g.waiting = g.punches.filter(function (p) { return p.status === "New"; });
      /* only overtime taps wait: Accept must not touch Daily Manpower again */
      g.otOnly = g.waiting.length > 0 && g.waiting.every(function (p) { return isOtPunch(p); });
      g.status = g.waiting.length ? "New"
        : live.length ? "Accepted"
        : "Rejected";
      return g;
    });
  }

  /* How much of the phone's GPS error a punch is given before it is called
     outside the site (2026-12-09a). */
  function gpsSlack(acc) {
    var a = num(acc);
    return a != null && a > 0 ? Math.min(a, WEAK_GPS_M) : 0;
  }

  /* ctx: {pin:{lat,lng,radius}|null, site, dm:{exists,onDay,in,out,s}, today, emp, photo201} */
  function flagsFor(g, ctx) {
    var c = ctx || {};
    var out = [];
    var pin = c.pin && okLatLng(num(c.pin.lat), num(c.pin.lng)) ? c.pin : null;
    var radius = pin && num(pin.radius) > 0 ? num(pin.radius) : DEFAULT_RADIUS_M;
    var live = (g.ins || []).concat(g.outs || [], g.otIns || [], g.otOuts || []);
    live.forEach(function (p) {
      var label = KIND_LABEL[p.kind] || "Time out";
      var lat = num(p.lat), lng = num(p.lng);
      if (!okLatLng(lat, lng)) {
        out.push({ k: "no_gps", level: "bad", text: label + ": no GPS" + (p.gps_error ? " (" + p.gps_error + ")" : "") });
        return;
      }
      var acc = num(p.accuracy_m);
      if (acc != null && acc > WEAK_GPS_M) out.push({ k: "weak_gps", level: "warn", text: label + ": weak GPS ±" + Math.round(acc) + " m" });
      if (pin) {
        var m = metersBetween({ lat: lat, lng: lng }, { lat: num(pin.lat), lng: num(pin.lng) });
        /* 2026-12-09a: Jeffrey, "distance is wrong even if they are in the
           office" — 56 m at ±16 m against the 50 m office pin. The phone's own
           GPS error (up to WEAK_GPS_M; past that the weak-GPS flag speaks)
           counts in their favour, as on the phone page. */
        if (m - gpsSlack(acc) > radius) out.push({ k: "outside", level: "bad", text: label + ": " + (m >= 1000 ? (m / 1000).toFixed(1) + " km" : m + " m") + " from " + (c.site || "the site") + " (radius " + radius + " m)" + (p.near_site && p.near_site !== c.site && num(p.near_site_m) != null && num(p.near_site_m) <= num(p.near_site_radius_m) ? " — at " + p.near_site : "") });
      }
      if (isOffline(p)) {
        out.push({ k: "offline", level: "info", text: label + ": no signal — picture " + clockOf(timeOf(p)) + ", sent " + (dayOf(p.punched_at) !== dayOf(timeOf(p)) ? dayOf(p.punched_at) + " " : "") + clockOf(p.punched_at) + "; the picture time counts" });
      }
      var chk = str(p.clock_check);
      if (chk === "changed") out.push({ k: "clock_changed", level: "bad", text: label + ": the phone's clock was changed between the punch and sending it — check the time" });
      else if (chk === "moved_back") out.push({ k: "clock_changed", level: "bad", text: label + ": the phone's clock was moved back — check the time" });
      else if (chk === "no_sync") out.push({ k: "clock_unchecked", level: "warn", text: label + ": the phone had not reached the server before — the time is the phone's own clock" });
      else if (chk === "future") out.push({ k: "clock_changed", level: "bad", text: label + ": the phone's clock is ahead of the server — check the time" });
      else if (chk === "too_old") out.push({ k: "clock_unchecked", level: "warn", text: label + ": sent more than 7 days late — the arrival time is used" });
    });
    if (!pin) out.push({ k: "no_pin", level: "info", text: (c.site || "This site") + " has no map pin yet — Settings → Projects" });
    if ((g.outs || []).length && !(g.ins || []).length) out.push({ k: "out_without_in", level: "bad", text: "Time out without a time in" });
    if ((g.ins || []).length && !(g.outs || []).length && c.today && g.date < c.today) out.push({ k: "no_out", level: "warn", text: "No time out that day" });
    if ((g.ins || []).length > 1 || (g.outs || []).length > 1) out.push({ k: "repeat", level: "info", text: "Punched more than once — first in and last out are used" });
    if ((g.otOuts || []).length && !(g.otIns || []).length) out.push({ k: "ot_out_without_in", level: "warn", text: "OT out without an OT in" });
    if ((g.otIns || []).length && !(g.otOuts || []).length && c.today && g.date < c.today) out.push({ k: "no_ot_out", level: "warn", text: "No OT out that night" });
    if (c.emp && c.photo201 === false) out.push({ k: "no_201_photo", level: "warn", text: "No 201 photo to compare the selfie with" });
    var dm = c.dm || {};
    if (dm.exists && dm.onDay && dm.s && !WORKING.test(str(dm.s).trim())) {
      out.push({ k: "dm_status", level: "warn", text: "Daily Manpower says " + dm.s });
    }
    if (dm.exists && !dm.onDay) out.push({ k: "dm_missing", level: "warn", text: "Not on Daily Manpower that day" });
    if (!dm.exists) out.push({ k: "dm_not_started", level: "info", text: "Daily Manpower for this day is not started" });
    return out;
  }

  /* ---- HR's times at Accept (2026-12-09a, 2026-12-09b) ----
     Jeffrey, 9 Dec 2026: "let HR edit the time" — "in the approve or reject
     stage". 09a wrote a time in up to 8:15 as 8:00 AM; 09b undoes that on his
     word: "if its below 8:15 rule we accept so that we will have the exact
     time rather than editing it to 8am ... then we just compute in the
     payroll. since we have a rule already NO Morning report or afternoon no
     OT". So the phone's exact time goes in. Payroll counts late only after
     8:15 (from 8:00), and OT is paid only from signed OT forms, so an early
     time in never pays by itself. HR may type another time, or clear the box
     to leave that Daily Manpower cell as it is. */
  var SHIFT_IN_MIN = 8 * 60;
  var GRACE_IN_MIN = 8 * 60 + 15;

  function clockText(min) {
    var h = Math.floor(min / 60), m = min % 60;
    return (h % 12 === 0 ? 12 : h % 12) + ":" + String(m).padStart(2, "0") + " " + (h < 12 ? "AM" : "PM");
  }
  /* Late minutes payroll will count for this time in (hr-payroll-sheet.js
     lateForRow): after 8:15 from 8:00, after 1:15 PM from 1:00. */
  function lateMinutes(clock) {
    var m = clockMinutes(clock);
    if (m == null) return 0;
    if (m > GRACE_IN_MIN && m < 12 * 60) return m - SHIFT_IN_MIN;
    if (m > 13 * 60 + 15) return m - 13 * 60;
    return 0;
  }
  function has(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  /* A time HR types without AM/PM reads the way a work day runs
     (2026-12-09c): on 8 Dec "5:00" in a time-out box was saved as 5:00 AM.
     Time out 1:00–11:59 → PM; time in 1:00–5:59 → PM (an afternoon start);
     12 is noon; 13:00–23:59 and anything with AM/PM stays as typed. */
  function typedMinutes(typed, f) {
    var m = clockMinutes(typed);
    if (m == null) return null;
    if (/[ap]\.?\s*m|nn/i.test(str(typed))) return m;
    var h = Math.floor(m / 60);
    if (f === "out" ? (h >= 1 && h <= 11) : (h >= 1 && h <= 5)) return m + 12 * 60;
    return m;
  }

  function otTimes(g) {
    return { in: g.otIn ? clockOf(timeOf(g.otIn)) : "", out: g.otOut ? clockOf(timeOf(g.otOut)) : "" };
  }

  /* What Accept writes. Only empty cells, unless HR chose the phone time
     for a cell that already has a different time. opts (2026-12-09a):
       edit   {in, out} HR typed in the Accept boxes; "" = leave the cell */
  function planAccept(g, dm, choice, opts) {
    var o = opts || {};
    if (g.otOnly) {
      return { want: {}, set: {}, kept: {}, conflicts: [], punched: {}, proposed: {}, edited: {}, errors: [], lateMin: 0, ot: otTimes(g) };
    }
    var punched = { in: g.firstIn ? clockOf(timeOf(g.firstIn)) : "", out: g.lastOut ? clockOf(timeOf(g.lastOut)) : "" };
    var proposed = { in: punched.in, out: punched.out };
    var want = { in: proposed.in, out: proposed.out };
    var edited = {}, errors = [];
    ["in", "out"].forEach(function (f) {
      if (!has(o.edit, f)) return;
      var typed = str(o.edit[f]).trim();
      if (typed === proposed[f]) return;
      var m = typed ? typedMinutes(typed, f) : null;
      if (m != null && m === clockMinutes(proposed[f])) return;
      edited[f] = true;
      if (!typed) { want[f] = ""; return; }
      if (m == null) { errors.push((f === "in" ? "Time in" : "Time out") + ": type a time like 8:00 AM or 5:00 PM"); want[f] = ""; return; }
      want[f] = clockText(m);
    });
    var set = {}, kept = {}, conflicts = [];
    ["in", "out"].forEach(function (f) {
      if (!want[f]) return;
      var have = str(dm && dm[f]).trim();
      if (!have) { set[f] = want[f]; return; }
      if (sameClock(have, want[f])) return;
      conflicts.push({ f: f, have: have, phone: want[f] });
      if (choice && choice[f] === "phone") set[f] = want[f];
      else kept[f] = have;
    });
    return {
      want: want, set: set, kept: kept, conflicts: conflicts,
      punched: punched, proposed: proposed, edited: edited, errors: errors, ot: otTimes(g),
      lateMin: lateMinutes(set.in || (kept.in == null ? want.in : "")),
    };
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
    if (!S.ui.tc) S.ui.tc = { date: "", rows: [], photos: {}, loadedFor: "", loading: false, error: "", site: "", show: "waiting", choice: {}, edit: {} };
    if (!S.ui.tc.edit) S.ui.tc.edit = {};
    return S.ui.tc;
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
        if (!res.ok) throw new Error(j.error || "The time clock did not answer (" + res.status + ").");
        return j;
      });
    });
  }

  function load(host, date) {
    var S = bindStore(host);
    var tc = state(S);
    tc.date = date;
    tc.loading = true;
    tc.error = "";
    rerender(host);
    return api({ action: "list", from: date, to: date }).then(function (j) {
      if (tc.date !== date) return;
      tc.rows = j.rows || [];
      tc.photos = j.photos || {};
      tc.loadedFor = date;
      tc.loading = false;
      rerender(host);
    }).catch(function (err) {
      if (tc.date !== date) return;
      tc.loading = false;
      tc.error = err.message;
      rerender(host);
    });
  }

  function projectFor(host, S, name) {
    if (!name) return null;
    if (typeof host.projectByName === "function") {
      try { var p = host.projectByName(name); if (p) return p; } catch (e) { /* fall through */ }
    }
    var want = str(name).trim().toLowerCase();
    var all = S.projects || {};
    for (var k in all) {
      if (all[k] && str(all[k].name).trim().toLowerCase() === want) return all[k];
    }
    /* 2026-12-08o: an old name ("ADMINS", "Tawason") finds the pin of the
       project Jeffrey's alias list says it means */
    var pin = host.paySiteForPin || (typeof paySiteForPin === "function" ? paySiteForPin : null);
    if (typeof pin === "function") {
      var meant = str(pin(name));
      if (meant && meant.toLowerCase() !== want) return projectFor(host, S, meant);
    }
    return null;
  }

  /* Where the person works that day, as Daily Manpower has it. */
  function contextFor(host, S, g, today) {
    var emp = (S.employees || {})[g.empId] || null;
    var rec = typeof host.dailyGet === "function" ? host.dailyGet(g.date) : null;
    var site = g.project || "";
    try {
      if (emp && typeof host.dailySiteOf === "function") {
        site = host.dailySiteOf(rec || (typeof host.dailyBlank === "function" ? host.dailyBlank(g.date) : { date: g.date, rows: {} }), emp) || site;
      }
    } catch (e) { /* keep the 201 project */ }
    var raw = rec && rec.rows ? rec.rows[g.empId] : null;
    var shown = raw;
    try { if (rec && emp && typeof host.dailyRow === "function") shown = host.dailyRow(rec, emp); } catch (e) { /* raw row */ }
    var pj = projectFor(host, S, site);
    return {
      emp: emp,
      site: site || "Unassigned",
      pin: pj && okLatLng(num(pj.lat), num(pj.lng)) ? { lat: num(pj.lat), lng: num(pj.lng), radius: num(pj.radius) || DEFAULT_RADIUS_M } : null,
      dm: { exists: !!rec, onDay: !!raw, in: str(raw && raw.in), out: str(raw && raw.out), s: str(shown && shown.s) },
      today: today,
      photo201: emp ? !!photo201Of(host, emp) : null,
    };
  }

  /* The box HR edits before Accept (2026-12-09a). */
  function timeBox(g, f, tc) {
    var p = g.plan;
    var typed = has((tc.edit || {})[g.key], f) ? str(tc.edit[g.key][f]) : p.proposed[f];
    var notes = [];
    if (p.edited[f]) notes.push('<span class="lbl">Edited by HR' + (p.want[f] ? ": <b>" + esc(p.want[f]) + "</b>" : " — this cell is left as it is") + " · phone " + esc(p.punched[f] || "none") + "</span>");
    if (f === "in" && p.lateMin > 0) notes.push('<span class="pill warn" style="white-space:normal;display:inline-block">Late ' + p.lateMin + " min on payroll</span>");
    return '<div style="margin-top:6px"><label class="lbl" style="display:block">' + (f === "in" ? "Time in" : "Time out") + " to Daily Manpower</label>"
      + '<input data-tc-time="' + esc(g.key) + '" data-tc-field="' + f + '" value="' + esc(typed) + '" placeholder="type a time" title="Clear it to leave this Daily Manpower cell as it is" inputmode="text" autocomplete="off" style="width:104px">'
      + (notes.length ? '<div style="margin-top:3px;max-width:220px;line-height:1.35">' + notes.join("<br>") + "</div>" : "")
      + "</div>";
  }
  /* What an accepted day wrote, from the punch's applied record. */
  function wroteLine(g, f) {
    if (g.status !== "Accepted" && !g.otOnly) return "";
    var hit = g.punches.filter(function (p) { return !isOtPunch(p) && p.status === "Accepted" && p.applied && p.applied.set; }).pop();
    if (!hit) return "";
    var v = str(hit.applied.set[f]);
    var keptV = hit.applied.kept ? str(hit.applied.kept[f]) : "";
    if (v) return '<div class="lbl" style="margin-top:4px">Daily Manpower got <b>' + esc(v) + "</b>" + (hit.applied.edited && hit.applied.edited[f] ? " (HR edited)" : "") + "</div>";
    if (keptV) return '<div class="lbl" style="margin-top:4px">Daily Manpower kept <b>' + esc(keptV) + "</b></div>";
    return "";
  }

  function flagHtml(f) {
    var cls = f.level === "bad" ? "crit" : f.level === "warn" ? "warn" : "mut";
    return '<span class="pill ' + cls + '" style="white-space:normal;margin:2px 4px 2px 0;display:inline-block">' + esc(f.text) + "</span>";
  }

  function punchCell(p, photos) {
    if (!p) return '<span class="lbl">—</span>';
    var url = photos[p.photo_path] || "";
    var lat = num(p.lat), lng = num(p.lng);
    return '<div style="display:flex;gap:8px;align-items:flex-start">'
      + (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener" title="Open the picture"><img src="' + esc(url) + '" alt="" style="width:64px;height:85px;object-fit:cover;border-radius:6px;border:1px solid var(--line,#ddd)"></a>' : '<span class="lbl">no picture</span>')
      + '<div style="white-space:nowrap"><b style="font-size:15px">' + esc(clockOf(timeOf(p))) + "</b>"
      + (isOffline(p) ? '<br><span class="lbl" title="Made with no signal; the picture time counts">no signal · sent ' + esc(clockOf(p.punched_at)) + "</span>" : "")
      + (p.status === "Accepted" ? ' <span class="pill ok">accepted</span>' : p.status === "Rejected" ? ' <span class="pill mut">rejected</span>' : "")
      + (okLatLng(lat, lng) ? '<br><a href="' + esc(mapUrl(lat, lng)) + '" target="_blank" rel="noopener">Map</a>' + (num(p.accuracy_m) != null ? ' <span class="lbl">±' + Math.round(num(p.accuracy_m)) + " m</span>" : "") : '<br><span class="lbl">no GPS</span>')
      + "</div></div>";
  }

  function otCell(g, photos) {
    if (!g.otIn && !g.otOut) return '<span class="lbl">—</span>';
    var part = function (label, p) {
      var next = p && dayOf(timeOf(p)) > g.date ? ' <span class="lbl">after midnight</span>' : "";
      return '<div style="margin-bottom:6px"><span class="lbl">' + label + next + "</span>" + (p ? punchCell(p, photos) : '<div class="lbl">not tapped</div>') + "</div>";
    };
    return part("OT in", g.otIn) + part("OT out", g.otOut) + '<span class="lbl">for checking the OT report only</span>';
  }

  /* The 201 photo, for HR to compare with the selfie. In order: an image kept
     on the 201 record, a file on the checklist's Photo row, then the Drive
     link in photoLink (a Drive thumbnail shows only to a browser signed in to
     Google with access; otherwise the link opens it). */
  function driveId(url) {
    var m = /drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=|thumbnail\?id=)([A-Za-z0-9_-]{10,})/.exec(str(url))
      || /docs\.google\.com\/uc\?(?:export=\w+&)?id=([A-Za-z0-9_-]{10,})/.exec(str(url));
    return m ? m[1] : "";
  }
  function photo201(emp, files) {
    if (!emp) return null;
    var inline = [emp.photo, emp.photoData].filter(function (v) { return /^data:image\//i.test(str(v)); })[0];
    if (inline) return { src: inline, href: "" };
    var list = (files || []).map(function (f) { return str(f && (f.url || f)); }).filter(Boolean);
    if (emp.photoLink) list.push(str(emp.photoLink));
    for (var i = 0; i < list.length; i++) {
      var u = list[i];
      if (/^\/\.netlify\/functions\/files\?path=/.test(u) && !/\.(pdf|heic|heif)(?:$|&)/i.test(decodeURIComponent(u))) return { src: u, href: u };
      var id = driveId(u);
      if (id) return { src: "https://drive.google.com/thumbnail?id=" + encodeURIComponent(id) + "&sz=w240", href: u };
    }
    return list.length && /^https?:\/\//i.test(list[0]) ? { src: "", href: list[0] } : null;
  }
  function photo201Of(host, emp) {
    /* 2026-12-08m: the face saved on 201 Photos comes first */
    var face = String((emp && emp.face) || "");
    if (/^\/\.netlify\/functions\/files\?path=[A-Za-z0-9._%\-\/]+$/.test(face)) return { src: face, href: face };
    var files = [];
    try {
      var slot = emp && emp.docs && emp.docs.photo;
      if (slot) {
        files = typeof host.docFiles === "function" ? host.docFiles(slot)
          : [slot.link].concat(Array.isArray(slot.links) ? slot.links : []).filter(Boolean);
      }
    } catch (e) { files = []; }
    return photo201(emp, files);
  }
  function photo201Cell(ph) {
    if (!ph) return '<span class="lbl">no 201 photo</span>';
    var open = ph.href ? '<a href="' + esc(ph.href) + '" target="_blank" rel="noopener noreferrer">Open 201 photo</a>' : "";
    if (!ph.src) return open;
    /* a picture this browser cannot load (Drive without a Google sign-in) becomes the link's text */
    var img = '<img src="' + esc(ph.src) + '" alt="201 photo" referrerpolicy="no-referrer" style="width:64px;height:85px;object-fit:cover;border-radius:6px;border:1px solid var(--line,#ddd)"'
      + " onerror=\"this.outerHTML='" + (ph.href ? "Open 201 photo" : "201 photo did not load") + "'\">";
    return ph.href ? '<a href="' + esc(ph.href) + '" target="_blank" rel="noopener noreferrer" title="Open the 201 photo">' + img + "</a>" : img;
  }

  function clockLink(host) {
    var o = host && host.location && host.location.origin;
    return o && /corcondev-hr/i.test(o) ? o + "/clock" : LIVE_CLOCK;
  }

  /* The A4 poster for the site: scan, allow location, pick your name, selfie, tap. */
  function posterHtml(link, qrSvg, site, head) {
    var steps = [
      ["Scan this code with your phone camera.", "I-scan kini gamit ang camera sa imong phone."],
      ["Allow location and camera when the phone asks.", "Tugoti ang location ug camera kung mangutana ang phone."],
      ["Pick your name.", "Pilia ang imong ngalan."],
      ["Take a picture of your face.", "Kuhai og litrato ang imong nawong."],
      ["Tap Time in or Time out. For overtime, OT in or OT out.", "Pindota ang Time in o Time out. Kung overtime, OT in o OT out."],
    ];
    /* One A4 page with the letterhead and a site name (2026-12-08j: five
       steps and the no-signal box, so the QR is 72 mm and the spacing tight). */
    return (head || "")
      + '<div class="tc-poster" style="text-align:center;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111">'
      + '<div style="font-size:30pt;font-weight:800;letter-spacing:.02em;margin:4mm 0 0">TIME IN / TIME OUT</div>'
      + '<div style="font-size:13pt;font-style:italic;color:#444;margin:1mm 0 0">Pag-time in ug pag-time out gamit ang imong phone</div>'
      + (site ? '<div style="font-size:17pt;font-weight:700;margin:2.5mm 0 0">' + esc(site) + "</div>" : "")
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
      + "<b>No signal at the site?</b> Add this page to your Home Screen, then open it from the Home Screen once where there is signal. "
      + "After that it opens with no signal, still takes your location, and sends your punch when the signal is back. The time of your picture is what counts."
      + "<br><i>Walay signal sa site? I-add kini nga page sa imong Home Screen, dayon ablihi gikan sa Home Screen kausa kung naay signal. "
      + "Pagkahuman, maabli kini bisan walay signal, makuha gihapon ang lokasyon, ug ma-send ang punch inig balik sa signal. Ang oras sa imong litrato ang maihap.</i></div>"
      + '<div style="margin-top:2.5mm;text-align:center">'
      + "Your photo, location and time are used for attendance and payroll only (Data Privacy Act of 2012)."
      + "<br><i>Ang imong litrato, lokasyon ug oras gamiton lang para sa attendance ug payroll.</i></div></div>"
      + "</div>";
  }

  function printPoster(host, site) {
    var qr = host.hrQr;
    if (!qr || typeof qr.svg !== "function") { toast(host, "The QR maker did not load. Reload the portal and try again.", "err"); return false; }
    var link = clockLink(host);
    var head = typeof host.pfHead === "function" ? host.pfHead() : "";
    var body = posterHtml(link, qr.svg(link, { px: 272, title: "QR code: " + link }), str(site).trim(), head); /* 72 mm */
    if (typeof host.printDoc === "function") return host.printDoc("", body, "timeclock-poster");
    toast(host, "Printing is not available on this screen.", "err");
    return false;
  }

  function groupsFor(host, S, tc, today) {
    return groupPunches(tc.rows).map(function (g) {
      var ctx = contextFor(host, S, g, today);
      g.ctx = ctx;
      g.flags = flagsFor(g, ctx);
      g.plan = planAccept(g, ctx.dm, tc.choice[g.key], { edit: (tc.edit || {})[g.key] });
      return g;
    });
  }

  function viewHtml(host, S) {
    var tc = state(S);
    var today = todayManila();
    if (!tc.date) tc.date = today;
    var link = clockLink(host);
    var qr = host.hrQr && typeof host.hrQr.svg === "function" ? host.hrQr.svg(link, { px: 132, title: "QR code: " + link }) : "";
    var projNames = Object.keys(S.projects || {}).map(function (k) { return S.projects[k]; })
      .filter(function (p) { return p && str(p.status || "Active") === "Active" && p.name; })
      .map(function (p) { return str(p.name); }).sort();
    var groups = tc.loadedFor === tc.date ? groupsFor(host, S, tc, today) : [];
    var sites = {};
    groups.forEach(function (g) { sites[g.ctx.site] = (sites[g.ctx.site] || 0) + 1; });
    var shown = groups.filter(function (g) {
      if (tc.site && g.ctx.site !== tc.site) return false;
      if (tc.show === "waiting") return g.status === "New";
      if (tc.show === "accepted") return g.status === "Accepted";
      if (tc.show === "rejected") return g.status === "Rejected";
      return true;
    });
    var unpinned = Object.keys(S.projects || {}).map(function (k) { return S.projects[k]; }).filter(function (p) {
      return p && str(p.status || "Active") === "Active" && !okLatLng(num(p.lat), num(p.lng));
    });

    var h = '<div class="card"><div class="card-h"><h3>Phone Time Clock</h3><div class="sp">'
      + '<span class="lbl">punches wait here until HR accepts them</span></div></div><div class="card-b stack">'
      + '<div class="note">Workers open <b>' + esc(link) + '</b> on their phone, pick their name, take a selfie and tap Time in or Time out. For overtime they tap OT in and OT out: those check the OT reports (OT Reports → Match with phone) and never fill Daily Manpower or pay. '
      + 'The employee number fills itself from the 201 file, so <b>check each selfie against the 201 photo</b> before you Accept. '
      + 'A punch needs a location. With no signal it waits on the phone and counts at the time of the picture; a changed phone clock is flagged red. '
      + 'The time is the server\'s, not the phone\'s. <b>Nothing here reaches Daily Manpower or payroll until you press Accept</b>, and Accept fills only an empty time in / time out.</div>'
      + '<div class="lbl" id="tc-backup">Selfie backup: checking…</div>'
      + '<div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center">'
      + (qr ? '<div title="Workers can scan this off the screen" style="line-height:0">' + qr + "</div>" : "")
      + '<div style="display:flex;flex-direction:column;gap:8px;align-items:flex-start">'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-tc-copy="' + esc(link) + '">Copy the workers\' link</button>'
      + '<a class="btn sm" href="' + esc(link) + '" target="_blank" rel="noopener">Open it</a></div>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><input data-tc-poster-site list="tc-poster-sites" placeholder="Site name on the poster (optional)" value="' + esc(tc.posterSite || "") + '" style="min-width:240px">'
      + '<datalist id="tc-poster-sites">' + projNames.map(function (n) { return '<option value="' + esc(n) + '">'; }).join("") + "</datalist>"
      + '<button class="btn sm pri" data-tc-poster>Print the QR poster</button></div>'
      + '<span class="lbl">one link and one QR for every site: post it where the crew gathers</span></div></div>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">'
      + '<span style="flex:1"></span>'
      + '<button class="btn sm" data-tc-day="-1" title="Day before">◀</button>'
      + '<input type="date" data-tc-date value="' + esc(tc.date) + '" max="' + esc(today) + '">'
      + '<button class="btn sm" data-tc-day="1" title="Next day"' + (tc.date >= today ? " disabled" : "") + '>▶</button>'
      + '<select data-tc-site><option value="">All sites</option>' + Object.keys(sites).sort().map(function (s) {
          return '<option value="' + esc(s) + '"' + (tc.site === s ? " selected" : "") + ">" + esc(s) + " (" + sites[s] + ")</option>";
        }).join("") + "</select>"
      + '<select data-tc-show>' + [["waiting", "Waiting"], ["accepted", "Accepted"], ["rejected", "Rejected"], ["all", "All"]].map(function (o) {
          return '<option value="' + o[0] + '"' + (tc.show === o[0] ? " selected" : "") + ">" + o[1] + "</option>";
        }).join("") + "</select>"
      + '<button class="btn sm" data-tc-refresh>Refresh</button></div>'
      + (unpinned.length
          ? '<div class="note" style="border-left-color:var(--warn)"><b>' + unpinned.length + " active project" + (unpinned.length === 1 ? " has" : "s have")
            + ' no map pin</b>, so punches there cannot be checked against the site: ' + esc(unpinned.map(function (p) { return p.name; }).join(", "))
            + '. Paste each pin in <a href="#" data-nav="settings">Settings → Projects</a>.</div>'
          : "")
      + "</div></div>";

    if (tc.loading) h += '<div class="card"><div class="card-b">Loading punches for ' + esc(tc.date) + "…</div></div>";
    else if (tc.error) h += '<div class="card"><div class="card-b"><div class="note" style="border-left-color:var(--crit)">' + esc(tc.error) + "</div></div></div>";
    else if (!shown.length) {
      h += '<div class="card"><div class="card-b">' + (groups.length ? "Nothing " + esc(tc.show === "all" ? "" : tc.show) + " for this filter." : "No phone punches on " + esc(tc.date) + ".") + "</div></div>";
    }

    var bySite = {};
    shown.forEach(function (g) { (bySite[g.ctx.site] = bySite[g.ctx.site] || []).push(g); });
    Object.keys(bySite).sort().forEach(function (site) {
      var list = bySite[site].sort(function (a, b) { return a.name.localeCompare(b.name); });
      h += '<div class="card"><div class="card-h"><h3>' + esc(site) + '</h3><div class="sp"><span class="lbl">' + list.length + " " + (list.length === 1 ? "person" : "people") + "</span></div></div>"
        + '<div class="tw"><table><thead><tr><th>Name</th><th>201 photo</th><th>Time in</th><th>Time out</th><th>Overtime</th><th>Daily Manpower now</th><th>Flags</th><th></th></tr></thead><tbody>';
      list.forEach(function (g) {
        var dm = g.ctx.dm;
        var choice = tc.choice[g.key] || {};
        /* only while waiting: an accepted day's choice is made (2026-12-09a) */
        var conflictHtml = (g.status === "New" ? g.plan.conflicts : []).map(function (c) {
          return '<div style="margin-top:4px"><label class="lbl">' + (c.f === "in" ? "Time in" : "Time out") + ' differs:</label> '
            + '<select data-tc-choice="' + esc(g.key) + '" data-tc-field="' + c.f + '">'
            + '<option value="keep"' + (choice[c.f] !== "phone" ? " selected" : "") + ">Keep " + esc(c.have) + "</option>"
            + '<option value="phone"' + (choice[c.f] === "phone" ? " selected" : "") + ">Use " + esc(c.phone) + "</option></select></div>";
        }).join("");
        var actions = "";
        if (g.status === "New") {
          actions = '<button class="btn sm pri" data-tc-accept="' + esc(g.key) + '">Accept</button> '
            + '<button class="btn sm" data-tc-reject="' + esc(g.key) + '">Reject</button>';
        } else if (g.status === "Rejected") {
          actions = '<button class="btn sm" data-tc-reopen="' + esc(g.key) + '">Reopen</button>';
        } else {
          var last = g.punches.filter(function (p) { return p.status === "Accepted"; }).pop();
          actions = '<span class="lbl">Accepted' + (last && decidedWho(last) ? " by " + esc(decidedWho(last)) : "") + "</span>";
        }
        h += "<tr><td class=\"nm\">" + esc(g.name) + (g.empNo ? '<br><span class="lbl">' + esc(g.empNo) + "</span>" : "") + "</td>"
          + "<td>" + photo201Cell(photo201Of(host, g.ctx.emp)) + "</td>"
          + "<td>" + punchCell(g.firstIn, tc.photos) + (g.status === "New" && !g.otOnly ? timeBox(g, "in", tc) : wroteLine(g, "in")) + "</td>"
          + "<td>" + punchCell(g.lastOut, tc.photos) + (g.status === "New" && !g.otOnly ? timeBox(g, "out", tc) : wroteLine(g, "out")) + "</td>"
          + "<td>" + otCell(g, tc.photos) + "</td>"
          + "<td>" + (dm.exists ? (dm.onDay ? "In <b>" + esc(dm.in || "—") + "</b> · Out <b>" + esc(dm.out || "—") + "</b><br><span class=\"lbl\">" + esc(dm.s || "") + "</span>" : '<span class="lbl">not on the day</span>') : '<span class="lbl">day not started</span>')
          + conflictHtml + "</td>"
          + "<td>" + (g.flags.length ? g.flags.map(flagHtml).join("") : '<span class="pill ok">no flags</span>') + "</td>"
          + '<td style="white-space:nowrap">' + actions + "</td></tr>";
      });
      h += "</tbody></table></div></div>";
    });
    return h;
  }

  function decidedWho(row) {
    if (!row) return "";
    if (row.operator_name && row.login_email) return row.operator_name + " · " + row.login_email;
    return row.operator_name || row.decided_by || "";
  }

  function paintBackup(host) {
    var doc = host && host.document;
    var el = doc && doc.getElementById("tc-backup");
    if (!el) return;
    var fetchFn = host.fetch || (typeof fetch === "function" ? fetch : null);
    if (!fetchFn) {
      el.textContent = "Selfie backup: unavailable";
      return;
    }
    fetchFn("/.netlify/functions/time-clock", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ action: "backup-status" }),
    }).then(function (res) { return res.json(); }).then(function (j) {
      if (!j || j.degraded || j.configured === false) {
        el.textContent = "Selfie backup: not running. Photos stay in the time-clock bucket.";
        return;
      }
      var when = j.lastAt ? new Date(j.lastAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" }) : "not yet";
      el.textContent = "Selfie backup: last " + when + " · " + (j.backedUp || 0) + " backed up / " + (j.total || 0) + " selfies. Nothing is deleted.";
    }).catch(function () {
      el.textContent = "Selfie backup: could not check.";
    });
  }

  /* ---- Accept / Reject ---- */
  function findGroup(host, key) {
    var S = bindStore(host);
    var tc = state(S);
    var hit = groupsFor(host, S, tc, todayManila()).filter(function (g) { return g.key === key; })[0];
    return { S: S, tc: tc, g: hit || null };
  }

  function writeDaily(host, S, g, set) {
    var names = Object.keys(set);
    if (!names.length) return Promise.resolve(false);
    if (typeof host.dailySave !== "function" || typeof host.dailyGet !== "function") {
      return Promise.reject(new Error("Daily Manpower is not loaded. Reload the portal and try again."));
    }
    try {
      var actor = typeof host.hrActor === "function" ? host.hrActor() : null;
      if (typeof host.dailyInOutLocked === "function" && host.dailyInOutLocked(actor)) {
        return Promise.reject(new Error("Your account may not change time in / time out on Daily Manpower. Ask HR or admin to accept."));
      }
    } catch (e) { /* no actor check available */ }
    var base = host.dailyGet(g.date);
    if (!base) {
      return Promise.reject(new Error("Daily Manpower for " + g.date + " is not started yet. Open that day on Daily Manpower first, then accept."));
    }
    var rec = typeof host.clone === "function" ? host.clone(base) : JSON.parse(JSON.stringify(base));
    if (typeof host.persistRosterOnDay === "function") host.persistRosterOnDay(rec);
    var row = rec.rows && rec.rows[g.empId];
    if (!row) {
      return Promise.reject(new Error(g.name + " is not on Daily Manpower for " + g.date + ". Add them to that day first, then accept."));
    }
    /* 2026-12-09f: each time written is stamped with its punch, so Daily
       Manpower keeps it locked (hr-dm-lock.js); changing it needs a reason. */
    var lock = (typeof globalThis !== "undefined" && globalThis.hrDmLock) || host.hrDmLock || null;
    var punchIds = { in: g.firstIn ? g.firstIn.id : "", out: g.lastOut ? g.lastOut.id : "" };
    rec.rows[g.empId] = lock ? lock.stampRow(row, set, punchIds) : Object.assign({}, row, set);
    return Promise.resolve(host.dailySave(rec, "phone time clock — HR accepted " + g.name + " (" + names.map(function (f) { return (f === "in" ? "time in " : "time out ") + set[f]; }).join(", ") + ")"))
      .then(function () { return true; });
  }

  function accept(host, key) {
    var f = findGroup(host, key);
    if (!f.g || f.g.status !== "New") return Promise.resolve(false);
    var g = f.g;
    var plan = g.plan;
    if (plan.errors.length) { toast(host, g.name + ": " + plan.errors.join("; "), "err"); return Promise.resolve(false); }
    var ids = g.waiting.map(function (p) { return p.id; });
    return writeDaily(host, f.S, g, plan.set).then(function (wrote) {
      return api({
        action: "decide",
        ids: ids,
        status: "Accepted",
        applied: {
          date: g.date, empId: g.empId, set: plan.set, kept: plan.kept, wroteDaily: wrote,
          punched: plan.punched, proposed: plan.proposed, edited: plan.edited, lateMin: plan.lateMin, ot: plan.ot,
        },
      });
    }).then(function (j) {
      mergeRows(f.tc, j.rows || []);
      if (f.tc.edit) delete f.tc.edit[key];
      var bits = Object.keys(plan.set).map(function (k) { return (k === "in" ? "time in " : "time out ") + plan.set[k]; });
      if (g.otOnly) {
        toast(host, g.name + ": overtime times accepted. Daily Manpower is unchanged; check them in OT Reports → Match with phone", "ok");
        rerender(host);
        return true;
      }
      toast(host, g.name + ": accepted" + (bits.length ? " — Daily Manpower now has " + bits.join(" and ") : " — Daily Manpower already had these times")
        + (plan.lateMin > 0 && plan.set.in ? " (late " + plan.lateMin + " min)" : ""), "ok");
      rerender(host);
      return true;
    }).catch(function (err) {
      toast(host, err.message, "err");
      return false;
    });
  }

  function decideOnly(host, key, status) {
    var f = findGroup(host, key);
    if (!f.g) return Promise.resolve(false);
    var from = status === "New" ? "Rejected" : "New";
    var ids = f.g.punches.filter(function (p) { return p.status === from; }).map(function (p) { return p.id; });
    if (!ids.length) return Promise.resolve(false);
    return api({ action: "decide", ids: ids, status: status }).then(function (j) {
      mergeRows(f.tc, j.rows || []);
      toast(host, f.g.name + ": " + (status === "Rejected" ? "rejected — nothing goes to Daily Manpower" : "back to waiting"), "ok");
      rerender(host);
      return true;
    }).catch(function (err) {
      toast(host, err.message, "err");
      return false;
    });
  }

  function mergeRows(tc, rows) {
    var by = {};
    rows.forEach(function (r) { by[r.id] = r; });
    tc.rows = tc.rows.map(function (r) { return by[r.id] ? Object.assign({}, r, by[r.id]) : r; });
  }

  function waitingCount(S) {
    var tc = S.ui && S.ui.tc;
    if (!tc || !tc.rows || tc.loadedFor !== tc.date) return 0;
    return groupPunches(tc.rows).filter(function (g) { return g.status === "New"; }).length;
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
      var after = nav.querySelector('[data-nav="daily"]');
      if (after && after.parentNode) after.parentNode.insertBefore(btn, after.nextSibling);
      else nav.appendChild(btn);
    }
    var n = waitingCount(S);
    btn.className = "nav-i" + (S.ui && S.ui.view === VIEW ? " on" : "");
    btn.innerHTML = '<svg><use href="#i-clock"/></svg><span>Phone Time Clock</span>' + (n ? '<span class="cnt">' + n + "</span>" : "");
  }

  function bindClicks(host) {
    if (host.__hrTimeClockClicks) return;
    host.__hrTimeClockClicks = true;
    var doc = host.document;
    doc.addEventListener("click", function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest("[data-tc-copy],[data-tc-poster],[data-tc-day],[data-tc-refresh],[data-tc-accept],[data-tc-reject],[data-tc-reopen]") : null;
      if (!t) return;
      var S = bindStore(host);
      var tc = state(S);
      if (t.hasAttribute("data-tc-copy")) {
        var link = t.getAttribute("data-tc-copy");
        var nav = host.navigator;
        if (nav && nav.clipboard && nav.clipboard.writeText) {
          nav.clipboard.writeText(link).then(function () { toast(host, "Link copied: " + link, "ok"); }, function () { toast(host, link, "ok"); });
        } else toast(host, link, "ok");
        return;
      }
      if (t.hasAttribute("data-tc-poster")) {
        var box = doc.querySelector("[data-tc-poster-site]");
        tc.posterSite = box ? str(box.value).trim() : str(tc.posterSite);
        printPoster(host, tc.posterSite);
        return;
      }
      if (t.hasAttribute("data-tc-day")) {
        var next = addDays(tc.date || todayManila(), Number(t.getAttribute("data-tc-day")) || 0);
        if (next > todayManila()) return;
        load(host, next);
        return;
      }
      if (t.hasAttribute("data-tc-refresh")) { load(host, tc.date || todayManila()); return; }
      if (t.disabled) return;
      t.disabled = true;
      var done = function () { t.disabled = false; };
      if (t.hasAttribute("data-tc-accept")) accept(host, t.getAttribute("data-tc-accept")).then(done, done);
      else if (t.hasAttribute("data-tc-reject")) decideOnly(host, t.getAttribute("data-tc-reject"), "Rejected").then(done, done);
      else if (t.hasAttribute("data-tc-reopen")) decideOnly(host, t.getAttribute("data-tc-reopen"), "New").then(done, done);
    });
    doc.addEventListener("change", function (ev) {
      var t = ev.target;
      if (!t || !t.hasAttribute) return;
      var S = bindStore(host);
      var tc = state(S);
      if (t.hasAttribute("data-tc-date")) {
        var d = str(t.value).slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) load(host, d);
      } else if (t.hasAttribute("data-tc-poster-site")) {
        tc.posterSite = str(t.value).trim();
      } else if (t.hasAttribute("data-tc-site")) {
        tc.site = t.value;
        rerender(host);
      } else if (t.hasAttribute("data-tc-show")) {
        tc.show = t.value;
        rerender(host);
      } else if (t.hasAttribute("data-tc-time")) {
        var tk = t.getAttribute("data-tc-time");
        tc.edit[tk] = Object.assign({}, tc.edit[tk] || {});
        tc.edit[tk][t.getAttribute("data-tc-field")] = str(t.value);
        rerender(host);
      } else if (t.hasAttribute("data-tc-choice")) {
        var key = t.getAttribute("data-tc-choice");
        tc.choice[key] = Object.assign({}, tc.choice[key] || {});
        tc.choice[key][t.getAttribute("data-tc-field")] = t.value;
        rerender(host);
      }
    });
  }

  function attach(host) {
    host = host || (typeof window !== "undefined" ? window : null);
    if (!host || host.__hrTimeClockAttached) return apiObj;

    if (typeof host.renderNav === "function" && !host.renderNav._hrTimeClock) {
      var origNav = host.renderNav;
      host.renderNav = function () {
        var out = origNav.apply(this, arguments);
        try { ensureNav(host); } catch (e) { /* nav still drawn */ }
        return out;
      };
      host.renderNav._hrTimeClock = true;
    }
    if (typeof host.go === "function" && !host.go._hrTimeClock) {
      var origGo = host.go;
      host.go = function (view) {
        if (view === VIEW) {
          var S = bindStore(host);
          S.ui = S.ui || {};
          S.ui.view = VIEW;
          var tc = state(S);
          if (typeof host.scrollTo === "function") host.scrollTo(0, 0);
          load(host, tc.date || todayManila());
          return;
        }
        return origGo.apply(this, arguments);
      };
      host.go._hrTimeClock = true;
    }
    if (typeof host.render === "function" && !host.render._hrTimeClock) {
      var origRender = host.render;
      host.render = function () {
        var S = bindStore(host);
        if (S.ui && S.ui.view === VIEW) {
          if (typeof host.renderNav === "function") host.renderNav();
          if (typeof host.setCrumb === "function") host.setCrumb("Phone Time Clock", "Payroll");
          var view = host.document.getElementById("view");
          if (view) {
            try { view.innerHTML = viewHtml(host, S); paintBackup(host); }
            catch (err) { view.innerHTML = '<div class="card"><div class="card-b">The time clock screen did not draw: ' + esc(err && err.message) + "</div></div>"; }
          }
          if (typeof host.wire === "function") { try { host.wire(); } catch (e) { /* this screen wires itself */ } }
          return;
        }
        return origRender.apply(this, arguments);
      };
      host.render._hrTimeClock = true;
    }
    bindClicks(host);
    try { ensureNav(host); } catch (e) { /* drawn on the next renderNav */ }
    host.__hrTimeClockAttached = true;
    apiObj.attached = true;
    return apiObj;
  }

  var apiObj = {
    attached: false,
    attach: attach,
    DEFAULT_RADIUS_M: DEFAULT_RADIUS_M,
    clockMinutes: clockMinutes,
    clockOf: clockOf,
    contextFor: contextFor,
    projectFor: projectFor,
    isOffline: isOffline,
    isOtPunch: isOtPunch,
    KIND_LABEL: KIND_LABEL,
    timeOf: timeOf,
    dayOf: dayOf,
    flagsFor: flagsFor,
    groupPunches: groupPunches,
    mapUrl: mapUrl,
    metersBetween: metersBetween,
    parsePin: parsePin,
    photo201: photo201,
    posterHtml: posterHtml,
    clockLink: clockLink,
    LIVE_CLOCK: LIVE_CLOCK,
    pinError: pinError,
    pinText: pinText,
    planAccept: planAccept,
    gpsSlack: gpsSlack,
    lateMinutes: lateMinutes,
    typedMinutes: typedMinutes,
    sameClock: sameClock,
    todayManila: todayManila,
    viewHtml: viewHtml,
  };
  return apiObj;
});
