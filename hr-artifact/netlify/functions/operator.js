"use strict";

/**
 * POST /.netlify/functions/operator
 *
 * status                         → { required, operator, canReset }
 * list                           → HR / admin employees and whether a PIN is set
 * confirm  { empId, pin, pinAgain } → sets the PIN the first time, then checks it
 * touch                          → slides the 30-minute idle window, same Manila day
 * switch                         → clears the operator cookie
 * reset    { empId }             → Jeffrey or an admin clears a PIN
 *
 * The PIN is hashed before it is stored. The response never includes a hash.
 */

const { json, readSession, sessionSecret } = require("../lib/session");
const { canAccessHr } = require("../lib/hr-access");
const supabase = require("../lib/supabase");
const op = require("../lib/hr-operator");

const attempts = new Map();

function clientIp(event) {
  const h = (event && event.headers) || {};
  const forwarded = h["x-forwarded-for"] || h["X-Forwarded-For"] || "";
  return String(forwarded).split(",")[0].trim() || "unknown";
}

function tooMany(key, now) {
  const windowMs = 15 * 60 * 1000;
  const rec = attempts.get(key) || { count: 0, start: now };
  if (now - rec.start > windowMs) {
    rec.count = 0;
    rec.start = now;
  }
  rec.count += 1;
  attempts.set(key, rec);
  return rec.count > 8;
}

function clearAttempts(key) {
  attempts.delete(key);
}

const EMP_SELECT = [
  "id",
  "name:data->>name",
  "empNo:data->>empNo",
  "dept:data->>dept",
  "position:data->>position",
  "status:data->>status",
  "deleted:data->>deleted",
].join(",");

function defaultDeps() {
  return {
    session: readSession,
    now: function () { return new Date(); },
    secret: sessionSecret,
    async employees() {
      const rows = await supabase.rest({
        method: "GET",
        path: "/rest/v1/docs",
        query: "collection=eq.employees&select=" + EMP_SELECT + "&limit=5000",
      });
      return Array.isArray(rows) ? rows : [];
    },
    async pins() {
      const rows = await supabase.rest({
        method: "GET",
        path: "/rest/v1/hr_operator_pins",
        query: "select=emp_id,name,pin_hash",
      });
      return Array.isArray(rows) ? rows : [];
    },
    async savePin(row) {
      await supabase.rest({
        method: "POST",
        path: "/rest/v1/hr_operator_pins",
        query: "on_conflict=emp_id",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: row,
      });
    },
    async deletePin(empId) {
      await supabase.rest({
        method: "DELETE",
        path: "/rest/v1/hr_operator_pins",
        query: "emp_id=eq." + encodeURIComponent(empId),
      });
    },
  };
}

function statusOf(event, session, now, secret) {
  const actor = op.actorFrom(event, session, now, secret);
  return {
    authenticated: true,
    required: op.isSharedLogin(session),
    shared: op.isSharedLogin(session),
    email: session.email || null,
    name: session.name || session.full_name || null,
    role: session.role || null,
    operator: actor.ok && actor.shared ? { empId: actor.empId, name: actor.name } : null,
    canReset: op.canResetPins(session),
    idleMinutes: op.IDLE_MS / 60000,
  };
}

