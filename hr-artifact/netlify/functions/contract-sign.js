"use strict";

/**
 * POST /.netlify/functions/contract-sign
 *
 * HR (signed in):  create {regId, html, css, empName, companyName, witnessName} → {signing}
 *                  status {regIds?}                                             → {signings}
 *                  stop   {regId}                                               → {stopped}
 *                  file   {id}                                                  → the signed contract and its photo
 * Signer (link):   view   {id, token}                                           → the contract
 *                  sign   {id, token, name, signature, agree}                   → {turn, next}
 *                  photo  {id, token, photo, agree, witnessAgree} or {decline}  → {photo}
 *
 * Rows live in public.hr_contract_signs, photos in the private bucket
 * hr-contract-photos (supabase/migrations/20261228000001_hr_contract_sign.sql).
 * Only this function, with the service role, reads and writes them.
 */

const { json, readSession } = require("../lib/session");
const supabase = require("../lib/supabase");
const docSign = require("../lib/doc-sign");
const lib = require("../lib/contract-sign");

const TABLE = "/rest/v1/hr_contract_signs";
const BUCKET = "hr-contract-photos";
const PHOTO_URL_SECONDS = 600;
const LIST = "id,reg_id,doc_no,status,signers,photo,rev,created_at,expires_at,completed_at";

function enc(v) {
  return encodeURIComponent(String(v == null ? "" : v));
}

