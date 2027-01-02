"use strict";

/**
 * The staff door of the second HR site (2026-12-30).
 *
 * Jeffrey, 30 Dec 2026: "The second hr sites should also be where our
 * handbooks and other training modules are ?", "And also the qr codes for
 * reporting time in out etc . So that other hr staff can access", and "Next
 * year i want all our staff in office to take exams specific to roles and
 * updated trainings and IQ tests".
 *
 * A module is a document of the onboarding library (collection resources), an
 * exam is one of the exam bank (collection exams). HR turns one on for staff by
 * giving it a `staff` part:
 *   { on, who: "office" | "all" | "positions", positions: [], round, due,
 *     sign (modules), quiz: <exam id> (modules) }
 * `round` names the year or batch. A new round asks everybody again; so does a
 * new file under a module that is signed.
 *
 * Staff sign in with their employee number and a PIN they choose from a
 * one-time code HR prints. The staff cookie is signed with its own key, so it
 * can never pass as an HR sign-in.
 */

const crypto = require("crypto");
const hire = require("./hire");
const clock = require("./time-clock");
const { hashPin, verifyPin } = require("./hr-operator");
const { formatManilaDate } = require("./manila");
const { cookieSecure, parseCookieHeader, sessionSecret, signSession, verifySession } = require("./session");

const COOKIE = "hr_staff";
/* Only the staff function gets the cookie, so an anonymous message sent from
   the same site (/desk) can never carry it. */
const COOKIE_PATH = "/api/staff";
const PASS_MS = 10 * 60 * 1000;
const SESSION_MS = 12 * 3600 * 1000;
const SETUP_DAYS = 30;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const PIN_RE = /^\d{6}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{24,64}$/;
const WHO = ["office", "all", "positions"];

const NOTICE = Object.freeze({
  version: "staff-2026-12-30",
  text: "Corro Construction Development and Trade Corporation keeps your answers, your score and the time you took, to plan training and to keep your 201 file. Only HR and management can see them. You may ask HR to see or correct your data (Republic Act 10173, Data Privacy Act of 2012).",
});

function str(v) { return v == null ? "" : String(v); }
function line(v, max) { return str(v).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max || 200); }
function fail(status, code, error) { return { status: status, error: { code: code, error: error } }; }
function number(v) { return str(v).replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, ""); }
function job(v) { return line(v, 120).toUpperCase(); }
function newId(p) { return p + crypto.randomBytes(12).toString("hex"); }
function setupHash(t) { const v = str(t).trim(); return TOKEN_RE.test(v) ? crypto.createHash("sha256").update("hr-staff:" + v).digest("hex") : ""; }

/* ---- who is staff ---- */

/* Office staff: everyone at work who is not hired per project. */
function isOffice(e) { return !/project[-\s]?based/i.test(str(e.status)); }
function activeStaff(employees, opts) {
  const o = opts || {};
  const dead = o.tombstones || {}, sep = o.sepRoster || {};
  return (employees || []).filter(function (e) {
    if (!e || !e.id || dead[e.id] || str(e.deleted) === "true") return false;
    return clock.activeOn(e, sep[number(e.empNo)], o.today);
  });
}
function isHrStaff(e) { return /^hr$|human resource/i.test(str(e.dept).trim()) || /\bhr\b|human resource/i.test(str(e.position)); }

/* ---- what HR turned on ---- */

function cleanStaff(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  /* ref: kept under Documents to look up, with nothing to finish or sign */
  const ref = s.ref === true;
  return {
    on: s.on === true,
    ref: ref,
    who: WHO.indexOf(s.who) >= 0 ? s.who : "office",
    positions: (Array.isArray(s.positions) ? s.positions : []).map(job).filter(Boolean).slice(0, 80),
    round: line(s.round, 20),
    due: !ref && /^\d{4}-\d{2}-\d{2}$/.test(str(s.due)) ? s.due : "",
    sign: !ref && s.sign === true,
    quiz: ref ? "" : line(s.quiz, 80),
  };
}
function fits(staff, e) {
  if (!staff.on) return false;
  if (e === VIEWER || e === LOOKER) return true;
  if (staff.who === "all") return true;
  if (staff.who === "office") return isOffice(e);
  return staff.positions.indexOf(job(e.position)) >= 0;
}

