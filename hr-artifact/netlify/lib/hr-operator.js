"use strict";

/**
 * Who is working on the shared HR login (hr@corroconstruction.com).
 *
 * The mailbox is one account. A decision still has to name the person at
 * the keyboard. They pick themselves from the HR / admin employee list and
 * confirm with a personal PIN. The PIN is stored as scrypt, never as text.
 * The proof is a short signed cookie: it ends after 30 idle minutes or when
 * the Manila date changes, whichever comes first.
 *
 * A personal login (any other email) is already one person. Decisions keep
 * that account's own email and name. No PIN.
 */

const crypto = require("crypto");
const { formatManilaDate } = require("./manila");
const {
  parseCookieHeader,
  sessionCookie,
  signSession,
  verifySession,
} = require("./session");

const SHARED_EMAIL = "hr@corroconstruction.com";
const COOKIE_NAME = "hr_operator";
const IDLE_MS = 30 * 60 * 1000;
const PIN_RE = /^\d{4,8}$/;
const DECISION_COLUMNS = ["login_email", "operator_emp_id", "operator_name"];

const JEFFREY_EMAILS = [
  "jeffreycorro@corroconstruction.com",
  "jeffrey@corroconstruction.com",
];

function normEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function isSharedLogin(session) {
  return normEmail(session && session.email) === SHARED_EMAIL;
}

/* The president's own sign-in, never the shared HR one. */
function isPresident(session) {
  return JEFFREY_EMAILS.indexOf(normEmail(session && session.email)) >= 0;
}

function canResetPins(session) {
  if (!session || typeof session !== "object") return false;
  if (String(session.role || "").trim().toLowerCase() === "admin") return true;
  return JEFFREY_EMAILS.indexOf(normEmail(session.email)) >= 0;
}

/* 2026-12-15h: people Jeffrey put on the HR list by name although their 201
   says another department. Catherine A. Largo is the Safety Officer: "let
   Catherine Largo add in the report . also put her name in HR list". Her 201
   stays as it is, because payroll reads the department. */
const EXTRA_HR_IDS = Object.freeze(["e1282"]);

function isHrAdminEmployee(emp) {
  if (!emp || typeof emp !== "object") return false;
  if (emp.deleted === true || String(emp.deleted || "").toLowerCase() === "true") return false;
  const status = String(emp.status || "").trim();
  if (/^(separated|resigned|terminated|awol|inactive|retired|deceased)$/i.test(status)) return false;
  if (/^eoc$/i.test(status) || /end\s*of\s*contract/i.test(status)) return false;
  if (EXTRA_HR_IDS.indexOf(String(emp.id || "")) >= 0) return true;
  const dept = String(emp.dept || "").trim().toLowerCase();
  const pos = String(emp.position || "").trim().toLowerCase();
  if (dept === "admin" || dept === "hr" || dept === "human resource" || dept === "human resources") return true;
  if (/\bhuman resource\b|\bhr\b|\badmin\b/.test(pos)) return true;
  return false;
}

function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(pin), salt, 32, { N: 16384, r: 8, p: 1 });
  return "scrypt$16384$8$1$" + salt.toString("hex") + "$" + key.toString("hex");
}

function verifyPin(pin, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!N || !r || !p) return false;
  let salt;
  let expect;
  try {
    salt = Buffer.from(parts[4], "hex");
    expect = Buffer.from(parts[5], "hex");
  } catch (e) {
    return false;
  }
  if (!salt.length || !expect.length) return false;
  const key = crypto.scryptSync(String(pin), salt, expect.length, { N: N, r: r, p: p });
  if (key.length !== expect.length) return false;
  return crypto.timingSafeEqual(key, expect);
}

function pinOk(pin) {
  return PIN_RE.test(String(pin || "").trim());
}

function signOperator(actor, now, secret) {
  const at = now instanceof Date ? now : new Date(now);
  return signSession(
    {
      kind: "operator",
      empId: String(actor.empId || "").slice(0, 48),
      name: String(actor.name || "").slice(0, 160),
      email: normEmail(actor.email),
      day: formatManilaDate(at),
      iat: at.getTime(),
      exp: at.getTime() + IDLE_MS,
    },
    secret
  );
}

