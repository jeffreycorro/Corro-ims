"use strict";

/**
 * Requests staff file on the staff site (2026-12-30).
 *
 * Jeffrey, 30 Dec 2026: "Filing of leave and ca or request also a Qr", "So
 * that any staff can file".
 *
 * Sent      the person sent it; HR has not opened it
 * Taken     an HR screen is making the leave or cash advance record
 * Filed     the record exists; from here its own status is what the person sees
 * Returned  HR sent it back with a reason
 * Done      an other request HR finished
 * Cancelled the person took it back before HR opened it
 *
 * The staff function never writes a leave or cash advance itself. HR's screen
 * does (public/hr-asks.js), so numbering, evaluation and the final approval
 * stay the ones the portal already has.
 */

const hire = require("./hire");
const { formatManilaDate } = require("./manila");

/* Same codes as LEAVE_TYPES in index.html. */
const LEAVES = Object.freeze({ VL: "Vacation leave", SL: "Sick leave", EL: "Emergency leave", SIL: "Service incentive leave", BEREV: "Bereavement leave", ML: "Maternity leave", PL: "Paternity leave", SPL: "Solo parent leave", SLW: "Special leave for women", VAWC: "VAWC leave (RA 9262)", LWOP: "Leave without pay" });
/* Same words as CA_PURPOSE and CA_EVERY. */
const PURPOSES = Object.freeze(["Cash Advance", "Medical / emergency", "Travel and per diem", "Fuel and toll", "Materials purchase", "Labor payout", "Equipment rental", "Permit and fees", "Other"]);
const EVERY = Object.freeze(["Weekly", "Semi-monthly", "Monthly"]);
const OTHERS = Object.freeze(["Certificate of Employment", "Copy of my payslip", "SSS, PhilHealth or Pag-IBIG", "Correct my time or attendance", "Change my address, phone or contact person", "ID, uniform or safety gear", "Other request"]);
const MAX_OPEN = 10;
const MAX_AMOUNT = 500000;
const TAKE_MS = 3 * 60000;
const DEAD = ["Cancelled", "Disapproved"];

