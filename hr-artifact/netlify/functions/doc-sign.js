"use strict";

/**
 * POST /.netlify/functions/doc-sign
 *
 * HR (signed in):  create  {regId, html, css, title, empName, empId}  → {url, expiresAt}
 *                  status  {regIds?}                                  → {rows}
 *                  revoke  {regId}                                    → {revoked}
 * Employee (link): view    {token}                                    → the approved form
 *                  sign    {token, name, signature?, agree, inPerson} → {signedAt}
 *
 * Rows live in public.hr_doc_sign (supabase/migrations/20261208000001_hr_doc_sign.sql),
 * written only here with the service role. See netlify/lib/doc-sign.js.
 */

const { json, readSession } = require("../lib/session");
const supabase = require("../lib/supabase");
const docSign = require("../lib/doc-sign");

const TABLE = "/rest/v1/hr_doc_sign";

function enc(v) {
  return encodeURIComponent(String(v == null ? "" : v));
}

function defaultStore() {
  return {
    async regDoc(id) {
      const row = await supabase.getDoc("docreg", id);
      return row && row.data ? Object.assign({ id: id }, row.data) : null;
    },
    async getRow(id) {
      const rows = await supabase.rest({ method: "GET", path: TABLE, query: "id=eq." + enc(id) + "&select=*" });
      return Array.isArray(rows) && rows[0] ? rows[0] : null;
    },
    async insertRow(row) {
      const rows = await supabase.rest({ method: "POST", path: TABLE, prefer: "return=representation", body: row });
      return Array.isArray(rows) ? rows[0] : rows;
    },
    /* Only rows still in `status` change, so two taps cannot both sign. */
    async patchRows(filter, patch) {
      const rows = await supabase.rest({ method: "PATCH", path: TABLE, query: filter, prefer: "return=representation", body: patch });
      return Array.isArray(rows) ? rows : [];
    },
    async listRows(regIds) {
      let query = "select=" + docSign.STATUS_COLUMNS.join(",") + "&order=created_at.desc&limit=2000";
      if (regIds && regIds.length) query += "&reg_id=in.(" + regIds.map(function (r) { return '"' + String(r).replace(/"/g, "") + '"'; }).map(enc).join(",") + ")";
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

function makeHandler(deps) {
  deps = deps || {};
  const store = deps.store || defaultStore();
  const now = deps.now || function () { return new Date(); };
  const session = deps.session || readSession;
  const ended = deps.ended || require("../lib/screen").ended;

  async function create(body, who, event) {
    const regId = String(body.regId || "").trim();
    if (!regId) return json(400, { code: "bad_request", error: "Which document? regId is missing." });
    const reg = await store.regDoc(regId);
    const made = docSign.createRow(body, reg, who, now());
    if (made.error) return json(made.error.code === "not_found" ? 404 : 409, made.error);
    /* One live link per document: an older unsigned link stops working. */
    await store.patchRows("reg_id=eq." + enc(made.row.reg_id) + "&status=eq.Sent", { status: "Replaced" });
    await store.insertRow(made.row);
    return json(200, {
      ok: true,
      url: docSign.linkUrl(originOf(event), made.token),
      expiresAt: made.row.expires_at,
      needsSignature: made.row.needs_signature,
      docSha256: made.row.doc_sha256,
    });
  }

  async function view(body) {
    const id = docSign.idForToken(body.token);
    const row = id ? await store.getRow(id) : null;
    const out = docSign.viewOf(row, now());
    if (out.status === 200 && row && !row.opened_at && row.status === "Sent") {
      try { await store.patchRows("id=eq." + enc(id) + "&opened_at=is.null", { opened_at: now().toISOString() }); } catch (e) {}
    }
    return json(out.status, out.body);
  }

  async function sign(body, event) {
    const id = docSign.idForToken(body.token);
    const row = id ? await store.getRow(id) : null;
    const out = docSign.signPatch(row, body, {
      ip: docSign.clientIp(event.headers),
      userAgent: (event.headers && (event.headers["user-agent"] || event.headers["User-Agent"])) || "",
    }, now());
    if (out.status !== 200) return json(out.status, out.error);
    const done = await store.patchRows("id=eq." + enc(id) + "&status=eq.Sent", out.patch);
    if (!done.length) return json(409, { code: "already_signed", error: "This document was already signed." });
    await ended("doc:" + done[0].reg_id);
    return json(200, { ok: true, signedAt: out.patch.signed_at, signedName: out.patch.signed_name, via: out.patch.via });
  }

  async function status(body) {
    const ids = Array.isArray(body.regIds) ? body.regIds.map(String).filter(Boolean).slice(0, 500) : null;
    const rows = await store.listRows(ids);
    return json(200, { ok: true, rows: rows });
  }

  async function revoke(body) {
    const regId = String(body.regId || "").trim();
    if (!regId) return json(400, { code: "bad_request", error: "Which document? regId is missing." });
    const rows = await store.patchRows("reg_id=eq." + enc(regId) + "&status=eq.Sent", { status: "Revoked" });
    return json(200, { ok: true, revoked: rows.length });
  }

  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const body = JSON.parse(event.body || "{}");
      const action = String(body.action || "").trim();
      if (action === "view") return await view(body);
      if (action === "sign") return await sign(body, event);
      const who = session(event);
      if (!who) return json(401, { code: "needs_reauth", error: "Sign in to the HR portal first." });
      if (action === "create") return await create(body, who, event);
      if (action === "status") return await status(body);
      if (action === "revoke") return await revoke(body);
      return json(400, { code: "bad_request", error: "Unknown action." });
    } catch (err) {
      const code = err && err.statusCode ? err.statusCode : err instanceof SyntaxError ? 400 : 500;
      return json(code, { code: "server_error", error: (err && err.message) || "Something went wrong." });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(makeHandler(), { reads: ["status"] });
exports.makeHandler = makeHandler;
