"use strict";

/**
 * HR's phone editor for Daily Manpower (2026-12-09f).
 *
 * Jeffrey, 9 Dec 2026: "better to give HR a QR code to edit the daily
 * manpower to minimize errors in clicking the whole screen" — he picked the
 * phone editor: the Daily Manpower screen shows a QR, HR edits that day on a
 * phone one person at a time with a reason, and the link lasts 30 minutes.
 *
 * The signed-in screen issues the link (who, which day, the status and reason
 * lists, the people on the day). Only the SHA-256 of the token is stored, in
 * the docs table as collection "dmlinks" — a collection the browser's db
 * calls cannot read or write (it is not in lib/collections.js). The token is
 * in the link's #fragment, so it never reaches server logs.
 *
 * A phone save changes one person's row, records the reason in the day's
 * history, bumps the row's phone version (row.pv) so an older computer copy
 * cannot write over it (hr-dm-lock.js preserveDailyPhoneEdits), and keeps
 * phone-clock times locked unless the change itself carries the reason.
 */

const crypto = require("crypto");
const dmLock = require("../../public/hr-dm-lock");

const LINK_MIN = 30;
const COLLECTION = "dmlinks";
const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,48}$/;
const LOG_MAX = 60;
const MANILA_MS = 8 * 3600 * 1000;
const FIELDS = ["s", "in", "out", "r", "rk", "ex", "day"];
const FIELD_WORD = { s: "status", r: "reason", in: "time in", out: "time out", day: "day credit", rk: "reason type", ex: "excused" };

function str(v) {
  return v == null ? "" : String(v);
}
function sha256(text) {
  return crypto.createHash("sha256").update(str(text), "utf8").digest("hex");
}
function newToken() {
  return crypto.randomBytes(24).toString("base64url");
}
function idForToken(token) {
  const t = str(token).trim();
  return TOKEN_RE.test(t) ? sha256("hr-dm-edit:" + t) : "";
}
function dailyId(date) {
  return "d" + str(date).replace(/-/g, "");
}
/* The portal's nowStamp, in Manila time: "2026-12-09 17:40". */
function manilaStamp(now) {
  const d = new Date(now.getTime() + MANILA_MS);
  const p = (n) => String(n).padStart(2, "0");
  return d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate()) + " " + p(d.getUTCHours()) + ":" + p(d.getUTCMinutes());
}

/* What the screen sends: the status list, which need a reason, and the reason types. */
function cleanVocab(v) {
  const src = v && typeof v === "object" ? v : {};
  const statuses = (Array.isArray(src.statuses) ? src.statuses : []).map(str).map((s) => s.trim()).filter((s) => s && s.length <= 40).slice(0, 30);
  const needReason = (Array.isArray(src.needReason) ? src.needReason : []).map(str).filter((s) => statuses.indexOf(s) >= 0);
  const reasons = (Array.isArray(src.reasons) ? src.reasons : []).slice(0, 60).map((r) => {
    const o = r && typeof r === "object" ? r : {};
    return {
      k: str(o.k).trim().slice(0, 24),
      n: str(o.n).trim().slice(0, 60),
      excused: o.other ? null : !!o.excused,
      for: Array.isArray(o.for) ? o.for.map(str).filter((s) => statuses.indexOf(s) >= 0) : statuses.slice(),
      other: !!o.other,
    };
  }).filter((r) => r.k && r.n);
  return { statuses, needReason, reasons };
}
function cleanRoster(list) {
  return (Array.isArray(list) ? list : []).slice(0, 500).map((p) => {
    const o = p && typeof p === "object" ? p : {};
    return { id: str(o.id).trim(), name: str(o.name).trim().slice(0, 80), no: str(o.no).trim().slice(0, 20), site: str(o.site).trim().slice(0, 60) };
  }).filter((p) => ID_RE.test(p.id) && p.name);
}

/* who: the session. A shared-password session has no person, so the name
   the screen stamps edits with (whoEdits) is used. */
function issuerName(who, body) {
  if (who && who.operator_name) return str(who.operator_name).trim().slice(0, 80);
  if (who && who.method !== "password" && who.sub !== "gate") {
    const n = str(who.name || who.fullName || who.email).trim();
    if (n) return n;
  }
  return str(body && body.by).trim().slice(0, 80) || "HR";
}

