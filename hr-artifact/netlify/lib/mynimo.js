"use strict";

/**
 * Applications sent through Mynimo (2027-01-02). Jeffrey: "can we link all
 * documents send in mynimo to the applicant so that hr wont upload it anymore".
 *
 * Mynimo sends one e-mail for each application (applicants@mynimo.com), with the
 * applicant's name, mobile, e-mail and position in the text and the resume
 * attached. This reads that e-mail, decides whose it is, and puts the files on
 * the applicant's documents the same way the Hiring Committee page does
 * (attachPatch), so "Add their papers" counts as done.
 *
 * Whose it is: the same e-mail address or mobile number. Nothing less files by
 * itself. A name alone, two people who fit, or somebody already closed who
 * applies again waits for HR to pick.
 */

const crypto = require("crypto");
const committee = require("./committee");
const dedupe = require("../../public/hr-applicant-dedupe");
const page = require("../../public/hr-hire.js");
const { formatManilaDate } = require("./manila");

const COLLECTION = "hr_mynimo"; /* docs rows: "state", and one for each e-mail waiting for HR */
const OK_FILE = /\.(pdf|jpe?g|png|webp|heic|docx?|xlsx?)$/i;
const MAX_FILE = 25 * 1024 * 1024;
const BACK_DAYS = 60;  /* first run: how far back to look for people already on file */
const NEW_DAYS = 7;    /* first run: how far back a person not on file is added */
const AGAIN_MS = 30 * 86400000;

function str(v) { return v == null ? "" : String(v); }
function line(v, max) { return str(v).replace(/[\u0000-\u001f\u00a0]/g, " ").replace(/\s+/g, " ").trim().slice(0, max || 200); }

/* Mynimo's own address, or our own mailbox passing its e-mail on. Anyone can
   type Mynimo's wording, so other senders are left alone. */
function isMynimo(mail, own) {
  const from = str(mail.from).toLowerCase(), subject = str(mail.subject);
  if (/^\s*re:/i.test(subject)) return false;
  const ours = /@corcondev\.com$/.test(from) || (!!own && from === str(own).toLowerCase());
  if (!/@(?:[a-z0-9-]+\.)*mynimo\.com$/.test(from) && !ours) return false;
  return /from Mynimo\b/i.test(subject) && /Applicant.s Name\s*:/i.test(str(mail.text));
}

function field(text, label) {
  const m = new RegExp("^[ \\t>*]*" + label + "[ \\t]*:[ \\t*]*(.*)$", "im").exec(text);
  return m ? line(m[1].replace(/\*+$/, "")) : "";
}

/* What an attachment is, from its name. Mynimo's own is the resume. */
function docOf(name) {
  const t = " " + str(name).replace(/\.[a-z0-9]{1,5}$/i, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^a-z0-9]+/g, " ") + " ";
  const has = function (re) { return re.test(t); };
  if (has(/ (resume|cv|curriculum vitae|bio ?data|biodata) /)) return "resume";
  if (has(/ nbi /)) return "nbi";
  if (has(/ (brgy|barangay|police) /)) return "brgy";
  if (has(/ driver ?s? license | drivers license /)) return "license";
  if (has(/ prc /) && !has(/ (certificate|cert) /)) return "prc";
  if (has(/ (valid|national|government|phil ?sys) id /)) return "govid";
  if (has(/ (tor|transcript|diploma) /)) return "tor";
  if (has(/ (birth|psa) /)) return "psa";
  if (has(/ coe | certificate of employment /)) return "coeemp";
  if (has(/ (certificate|certificates|certification|cert|certs|prc|training|nc ii) /)) return "certs";
  return "resume";
}

/* mail: {id, from, subject, text, date, files:[{name, bytes, inline}]} */
function readMail(mail) {
  const text = str(mail.text).replace(/\r\n?/g, "\n");
  const name = field(text, "Applicant.s Name");
  if (!name) return null;
  const email = (/[^\s<>()\[\]]+@[^\s<>()\[\]]+/.exec(field(text, "Email Address")) || [""])[0].toLowerCase();
  const files = [], skipped = [];
  (mail.files || []).forEach(function (f) {
    if (f.inline) return;
    const title = line(f.name, 120) || "Attachment";
    if (!OK_FILE.test(title) || !f.bytes || !f.bytes.length || f.bytes.length > MAX_FILE) { skipped.push(title); return; }
    files.push({ name: title, doc: docOf(title), bytes: f.bytes });
  });
  return {
    key: crypto.createHash("sha256").update("mynimo:" + str(mail.id || [mail.date, mail.subject, email].join("|"))).digest("hex").slice(0, 24),
    name: name, email: /mynimo\.com$/.test(email) ? "" : email, mobile: field(text, "Mobile Number").slice(0, 40), position: field(text, "Position").slice(0, 120),
    expected: field(text, "Expected Monthly Salary").slice(0, 60), location: field(text, "Location").slice(0, 160),
    at: new Date(mail.date || Date.now()).toISOString(), on: formatManilaDate(new Date(mail.date || Date.now())), files: files, skipped: skipped,
  };
}