function hasFile(r) { return !!(r.file && r.file.path && r.file.sha256); }
/* A link staff may open. HR's own file links need an HR sign-in, so no. A
   presentation opens on this site, not on the HR site. */
function staffLink(url) {
  const v = str(url).trim();
  const show = /^https:\/\/corcondev-hr\.netlify\.app\/(present#t=[A-Za-z0-9_-]{16,128})$/.exec(v);
  if (show) return "/" + show[1];
  return /^https:\/\/[^\s"'<>]+$/.test(v) && !/^https:\/\/corcondev-hr\./.test(v) ? v : "";
}
function quizOf(r, exams) {
  const id = cleanStaff(r.staff).quiz;
  const x = id && (exams || []).filter(function (e) { return e.id === id; })[0];
  if (!x) return id ? { error: "The quiz of this module is no longer on file." } : { quiz: null };
  const made = hire.examPayload(x);
  if (made.error || !made.payload.items.length) return { error: made.error || "The quiz of this module has no multiple choice questions." };
  const max = made.payload.items.length;
  const pass = Number(x.passing) > 0 ? Math.min(max, Number(x.passing)) : Math.ceil(max * 0.8);
  return { quiz: { id: x.id, items: made.payload.items, passing: pass, max: max } };
}
/* Why an item that is on cannot be shown, for HR. Empty when it is fine. */
function problem(kind, doc, exams) {
  if (kind === "exam") return doc.audience === "staff" && doc.ready === false ? "The questions are still waiting to be checked." : hire.examPayload(doc).error || "";
  if (doc.draft) return "This is still a draft. Upload the finished PDF first.";
  if (cleanStaff(doc.staff).sign && !hasFile(doc)) return "Upload the file first. A link can change, so it cannot be signed.";
  if (!hasFile(doc) && !staffLink(doc.link)) return "Add a file or a link first.";
  return quizOf(doc, exams).error || "";
}

function itemsOf(resources, exams) {
  const out = [];
  (resources || []).slice().sort(function (a, b) { return (Number(a.order) || 0) - (Number(b.order) || 0); }).forEach(function (r) { if (r.staff) out.push({ kind: "read", id: str(r.id), doc: r, staff: cleanStaff(r.staff) }); });
  (exams || []).filter(function (x) { return x.kind === "exam" && x.staff; }).sort(function (a, b) { return str(a.title).localeCompare(str(b.title)); }).forEach(function (x) { out.push({ kind: "exam", id: str(x.id), doc: x, staff: cleanStaff(x.staff) }); });
  return out.filter(function (i) { return i.staff.on && !problem(i.kind, i.doc, exams); });
}

/* The record that counts for an item now: this round, not set aside, and for a
   signed module, the same file. */
function recordFor(item, empId, records) {
  return (records || []).filter(function (r) {
    if (r.emp_id !== empId || r.kind !== item.kind || r.ref_id !== item.id || str(r.round) !== item.staff.round || r.retake) return false;
    return !(item.kind === "read" && item.staff.sign && str(r.sha256 || (r.payload || {}).sha256) !== str((item.doc.file || {}).sha256));
  })[0] || null;
}

/* ---- signing in ---- */

function staffSecret(secret) {
  const base = secret || sessionSecret();
  return base ? crypto.createHash("sha256").update("hr-staff-session:" + base).digest("hex") : "";
}
function cookieFor(access, now, event, secret) {
  const token = signSession({ kind: "staff", empId: access.emp_id, pv: access.pin_version, exp: now.getTime() + SESSION_MS }, staffSecret(secret));
  return COOKIE + "=" + encodeURIComponent(token) + "; Path=" + COOKIE_PATH + "; HttpOnly; SameSite=Strict; Max-Age=" + SESSION_MS / 1000 + (cookieSecure(event) ? "; Secure" : "");
}
function clearCookie(event) { return COOKIE + "=; Path=" + COOKIE_PATH + "; HttpOnly; SameSite=Strict; Max-Age=0" + (cookieSecure(event) ? "; Secure" : ""); }
function readCookie(event, secret) {
  const h = event.headers || {};
  const p = verifySession(parseCookieHeader(h.cookie || h.Cookie || "")[COOKIE], staffSecret(secret));
  return p && p.kind === "staff" && p.empId ? p : null;
}

/* Claude's view-only sign-in (lib/claude-view.js) opens every page as nobody on
   the 201. The same cookie, so signing in as staff replaces it. */
const VIEWER = Object.freeze({ id: "claude-view", name: "Claude (view only)", empNo: "", position: "View only", dept: "HR", project: "" });
/* Jeffrey or HR looking at the staff page from the HR portal, without an
   employee number. Nobody on the 201 either, so nothing can be filed as anyone. */
const LOOKER = Object.freeze({ id: "portal-look", name: "Staff page (view only)", empNo: "", position: "", dept: "", project: "" });
const DOOR_MS = 2 * 60 * 1000;
const VIEW_MS = 2 * 60 * 60 * 1000;
function viewCookie(now, event, secret, look) {
  const token = signSession({ kind: look ? "staff-look" : "staff-view", exp: now.getTime() + VIEW_MS }, staffSecret(secret));
  return COOKIE + "=" + encodeURIComponent(token) + "; Path=" + COOKIE_PATH + "; HttpOnly; SameSite=Strict; Max-Age=" + VIEW_MS / 1000 + (cookieSecure(event) ? "; Secure" : "");
}
/* Who is looking: Claude, someone from the HR portal, or nobody. */
function readViewCookie(event, now, secret) {
  const h = event.headers || {};
  const p = verifySession(parseCookieHeader(h.cookie || h.Cookie || "")[COOKIE], staffSecret(secret));
  if (!p || !(p.exp > now.getTime())) return null;
  return p.kind === "staff-view" ? VIEWER : p.kind === "staff-look" ? LOOKER : null;
}
/* The step over from the HR portal: short, because it is in an address. */
function newLookDoor(now, secret) { return signSession({ kind: "staff-look-door", exp: now.getTime() + DOOR_MS }, staffSecret(secret)); }
function readLookDoor(token, now, secret) {
  const p = verifySession(str(token), staffSecret(secret));
  return !!(p && p.kind === "staff-look-door" && p.exp > now.getTime());
}

/* Proof of who is signed in, for another function of this site. The page asks
   for it only when the person chooses to give their name. */
function newPass(e, now, secret) { return signSession({ kind: "staff-pass", empId: e.id, name: line(e.name, 160), exp: now.getTime() + PASS_MS }, staffSecret(secret)); }
function readPass(token, secret) {
  const p = verifySession(str(token), staffSecret(secret));
  return p && p.kind === "staff-pass" && p.empId ? { empId: p.empId, name: p.name } : null;
}

function pinProblem(pin) {
  const v = str(pin);
  if (!PIN_RE.test(v)) return "Choose a PIN of 6 numbers.";
  if (/^(\d)\1{5}$/.test(v) || "01234567890".indexOf(v) >= 0 || "09876543210".indexOf(v) >= 0) return "That PIN is too easy to guess. Choose another one.";
  return "";
}
function newSetup(now) {
  const token = crypto.randomBytes(24).toString("base64url");
  return { token: token, patch: { setup_hash: setupHash(token), setup_expires_at: new Date(now.getTime() + SETUP_DAYS * 86400000).toISOString() } };
}
function claimPatch(access, pin, now) {
  if (!access || !access.setup_hash || Date.parse(access.setup_expires_at) < now.getTime()) return fail(410, "code_used", "This code was already used or has expired. Ask HR for a new one.");
  const bad = pinProblem(pin);
  if (bad) return fail(400, "bad_pin", bad);
  return { status: 200, patch: { setup_hash: null, setup_expires_at: null, pin_hash: hashPin(pin), pin_version: (Number(access.pin_version) || 0) + 1, fails: 0, locked_until: null, last_in_at: now.toISOString() } };
}
/* A wrong PIN is counted on the row, so it holds on every server. */
function loginPatch(access, pin, now) {
  const wrong = "The employee number or PIN is not right. If this is your first time, scan the code HR gave you.";
  if (!access || !access.pin_hash) return fail(401, "wrong", wrong);
  if (access.locked_until && Date.parse(access.locked_until) > now.getTime()) return fail(429, "locked", "Too many wrong tries. Wait 15 minutes, or ask HR for a new code.");
  if (PIN_RE.test(str(pin)) && verifyPin(pin, access.pin_hash)) return { status: 200, patch: { fails: 0, locked_until: null, last_in_at: now.toISOString() } };
  const fails = (Number(access.fails) || 0) + 1;
  const lock = fails >= MAX_FAILS;
  return Object.assign(fail(401, "wrong", wrong), { patch: { fails: lock ? 0 : fails, locked_until: lock ? new Date(now.getTime() + LOCK_MS).toISOString() : null } });
}

/* ---- the staff's own page ---- */

function stateOf(item, rec, now) {
  if (rec && rec.status === "Done") return "Done";
  if (item.staff.due && item.staff.due < formatManilaDate(now)) return "Late";
  return rec ? "Started" : "To do";
}
function scoreOf(r) {
  const x = r.result || {};
  return { score: x.score == null ? null : x.score, max: x.max, passing: x.passing };
}
function homeOf(e, access, items, records, now) {
  const mine = items.filter(function (i) { return fits(i.staff, e); });
  const none = { result: {} };
  return {
    name: line(e.name, 160), empNo: line(e.empNo, 20), position: line(e.position, 120), today: formatManilaDate(now),
    qr: !!(access.can_qr || isHrStaff(e)), slides: isHrStaff(e),
    items: mine.map(function (i) {
      const r = recordFor(i, e.id, records);
      const x = r || none;
      return Object.assign({ kind: i.kind, id: i.id, title: line(i.doc.title), type: i.kind === "exam" ? "Exam" : line(i.doc.type, 40) || "Module", length: i.kind === "exam" ? (Number(i.doc.timeMin) || 45) + " minutes" : line(i.doc.duration, 40),
        due: i.staff.due, ref: i.staff.ref, sign: i.staff.sign, quiz: !!i.staff.quiz, state: stateOf(i, r, now), on: str((x.result || {}).on), recordId: r ? r.id : "" }, i.kind === "exam" && r && r.status === "Done" ? scoreOf(r) : {});
    }),
  };
}

/* The module as the reader sees it. The right answers stay here. */
function moduleView(item, exams) {
  const r = item.doc;
  const q = quizOf(r, exams).quiz;
  return {
    id: item.id, title: line(r.title), version: line(r.version, 20), notes: str(r.staffNote).slice(0, 2000), sign: item.staff.sign, ref: item.staff.ref,
    path: hasFile(r) ? r.file.path : "", mime: hasFile(r) ? line(r.file.mime, 60) : "", link: hasFile(r) ? "" : staffLink(r.link),
    quiz: q ? { passing: q.passing, items: q.items.map(function (it, n) { return { i: n, q: it.q, opts: it.opts, img: it.img }; }) } : null,
  };
}

function readRow(item, exams, e, body, meta, now) {
  const r = item.doc;
  if (body.agree !== true) return fail(400, "not_agreed", "Tick the box to confirm that you read it.");
  /* the page was open while HR changed the file */
  if (hasFile(r) && str(body.version) !== line(r.version, 20) + "|" + r.file.sha256.slice(0, 12)) return fail(409, "changed", "HR changed this module while it was open. Open it again and read the new one.");
  const q = quizOf(r, exams).quiz;
  let quiz = null;
  if (q) {
    const given = (body.answers && typeof body.answers === "object" && body.answers) || {};
    const wrong = q.items.map(function (it, i) { return Number(given[i]) === it.a && given[i] !== "" && given[i] != null ? -1 : i; }).filter(function (i) { return i >= 0; });
    const right = q.max - wrong.length;
    if (right < q.passing) return Object.assign(fail(400, "quiz", right + " of " + q.max + " are right. You need " + q.passing + ". Read the module again and change the marked answers."), { extra: { wrong: wrong } });
    quiz = { id: q.id, right: right, max: q.max, passing: q.passing, items: q.items.map(function (it, i) { return { q: it.q, given: it.opts[Number(given[i])] || "", ok: wrong.indexOf(i) < 0 }; }) };
  }
  let signed = {};
  if (item.staff.sign) {
    const name = line(body.signedName, 120);
    if (name.length < 3) return fail(400, "no_name", "Type your full name.");
    const bad = hire.signatureError(body.signature);
    if (bad) return fail(400, "no_signature", bad);
    signed = { signedName: name, signature: str(body.signature) };
  }
  return { status: 200, row: {
    id: newId("t_"), emp_id: e.id, person_name: line(e.name, 160), kind: "read", ref_id: item.id, round: item.staff.round, title: line(r.title),
    payload: { empNo: line(e.empNo, 20), position: line(e.position, 120), version: line(r.version, 20), path: hasFile(r) ? r.file.path : "", sha256: hasFile(r) ? r.file.sha256 : "", link: hasFile(r) ? "" : staffLink(r.link), row: item.staff.sign ? hire.rowForDoc(r.title) : "", sign: item.staff.sign },
    progress: {}, result: Object.assign({ quiz: quiz, on: formatManilaDate(now), via: "staff site" }, signed), status: "Done", retake: false, rev: 1,
    created_at: now.toISOString(), done_at: now.toISOString(), ip: line(meta.ip, 80), user_agent: line(meta.userAgent, 400),
  } };
}

function examRow(item, e, body, now) {
  const made = hire.examPayload(item.doc);
  if (made.error) return fail(409, "not_ready", "This exam is not ready. Tell HR.");
  const payload = Object.assign(made.payload, { notice: NOTICE, empNo: line(e.empNo, 20), position: line(e.position, 120), why: (item.doc.items || []).map(function (it) { return line(it.why, 400); }) });
  const row = {
    id: newId("t_"), emp_id: e.id, person_name: line(e.name, 160), kind: "exam", ref_id: item.id, round: item.staff.round, title: line(item.doc.title),
    payload: payload, progress: {}, result: {}, status: "Open", retake: false, rev: 1, created_at: now.toISOString(), expires_at: new Date(now.getTime() + 86400000).toISOString(),
  };
  const out = hire.startPatch(row, now, body);
  if (out.status !== 200) return out;
  Object.assign(row, out.patch);
  delete row.expires_at;
  return { status: 200, row: row };
}

/* What staff may see of a finished exam: the score and the topics, not which
   answers were right, because colleagues take the same exam later. */
function examDone(row) {
  const r = row.result || {};
  return Object.assign({ kind: "exam", status: "Done", title: str(row.title), on: str(r.on), minutes: r.minutes, timedOut: !!r.timedOut,
    topics: Object.keys(r.byCat || {}).map(function (k) { return { name: k, right: r.byCat[k].right, total: r.byCat[k].total }; }) }, scoreOf(row));
}

/* ---- HR's side ---- */

function boardOf(staff, accessRows, items, records, now) {
  const by = {};
  (accessRows || []).forEach(function (a) { by[a.emp_id] = a; });
  return staff.map(function (e) {
    const a = by[e.id] || {};
    const cells = {};
    items.forEach(function (i) {
      if (i.staff.ref || !fits(i.staff, e)) return;
      const r = recordFor(i, e.id, records);
      cells[i.kind + ":" + i.id] = Object.assign({ state: stateOf(i, r, now), id: r ? r.id : "", on: r ? str((r.result || {}).on) : "" }, i.kind === "exam" && r && r.status === "Done" ? scoreOf(r) : {});
    });
    return { id: e.id, name: line(e.name, 160), empNo: line(e.empNo, 20), position: line(e.position, 120), office: isOffice(e), qr: !!a.can_qr, head: !!a.can_head, hr: isHrStaff(e),
      access: a.pin_hash ? "Ready" : a.setup_hash && Date.parse(a.setup_expires_at) > now.getTime() ? "Code given" : "No code", lastIn: str(a.last_in_at), cells: cells };
  }).sort(function (a, b) { return a.name.localeCompare(b.name); });
}

module.exports = { LOOKER, VIEWER, newLookDoor, readLookDoor, readViewCookie, viewCookie, COOKIE, NOTICE, PIN_RE, activeStaff, boardOf, claimPatch, cleanStaff, clearCookie, cookieFor, examDone, examRow, fits, hasFile, homeOf, isHrStaff, isOffice, itemsOf, job, line, loginPatch, moduleView, newId, newPass, newSetup, number, pinProblem, problem, readCookie, readPass, readRow, recordFor, setupHash, staffLink };
