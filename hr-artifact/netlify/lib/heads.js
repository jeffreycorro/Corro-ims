"use strict";

/**
 * Heads and engineers on the staff site (2026-12-30).
 *
 * Jeffrey, 30 Dec 2026: "where can make recommendations for salary increase so
 * that it's paperless approval already" (who: "Heads and engineers, through
 * HR"), and "Jun will ask reports of staff from their supervisors", "Like
 * evaluation reports".
 *
 * raise  a head recommends a person. Sent, then Filed when HR puts the person
 *        on a salary increase form, or Returned.
 * eval   HR asks a supervisor for the Performance Evaluation (R43). Asked,
 *        Sent when answered and signed, Taken and Filed as HR files it, or
 *        Returned for the supervisor to correct and send again.
 *
 * Nobody here is ever sent a rate of pay. The words of the form are the ones
 * in public/index.html (PE_CORE and the lists after it).
 */

const crypto = require("crypto");
const hire = require("./hire");
const { formatManilaDate } = require("./manila");
const { isHrStaff } = require("./staff");

const FORM = Object.freeze({
  core: [
    ["Document Handling & Filing", "Accuracy, organization, and timeliness in filing, retrieving, and maintaining documents."],
    ["Communication", "Clarity and professionalism in internal and external communications (email, calls, memos)."],
    ["Time Management", "Punctuality, prioritization, and ability to meet deadlines."],
    ["Support to Site / Operations", "Responsiveness and accuracy in assisting site teams, logistics or project engineers."],
    ["Records Accuracy", "Integrity and correctness in data encoding, logs and forms (vouchers, POs, DRs, requests, reports)."],
    ["System Usage", "Knowledge and consistent use of filing systems, templates, or software used by the company."],
    ["Confidentiality", "Discretion in handling sensitive company documents and employee information."],
    ["Team Collaboration", "Ability to work well with co-admins, engineers, accounting and procurement units."],
  ],
  traits: ["Professionalism and Attitude", "Adaptability to Workload and Changes", "Initiative / Self-Management", "Attention to Detail", "Trustworthiness / Integrity"],
  overall: ["Excellent", "Very Good", "Satisfactory", "Needs Improvement", "Unsatisfactory"],
  comments: [
    "Are you satisfied with this employee? Please explain.",
    "Does this employee appear to have concerns other than their work in the office? If so, explain.",
    "What are this person’s significant strengths?",
    "What skills or abilities do they possess which are not now used in their present job?",
    "In what areas does this person need improvement?",
    "Would they fit better in another type of engagement or assignment? If so, in what capacity?",
    "Any other remarks or comments.",
  ],
  recommend: ["For Non-renewal / Termination", "For Regularization", "For Retention with Performance Plan", "For Promotion", "For merit increase", "Others, specify"],
});
const RATED = FORM.core.length + FORM.traits.length;
const NEEDED = [0, 2, 4];
const MIN_RATED = 5;
const TAKE_MS = 3 * 60000;
const MAX_OPEN = 60;

function str(v) { return v == null ? "" : String(v); }
function line(v, max) { return str(v).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max || 200); }
function text(v, max) { return str(v).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim().slice(0, max || 1000); }
function fail(status, code, error) { return { status: status, error: { code: code, error: error } }; }
function bad(error) { return fail(400, "bad_request", error); }
function handled() { return fail(409, "handled", "This was already handled. Refresh the page."); }
function isDay(v) { return /^\d{4}-\d{2}-\d{2}$/.test(str(v)) && !isNaN(Date.parse(v + "T00:00:00Z")) && new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v; }
function money(v) { const n = Number(str(v).replace(/[₱,\s]/g, "")); return isFinite(n) ? Math.round(n * 100) / 100 : NaN; }
function byId(people, id) { return (people || []).filter(function (p) { return p.id === str(id); })[0] || null; }
function who(e) { return { forId: e.id, forName: line(e.name, 160), forNo: line(e.empNo, 20), forPosition: line(e.position, 120), forProject: line(e.project, 160) }; }
function mayHead(e, access) { return !!(access && access.can_head) || isHrStaff(e); }

