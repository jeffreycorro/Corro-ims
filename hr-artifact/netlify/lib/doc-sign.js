"use strict";

/**
 * Employee e-signature links for approved HR documents (2026-12-08d).
 *
 * Jeffrey, 7–8 Dec 2026: "everything should run in the portal for me to
 * approve and no more physical paper if possible", employees get a link and
 * tap "I received this", and "so that they dont have to scan copies, is there
 * a way that employees can do an actual docu sign in the ipad ?"
 *
 * HR sends an approved COE, contract, Notice to Explain or Disciplinary Memo
 * to the employee as a link. The page shows the form exactly as approved and,
 * where the form has an employee line, a box to sign with a finger or Apple
 * Pencil (their own phone, or the office iPad in person). The record keeps the
 * form as shown, its SHA-256, the typed name, the drawn signature, the server
 * time, the IP and the browser — the evidence an electronic signature needs.
 *
 * Only the SHA-256 of a link token is stored (it is the row id). The token
 * itself is in the link's #fragment, so it never reaches server logs.
 */

const crypto = require("crypto");

const SERIES = Object.freeze({
  CON: { label: "Employment Contract", sign: true },
  COE: { label: "Certificate of Employment", sign: false },
  NTE: { label: "Notice to Explain", sign: true },
  DM: { label: "Disciplinary Memorandum", sign: true },
});

const LINK_DAYS = 30;
const MAX_HTML = 1500000;
const MAX_CSS = 400000;
const MAX_SIG = 300000;
const MIN_SIG = 600;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;
const PNG_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/;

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
  if (!TOKEN_RE.test(t)) return "";
  return sha256("hr-doc-sign:" + t);
}

function seriesOf(reg) {
  const key = str(reg && reg.seriesKey).toUpperCase();
  return Object.prototype.hasOwnProperty.call(SERIES, key) ? key : "";
}

/* Only a document Jeffrey approved in the app goes to the employee. */
function sendable(reg) {
  if (!reg || typeof reg !== "object") return { ok: false, code: "not_found", error: "That document is not on the register." };
  if (reg.status === "Void") return { ok: false, code: "void", error: "That document was voided." };
  const series = seriesOf(reg);
  if (!series) return { ok: false, code: "not_sendable", error: "Only contracts, COEs, Notices to Explain and Disciplinary Memos go to employees for signing." };
  if (reg.approverStatus !== "Approved" || !reg.pdfIncludesSignature) {
    return { ok: false, code: "not_approved", error: "Approve it first: only an approved document can be sent to the employee." };
  }
  return { ok: true, series: series, sign: SERIES[series].sign };
}

/* Strip anything that runs. The page also shows the form in a sandbox with
   scripts off; this keeps the stored copy clean as well. */