function makeLink(body, who, now) {
  const date = str(body && body.date).trim();
  if (!DATE_RE.test(date)) return { error: { code: "bad_request", error: "Which day? The date is missing." } };
  const vocab = cleanVocab(body.vocab);
  if (!vocab.statuses.length) return { error: { code: "bad_request", error: "The status list is missing. Reload the portal and try again." } };
  const roster = cleanRoster(body.roster);
  if (!roster.length) return { error: { code: "bad_request", error: "Nobody is on this day yet. Save the day on the computer first." } };
  const token = newToken();
  const issuedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + LINK_MIN * 60 * 1000).toISOString();
  const password = !who || who.method === "password" || who.sub === "gate";
  return {
    token,
    id: idForToken(token),
    doc: {
      date,
      by: issuerName(who, body),
      byEmail: password ? "" : str(who && who.email).trim().slice(0, 120),
      bySub: password ? "" : str(who && who.sub).trim().slice(0, 80),
      loginEmail: str(who && (who.login_email || who.email)).trim().slice(0, 160),
      operatorEmpId: str(who && who.operator_emp_id).trim().slice(0, 48),
      operatorName: str(who && who.operator_name).trim().slice(0, 160),
      issuedAt,
      expiresAt,
      vocab,
      roster,
    },
  };
}

function linkState(doc, now) {
  if (!doc || typeof doc !== "object" || !doc.date) return { ok: false, status: 404, code: "not_found", error: "This link is not valid. Scan the QR on the Daily Manpower screen again." };
  if (doc.revoked) return { ok: false, status: 410, code: "revoked", error: "This link was closed on the computer. Scan a new QR." };
  if (Date.parse(doc.expiresAt) <= now.getTime()) return { ok: false, status: 410, code: "expired", error: "This link expired (30 minutes). Scan a new QR on the Daily Manpower screen." };
  return { ok: true };
}

function rowView(rec, p) {
  const row = (rec && rec.rows && rec.rows[p.id]) || null;
  if (!row) return null;
  const view = { id: p.id, name: p.name, no: p.no, site: str(row.site || p.site) };
  FIELDS.forEach((f) => { view[f] = row[f] == null ? "" : row[f]; });
  view.locked = { in: dmLock.locked(row, "in"), out: dmLock.locked(row, "out") };
  view.edited = {};
  ["in", "out"].forEach((f) => {
    const e = dmLock.lastEdit(row, f);
    if (e) view.edited[f] = { from: str(e.from), why: str(e.why), by: str(e.by), at: str(e.at) };
  });
  view.ot = row.ot == null ? "" : row.ot;
  return view;
}

function loadView(doc, rec) {
  const people = (doc.roster || []).map((p) => rowView(rec, p)).filter(Boolean);
  const lock = rec && rec.printLock && rec.printLock.printed_at
    ? { printed_at: str(rec.printLock.printed_at), printed_by: str(rec.printLock.printed_by) }
    : null;
  return { date: doc.date, by: doc.by, expiresAt: doc.expiresAt, vocab: doc.vocab, people, editedOn: str(rec && rec.editedOn), printLock: lock };
}

function dayCredit(v) {
  const t = str(v).trim();
  if (!t) return { ok: true, value: null };
  const n = Number(t);
  if (n === 0 || n === 0.5 || n === 1) return { ok: true, value: n };
  return { ok: false };
}