function str(v) { return v == null ? "" : String(v); }
function line(v, max) { return str(v).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max || 200); }
function text(v, max) { return str(v).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim().slice(0, max || 1000); }
function fail(status, code, error) { return { status: status, error: { code: code, error: error } }; }
function bad(error) { return fail(400, "bad_request", error); }
function isDay(v) { return /^\d{4}-\d{2}-\d{2}$/.test(str(v)) && !isNaN(Date.parse(v + "T00:00:00Z")) && new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v; }
function away(day, n) { return new Date(Date.parse(day + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10); }
function open(row) { return row.status === "Sent" || row.status === "Taken"; }
function money(v) { const n = Number(str(v).replace(/[₱,\s]/g, "")); return isFinite(n) ? Math.round(n * 100) / 100 : NaN; }

function overlaps(a, from, to) { return !!a.from && a.from <= to && (a.to || a.from) >= from; }

/* What the person typed, checked. `leaves` are the leave records they already
   have, `asks` their earlier requests. */
function clean(kind, d, today, leaves, asks) {
  d = d && typeof d === "object" ? d : {};
  if (kind === "leave") {
    const v = { type: str(d.type), from: str(d.from), to: str(d.to || d.from), half: d.half === true, reason: text(d.reason, 900), contact: line(d.contact, 80) };
    if (!Object.prototype.hasOwnProperty.call(LEAVES, v.type)) return bad("Choose the type of leave.");
    if (!isDay(v.from) || !isDay(v.to)) return bad("Choose the first and last day of your leave.");
    if (v.to < v.from) return bad("The last day is before the first day.");
    if (v.from < away(today, -60) || v.to > away(today, 400)) return bad("Check the dates of your leave.");
    if (v.half && v.from !== v.to) return bad("A half day is for one day only.");
    if (!v.reason) return bad("Type the reason for your leave.");
    const old = (leaves || []).filter(function (l) { return DEAD.indexOf(l.status) < 0 && overlaps(l, v.from, v.to); })[0];
    if (old) return fail(409, "overlap", "HR already has a leave of yours for these dates" + (old.no ? " (" + line(old.no, 30) + ")" : "") + ". Talk to HR if it has to change.");
    if ((asks || []).some(function (r) { return open(r) && r.kind === "leave" && overlaps(r.payload, v.from, v.to); })) return fail(409, "overlap", "You already sent a leave request for these dates.");
    v.days = v.half ? 0.5 : Math.round((Date.parse(v.to) - Date.parse(v.from)) / 86400000) + 1;
    return { value: v };
  }
  if (kind === "ca") {
    const v = { amount: money(d.amount), purpose: str(d.purpose), particulars: text(d.particulars, 600), neededOn: str(d.neededOn), per: str(d.per).trim() ? money(d.per) : 0, every: EVERY.indexOf(d.every) >= 0 ? d.every : "Semi-monthly", start: str(d.start) };
    if (!(v.amount > 0)) return bad("Type the amount you need.");
    if (v.amount > MAX_AMOUNT) return bad("That amount is too large for this form. Talk to HR.");
    if (PURPOSES.indexOf(v.purpose) < 0) return bad("Choose what the money is for.");
    if (!v.particulars) return bad("Tell us more about what the money is for.");
    if (!isDay(v.neededOn) || v.neededOn < today || v.neededOn > away(today, 180)) return bad("Choose the date you need the money.");
    if (!(v.per >= 0)) return bad("Type how much to deduct each time, in numbers.");
    if (v.per > v.amount) return bad("The deduction is more than the amount you asked for.");
    if (v.per && v.start && (!isDay(v.start) || v.start < today)) return bad("Check the date the deduction starts.");
    if (!v.per) v.start = "";
    if ((asks || []).some(function (r) { return open(r) && r.kind === "ca"; })) return fail(409, "waiting", "You already sent a cash advance request. Wait for HR, or cancel that one first.");
    return { value: v };
  }
  if (kind === "other") {
    const v = { what: str(d.what), details: text(d.details, 1500), neededOn: str(d.neededOn) };
    if (OTHERS.indexOf(v.what) < 0) return bad("Choose what you need.");
    if (!v.details) return bad("Tell HR what you need.");
    if (v.neededOn && (!isDay(v.neededOn) || v.neededOn < today)) return bad("Check the date you need it.");
    return { value: v };
  }
  return bad("Unknown request.");
}

/* `ref` is made by the page when the form opens, so a second tap or a retry on
   a weak signal lands on the same row. */
function newRow(e, body, meta, now, leaves, asks) {
  if (!/^[a-f0-9]{24}$/.test(str(body.ref))) return bad("Open the form again and send it once more.");
  if ((asks || []).filter(open).length >= MAX_OPEN) return fail(409, "too_many", "You have " + MAX_OPEN + " requests waiting. Wait for HR first.");
  const out = clean(body.kind, body.form, formatManilaDate(now), leaves, asks);
  if (out.error) return out;
  const signed = body.kind !== "other";
  if (signed) {
    const err = hire.signatureError(body.signature);
    if (err) return fail(400, "no_signature", err);
    if (body.agree !== true) return bad("Tick the box to confirm.");
  }
  return { status: 200, row: {
    id: "q_" + body.ref, emp_id: e.id, person_name: line(e.name, 160), kind: body.kind,
    payload: Object.assign(out.value, { empNo: line(e.empNo, 20), position: line(e.position, 120), project: line(e.project, 160), sentOn: formatManilaDate(now) }),
    signature: signed ? str(body.signature) : "", status: "Sent", record_id: body.kind === "leave" ? "lv_q" + body.ref : body.kind === "ca" ? "ca_q" + body.ref : "",
    rev: 1, created_at: now.toISOString(), ip: line((meta || {}).ip, 80), user_agent: line((meta || {}).userAgent, 400),
  } };
}

/* Where the request is, in words for the person. `rec` is the leave or cash
   advance HR made from it. */
function stateOf(row, rec) {
  if (row.status === "Sent") return { k: "wait", t: "Sent. HR has not checked it yet." };
  if (row.status === "Taken") return { k: "wait", t: "HR is checking it." };
  if (row.status === "Returned") return { k: "no", t: "HR sent it back." };
  if (row.status === "Cancelled") return { k: "off", t: "You cancelled this." };
  if (row.status === "Done") return { k: "ok", t: "Done." };
  if (!rec) return { k: "off", t: "HR removed this. Ask HR." };
  if (rec.status === "Approved" || rec.status === "Availed") return { k: "ok", t: row.kind === "ca" ? "Approved. HR will tell you when the money is ready." : "Approved." };
  if (rec.status === "Disapproved") return { k: "no", t: "Not approved. Talk to HR." };
  if (rec.status === "Cancelled") return { k: "off", t: "Cancelled. Ask HR." };
  if (row.kind === "ca" && ["Released", "Partially liquidated", "Liquidated", "Recovered from pay"].indexOf(rec.status) >= 0) return { k: "ok", t: "Approved and released." };
  return { k: "wait", t: "HR accepted it. Waiting for final approval." };
}
function title(row) {
  const p = row.payload || {};
  return row.kind === "leave" ? LEAVES[p.type] || "Leave" : row.kind === "ca" ? "Cash advance" : str(p.what);
}
function mineOf(rows, recs) {
  const by = {};
  (recs || []).forEach(function (r) { by[r.id] = r; });
  return (rows || []).map(function (r) {
    const p = r.payload || {}, s = stateOf(r, by[r.record_id]);
    return { id: r.id, kind: r.kind, title: title(r), no: str((by[r.record_id] || {}).no || r.record_no), sentOn: str(p.sentOn), from: p.from, to: p.to, days: p.days, amount: p.amount, neededOn: p.neededOn, details: str(p.reason || p.particulars || p.details), note: str(r.note), state: s.k, stateText: s.t, canCancel: r.status === "Sent" };
  });
}

/* ---- HR ---- */

function takePatch(row, by, now) {
  if (row.kind === "other") return bad("This request has no form to file.");
  const mine = row.status === "Taken" && row.taken_by === by;
  if (row.status === "Taken" && !mine && Date.parse(row.taken_at) > now.getTime() - TAKE_MS) return fail(409, "taken", line(row.taken_by, 80) + " is accepting this one now.");
  if (!open(row)) return fail(409, "handled", "This request was already handled. Press Refresh.");
  return { status: 200, patch: { status: "Taken", taken_by: by, taken_at: now.toISOString() } };
}
function filedPatch(row, no, by, now) {
  if (row.status !== "Taken" || row.taken_by !== by) return fail(409, "handled", "This request was already handled. Press Refresh.");
  return { status: 200, patch: { status: "Filed", record_no: line(no, 40), handled_by: by, handled_at: now.toISOString() } };
}
/* `made` is true when the leave or cash advance record already exists. */
function answerPatch(row, how, note, by, now, made) {
  const t = text(note, 600);
  if (how === "Returned" && !t) return bad("Type the reason, so the person knows what to do.");
  if (how === "Done" && row.kind !== "other") return bad("Accept a leave or cash advance instead.");
  const stuck = row.status === "Taken" && row.taken_by === by && !made;
  if (row.status !== "Sent" && !stuck) return fail(409, "handled", row.status === "Taken" ? "This one is being accepted now. Finish that first." : "This request was already handled. Press Refresh.");
  return { status: 200, patch: { status: how, note: t, handled_by: by, handled_at: now.toISOString() } };
}
function cancelPatch(row, now) {
  if (row.status !== "Sent") return fail(409, "handled", "HR is already working on this. Talk to HR.");
  return { status: 200, patch: { status: "Cancelled", handled_at: now.toISOString() } };
}

module.exports = { EVERY, LEAVES, OTHERS, PURPOSES, answerPatch, cancelPatch, clean, filedPatch, mineOf, newRow, open, stateOf, takePatch, title };