function cleanHtml(html) {
  return str(html)
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<(iframe|object|embed|link|meta|base|form)\b[^>]*>/gi, "")
    .replace(/<\/(iframe|object|embed|form)\s*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*("|')\s*javascript:[^"']*\2/gi, '$1=$2#$2');
}

function cleanCss(css) {
  return str(css)
    .replace(/<\/?style[^>]*>/gi, "")
    .replace(/@import[^;]*;?/gi, "")
    .replace(/expression\s*\(/gi, "(")
    .replace(/javascript:/gi, "");
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

function createRow(input, reg, session, now) {
  const check = sendable(reg);
  if (!check.ok) return { error: check };
  const html = cleanHtml(input.html);
  const css = cleanCss(input.css);
  if (!html.trim()) return { error: { code: "no_form", error: "The form did not draw. Open it again and resend." } };
  if (html.length > MAX_HTML) return { error: { code: "too_large", error: "The form is too large to send." } };
  if (css.length > MAX_CSS) return { error: { code: "too_large", error: "The form's styles are too large to send." } };
  const token = newToken();
  const at = now || new Date();
  const row = {
    id: idForToken(token),
    reg_id: str(reg.id || input.regId),
    series: check.series,
    doc_no: str(reg.no),
    emp_id: str(reg.empId || input.empId),
    emp_name: str(input.empName).slice(0, 160),
    title: str(input.title || SERIES[check.series].label).slice(0, 200),
    needs_signature: check.sign,
    snapshot: { html: html, css: css },
    doc_sha256: sha256(html),
    status: "Sent",
    created_at: at.toISOString(),
    created_by: str(session && (session.email || session.sub)).slice(0, 160),
    expires_at: addDays(at, LINK_DAYS).toISOString(),
  };
  return { token: token, row: row };
}

function linkUrl(origin, token) {
  const base = str(origin).replace(/\/+$/, "") || "https://corcondev-hr.netlify.app";
  return base + "/sign#t=" + token;
}

function expired(row, now) {
  const at = Date.parse(str(row && row.expires_at));
  return Number.isFinite(at) && at < (now || new Date()).getTime();
}

/* What the employee's page may see. Never who sent it or the token id. */
function viewOf(row, now) {
  if (!row) return { status: 404, body: { code: "not_found", error: "This link is not valid. Ask HR to send it again." } };
  if (row.status === "Replaced" || row.status === "Revoked") {
    return { status: 410, body: { code: "replaced", error: "HR sent a newer link for this document. Use the latest one." } };
  }
  if (row.status !== "Signed" && expired(row, now)) {
    return { status: 410, body: { code: "expired", error: "This link has expired. Ask HR to send it again." } };
  }
  const snap = row.snapshot && typeof row.snapshot === "object" ? row.snapshot : {};
  return {
    status: 200,
    body: {
      title: str(row.title),
      no: str(row.doc_no),
      series: str(row.series),
      empName: str(row.emp_name),
      needsSignature: !!row.needs_signature,
      html: str(snap.html),
      css: str(snap.css),
      status: row.status === "Signed" ? "Signed" : "Sent",
      signedAt: str(row.signed_at),
      signedName: str(row.signed_name),
      signature: row.status === "Signed" ? str(row.signature) : "",
      via: str(row.via),
    },
  };
}

function cleanName(name) {
  return str(name).replace(/\s+/g, " ").trim().slice(0, 120);
}

/* The employee's answer. Returns the columns to write, or an error. */
function signPatch(row, input, meta, now) {
  const v = viewOf(row, now);
  if (v.status !== 200) return { status: v.status, error: v.body };
  if (row.status === "Signed") {
    return { status: 409, error: { code: "already_signed", error: "This document was already signed on " + str(row.signed_at) + "." } };
  }
  if (input.agree !== true) {
    return { status: 400, error: { code: "not_agreed", error: "Tick the box to confirm." } };
  }
  const name = cleanName(input.name);
  if (name.length < 3) return { status: 400, error: { code: "no_name", error: "Type your full name." } };
  let signature = "";
  if (row.needs_signature) {
    signature = str(input.signature);
    if (!PNG_RE.test(signature)) return { status: 400, error: { code: "no_signature", error: "Sign in the box first." } };
    if (signature.length < MIN_SIG) return { status: 400, error: { code: "no_signature", error: "The signature box is empty. Sign in the box first." } };
    if (signature.length > MAX_SIG) return { status: 400, error: { code: "too_large", error: "That signature is too large. Clear it and sign again." } };
  }
  const at = now || new Date();
  return {
    status: 200,
    patch: {
      status: "Signed",
      signed_at: at.toISOString(),
      signed_name: name,
      signature: signature,
      via: input.inPerson ? "in person" : "link",
      ip: str(meta && meta.ip).slice(0, 80),
      user_agent: str(meta && meta.userAgent).slice(0, 400),
    },
  };
}

function clientIp(headers) {
  const h = headers || {};
  const pick = h["x-nf-client-connection-ip"] || h["X-Nf-Client-Connection-Ip"] || h["x-forwarded-for"] || h["X-Forwarded-For"] || "";
  return str(pick).split(",")[0].trim();
}

/* The light row the portal reads: no snapshot. */
const STATUS_COLUMNS = [
  "reg_id", "series", "doc_no", "emp_id", "emp_name", "title", "needs_signature", "status",
  "created_at", "created_by", "expires_at", "opened_at", "signed_at", "signed_name", "signature", "via",
];

module.exports = {
  LINK_DAYS,
  SERIES,
  STATUS_COLUMNS,
  cleanCss,
  cleanHtml,
  cleanName,
  clientIp,
  createRow,
  expired,
  idForToken,
  linkUrl,
  newToken,
  sendable,
  sha256,
  signPatch,
  viewOf,
};
