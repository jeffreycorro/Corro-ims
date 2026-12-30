"use strict";

/**
 * /.netlify/functions/slides — presentations (see netlify/lib/slides.js).
 *
 * POST with a link:   view {token}
 * POST, HR signed in: door
 * POST with a door:   enter {door}
 * POST with a pass, or HR signed in:
 *                     list   get {id}   save {id?, rev, title, slides}
 *                     link {id, set: "on" | "off" | "new"}   remove {id}
 *                     starter {name}   notes {token}   upload {size}
 *
 * The slides room is on the second HR site (public/presentations.html). HR
 * staff signed in there get a pass from the staff function; "door" lets someone
 * in the HR portal step over without a second sign-in.
 *
 * Rows live in public.hr_slides
 * (supabase/migrations/20261230000020_hr_slides.sql). Only this function reads
 * and writes them. The view action reads nothing else.
 */

const { json, readSession } = require("../lib/session");
const { canAccessHr } = require("../lib/hr-access");
const supabase = require("../lib/supabase");
const storage = require("../lib/supabase-storage");
const lib = require("../lib/slides");
const { APPLICANT_SITE } = require("../lib/hire");
const { buildUploadPath } = require("./files");
const starters = require("../lib/slides-onboarding");

const TABLE = "/rest/v1/hr_slides";
/* Long enough for a whole day of orientation without a refresh. */
const PICTURE_SECONDS = 12 * 3600;
const PICTURE_BYTES = 10 * 1024 * 1024;

function enc(v) { return encodeURIComponent(String(v == null ? "" : v)); }
function first(rows) { return Array.isArray(rows) && rows[0] ? rows[0] : null; }

function defaultStore() {
  return {
    async byToken(hash) { return first(await supabase.rest({ method: "GET", path: TABLE, query: "token_hash=eq." + enc(hash) + "&removed_at=is.null&select=*" })); },
    async byId(id) { return first(await supabase.rest({ method: "GET", path: TABLE, query: "id=eq." + enc(id) + "&removed_at=is.null&select=*" })); },
    async insert(row) { return first(await supabase.rest({ method: "POST", path: TABLE, prefer: "return=representation", body: row })); },
    /* Changes the row only if nobody changed it since it was read. */
    async patch(id, rev, patch) {
      return first(await supabase.rest({ method: "PATCH", path: TABLE, query: "id=eq." + enc(id) + "&rev=eq." + enc(rev), prefer: "return=representation", body: Object.assign({}, patch, { rev: rev + 1 }) }));
    },
    async list() { return (await supabase.rest({ method: "GET", path: TABLE, query: "removed_at=is.null&select=*&order=updated_at.desc&limit=200" })) || []; },
    async fileUrl(path) { return (await storage.signDownload(path, PICTURE_SECONDS)).signedUrl; },
    async uploadUrl(path) { await storage.ensureBucket(); return (await storage.signUpload(path)).uploadUrl; },
  };
}

function originOf(event) {
  if (process.env.URL && /corcondev-hr/.test(process.env.URL)) return APPLICANT_SITE;
  const h = event.headers || {};
  const host = String(h["x-forwarded-host"] || h.host || h.Host || "").split(",")[0].trim();
  return host ? "https://" + host : "";
}

const viewName = require("../lib/claude-view").NAME;