/* One person's changes from the phone. Returns { rec, person, changes } or { error }. */
function applySave(doc, rec, body, now) {
  const empId = str(body && body.empId).trim();
  const person = (doc.roster || []).filter((p) => p.id === empId)[0];
  if (!person) return { error: { status: 404, code: "not_on_day", error: "That person is not on this link. Scan a new QR." } };
  if (!rec || !rec.rows || !rec.rows[empId]) return { error: { status: 409, code: "not_saved", error: person.name + " is not on the saved day. Press Save on the computer, then scan a new QR." } };
  const why = str(body.why).trim();
  if (why.length < dmLock.MIN_WHY) return { error: { status: 400, code: "why", error: "Say why you are changing it." } };
  const ch = body.changes && typeof body.changes === "object" ? body.changes : {};
  const vocab = doc.vocab || { statuses: [], needReason: [], reasons: [] };
  const by = doc.by + " (phone)";
  const at = manilaStamp(now);
  const before = rec.rows[empId];
  let row = Object.assign({}, before);

  if (Object.prototype.hasOwnProperty.call(ch, "s")) {
    const s = str(ch.s).trim();
    if (vocab.statuses.indexOf(s) < 0) return { error: { status: 400, code: "status", error: "Pick a status from the list." } };
    row.s = s;
  }
  for (const f of ["in", "out"]) {
    if (!Object.prototype.hasOwnProperty.call(ch, f)) continue;
    const to = dmLock.normTime(ch[f], f);
    if (to == null) return { error: { status: 400, code: "time", error: (f === "in" ? "Time in" : "Time out") + ": type a time like 8:00 AM or 5:00 PM." } };
    if (dmLock.sameTime(row[f], to)) continue;
    if (dmLock.locked(row, f)) {
      const done = dmLock.applyEdit(row, f, to, why, by, at);
      if (!done.ok) return { error: { status: 400, code: "time", error: done.error } };
      row = done.row;
    } else {
      row[f] = to;
    }
  }
  if (Object.prototype.hasOwnProperty.call(ch, "r")) row.r = str(ch.r).trim().slice(0, 300);
  if (Object.prototype.hasOwnProperty.call(ch, "day")) {
    const d = dayCredit(ch.day);
    if (!d.ok) return { error: { status: 400, code: "day", error: "Day credit is 1, 0.5, 0 or blank." } };
    row.day = d.value;
  }
  /* The reason type and "excused" follow the status, as on the computer. */
  if (vocab.needReason.indexOf(str(row.s)) < 0) {
    row.rk = "";
    row.ex = "";
  } else if (Object.prototype.hasOwnProperty.call(ch, "rk") || Object.prototype.hasOwnProperty.call(ch, "ex") || Object.prototype.hasOwnProperty.call(ch, "s")) {
    const sentRk = Object.prototype.hasOwnProperty.call(ch, "rk");
    const rk = sentRk ? str(ch.rk).trim() : str(row.rk);
    const spec = vocab.reasons.filter((r) => r.k === rk)[0] || null;
    if (sentRk && rk && !spec) return { error: { status: 400, code: "reason", error: "Pick a reason type from the list." } };
    row.rk = rk;
    if (spec && !spec.other) row.ex = spec.excused ? 1 : 0;
    else if (spec && spec.other) row.ex = Object.prototype.hasOwnProperty.call(ch, "ex") ? (Number(ch.ex) ? 1 : 0) : (before.ex != null ? before.ex : "");
    else if (sentRk) row.ex = "";
  }

  const changes = [];
  FIELDS.forEach((f) => {
    const a = before[f] == null || before[f] === "" ? "" : String(before[f]);
    const b = row[f] == null || row[f] === "" ? "" : String(row[f]);
    if (a !== b) changes.push({ id: empId, f, from: a, to: b });
  });
  if (!changes.length) return { error: { status: 400, code: "no_change", error: "Nothing changed." } };
  row.pv = (Number(before.pv) || 0) + 1;

  const next = Object.assign({}, rec, { rows: Object.assign({}, rec.rows) });
  next.rows[empId] = row;
  const words = changes.map((c) => FIELD_WORD[c.f] + " " + (c.from || "blank") + " → " + (c.to || "blank")).join(", ");
  next.log = [{ at, by, why: "phone editor — " + person.name + ": " + words + " — reason: " + why, n: changes.length, ch: changes.slice(0, 40), first: false }]
    .concat(Array.isArray(rec.log) ? rec.log : [])
    .slice(0, LOG_MAX);
  next.editedOn = at;
  next.editedBy = by;
  return { rec: next, person: rowView(next, person), changes };
}

module.exports = {
  LINK_MIN,
  COLLECTION,
  idForToken,
  dailyId,
  manilaStamp,
  cleanVocab,
  cleanRoster,
  makeLink,
  linkState,
  loadView,
  applySave,
};