/* ---- salary increase: the head's side ---- */

function raiseRow(e, body, meta, now, people, mine) {
  if (!/^[a-f0-9]{24}$/.test(str(body.ref))) return bad("Open the form again and send it once more.");
  const f = body.form && typeof body.form === "object" ? body.form : {};
  const p = byId(people, f.who);
  if (!p) return bad("Choose the person from the list.");
  if (p.id === e.id) return bad("You cannot recommend yourself. Talk to your own head or to HR.");
  const reason = text(f.reason, 1500);
  if (reason.length < 10) return bad("Tell us why this person deserves an increase.");
  const add = str(f.add).trim() ? money(f.add) : 0;
  if (!(add >= 0) || add > 100000) return bad("Type the suggested increase in numbers, or leave it blank.");
  const rows = (mine || []).filter(function (r) { return r.kind === "raise" && r.status === "Sent"; });
  if (rows.some(function (r) { return r.payload.forId === p.id; })) return fail(409, "waiting", "You already recommended this person. HR has not answered yet.");
  if (rows.length >= MAX_OPEN) return fail(409, "too_many", "You have " + MAX_OPEN + " recommendations waiting. Wait for HR first.");
  return { status: 200, row: {
    id: "q_" + body.ref, emp_id: e.id, person_name: line(e.name, 160), kind: "raise", status: "Sent", signature: "", record_id: "", rev: 1,
    payload: Object.assign(who(p), { reason: reason, add: add, per: f.per === "month" ? "month" : "day", position: line(e.position, 120), sentOn: formatManilaDate(now) }),
    created_at: now.toISOString(), ip: line((meta || {}).ip, 80), user_agent: line((meta || {}).userAgent, 400),
  } };
}
/* `rec` is the salary increase form, as {no, status, approver}. */
function raiseState(row, rec) {
  if (row.status === "Sent") return { k: "wait", t: "Sent. HR has not checked it yet." };
  if (row.status === "Returned") return { k: "no", t: "HR did not put this on the list." };
  if (row.status === "Cancelled") return { k: "off", t: "You cancelled this." };
  if (!rec || rec.status === "Void") return { k: "off", t: "HR removed it from the list. Ask HR." };
  if (rec.approver === "Approved") return { k: "ok", t: "Approved. HR will tell the person." };
  if (rec.approver === "Rejected") return { k: "no", t: "Not approved." };
  return { k: "wait", t: "HR put it on the list. Waiting for final approval." };
}
function raiseFiled(row, recId, no, by, now) {
  if (row.kind !== "raise") return bad("That is not a recommendation.");
  if (row.status === "Filed" && row.record_id === str(recId)) return { status: 200, patch: {} };
  if (row.status !== "Sent") return handled();
  if (!/^[\w-]{3,60}$/.test(str(recId))) return bad("The salary increase form is missing.");
  return { status: 200, patch: { status: "Filed", record_id: str(recId), record_no: line(no, 40), handled_by: by, handled_at: now.toISOString() } };
}

/* ---- evaluation ---- */

