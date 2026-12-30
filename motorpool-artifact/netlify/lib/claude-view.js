"use strict";

/**
 * Claude's view-only sign-in on the Motorpool site (2026-12-31). The key and
 * the rules are on the HR site (hr-artifact/netlify/lib/claude-view.js and its
 * README). A session here starts only from a five-minute pass that site gave;
 * both hold the same Supabase service key, so this one can check it. Turning
 * it off there ends the last session here within two hours.
 *
 * A signed-in viewer reaches a function only through guard(), which names the
 * reads it allows. Everything else is refused, also in a function written
 * later that nobody wrapped.
 */

const crypto = require("crypto");
const session = require("./session");

const SESSION_MS = 2 * 60 * 60 * 1000;

function payload(now) {
  return { sub: "claude-view", method: "view", view: true, email: "claude-view-only", name: "Claude (view only)", role: "hr", department: "hr", exp: now.getTime() + SESSION_MS };
}
function passSecret() {
  const base = process.env.SUPABASE_SERVICE_ROLE || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  return base ? crypto.createHash("sha256").update("claude-view-pass:" + base).digest("hex") : "";
}
function readPass(token) {
  const p = session.verifySession(String(token || ""), passSecret());
  return !!(p && p.kind === "claude-view" && p.site === "motorpool");
}

/* The Office passcode's hash is short work to guess, so it is not sent. */
function hidePass(text) { return String(text).replace(/("pass":")[^"]*"/g, '$1hidden"'); }

function guard(handler, opts) {
  const o = opts || {};
  return async function (event, context) {
    const s = session.sessionOf(event);
    if (!s || !s.view) return handler(event, context);
    if (event.httpMethod !== "OPTIONS") {
      let ok = event.httpMethod === "GET" && o.get === true;
      if (event.httpMethod === "POST") {
        let body = null;
        try { body = JSON.parse(event.body || "{}"); } catch (e) { return session.json(400, { error: "Expected JSON" }); }
        const what = String((body && body[o.key || "action"]) || "").trim();
        ok = (o.reads || []).indexOf(what) >= 0;
      }
      if (!ok) return session.json(403, { ok: false, code: "view_only", error: "This sign-in can only look. Nothing was changed." });
    }
    session.allowView(event);
    const out = await handler(event, context);
    if (out && typeof out.body === "string" && !out.isBase64Encoded) out.body = hidePass(out.body);
    return out;
  };
}

module.exports = { SESSION_MS, guard, payload, readPass };
