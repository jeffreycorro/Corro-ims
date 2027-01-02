"use strict";

/**
 * /.netlify/functions/mynimo, HR signed in only.
 * POST {action: "view"}                 what waits for HR, and if the mailbox is connected
 * POST {action: "run"}                  look at the mailbox now
 * POST {action: "pick", key, to}        to: an applicant's id, "new" or "skip"
 */

const { json, readSession } = require("../lib/session");
const { canAccessHr } = require("../lib/hr-access");
const mynimo = require("../lib/mynimo-run");

function makeHandler(deps) {
  deps = deps || {};
  const api = deps.api || mynimo.make(deps), session = deps.session || readSession;
  return async function (event) {
    try {
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const who = session(event);
      if (!who) return json(401, { code: "needs_reauth", error: "Sign in to the HR portal first." });
      if (!canAccessHr(who)) return json(403, { code: "not_granted", error: "Only HR and admin can open this." });
      const body = JSON.parse(event.body || "{}");
      if (body.action === "view") return json(200, await api.view());
      if (body.action === "run") { const r = await api.run(); return json(200, Object.assign(await api.view(), { ran: r })); }
      if (body.action === "pick") {
        const out = await api.pick(body.key, String(body.to || ""), who.name || who.email || "HR");
        return out.status === 200 ? json(200, await api.view()) : json(out.status, out.error);
      }
      return json(400, { error: "Unknown action." });
    } catch (err) {
      return json(err instanceof SyntaxError ? 400 : (err && err.statusCode) || 500, { error: (err && err.message) || "Something went wrong." });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(makeHandler(), { reads: ["view"] });
exports.makeHandler = makeHandler;