function evalRows(body, people, open, by, now) {
  const today = formatManilaDate(now), sup = byId(people, body.supervisor);
  if (!sup) return bad("Choose the supervisor who will answer.");
  const ids = (Array.isArray(body.ids) ? body.ids : []).map(str).filter(function (id, i, a) { return id && a.indexOf(id) === i; }).slice(0, 40);
  if (!ids.length) return bad("Choose at least one person to evaluate.");
  if (!isDay(body.from) || !isDay(body.to) || body.to < body.from) return bad("Choose the period this evaluation covers.");
  if (!isDay(body.due) || body.due < today) return bad("Choose the date you need the report.");
  const rows = [];
  for (const id of ids) {
    const p = byId(people, id);
    if (!p) return bad("One of these people is no longer at work. Refresh the page.");
    if (p.id === sup.id) return bad(line(p.name) + " cannot evaluate themselves.");
    /* asked already, or the same press sent twice */
    if ((open || []).some(function (r) { return r.kind === "eval" && r.emp_id === sup.id && r.payload.forId === p.id && ["Asked", "Returned", "Sent", "Taken"].indexOf(r.status) >= 0; })) continue;
    const ref = crypto.randomBytes(12).toString("hex");
    rows.push({ id: "q_" + ref, emp_id: sup.id, person_name: line(sup.name, 160), kind: "eval", status: "Asked", signature: "", record_id: "d_q" + ref, rev: 1,
      payload: Object.assign(who(p), { from: body.from, to: body.to, due: body.due, ask: text(body.note, 600), askedBy: by, askedOn: today, position: line(sup.position, 120) }), created_at: now.toISOString() });
  }
  return { status: 200, rows: rows };
}
function toAnswer(row) { return row.kind === "eval" && (row.status === "Asked" || row.status === "Returned"); }

/* Only what the form asks, whatever the page sends. A rating is 1 to 5, or 0
   for "does not apply": the first eight are written for office work. */
function cleanAnswers(raw) {
  const a = raw && typeof raw === "object" ? raw : {}, rate = {}, note = {}, comments = {};
  const at = function (o, i) { return o && typeof o === "object" ? o[i] : undefined; };
  for (let i = 0; i < RATED; i += 1) {
    const v = at(a.rate, i);
    if (v !== "" && v != null && [0, 1, 2, 3, 4, 5].indexOf(Number(v)) >= 0) rate[i] = Number(v);
    if (text(at(a.note, i), 200)) note[i] = line(at(a.note, i), 200);
  }
  FORM.comments.forEach(function (q, i) { const t = text(at(a.comments, i), 900); if (t) comments[i] = t; });
  return { rate: rate, note: note, comments: comments, overall: FORM.overall.indexOf(a.overall) >= 0 ? a.overall : "", recommend: FORM.recommend.indexOf(a.recommend) >= 0 ? a.recommend : "", other: line(a.other, 200) };
}
/* R43: "An employee must score Satisfactory or better on at least 80% of the
   criteria to pass." Lines that do not apply are left out of the count. */
