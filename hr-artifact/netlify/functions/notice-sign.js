"use strict";

/**
 * /.netlify/functions/notice-sign
 *
 * HR (signed in):  create  { title, sections, prompts, signers, ... } → { id, token, url }
 *                  list                                            → { notices }
 *                  get     { id }                                  → full notice, url, signatures
 * iPad (token):    GET  header x-notice-token                      → the notice
 *                  POST { action: "save_draft"|"sign", token, responses, signatures }
 *
 * The token is read from the header or the JSON body, never from the query
 * string, because /notice#t=<token> keeps it out of access logs.
 * Rows live in public.hr_notice_signs. Only this function, with the service
 * role, reads and writes them.
 */

const { json, readSession } = require("../lib/session");
const supabase = require("../lib/supabase");
const notice = require("../lib/notice-sign");

const TABLE = "/rest/v1/hr_notice_signs";

function enc(v) {
  return encodeURIComponent(String(v == null ? "" : v));
}

function defaultStore() {
  return {
    async insertRow(row) {
      const rows = await supabase.rest({ method: "POST", path: TABLE, prefer: "return=representation", body: row });
      return Array.isArray(rows) ? rows[0] : rows;
    },
    async getById(id) {
      const rows = await supabase.rest({ method: "GET", path: TABLE, query: "id=eq." + enc(id) + "&select=*" });
      return Array.isArray(rows) && rows[0] ? rows[0] : null;
    },
    async getByHash(hash) {
      const rows = await supabase.rest({ method: "GET", path: TABLE, query: "token_hash=eq." + enc(hash) + "&select=*" });
      return Array.isArray(rows) && rows[0] ? rows[0] : null;
    },
    async patchRows(filter, patch) {
      const rows = await supabase.rest({
        method: "PATCH",
        path: TABLE,
        query: filter,
        prefer: "return=representation",
        body: patch,
      });
      return Array.isArray(rows) ? rows : [];
    },
    async listRows() {
      const query = "select=" + notice.LIST_COLUMNS.join(",") + "&order=created_at.desc&limit=200";
      const rows = await supabase.rest({ method: "GET", path: TABLE, query: query });
      return Array.isArray(rows) ? rows : [];
    },
  };
}

function originOf(event) {
  const h = event.headers || {};
  const host = h["x-forwarded-host"] || h.host || h.Host || "";
  if (process.env.URL && /corcondev-hr/.test(process.env.URL)) return process.env.URL;
  return host ? "https://" + String(host).split(",")[0].trim() : process.env.URL || "";
}

function tokenFrom(event, body) {
  const header = notice.headerValue(event && event.headers, "x-notice-token");
  if (header) return header.trim();
  if (body && body.token) return String(body.token).trim();
  return "";
}

function makeHandler(deps) {
  deps = deps || {};
  const store = deps.store || defaultStore();
  const now = deps.now || function () { return new Date(); };
  const session = deps.session || readSession;
  const ended = deps.ended || require("../lib/screen").ended;
  const secret = deps.secret;

  async function loadByToken(token) {
    const hash = notice.tokenHash(token);
    if (!hash) return null;
    return store.getByHash(hash);
  }

  async function create(body, who, event) {
    const made = notice.createRow(body, who, now(), secret);
    if (made.error) {
      const code = made.error.code === "not_configured" ? 500 : 400;
      return json(code, made.error);
    }
    await store.insertRow(made.row);
    return json(200, {
      ok: true,
      id: made.row.id,
      token: made.token,
      url: notice.linkUrl(originOf(event), made.token),
    });
  }

  async function list() {
    const rows = await store.listRows();
    return json(200, { ok: true, notices: rows.map(notice.summary) });
  }

  async function getOne(body, event) {
    const id = String((body && body.id) || "").trim();
    if (!id) return json(400, { code: "bad_request", error: "Which notice? id is missing." });
    const row = await store.getById(id);
    if (!row) return json(404, { code: "not_found", error: "That notice is not on file." });
    return json(200, { ok: true, notice: notice.adminView(row, originOf(event), secret) });
  }

  async function view(event, body) {
    const token = tokenFrom(event, body);
    if (!token) return json(400, { code: "bad_request", error: "This link is missing its code." });
    const row = await loadByToken(token);
    const pub = notice.publicView(row);
    if (!pub) return json(404, { code: "not_found", error: "This link is not valid. Ask HR for a new one." });
    return json(200, { ok: true, notice: pub });
  }

  async function mutate(token, build) {
    const hash = notice.tokenHash(token);
    if (!hash) return json(404, { code: "not_found", error: "This link is not valid. Ask HR for a new one." });
    for (let attempt = 0; attempt < 3; attempt++) {
      const row = await store.getByHash(hash);
      const out = build(row);
      if (out.status !== 200) return json(out.status, out.error);
      const filter = "id=eq." + enc(row.id) + "&updated_at=eq." + enc(row.updated_at) + "&status=neq.completed";
      const done = await store.patchRows(filter, out.patch);
      if (done.length) {
        if (done[0].status === "completed") await ended("notice:" + done[0].id);
        return json(200, { ok: true, notice: notice.publicView(done[0]) });
      }
    }
    return json(409, { code: "conflict", error: "This notice changed. Reload it and try again." });
  }

  function metaOf(event) {
    return {
      ip: notice.clientIp(event && event.headers),
      userAgent: notice.headerValue(event && event.headers, "user-agent"),
    };
  }

  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      if (event.httpMethod === "GET") return await view(event, null);
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const body = JSON.parse(event.body || "{}");
      const action = String(body.action || "").trim();
      if (action === "view" || action === "get_public") return await view(event, body);
      if (action === "save_draft" || action === "sign") {
        const token = tokenFrom(event, body);
        if (!token) return json(400, { code: "bad_request", error: "This link is missing its code." });
        const build = action === "save_draft"
          ? function (row) { return notice.draftPatch(row, body, now()); }
          : function (row) { return notice.signPatch(row, body, metaOf(event), now()); };
        return await mutate(token, build);
      }
      const who = session(event);
      if (!who) return json(401, { code: "needs_reauth", error: "Sign in to the HR portal first." });
      if (action === "create") return await create(body, who, event);
      if (action === "list") return await list();
      if (action === "get") return await getOne(body, event);
      return json(400, { code: "bad_request", error: "Unknown action." });
    } catch (err) {
      const code = err && err.statusCode ? err.statusCode : err instanceof SyntaxError ? 400 : 500;
      return json(code, { code: "server_error", error: (err && err.message) || "Something went wrong." });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(makeHandler(), { reads: ["list", "get"] });
exports.makeHandler = makeHandler;