function makeHandler(deps) {
  deps = deps || {};
  const store = deps.store || defaultStore();
  const now = deps.now || function () { return new Date(); };
  const session = deps.session || readSession;
  const secret = deps.secret;

  const gone = function () { return json(404, { code: "not_found", error: "That presentation is no longer on file." }); };
  const busy = function () { return json(409, { code: "conflict", error: "Someone else changed this presentation. Open it again to see their version." }); };

  async function byToken(body) {
    const hash = lib.tokenHash(body.token);
    return hash ? store.byToken(hash) : null;
  }
  async function view(body) {
    const row = await byToken(body);
    if (!row) return json(404, { code: "not_found", error: "This link is turned off. Ask HR for the new one." });
    const slides = lib.forShow(row.slides);
    await Promise.all(slides.map(async function (s) {
      const path = lib.safeImg(s.img);
      delete s.img;
      delete s.src;
      if (path) { try { s.picture = await store.fileUrl(path); } catch (e) { /* the words still show */ } }
    }));
    return json(200, { ok: true, title: row.title, slides: slides });
  }
  async function notes(body) {
    const row = await byToken(body);
    if (!row) return gone();
    return json(200, { ok: true, title: row.title, slides: lib.forShow(row.slides).map(function (s) { return { title: s.title, notes: row.slides[s.src].notes }; }) });
  }

  async function byId(id) { return lib.ID_RE.test(String(id || "")) ? store.byId(String(id)) : null; }
  function full(row, event) { return json(200, { ok: true, deck: Object.assign(lib.summary(row, originOf(event), secret), { slides: row.slides }) }); }

  /* The slides with their pictures signed, for the editor. */
  async function open(row, event) {
    const pics = {};
    await Promise.all((row.slides || []).map(async function (s) {
      const path = lib.safeImg(s.img);
      if (path) { try { pics[path] = await store.fileUrl(path); } catch (e) { /* the words can still be edited */ } }
    }));
    return json(200, { ok: true, pics: pics, deck: Object.assign(lib.summary(row, originOf(event), secret), { slides: row.slides }) });
  }
  async function upload(body) {
    const size = Number(body.size);
    if (!(size > 0 && size <= PICTURE_BYTES)) return json(400, { code: "bad_request", error: "That picture is too big." });
    const path = buildUploadPath({ parentId: "slides", title: "slide.jpg", now: now() });
    return json(200, { ok: true, path: path, uploadUrl: await store.uploadUrl(path) });
  }

  async function save(body, who, event) {
    const at = now().toISOString();
    const by = String(who.email || who.name || "HR");
    const data = { title: lib.line(body.title, 120) || "Untitled", slides: lib.cleanSlides(body.slides), updated_at: at, updated_by: by };
    if (!body.id) {
      const row = Object.assign({ id: lib.newId(), rev: 1, token_hash: null, token_cipher: null, created_at: at, created_by: by }, data);
      await store.insert(row);
      return full(row, event);
    }
    const row = await byId(body.id);
    if (!row) return gone();
    if (row.rev !== Number(body.rev)) return busy();
    const saved = await store.patch(row.id, row.rev, data);
    return saved ? full(saved, event) : busy();
  }

  async function link(body, event) {
    const row = await byId(body.id);
    if (!row) return gone();
    if (body.set === "on" && row.token_cipher) return full(row, event);
    const patch = body.set === "off" ? { token_hash: null, token_cipher: null } : lib.newLink(secret);
    const saved = await store.patch(row.id, row.rev, patch);
    return saved ? full(saved, event) : busy();
  }

  async function remove(body) {
    const row = await byId(body.id);
    if (!row) return gone();
    /* kept in the table, so a wrong press can be undone in Supabase */
    const saved = await store.patch(row.id, row.rev, { removed_at: now().toISOString(), token_hash: null, token_cipher: null });
    return saved ? json(200, { ok: true }) : busy();
  }

  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const body = JSON.parse(event.body || "{}");
      const action = String(body.action || "");
      if (action === "view") return await view(body);
      if (action === "enter") {
        const door = lib.readPass(body.door, "door", secret);
        return door ? json(200, { ok: true, pass: lib.newPass("portal", door.by, now(), secret) }) : json(401, { code: "needs_reauth", error: "That link from the HR portal has expired. Open Presentations there again." });
      }
      const pass = body.pass ? lib.readPass(body.pass, "pass", secret) : null;
      const who = pass ? { name: pass.by } : session(event);
      if (!who) return json(401, { code: "needs_reauth", error: "Please sign in." });
      if (!pass && !canAccessHr(who)) return json(403, { code: "not_granted", error: "Only HR and admin can open this." });
      if (pass && pass.by === viewName && ["list", "get", "starter"].indexOf(action) < 0) return json(403, { code: "view_only", error: "This sign-in can only look. Nothing was changed." });
      if (action === "door") {
        if (pass) return json(403, { code: "not_granted", error: "Only the HR portal can open this." });
        return json(200, { ok: true, url: originOf(event) + "/presentations#d=" + lib.newPass("door", who.email || who.name, now(), secret) });
      }
      if (action === "upload") return await upload(body);
      if (action === "list") return json(200, { ok: true, decks: (await store.list()).map(function (r) { return lib.summary(r, originOf(event), secret); }) });
      if (action === "get") { const row = await byId(body.id); return row ? await open(row, event) : gone(); }
      if (action === "save") return await save(body, who, event);
      if (action === "link") return await link(body, event);
      if (action === "remove") return await remove(body);
      if (action === "notes") return await notes(body);
      if (action === "starter") {
        const s = starters.starter(String(body.name || ""));
        return s ? json(200, { ok: true, title: s.title, slides: lib.cleanSlides(s.slides) }) : json(404, { code: "not_found", error: "No such starter." });
      }
      return json(400, { code: "bad_request", error: "Unknown action." });
    } catch (err) {
      const code = err && err.statusCode ? err.statusCode : err instanceof SyntaxError ? 400 : 500;
      let msg = (err && err.message) || "Something went wrong.";
      if (/hr_slides|schema cache/i.test(msg)) msg = "Presentations are not switched on yet: the hr_slides table has to be added in Supabase first.";
      return json(code, { code: "server_error", error: msg });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(makeHandler(), { reads: ["list", "get", "starter"] });
exports.makeHandler = makeHandler;