function readOperator(event, now, secret) {
  const headers = (event && event.headers) || {};
  const cookie = headers.cookie || headers.Cookie || "";
  const parsed = parseCookieHeader(cookie);
  const payload = verifySession(parsed[COOKIE_NAME], secret);
  if (!payload || payload.kind !== "operator") return null;
  if (!payload.empId || !payload.name || !payload.email) return null;
  const at = now instanceof Date ? now : new Date();
  if (payload.day !== formatManilaDate(at)) return null;
  return {
    empId: String(payload.empId),
    name: String(payload.name),
    email: normEmail(payload.email),
    day: String(payload.day),
  };
}

function operatorCookie(token, event, clear) {
  if (clear) {
    const secure = sessionCookie("", event, { clear: true }).includes("Secure") ? "; Secure" : "";
    return COOKIE_NAME + "=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0" + secure;
  }
  const maxAge = Math.floor(IDLE_MS / 1000);
  const secure = sessionCookie("x", event).includes("Secure") ? "; Secure" : "";
  return COOKIE_NAME + "=" + encodeURIComponent(token) + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + maxAge + secure;
}

/**
 * Shared login without a live operator: not ok.
 * Anyone else: ok, identified by their own account.
 */
function actorFrom(event, session, now, secret) {
  if (!session || typeof session !== "object") {
    return {
      ok: false,
      status: 401,
      body: { code: "needs_reauth", error: "Sign in to the HR portal first." },
    };
  }
  if (!isSharedLogin(session)) {
    const name = String(session.name || session.full_name || session.fullName || "").trim();
    return {
      ok: true,
      shared: false,
      email: String(session.email || "").trim(),
      empId: "",
      name: name || String(session.email || "").trim(),
    };
  }
  const op = readOperator(event, now, secret);
  if (!op || op.email !== normEmail(session.email)) {
    return {
      ok: false,
      shared: true,
      status: 401,
      body: {
        code: "needs_operator",
        error: "Choose who is working and enter your PIN.",
      },
    };
  }
  return {
    ok: true,
    shared: true,
    email: normEmail(session.email),
    empId: op.empId,
    name: op.name,
  };
}

function forDecision(session, actor) {
  const base = session && typeof session === "object" ? session : {};
  const who = actor && actor.ok ? actor : { email: base.email || "", empId: "", name: base.name || "", shared: false };
  const email = who.email || base.email || "";
  const distinct = who.name && who.name !== email ? who.name : "";
  return {
    email: email,
    name: who.name || base.name || base.full_name || "",
    sub: base.sub,
    method: base.method,
    role: base.role,
    department: base.department,
    login_email: email,
    operator_emp_id: who.shared ? who.empId || "" : "",
    operator_name: who.shared ? (who.name || "") : distinct,
    shared: !!who.shared,
  };
}

function decisionColumns(who, reopen) {
  if (reopen) {
    return { login_email: "", operator_emp_id: "", operator_name: "" };
  }
  return {
    login_email: String((who && (who.login_email || who.email)) || "").slice(0, 160),
    operator_emp_id: String((who && who.operator_emp_id) || "").slice(0, 48),
    operator_name: String((who && who.operator_name) || "").slice(0, 160),
  };
}

function stripDecisionColumns(patch) {
  const out = Object.assign({}, patch || {});
  DECISION_COLUMNS.forEach(function (k) { delete out[k]; });
  return out;
}

function publicOperator(actor) {
  if (!actor || !actor.ok || !actor.shared) return null;
  return { empId: actor.empId, name: actor.name };
}

module.exports = {
  COOKIE_NAME,
  DECISION_COLUMNS,
  EXTRA_HR_IDS,
  IDLE_MS,
  JEFFREY_EMAILS,
  PIN_RE,
  SHARED_EMAIL,
  actorFrom,
  canResetPins,
  decisionColumns,
  forDecision,
  hashPin,
  isHrAdminEmployee,
  isPresident,
  isSharedLogin,
  normEmail,
  operatorCookie,
  pinOk,
  publicOperator,
  readOperator,
  signOperator,
  stripDecisionColumns,
  verifyPin,
};
