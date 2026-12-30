"use strict";

/**
 * Claude's own view-only sign-in (2026-12-31), so a page can be checked live
 * without anybody else's password. README, "Claude's view-only sign-in".
 *
 * The key travels in the x-claude-view header, which the cloud environment
 * adds by itself, and only its scrypt hash is kept here (CLAUDE_VIEW_HASH).
 * Without that setting nothing below opens. Taking it away ends the HR
 * sessions at once; a pass or session on the other sites ends in two hours.
 *
 * View only is kept on the server. A signed-in viewer reaches a function only
 * through guard(), which names the reads it allows. Everything else is
 * refused, also in a function written later that nobody wrapped.
 *
 * The Motorpool site has its own copy (motorpool-artifact/netlify/lib).
 */

const crypto = require("crypto");
const session = require("./session");

const HEADER = "x-claude-view";
const NAME = "Claude (view only)";
const EMAIL = "claude-view-only";
const MIN_KEY = 24;
const SESSION_MS = 2 * 60 * 60 * 1000;
const PASS_MS = 5 * 60 * 1000;

function storedHash() { return String(process.env.CLAUDE_VIEW_HASH || "").trim(); }
function headerKey(event) {
  const h = (event && event.headers) || {};
  const name = Object.keys(h).filter(function (k) { return k.toLowerCase() === HEADER; })[0];
  return name ? String(h[name] || "").trim() : "";
}
function hashKey(key, salt) {
  const s = salt || crypto.randomBytes(16);
  return "scrypt$" + s.toString("hex") + "$" + crypto.scryptSync(String(key), s, 32).toString("hex");
}
function keyOk(key, stored) {
  const m = /^scrypt\$([a-f0-9]{32})\$[a-f0-9]{64}$/.exec(stored);
  return !!m && String(key).length >= MIN_KEY && String(key).length <= 400 && session.safeEqual(hashKey(key, Buffer.from(m[1], "hex")), stored);
}

/* Ties a session to the setting: a new or removed hash ends the old ones. */
function mark(stored) { return crypto.createHash("sha256").update("claude-view:" + stored).digest("hex").slice(0, 24); }
function payload(now) {
  return { sub: "claude-view", method: "view", view: true, vh: mark(storedHash()), email: EMAIL, name: NAME, role: "hr", department: "hr", exp: now.getTime() + SESSION_MS };
}
function live(s) { return !!(s && s.view === true && storedHash() && s.vh === mark(storedHash())); }

/* A five-minute pass the HR site gives, for the staff site or Motorpool. Both
   sites hold the same Supabase service key, so both can check it. */
function passSecret(secret) {
  const base = secret || process.env.SUPABASE_SERVICE_ROLE || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  return base ? crypto.createHash("sha256").update("claude-view-pass:" + base).digest("hex") : "";
}
function newPass(site, now, secret) { return session.signSession({ kind: "claude-view", site: site, exp: now.getTime() + PASS_MS }, passSecret(secret)); }
function readPass(token, site, secret) {
  const p = session.verifySession(String(token || ""), passSecret(secret));
  return !!(p && p.kind === "claude-view" && p.site === site);
}

/* Links that let their holder sign, answer or change something. */
function hideLinks(text) {
  return String(text)
    .replace(/([#?&](?:t|k|d|c)=)[A-Za-z0-9._~%-]{12,}/g, "$1hidden")
    .replace(/(\/dm#)[A-Za-z0-9._~%-]{12,}/g, "$1hidden")
    .replace(/("(?:token|pass)":")[^"]*"/g, '$1hidden"');
}

/* reads: the actions allowed. get: whether a plain GET is a read here. */
function guard(handler, opts) {
  const o = opts || {};
  return async function (event, context) {
    const s = session.sessionOf(event);
    if (!s || !s.view) return handler(event, context);
    const no = function (status, code, error) { return session.json(status, { ok: false, code: code, error: error }); };
    if (!live(s)) return no(401, "needs_reauth", "Sign in again.");
    if (event.httpMethod !== "OPTIONS") {
      let ok = event.httpMethod === "GET" && o.get === true;
      if (event.httpMethod === "POST") {
        let body = null;
        try { body = JSON.parse(event.body || "{}"); } catch (e) { return no(400, "bad_request", "That did not arrive whole."); }
        const what = (o.keys || ["action"]).map(function (k) { return body && body[k]; }).filter(Boolean);
        ok = what.length ? what.every(function (w) { return (o.reads || []).indexOf(String(w).trim()) >= 0; }) : (o.reads || []).indexOf("") >= 0;
      }
      if (!ok) return no(403, "view_only", "This sign-in can only look. Nothing was changed.");
    }
    session.allowView(event);
    const out = await handler(event, context);
    if (out && typeof out.body === "string" && !out.isBase64Encoded) out.body = hideLinks(out.body);
    return out;
  };
}

module.exports = { EMAIL, HEADER, MIN_KEY, NAME, SESSION_MS, guard, hashKey, headerKey, hideLinks, keyOk, live, mark, newPass, payload, readPass, storedHash };
