"use strict";

const {
  configuredMethods,
  gatePassword,
  gateRequired,
  json,
  readSession,
  sessionOf,
  safeEqual,
  sessionCookie,
  signSession,
  supabaseAuthEnabled,
} = require("../lib/session");
const { getProfile, rest, verifySupabaseJwt, verifySupabasePassword } = require("../lib/supabase");
const { canAccessHr, deniedMessage } = require("../lib/hr-access");
const hrOperator = require("../lib/hr-operator");
const { formatManilaIso } = require("../lib/manila");
const { capabilities } = require("../lib/capabilities");
const { attachFunctionEvent } = require("../lib/google-sa");
const view = require("../lib/claude-view");
const ticket = require("../lib/site-ticket");

const loginAttempts = new Map();

function clientIp(event) {
  const h = event.headers || {};
  const forwarded = h["x-forwarded-for"] || h["X-Forwarded-For"] || "";
  return String(forwarded).split(",")[0].trim() || "unknown";
}

function rateLimitLogin(event) {
  const ip = clientIp(event);
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const rec = loginAttempts.get(ip) || { count: 0, start: now };
  if (now - rec.start > windowMs) {
    rec.count = 0;
    rec.start = now;
  }
  rec.count += 1;
  loginAttempts.set(ip, rec);
  if (rec.count > 8) {
    const err = new Error("Too many login attempts. Try again later.");
    err.statusCode = 429;
    throw err;
  }
}

async function methodsPayload(event) {
  const caps = await capabilities(event);
  return {
    methods: configuredMethods(),
    gateRequired: gateRequired() && Boolean(gatePassword()),
    timezone: "Asia/Manila",
    serverTime: formatManilaIso(),
    capabilities: caps,
    sample: caps.sample,
    mcp: caps.mcp,
    transcribe: caps.transcribe,
    tts: caps.tts,
  };
}

function sessionPublicFields(session, event) {
  if (!session) {
    return { sub: null, method: null, email: null, role: null, department: null, name: null, shared: false, operator: null };
  }
  const actor = event ? hrOperator.actorFrom(event, session) : null;
  return {
    sub: session.sub || null,
    method: session.method || null,
    email: session.email || null,
    role: session.role || null,
    department: session.department || null,
    name: session.name || null,
    shared: hrOperator.isSharedLogin(session),
    operator: actor && actor.ok && actor.shared ? { empId: actor.empId, name: actor.name } : null,
    canReset: hrOperator.canResetPins(session),
  };
}

/* Claude's view-only session is a session here too: this function changes nothing. */
function whoIs(event) {
  const s = sessionOf(event);
  return s && s.view ? (view.live(s) ? s : null) : readSession(event);
}

/* Claude's own sign-in (lib/claude-view.js). view-setup turns the key in the
   header into the hash to keep, only while no hash is kept yet. */
function viewAction(action, event) {
  const key = view.headerKey(event);
  const stored = view.storedHash();
  if (action === "view-setup") {
    if (stored) return json(404, { error: "Unknown action" });
    if (key.length < view.MIN_KEY) return json(400, { code: "no_key", error: "No key arrived, or it is under " + view.MIN_KEY + " characters." });
    rateLimitLogin(event);
    return json(200, { hash: view.hashKey(key) });
  }
  if (action === "view-pass") {
    const s = whoIs(event);
    if (!s || !s.view) return json(401, { error: "Sign in first." });
    return json(200, { staff: view.newPass("staff", new Date()), motorpool: view.newPass("motorpool", new Date()) });
  }
  if (!stored) return json(404, { error: "Unknown action" });
  if (!view.keyOk(key, stored)) {
    rateLimitLogin(event);
    return json(401, { error: "Invalid credentials" });
  }
  const s = view.payload(new Date());
  return json(200, { authenticated: true, ...sessionPublicFields(s, event) }, { "set-cookie": sessionCookie(signSession(s), event) });
}

async function statusBody(event) {
  const session = whoIs(event);
  return {
    authenticated: Boolean(session),
    ...sessionPublicFields(session, event),
    ...(await methodsPayload(event)),
  };
}

async function sessionFromSupabaseUser(user, accessToken) {
  if (!user || !user.id) return null;
  const profile = await getProfile(user.id, accessToken);
  if (!canAccessHr(profile)) {
    const err = new Error(deniedMessage());
    err.statusCode = 403;
    throw err;
  }
  return {
    sub: user.id,
    method: "supabase",
    email: user.email || (profile && profile.email) || null,
    role: profile.role,
    department: profile.department,
    name: profile.full_name || null,
  };
}

/* HR holds pay and 201 files: only an email or Face ID sign-in carries over,
   and only to that same account here, with HR's own check. */
async function sessionFromTicket(code) {
  const who = await ticket.redeem(code);
  if (!who || who.by !== "email") return null;
  const user = await ticket.accountByEmail(who.email, rest);
  return user ? sessionFromSupabaseUser(user) : null;
}

exports.handler = async (event) => {
  try {
    attachFunctionEvent(event);
    if (event.httpMethod === "OPTIONS") {
      return { statusCode: 204, headers: { "cache-control": "no-store" }, body: "" };
    }

    if (event.httpMethod === "GET") {
      return json(200, await statusBody(event));
    }

    if (event.httpMethod !== "POST") {
      return json(405, { error: "Method not allowed" });
    }

    const body = JSON.parse(event.body || "{}");
    const action = body.action || "status";

    if (action === "status") {
      return json(200, await statusBody(event));
    }

    if (action === "logout") {
      return json(
        200,
        { authenticated: false, ...(await methodsPayload(event)) },
        { "set-cookie": sessionCookie("", event, { clear: true }) }
      );
    }

    if (action === "view-setup" || action === "view-login" || action === "view-pass") return viewAction(action, event);

    if (action !== "login") {
      return json(400, { error: "Unknown action" });
    }

    const methods = configuredMethods();
    if (methods.length === 0) {
      return json(503, {
        error:
          "HR login is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY on this Netlify site (same project as the company portal).",
      });
    }

    /* a ticket cannot be guessed, and one office shares one address */
    if (!body.ticket) rateLimitLogin(event);

    let sessionPayload = body.ticket ? await sessionFromTicket(body.ticket) : null;

    if (!sessionPayload && !body.ticket && supabaseAuthEnabled()) {
      if (body.email && body.password) {
        const token = await verifySupabasePassword(body.email, body.password);
        sessionPayload = await sessionFromSupabaseUser(token.user, token.access_token);
      } else if (body.access_token) {
        const user = await verifySupabaseJwt(body.access_token);
        sessionPayload = await sessionFromSupabaseUser(user, body.access_token);
      }
    }

    if (!sessionPayload && gatePassword() && body.password != null && !body.email && !body.access_token) {
      if (safeEqual(body.password, gatePassword())) {
        sessionPayload = { sub: "gate", method: "password" };
      }
    }

    if (!sessionPayload) {
      return json(401, { error: "Invalid credentials", ...(await methodsPayload(event)) });
    }

    const token = signSession(sessionPayload);
    return json(
      200,
      {
        authenticated: true,
        ...sessionPublicFields(sessionPayload, event),
        ...(await methodsPayload(event)),
      },
      { "set-cookie": sessionCookie(token, event) }
    );
  } catch (err) {
    const status = err.statusCode || 500;
    return json(status, { error: err.message || "Auth error", ...(await methodsPayload(event)) });
  }
};
