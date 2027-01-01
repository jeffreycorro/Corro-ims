"use strict";

/**
 * /.netlify/functions/hire — paperless hiring links (see netlify/lib/hire.js).
 *
 * POST, HR signed in:  create {kind, refId, …}   list {ids?}   get {id}
 *                      stop {id}  filed {id}  mark {id, marks}  library {path}
 * POST, with a link:   view {token}   start {token}   save {token, draft}
 *                      upload {token, key, name, data | remove}
 *                      submit {token, draft, signature, …}
 * POST, HR signed in, the interview view:
 *                      room {id}   room-save {id, draft}   room-submit {id, …}
 *                      room-door {id}: the same view on the second site
 * POST, on the second site: room-enter {door}, then the three above with {pass}
 * GET ?record=<id>, HR signed in: the finished paper.
 *
 * Rows live in public.hr_hire_links
 * (supabase/migrations/20261230000003_hr_hire_links.sql). Only this function
 * reads and writes them. It never writes applicants or employees: the portal
 * files a finished link, so a save open on an HR screen is not overwritten.
 */

const { json, readSession } = require("../lib/session");
const { canAccessHr } = require("../lib/hr-access");
const supabase = require("../lib/supabase");
const storage = require("../lib/supabase-storage");
const docSign = require("../lib/doc-sign");
const lib = require("../lib/hire");
const { recordHtml } = require("../lib/hire-record");

const TABLE = "/rest/v1/hr_hire_links";
const FILE_SECONDS = 3600;

function enc(v) { return encodeURIComponent(String(v == null ? "" : v)); }
function first(rows) { return Array.isArray(rows) && rows[0] ? rows[0] : null; }

