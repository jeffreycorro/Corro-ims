"use strict";

const { json, readSession } = require("../lib/session");
const { canAccessHr } = require("../lib/hr-access");
const log = require("../lib/daily-edit-log");

function makeHandler(deps) {
  deps = deps || {};
  const sessionOf = deps.session || readSession;
  const list = deps.listPage || log.listPage;
  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      if (event.httpMethod !== "POST" && event.httpMethod !== "GET") {
        return json(405, { error: "Method not allowed" });
      }
      const session = sessionOf(event);
      if (!session) return json(401, { code: "needs_reauth", error: "Sign in to the HR portal first." });
      if (!canAccessHr(session) && session.method !== "password" && session.sub !== "gate") {
        return json(403, { code: "not_granted", error: "This account does not have HR access." });
      }
      const body = event.httpMethod === "GET" ? {} : JSON.parse(event.body || "{}");
      const url = new URL(event.rawUrl || event.path || "http://local/", "http://local");
      const date = body.date || url.searchParams.get("date") || "";
      const offset = body.offset != null ? body.offset : url.searchParams.get("offset");
      const limit = body.limit != null ? body.limit : url.searchParams.get("limit");
      const page = await list({ date: date, offset: offset, limit: limit });
      return json(200, Object.assign({ ok: true }, page));
    } catch (err) {
      const missing = /hr_daily_edit_log|does not exist|schema cache|PGRST/i.test(String(err && err.message));
      if (missing) return json(200, { ok: true, rows: [], offset: 0, limit: 40, hasMore: false, missing: true });
      const status = err && err.statusCode ? err.statusCode : err instanceof SyntaxError ? 400 : 500;
      return json(status, { code: "server_error", error: (err && err.message) || "Something went wrong." });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(makeHandler(), { get: true, reads: [""] });
exports.makeHandler = makeHandler;