function scoreOf(a) {
  const got = Object.keys(a.rate || {}).map(function (k) { return a.rate[k]; }).filter(function (n) { return n > 0; });
  const good = got.filter(function (n) { return n >= 3; }).length;
  return { rated: got.length, good: good, average: got.length ? Math.round(got.reduce(function (s, n) { return s + n; }, 0) / got.length * 100) / 100 : 0, passed: got.length > 0 && good / got.length >= 0.8 };
}
function evalView(row) {
  const p = row.payload;
  return { id: row.id, status: row.status, name: p.forName, empNo: p.forNo, position: p.forPosition, project: p.forProject, from: p.from, to: p.to, due: p.due, ask: str(p.ask), askedBy: str(p.askedBy), note: str(row.note), canAnswer: toAnswer(row), form: FORM, needed: NEEDED, draft: toAnswer(row) ? p.answers || {} : {} };
}
function savePatch(row, answers) {
  if (!toAnswer(row)) return handled();
  return { status: 200, patch: { payload: Object.assign({}, row.payload, { answers: cleanAnswers(answers) }) } };
}
function sendPatch(row, body, meta, now) {
  if (!toAnswer(row)) return handled();
  const a = cleanAnswers(body.answers), s = scoreOf(a);
  if (Object.keys(a.rate).length < RATED) return bad("Rate every line. Choose N/A if a line does not apply to this person's work.");
  if (s.rated < MIN_RATED) return bad("Rate at least " + MIN_RATED + " lines from 1 to 5.");
  if (!a.overall) return bad("Choose the overall assessment.");
  const gap = NEEDED.filter(function (i) { return !a.comments[i]; })[0];
  if (gap != null) return bad("Answer this question: " + FORM.comments[gap]);
  if (!a.recommend) return bad("Choose your recommendation.");
  if (a.recommend === "Others, specify" && !a.other) return bad("Type your other recommendation.");
  const sig = hire.signatureError(body.signature);
  if (sig) return fail(400, "no_signature", sig);
  if (body.agree !== true) return bad("Tick the box to confirm.");
  return { status: 200, patch: { status: "Sent", note: "", signature: str(body.signature), handled_by: "", handled_at: null, ip: line((meta || {}).ip, 80), user_agent: line((meta || {}).userAgent, 400),
    payload: Object.assign({}, row.payload, { answers: a, score: s, sentOn: formatManilaDate(now) }) } };
}
function takePatch(row, by, now) {
  if (row.kind !== "eval") return bad("That is not an evaluation.");
  const mine = row.status === "Taken" && row.taken_by === by;
  if (row.status === "Taken" && !mine && Date.parse(row.taken_at) > now.getTime() - TAKE_MS) return fail(409, "taken", line(row.taken_by, 80) + " is filing this one now.");
  if (row.status !== "Sent" && row.status !== "Taken") return handled();
  return { status: 200, patch: { status: "Taken", taken_by: by, taken_at: now.toISOString() } };
}
function filedPatch(row, no, by, now) {
  if (row.kind !== "eval" || row.status !== "Taken" || row.taken_by !== by) return handled();
  return { status: 200, patch: { status: "Filed", record_no: line(no, 40), handled_by: by, handled_at: now.toISOString() } };
}
/* HR sends a recommendation or an answered evaluation back, with the reason. */
function backPatch(row, note, by, now) {
  const t = text(note, 600);
  if (!t) return bad("Type the reason, so the person knows what to do.");
  if (row.status !== "Sent") return handled();
  return { status: 200, patch: { status: "Returned", note: t, handled_by: by, handled_at: now.toISOString() } };
}
/* HR no longer needs it. */
function dropPatch(row, by, now) {
  if (!toAnswer(row)) return handled();
  return { status: 200, patch: { status: "Cancelled", handled_by: by, handled_at: now.toISOString() } };
}

/* What a head sees on their own page. */
function pageOf(rows, recs, people, me, may) {
  const rec = {};
  (recs || []).forEach(function (r) { rec[r.id] = r; });
  const mine = rows || [];
  return {
    may: may,
    people: may ? people.filter(function (p) { return p.id !== me.id; }).map(function (p) { return { id: p.id, no: line(p.empNo, 40), name: line(p.name, 160), position: line(p.position, 120), project: line(p.project, 160) }; }).sort(function (a, b) { return a.name.localeCompare(b.name); }) : [],
    raises: mine.filter(function (r) { return r.kind === "raise"; }).map(function (r) { const s = raiseState(r, rec[r.record_id]); return { id: r.id, name: r.payload.forName, no: str(r.payload.forNo), reason: r.payload.reason, add: r.payload.add, per: r.payload.per, sentOn: r.payload.sentOn, note: str(r.note), state: s.k, stateText: s.t, canCancel: r.status === "Sent" }; }),
    evals: mine.filter(function (r) { return r.kind === "eval" && r.status !== "Cancelled"; }).map(function (r) { return { id: r.id, name: r.payload.forName, no: str(r.payload.forNo), position: r.payload.forPosition, due: r.payload.due, sentOn: str(r.payload.sentOn), note: r.status === "Returned" ? str(r.note) : "", open: toAnswer(r), started: !!r.payload.answers, back: r.status === "Returned" }; }),
  };
}

module.exports = { FORM, NEEDED, RATED, backPatch, cleanAnswers, dropPatch, evalRows, evalView, filedPatch, mayHead, pageOf, raiseFiled, raiseRow, raiseState, savePatch, scoreOf, sendPatch, takePatch, toAnswer };