function defaultStore() {
  return {
    async doc(collection, id) {
      const row = id ? await supabase.getDoc(collection, String(id)) : null;
      return row && row.data ? Object.assign({ id: String(id) }, row.data) : null;
    },
    async byToken(hash) { return first(await supabase.rest({ method: "GET", path: TABLE, query: "token_hash=eq." + enc(hash) + "&select=*" })); },
    async byId(id) { return first(await supabase.rest({ method: "GET", path: TABLE, query: "id=eq." + enc(id) + "&select=*" })); },
    async insert(row) { return first(await supabase.rest({ method: "POST", path: TABLE, prefer: "return=representation", body: row })); },
    /* Changes the row only if nobody changed it since it was read. */
    async patch(row, patch) {
      return first(await supabase.rest({ method: "PATCH", path: TABLE, query: "id=eq." + enc(row.id) + "&rev=eq." + enc(row.rev), prefer: "return=representation", body: Object.assign({}, patch, { rev: row.rev + 1 }) }));
    },
    async list() {
      return (await supabase.rest({ method: "GET", path: TABLE, query: "select=" + lib.LIST_COLUMNS.join(",") + "&order=created_at.desc&limit=500" })) || [];
    },
    /* Every link of one person: their applicant record, and their 201 once hired. */
    async forPerson(ids) {
      return (await supabase.rest({ method: "GET", path: TABLE, query: "ref_id=in.(" + ids.map(function (i) { return enc('"' + String(i).replace(/["\\]/g, "") + '"'); }).join(",") + ")&select=*&order=created_at.asc&limit=100" })) || [];
    },
    async putFile(path, bytes, mime) { await storage.putObject(path, bytes, mime); },
    async dropFile(path) { await storage.removeObject(path); },
    async fileUrl(path) { return (await storage.signDownload(path, FILE_SECONDS)).signedUrl; },
    async readFile(path) { return storage.readObject(path); },
  };
}

/* Where the links open: the second site, or this same host on a test copy. */
function originOf(event) {
  if (process.env.URL && /corcondev-hr/.test(process.env.URL)) return lib.APPLICANT_SITE;
  const h = event.headers || {};
  const host = String(h["x-forwarded-host"] || h.host || h.Host || "").split(",")[0].trim();
  return host ? "https://" + host : "";
}

function makeHandler(deps) {
  deps = deps || {};
  const store = deps.store || defaultStore();
  const now = deps.now || function () { return new Date(); };
  const session = deps.session || readSession;
  const secret = deps.secret;

  function no(out) { return json(out.status, out.error); }
  function busy() { return json(409, { code: "conflict", error: "Something else saved at the same time. Try again." }); }

  /* Closes an exam whose time ran out while its page was shut. */
  async function settle(row) {
    const patch = lib.expirePatch(row, now());
    return patch ? (await store.patch(row, patch)) || (await store.byId(row.id)) : row;
  }
  async function byToken(body) {
    const hash = lib.tokenHash(body.token);
    const row = hash ? await store.byToken(hash) : null;
    return row ? settle(row) : null;
  }

  async function withUrls(body) {
    const url = async function (o, from, to) { if (/^exam-art\//.test(o[from] || "")) o[to] = "/" + o[from]; else if (o[from]) { try { o[to] = await store.fileUrl(o[from]); } catch (e) { o[to] = ""; } } delete o[from]; };
    await Promise.all((body.docs || []).map(function (d) { return url(d, "path", "url"); })
      .concat((body.items || []).concat(body.written || []).map(function (it) { return url(it, "img", "picture"); })));
    return body;
  }

  async function person(row) {
    if (!row.ref_id) return [row];
    const a = row.kind === "onboard" ? null : await store.doc("applicants", row.ref_id);
    return store.forPerson([row.ref_id].concat(a && a.hiredEmpId ? [a.hiredEmpId] : []));
  }

  async function view(body, event) {
    const row = await byToken(body);
    let steps = [];
    if (row && (row.kind === "apply" || row.kind === "exam" || lib.isWritten(row))) {
      /* the form still opens if the steps cannot be read */
      try { steps = lib.stepsOf(await person(row), row, now(), function (r) { return lib.linkOf(r, originOf(event), secret); }); } catch (e) { steps = []; }
    }
    const out = lib.viewOf(row, now(), steps);
    if (out.status !== 200) return no(out);
    /* a department head sees what the applicant typed, but no scores */
    if (row.kind === "interview" && !lib.isWritten(row) && row.status !== "Done") out.body.typed = lib.typedOf(row, await store.forPerson([row.ref_id]));
    if (!row.opened_at && row.status === "Open") await store.patch(row, { opened_at: now().toISOString() });
    return json(200, await withUrls(out.body));
  }

  async function start(body, event) {
    const row = await byToken(body);
    const out = lib.startPatch(row, now(), body);
    if (out.status !== 200) return no(out);
    if (out.patch && !(await store.patch(row, out.patch))) {
      /* two taps on Start: the first one counts */
      const again = await byToken(body);
      if (!again || again.status !== "Started") return busy();
    }
    return view(body, event);
  }

  /* The interview view: HR signed in, by the link's id instead of its token. */
  async function roomRow(body) {
    const row = await byId(body.id);
    return row && row.kind === "interview" && !lib.isWritten(row) ? row : null;
  }
  async function room(body, away) {
    const row = await roomRow(body);
    const out = lib.viewOf(row, now());
    if (out.status !== 200) return no(out);
    if (row.status !== "Done") {
      const rows = await store.forPerson([row.ref_id]);
      const sheet = out.body.sheet = lib.sheetOf(await store.doc("applicants", row.ref_id), rows);
      out.body.typed = lib.typedOf(row, rows);
      if (away) {
        /* the portal's own file links need its sign-in, which is not there */
        const file = /^\/\.netlify\/functions\/files\?path=([^&#]+)$/.exec(sheet.resume);
        sheet.applicationId = "";
        if (file) { try { sheet.resume = await store.fileUrl(lib.safePath(decodeURIComponent(file[1]))); } catch (e) { sheet.resume = ""; } }
      }
    }
    if (!row.opened_at && row.status === "Open") await store.patch(row, { opened_at: now().toISOString() });
    return json(200, out.body);
  }

  async function save(body, find) {
    for (let i = 0; i < 2; i += 1) {
      const row = await (find || byToken)(body);
      const out = lib.savePatch(row, body, now());
      if (out.status !== 200) return no(out);
      if (await store.patch(row, out.patch)) return json(200, { ok: true });
    }
    return busy();
  }

  async function upload(body) {
    let out = null;
    for (let i = 0; i < 3; i += 1) {
      const row = await byToken(body);
      out = lib.uploadPatch(row, body, now());
      if (out.status !== 200) return no(out);
      if (out.bytes) await store.putFile(out.path, out.bytes, out.mime);
      const saved = await store.patch(row, out.patch);
      if (saved) {
        if (out.drop) { try { await store.dropFile(out.drop); } catch (e) { /* off the record already */ } }
        return json(200, { ok: true, files: lib.viewOf(saved, now()).body.files });
      }
      if (out.bytes) { try { await store.dropFile(out.path); } catch (e) { /* never on the record */ } }
    }
    return busy();
  }

  async function submit(body, event, find, who) {
    const h = event.headers || {};
    const meta = { ip: docSign.clientIp(h), userAgent: h["user-agent"] || h["User-Agent"] || "", hr: who ? who.email || who.sub || "HR" : "" };
    for (let i = 0; i < 2; i += 1) {
      const row = await (find || byToken)(body);
      const out = lib.submitPatch(row, body, meta, now());
      if (out.status !== 200) return no(out);
      if (await store.patch(row, out.patch)) return json(200, { ok: true });
    }
    return busy();
  }

  async function create(body, who, event) {
    const kind = String(body.kind || "");
    const src = {};
    if (kind === "onboard") {
      src.employee = await store.doc("employees", body.refId);
      const ids = (Array.isArray(body.resources) ? body.resources : []).slice(0, 40);
      src.resources = (await Promise.all(ids.map(function (id) { return store.doc("resources", id); }))).filter(Boolean);
    } else if (body.refId) {
      src.applicant = await store.doc("applicants", body.refId);
      if (!src.applicant) return json(404, { code: "not_found", error: "Save the applicant first, then make the link." });
    }
    if (kind === "exam") src.exam = await store.doc("exams", body.examId);
    if (kind === "interview") src.guide = await store.doc("exams", body.guideId);
    const made = lib.createRow(body, src, who, now(), secret);
    if (made.status !== 200) return no(made);
    await store.insert(made.row);
    return json(200, { ok: true, link: lib.summary(made.row, originOf(event), secret, now()) });
  }

  async function list(event) {
    const rows = [];
    for (const r of await store.list()) {
      const over = r.kind === "exam" && r.status === "Started" && Date.parse(r.deadline_at) + lib.GRACE_MS < now().getTime();
      rows.push(over ? await settle(await store.byId(r.id)) : r);
    }
    return json(200, { ok: true, links: rows.map(function (r) { return lib.summary(r, originOf(event), secret, now()); }) });
  }

  async function byId(id) { return lib.ID_RE.test(String(id || "")) ? store.byId(String(id)) : null; }

  async function get(body) {
    const row = await byId(body.id);
    if (!row || row.status !== "Done") return json(404, { code: "not_found", error: "That is not finished yet." });
    const p = row.payload;
    const written = (row.result.written || []).map(function (w, i) { return Object.assign({ model: ((p.written || [])[i] || {}).model || "" }, w); });
    const info = { by: p.by || "", guideTitle: p.guideTitle, examId: p.examId, examTitle: p.examTitle, form: p.form, guideId: p.guideId, roleId: p.roleId, type: p.type, position: p.position };
    return json(200, { ok: true, id: row.id, kind: row.kind, refId: row.ref_id, name: row.person_name, createdBy: row.created_by, doneAt: row.done_at, filedAt: row.filed_at || "", info: info, result: Object.assign({}, row.result, { written: written }) });
  }

  async function patchById(body, make) {
    const row = await byId(body.id);
    if (!row) return json(404, { code: "not_found", error: "That link is not on file." });
    const out = make(row);
    if (out.status !== 200) return no(out);
    return (await store.patch(row, out.patch)) ? json(200, { ok: true }) : busy();
  }

  /* The size and fingerprint of a company document HR just uploaded. */
  async function library(body) {
    const path = lib.safePath(body.path);
    if (!path) return json(400, { code: "bad_request", error: "Which file?" });
    const file = await store.readFile(path);
    const bytes = Buffer.from(file.bytes);
    const type = lib.sniff(bytes);
    if (!type) return json(400, { code: "bad_file", error: "Use a PDF or a picture. Save a Word file as PDF first." });
    return json(200, { ok: true, file: { path: path, mime: type.mime, size: bytes.length, sha256: lib.sha256(bytes) } });
  }

  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      const hr = function () {
        const who = session(event);
        if (!who) return { no: json(401, { code: "needs_reauth", error: "Sign in to the HR portal first." }) };
        if (!canAccessHr(who)) return { no: json(403, { code: "not_granted", error: "Only HR and admin can open this." }) };
        return { who: who };
      };
      if (event.httpMethod === "GET") {
        const g = hr();
        if (g.no) return g.no;
        const row = await byId((event.queryStringParameters || {}).record);
        if (!row || row.status !== "Done") return json(404, { code: "not_found", error: "That record is not finished." });
        return {
          statusCode: 200,
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "content-security-policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'" },
          body: recordHtml(row),
        };
      }
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const body = JSON.parse(event.body || "{}");
      const action = String(body.action || "");
      if (action === "view") return await view(body, event);
      if (action === "start") return await start(body, event);
      if (action === "save") return await save(body);
      if (action === "upload") return await upload(body);
      if (action === "submit") return await submit(body, event);
      if (action === "room-enter") {
        const door = lib.readPass(body.door, "door", now(), secret);
        return door ? json(200, { ok: true, id: door.id, pass: lib.newPass("pass", door.id, door.by, now(), secret) }) : json(401, { code: "needs_reauth", error: "This page was opened too late. Open the interview again from the HR portal." });
      }
      if (body.pass) {
        const pass = lib.readPass(body.pass, "pass", now(), secret);
        if (!pass) return json(401, { code: "needs_reauth", error: "This interview was open for too long. Open it again from the HR portal. What you typed is saved." });
        const only = Object.assign({}, body, { id: pass.id });
        if (action === "room") return await room(only, true);
        if (action === "room-save") return await save(only, roomRow);
        if (action === "room-submit") return await submit(only, event, roomRow, { email: pass.by });
        return json(403, { code: "not_granted", error: "Open this from the HR portal." });
      }
      const g = hr();
      if (g.no) return g.no;
      if (action === "room-door") {
        const row = await roomRow(body);
        if (!row) return json(404, { code: "not_found", error: "That interview is not on file." });
        return json(200, { ok: true, url: originOf(event) + "/interview#d=" + lib.newPass("door", row.id, g.who.email || g.who.name || g.who.sub, now(), secret) });
      }
      if (action === "room") return await room(body);
      if (action === "room-save") return await save(body, roomRow);
      if (action === "room-submit") return await submit(body, event, roomRow, g.who);
      if (action === "create") return await create(body, g.who, event);
      if (action === "list") return await list(event);
      if (action === "get") return await get(body);
      if (action === "library") return await library(body);
      if (action === "stop") return await patchById(body, function (row) { return row.status === "Done" ? { status: 409, error: { code: "done", error: "This is already finished." } } : { status: 200, patch: { status: "Stopped" } }; });
      if (action === "filed") return await patchById(body, function (row) { return row.status === "Done" ? { status: 200, patch: { filed_at: now().toISOString(), ref_id: row.ref_id || String(body.refId || "") } } : { status: 409, error: { code: "not_done", error: "This is not finished yet." } }; });
      if (action === "mark") return await patchById(body, function (row) { return lib.markPatch(row, body, g.who); });
      return json(400, { code: "bad_request", error: "Unknown action." });
    } catch (err) {
      const code = err && err.statusCode ? err.statusCode : err instanceof SyntaxError ? 400 : 500;
      let msg = (err && err.message) || "Something went wrong.";
      if (/hr_hire_links|schema cache/i.test(msg)) msg = "Hiring links are not switched on yet: the hr_hire_links table has to be added in Supabase first.";
      return json(code, { code: "server_error", error: msg });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(makeHandler(), { get: true, reads: ["list", "get"] });
exports.makeHandler = makeHandler;