function closed(a) { return /^(rejected|archived|withdrawn|hired)$/i.test(str(a.stage).trim()) || !!str(a.hiredEmpId); }
function nameLike(a, b) {
  const x = dedupe.nameKey(a).split("|").filter(Boolean), y = dedupe.nameKey(b).split("|").filter(Boolean);
  const small = x.length < y.length ? x : y, large = x.length < y.length ? y : x;
  return small.length >= 2 && small.every(function (w) { return large.indexOf(w) >= 0; });
}

/* {how: "on", id} | {how: "new"} | {how: "ask", ids, why} | {how: "hired", id} */
function whose(app, people) {
  const em = dedupe.emailKey(app.email), ph = dedupe.phoneKey(app.mobile);
  const sure = people.filter(function (p) { return (em && dedupe.emailKey(p.email) === em) || (ph && dedupe.phoneKey(p.mobile) === ph); });
  if (sure.length === 1) {
    const p = sure[0];
    const shares = dedupe.nameKey(p.name).split("|").some(function (w) { return w && dedupe.nameKey(app.name).split("|").indexOf(w) >= 0; });
    if (!shares) return { how: "ask", ids: [p.id], why: "The contact details are the same, but the name is different." };
    const last = Date.parse(str(p.appliedOn)) || 0;
    if (closed(p) && Date.parse(app.at) > last + AGAIN_MS) return { how: "ask", ids: [p.id], why: "This person applied before and that application is closed." };
    return str(p.hiredEmpId) ? { how: "hired", id: p.id } : { how: "on", id: p.id };
  }
  if (sure.length > 1) return { how: "ask", ids: sure.map(function (p) { return p.id; }), why: "More than one person on file has these contact details." };
  const alike = people.filter(function (p) { return nameLike(p.name, app.name); });
  if (alike.length) return { how: "ask", ids: alike.slice(0, 8).map(function (p) { return p.id; }), why: "The name is the same, but the e-mail and mobile are not." };
  return { how: "new" };
}

/* The files and the application, put on an applicant. Once for each e-mail. */
function putOn(a, app, files) {
  const before = Array.isArray(a.mynimo) ? a.mynimo : [];
  if (before.some(function (x) { return x && x.key === app.key; })) return { status: 200, next: a };
  let n = Object.assign({}, a);
  for (const f of files) {
    const out = committee.attachPatch(n, f, app.on);
    if (out.status !== 200) return out;
    n = out.next;
  }
  ["email", "mobile", "expected", "position"].forEach(function (k) { if (!str(n[k]).trim() && app[k]) n[k] = app[k]; });
  n.mynimo = before.concat([{ key: app.key, on: app.on, position: app.position, files: files.length }]);
  n.history = (Array.isArray(a.history) ? a.history : []).concat([{ on: app.on, what: "Applied through Mynimo" + (app.position ? " for " + app.position : "") }]);
  return { status: 200, next: n };
}

function roleOf(position, roles) {
  const p = line(position).toLowerCase();
  if (p.length < 3) return null;
  const same = roles.filter(function (r) { return line(r.title).toLowerCase() === p; });
  const like = same.length ? same : roles.filter(function (r) { const t = line(r.title).toLowerCase(); return t.length > 2 && (p.indexOf(t) >= 0 || t.indexOf(p) >= 0); });
  return like.length === 1 ? like[0] : null;
}

/* The id comes from the e-mail, so reading it twice cannot make two people. */
function newIdOf(key) { return "a_m" + key; }
function newApplicant(app, roles) {
  const role = roleOf(app.position, roles || []);
  const a = page.blankApplicant(newIdOf(app.key), app.on);
  return Object.assign(a, { name: app.name, source: "Mynimo", email: app.email, mobile: app.mobile, position: app.position, expected: app.expected, roleId: role ? role.id : "", dept: (role && str(role.dept)) || "", notes: app.location ? "Lives in " + app.location + "." : "" });
}

module.exports = { BACK_DAYS, COLLECTION, NEW_DAYS, closed, docOf, isMynimo, newApplicant, newIdOf, putOn, readMail, roleOf, whose };