async function storageCall(method, path, body, contentType) {
  const url = supabase.supabaseUrl();
  const key = supabase.serviceRole();
  if (!url || !key) throw Object.assign(new Error("Photo storage is not configured on this site."), { statusCode: 500 });
  const res = await fetch(url + "/storage/v1" + path, {
    method: method,
    headers: { apikey: key, authorization: "Bearer " + key, "content-type": contentType || "application/json" },
    body: body == null ? undefined : contentType ? body : JSON.stringify(body),
  });
  const out = await res.json().catch(function () { return null; });
  return { ok: res.ok, json: out };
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
    async rowsFor(regIds) {
      let query = "select=" + LIST + "&status=neq.Stopped&order=created_at.desc&limit=500";
      if (regIds && regIds.length) query += "&reg_id=in.(" + regIds.map(function (r) { return enc('"' + String(r).replace(/["\\]/g, "") + '"'); }).join(",") + ")";
      const rows = await supabase.rest({ method: "GET", path: TABLE, query: query });
      return Array.isArray(rows) ? rows : [];
    },
    async insertRow(row) {
      const rows = await supabase.rest({ method: "POST", path: TABLE, prefer: "return=representation", body: row });
      return Array.isArray(rows) ? rows[0] : rows;
    },
    /* Changes the row only if nobody else changed it since it was read. */
    async patchRow(id, rev, patch) {
      const rows = await supabase.rest({
        method: "PATCH", path: TABLE, query: "id=eq." + enc(id) + "&rev=eq." + enc(rev) + "&status=eq.Open",
        prefer: "return=representation", body: patch,
      });
      return Array.isArray(rows) && rows[0] ? rows[0] : null;
    },
    async putPhoto(path, bytes) {
      const res = await storageCall("POST", "/object/" + BUCKET + "/" + path, bytes, "image/jpeg");
      if (!res.ok) throw Object.assign(new Error("The picture did not save. Try again."), { statusCode: 502 });
    },
    async dropPhoto(path) {
      await storageCall("DELETE", "/object/" + BUCKET + "/" + path);
    },
    async photoUrl(path) {
      const res = await storageCall("POST", "/object/sign/" + BUCKET + "/" + path, { expiresIn: PHOTO_URL_SECONDS });
      const u = res.ok && res.json && (res.json.signedURL || res.json.signedUrl);
      return u ? supabase.supabaseUrl() + "/storage/v1" + (u.charAt(0) === "/" ? "" : "/") + u : "";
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
  const secret = deps.secret;
  const ended = deps.ended || require("../lib/screen").ended;

  async function load(body) {
    const id = String(body.id || "").trim();
    return lib.ID_RE.test(id) ? store.getRow(id) : null;
  }

  function metaOf(event) {
    const h = event.headers || {};
    return { ip: docSign.clientIp(h), userAgent: h["user-agent"] || h["User-Agent"] || "" };
  }

  async function create(body, who, event) {
    const regId = String(body.regId || "").trim();
    if (!regId) return json(400, { code: "bad_request", error: "Which contract? regId is missing." });
    const reg = await store.regDoc(regId);
    const made = lib.createRow(body, reg, who, now(), secret);
    if (made.error) return json(made.error.code === "not_found" ? 404 : 409, made.error);
    const old = await store.rowsFor([regId]);
    if (old.some(function (r) { return r.signers.some(function (s) { return s.signed_at; }); })) {
      return json(409, { code: "has_signatures", error: "Someone already signed this contract. Stop that signing first if the contract has to change." });
    }
    for (const r of old) await store.patchRow(r.id, r.rev, { status: "Stopped", rev: r.rev + 1 });
    await store.insertRow(made.row);
    return json(200, { ok: true, signing: lib.adminSummary(made.row, originOf(event), secret, now()) });
  }

  async function status(body, event) {
    const ids = Array.isArray(body.regIds) ? body.regIds.map(String).filter(Boolean).slice(0, 200) : null;
    const rows = await store.rowsFor(ids);
    return json(200, { ok: true, signings: rows.map(function (r) { return lib.adminSummary(r, originOf(event), secret, now()); }) });
  }

  async function stop(body) {
    const rows = await store.rowsFor([String(body.regId || "")]);
    let n = 0;
    for (const r of rows) if (await store.patchRow(r.id, r.rev, { status: "Stopped", rev: r.rev + 1 })) n += 1;
    return json(200, { ok: true, stopped: n });
  }

  async function file(body) {
    const row = await load(body);
    if (!row) return json(404, { code: "not_found", error: "That signing is not on file." });
    const url = row.photo && row.photo.path ? await store.photoUrl(row.photo.path) : "";
    return json(200, { ok: true, file: lib.adminFile(row, url) });
  }

  async function view(body) {
    const row = await load(body);
    const out = lib.viewOf(row, lib.signerFor(row, body.token), now());
    return json(out.status, out.error || out.body);
  }

  async function sign(body, event) {
    const row = await load(body);
    const out = lib.signPatch(row, body.token, body, metaOf(event), session(event), now());
    if (out.status !== 200) return json(out.status, out.error);
    const saved = await store.patchRow(row.id, row.rev, out.patch);
    if (!saved) return json(409, { code: "conflict", error: "This contract changed while you were signing. Open the link again." });
    const next = lib.currentSigner(saved), key = lib.signerFor(row, body.token).key;
    /* the signing tablet: the employee stays for the photo, the others are done */
    if (key !== "employee") await ended("contract:" + row.id + ":" + key);
    return json(200, { ok: true, status: saved.status, next: next ? next.name : "" });
  }

  async function photo(body) {
    const row = await load(body);
    const out = lib.photoPatch(row, body.token, body, now());
    if (out.status !== 200) return json(out.status, out.error);
    if (out.bytes) await store.putPhoto(out.patch.photo.path, out.bytes);
    const saved = await store.patchRow(row.id, row.rev, out.patch);
    if (!saved) {
      /* not on the record, so the file must not stay behind either */
      if (out.bytes) await store.dropPhoto(out.patch.photo.path);
      return json(409, { code: "conflict", error: "This contract changed meanwhile. Open the link again." });
    }
    await ended("contract:" + row.id + ":employee");
    return json(200, { ok: true, photo: out.bytes ? "taken" : "declined" });
  }

  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const body = JSON.parse(event.body || "{}");
      const action = String(body.action || "").trim();
      if (action === "view") return await view(body);
      if (action === "sign") return await sign(body, event);
      if (action === "photo") return await photo(body);
      const who = session(event);
      if (!who) return json(401, { code: "needs_reauth", error: "Sign in to the HR portal first." });
      if (action === "create") return await create(body, who, event);
      if (action === "status") return await status(body, event);
      if (action === "stop") return await stop(body);
      if (action === "file") return await file(body);
      return json(400, { code: "bad_request", error: "Unknown action." });
    } catch (err) {
      const code = err && err.statusCode ? err.statusCode : err instanceof SyntaxError ? 400 : 500;
      return json(code, { code: "server_error", error: (err && err.message) || "Something went wrong." });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(makeHandler(), { reads: ["status", "file"] });
exports.makeHandler = makeHandler;