function makeHandler(deps) {
  deps = deps || defaultDeps();
  const sessionOf = deps.session || readSession;
  const now = deps.now || function () { return new Date(); };
  const secretOf = function () {
    return deps.secret ? (typeof deps.secret === "function" ? deps.secret() : deps.secret) : sessionSecret();
  };

  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      const body = event.httpMethod === "GET" ? {} : JSON.parse(event.body || "{}");
      const action = String(body.action || (event.httpMethod === "GET" ? "status" : "")).trim();
      if (action === "switch") {
        return json(200, { ok: true, operator: null }, { "set-cookie": op.operatorCookie("", event, true) });
      }
      const session = sessionOf(event);
      if (!session) return json(401, { code: "needs_reauth", error: "Sign in to the HR portal first." });
      if (!canAccessHr(session) && session.method !== "password" && session.sub !== "gate") {
        return json(403, { code: "not_granted", error: "This account does not have HR access." });
      }
      const secret = secretOf();
      if (action === "status" || action === "") {
        return json(200, statusOf(event, session, now(), secret));
      }
      if (action === "list") {
        const people = (await deps.employees()).filter(op.isHrAdminEmployee);
        let pinRows = [];
        try { pinRows = await deps.pins(); } catch (e) { pinRows = []; }
        const has = {};
        pinRows.forEach(function (r) { if (r && r.emp_id && r.pin_hash) has[r.emp_id] = true; });
        people.sort(function (a, b) { return String(a.name || "").localeCompare(String(b.name || "")); });
        return json(200, {
          ok: true,
          people: people.slice(0, 200).map(function (e) {
            return {
              empId: e.id,
              name: String(e.name || "").slice(0, 160),
              empNo: String(e.empNo || "").slice(0, 20),
              hasPin: !!has[e.id],
            };
          }),
        });
      }
      if (action === "touch") {
        const actor = op.actorFrom(event, session, now(), secret);
        if (!actor.ok) return json(actor.status || 401, actor.body);
        if (!actor.shared) return json(200, { ok: true, operator: null, required: false });
        const token = op.signOperator(actor, now(), secret);
        return json(200, { ok: true, operator: { empId: actor.empId, name: actor.name } }, {
          "set-cookie": op.operatorCookie(token, event),
        });
      }
      if (action === "reset") {
        if (!op.canResetPins(session)) {
          return json(403, { code: "not_granted", error: "Only Jeffrey or an admin can reset a PIN." });
        }
        const empId = String(body.empId || "").trim();
        if (!empId) return json(400, { code: "bad_request", error: "Which person?" });
        await deps.deletePin(empId);
        return json(200, { ok: true, reset: empId });
      }
      if (action !== "confirm") return json(400, { code: "bad_request", error: "Unknown action." });
      if (!op.isSharedLogin(session)) {
        return json(200, statusOf(event, session, now(), secret));
      }
      const empId = String(body.empId || "").trim();
      const pin = String(body.pin || "").trim();
      const people = (await deps.employees()).filter(op.isHrAdminEmployee);
      const person = people.filter(function (e) { return e.id === empId; })[0];
      if (!person) return json(400, { code: "bad_person", error: "Pick a name from the HR and admin list." });
      if (!op.pinOk(pin)) return json(400, { code: "bad_pin", error: "The PIN is 4 to 8 digits." });
      const key = clientIp(event) + "|" + empId;
      let pinRows = [];
      try { pinRows = await deps.pins(); }
      catch (e) {
        return json(503, { code: "not_provisioned", error: "The operator list is not ready yet. Apply the HR migration, then try again." });
      }
      const row = pinRows.filter(function (r) { return r && r.emp_id === empId; })[0];
      if (!row || !row.pin_hash) {
        const again = String(body.pinAgain || "").trim();
        if (!again) {
          return json(200, { ok: false, code: "set_pin", needsPin: true, error: "Choose a PIN and enter it again." });
        }
        if (again !== pin) {
          if (tooMany(key, now().getTime())) {
            return json(429, { code: "rate_limited", error: "Too many PIN attempts. Wait 15 minutes." });
          }
          return json(400, { code: "pin_mismatch", error: "The two PINs do not match." });
        }
        await deps.savePin({
          emp_id: empId,
          name: String(person.name || "").slice(0, 160),
          pin_hash: op.hashPin(pin),
          set_at: now().toISOString(),
        });
      } else {
        if (tooMany(key, now().getTime())) {
          return json(429, { code: "rate_limited", error: "Too many PIN attempts. Wait 15 minutes." });
        }
        if (!op.verifyPin(pin, row.pin_hash)) {
          return json(401, { code: "bad_pin", error: "That PIN does not match." });
        }
      }
      clearAttempts(key);
      const actor = { empId: empId, name: String(person.name || "").slice(0, 160), email: session.email };
      const token = op.signOperator(actor, now(), secret);
      return json(200, {
        ok: true,
        required: true,
        operator: { empId: actor.empId, name: actor.name },
      }, { "set-cookie": op.operatorCookie(token, event) });
    } catch (err) {
      const missing = /hr_operator_pins|does not exist|schema cache|PGRST/i.test(String(err && err.message));
      if (missing) {
        return json(503, { code: "not_provisioned", error: "Apply the HR operator migration, then try again." });
      }
      const status = err && err.statusCode ? err.statusCode : err instanceof SyntaxError ? 400 : 500;
      return json(status, { code: "server_error", error: (err && err.message) || "Something went wrong." });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(makeHandler(), { get: true, reads: ["status", "list", "touch", "switch"] });
exports.makeHandler = makeHandler;
exports._attempts = attempts;
