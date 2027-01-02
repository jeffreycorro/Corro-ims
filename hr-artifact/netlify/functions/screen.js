"use strict";

/**
 * /.netlify/functions/screen — send a paper to a paired tablet (netlify/lib/screen.js).
 *
 * POST, the tablet:      pair {code}   ask {left}
 * POST, HR signed in:    views   add {name}   code {id}   remove {id}
 *                        send {id, link | ref, url, person, what}
 *                        back {id, n}
 */

const { cookieSecure, json, parseCookieHeader, readSession } = require("../lib/session");
const { canAccessHr } = require("../lib/hr-access");
const lib = require("../lib/screen");

function makeHandler(deps) {
  deps = deps || {};
  const screens = deps.screens || lib.make(deps);
  const session = deps.session || readSession;
  const out = function (r, headers) { return json(r.status, r.body, headers); };

  return async function handler(event) {
    try {
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const body = JSON.parse(event.body || "{}"), action = String(body.action || ""), who = session(event), h = event.headers || {};
      if (action === "pair" || action === "ask") {
        /* whoever signs must not find an open HR portal on the tablet */
        if (who) return json(200, { ok: true, state: "signed-in" });
        if (action === "ask") return out(await screens.ask(parseCookieHeader(h.cookie || h.Cookie || "")[lib.COOKIE], body.left));
        const r = await screens.pair(body.code);
        return out(r, r.key ? { "set-cookie": lib.COOKIE + "=" + r.key + "; Path=" + lib.COOKIE_PATH + "; HttpOnly; SameSite=Strict; Max-Age=31536000" + (cookieSecure(event) ? "; Secure" : "") } : {});
      }
      if (!who) return json(401, { code: "needs_reauth", error: "Sign in to the HR portal first." });
      if (!canAccessHr(who)) return json(403, { code: "not_granted", error: "Only HR and admin can open this." });
      if (action === "views") return out(await screens.views());
      if (action === "add") return out(await screens.add(body.name));
      if (action === "code") return out(await screens.newCode(body.id));
      if (action === "remove") return out(await screens.remove(body.id));
      if (action === "send") return out(await screens.send(body.id, body, who.name || who.email || "HR"));
      if (action === "back") return out(await screens.back(body.id, body.n));
      return json(400, { code: "bad_request", error: "Unknown action." });
    } catch (err) {
      return json(err && err.statusCode ? err.statusCode : err instanceof SyntaxError ? 400 : 500, { code: "server_error", error: (err && err.message) || "Something went wrong." });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(makeHandler(), { reads: ["views"] });
exports.makeHandler = makeHandler;
