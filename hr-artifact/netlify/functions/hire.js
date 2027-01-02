"use strict";

/**
 * /.netlify/functions/hire — paperless hiring links (see netlify/lib/hire.js).
 *
 * POST, HR signed in:  create {kind, refId, …}   packet {refId, apply, examIds}   list {ids?}   get {id}
 *                      stop {id}  filed {id}  mark {id, marks}  unrecord {id}  library {path}
 * POST, with a link:   view {token}   start {token}   save {token, draft}
 *                      upload {token, key, name, data | remove}
 *                      submit {token, draft, signature, …}
 * POST, HR signed in, the interview view:
 *                      room {id}   room-save {id, draft}   room-submit {id, …}
 *                      room-review {id}   room-paper {id, paper}   room-audio {id, agreed, data}
 *                      room-door {id}: the same view on the second site
 *                      review {refId}: the AI's reading, for the portal to keep
 * POST, on the second site: room-enter {door}, then the room calls above with {pass}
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
const page = require("../../public/hr-hire.js");
const { recordHtml } = require("../lib/hire-record");
const review = require("../lib/hire-review");
const bank = require("../lib/exam-bank");

const TABLE = "/rest/v1/hr_hire_links";
const FILE_SECONDS = 3600;
const ROOM_SECONDS = 8 * 3600; /* as long as the pass of an interview */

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
    ensureExams() { return bank.ensure(); },
    async putFile(path, bytes, mime) { await storage.putObject(path, bytes, mime); },
    async dropFile(path) { await storage.removeObject(path); },
    async fileUrl(path, seconds) { return (await storage.signDownload(path, seconds || FILE_SECONDS)).signedUrl; },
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
  const askAi = deps.askAi || review.ask;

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
    /* no link shows interview questions, the ones sent before 2 Jan 2027 included */
    if (row && row.kind === "interview") throw Object.assign(new Error(lib.INTERVIEW_ONLY), { statusCode: 410 });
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
    if (row && (row.kind === "apply" || row.kind === "exam")) {
      /* the form still opens if the steps cannot be read */
      try { steps = lib.stepsOf(await person(row), row, now(), function (r) { return lib.linkOf(r, originOf(event), secret); }); } catch (e) { steps = []; }
    }
    let held = null;
    if (row && row.kind === "apply" && row.ref_id && row.status !== "Done") held = lib.onFile(await store.doc("applicants", row.ref_id));
    const out = lib.viewOf(row, now(), steps, held);
    if (out.status !== 200) return no(out);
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
  async function personAndRole(refId) {
    const a = await store.doc("applicants", refId);
    const role = a && a.roleId ? await store.doc("roles", a.roleId) : null;
    return { a: a, role: role, rows: await store.forPerson([refId]) };
  }
  /* The newest AI review on file, and whether anything came in after it. */
  function reviewFor(row, who) {
    const input = review.inputOf(who.a, who.rows, who.role);
    if (!input) return null;
    const kept = [(who.a || {}).aiReview, (row.progress || {}).review].filter(function (x) { return x && x.comment && x.at; }).sort(function (x, y) { return x.at < y.at ? 1 : -1; })[0];
    return forRoom(row, kept ? Object.assign({ fresh: kept.basis === review.basisOf(input) }, kept) : { fresh: false });
  }
  /* Only the final interview shows the AI's opinion. Whoever interviews before
     that gets what to clarify, so their own rating stays their own. */
  function forRoom(row, r) {
    if (row.payload.type === "Final") return Object.assign({ whole: true }, r);
    return { whole: false, fresh: r.fresh, at: r.at, mismatch: r.mismatch, clarify: r.clarify };
  }
  async function roomReview(body) {
    const row = await roomRow(body);
    const out = lib.viewOf(row, now());
    if (out.status !== 200) return no(out);
    if (row.status === "Done") return json(409, { code: "done", error: "This interview is already finished." });
    const who = await personAndRole(row.ref_id);
    const input = review.inputOf(who.a, who.rows, who.role);
    if (!input) return json(409, { code: "nothing", error: "There are no answers to review yet." });
    const made = await askAi(input, now());
    for (let i = 0; i < 3; i += 1) {
      const fresh = await roomRow(body);
      if (!fresh || fresh.status === "Done" || await store.patch(fresh, { progress: Object.assign({}, fresh.progress, { review: made }) })) break;
    }
    return json(200, { ok: true, review: forRoom(row, Object.assign({ fresh: true }, made)) });
  }
  /* For the portal, which keeps it on the applicant. Not asked twice for the
     same answers. */
  async function reviewPerson(body) {
    const who = await personAndRole(String(body.refId || ""));
    if (!who.a) return json(404, { code: "not_found", error: "That applicant is not on file." });
    const input = review.inputOf(who.a, who.rows, who.role);
    if (!input) return json(409, { code: "nothing", error: "There are no answers to review yet." });
    const kept = who.a.aiReview;
    if (kept && kept.comment && kept.basis === review.basisOf(input)) return json(200, { ok: true, review: kept, same: true });
    return json(200, { ok: true, review: await askAi(input, now()) });
  }

  /* One finished paper of the person being interviewed, to show over the page. */
  async function roomPaper(body) {
    const row = await roomRow(body);
    const paper = row && await byId(body.paper);
    if (!paper || !row.ref_id || paper.ref_id !== row.ref_id || paper.status !== "Done") return json(404, { code: "not_found", error: "That paper is not on file." });
    /* the files it names are in the list beside it, and their links need the portal */
    return json(200, { ok: true, html: recordHtml(paper, await face(paper)).replace(/<a href="[^"]*files\?path=[^"]*"[^>]*>([\s\S]*?)<\/a>/g, "$1") });
  }

  async function roomAudio(body) {
    for (let i = 0; i < 4; i += 1) {
      const row = await roomRow(body);
      const out = lib.audioPatch(row, body, now());
      if (out.status !== 200) return no(out);
      await store.putFile(out.path, out.bytes, out.mime);
      if (await store.patch(row, out.patch)) return json(200, { ok: true, parts: out.count });
      try { await store.dropFile(out.path); } catch (e) { /* never on the record */ }
    }
    return busy();
  }

  /* The files go first: if one cannot be deleted, the paper still lists them
     and the person is told. A second try finds the deleted ones already gone. */
  async function unrecord(body, who) {
    for (let i = 0; i < 4; i += 1) {
      const row = await byId(body.id), out = lib.unrecordPatch(row, who, now());
      if (out.status !== 200) return no(out);
      for (const path of out.files) await store.dropFile(path);
      if (await store.patch(row, out.patch)) return json(200, { ok: true });
    }
    return busy();
  }

  async function room(body) {
    const row = await roomRow(body);
    const out = lib.viewOf(row, now());
    if (out.status !== 200) return no(out);
    if (row.status !== "Done") {
      const who = await personAndRole(row.ref_id);
      const sheet = out.body.sheet = lib.sheetOf(who.a, who.rows);
      out.body.review = reviewFor(row, who);
      out.body.recorded = ((row.progress || {}).audio || []).length;
      /* the portal's own file links need its sign-in, which is not on the second site */
      const signed = async function (path) { try { return await store.fileUrl(path, ROOM_SECONDS); } catch (e) { return ""; } };
      const face1 = /^\/\.netlify\/functions\/files\?path=([^&#]+)$/.exec(sheet.photo);
      if (face1) sheet.photo = await signed(lib.safePath(decodeURIComponent(face1[1])));
      await Promise.all(sheet.docs.map(async function (d) {
        if (!d.path) return;
        d.pic = /\.(jpe?g|png|webp)$/i.test(d.path);
        d.url = await signed(d.path);
        delete d.path;
      }));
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
      if (row && row.kind === "apply" && row.ref_id && row.status !== "Done") meta.photo = lib.onFile(await store.doc("applicants", row.ref_id)).photo;
      const out = lib.submitPatch(row, body, meta, now());
      if (out.status !== 200) return no(out);
      if (await store.patch(row, out.patch)) return json(200, { ok: true });
    }
    return busy();
  }

  /* Jeffrey, 2 Jan 2027: "when filling up bio-data , the submitted docs of that
     applicant should already be uploaded first by hr". */
  function papersFirst() { return json(409, { code: "papers_first", error: "Add the valid ID first, and the driver's license for a driver or operator, or press \u201cThey don't have it yet\u201d. Then send the bio-data." }); }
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
    if (kind === "apply" && src.applicant && !page.papersIn(src.applicant)) return papersFirst();
    if (kind === "exam") src.exam = await store.doc("exams", body.examId);
    if (kind === "interview") src.guide = body.guideId === lib.FINAL_GUIDE.id ? lib.FINAL_GUIDE : await store.doc("exams", body.guideId);
    if (kind === "interview" && body.room === true && body.refId) {
      /* an interview HR already opened on these questions goes on */
      const open = (await store.forPerson([body.refId])).filter(function (r) { return r.kind === "interview" && r.status === "Open" && r.payload.room && r.payload.guideId === String(body.guideId) && r.payload.type === String(body.type || r.payload.type) && Date.parse(r.expires_at) > now().getTime(); })[0];
      if (open) return json(200, { ok: true, link: lib.summary(open, originOf(event), secret, now()) });
    }
    const made = lib.createRow(body, src, who, now(), secret);
    if (made.status !== 200) return no(made);
    await store.insert(made.row);
    return json(200, { ok: true, link: lib.summary(made.row, originOf(event), secret, now()) });
  }

  /* One link for everything before the interview. Each part is a link of its
     own; the applicant's page leads from one to the next, in this order. */
  async function packet(body, who, event) {
    const a = body.refId ? await store.doc("applicants", body.refId) : null;
    if (!a) return json(404, { code: "not_found", error: "Save the applicant first, then make the link." });
    const want = [];
    if (body.apply === true && !page.papersIn(a)) return papersFirst();
    if (body.apply === true) want.push({ input: { kind: "apply" }, src: { applicant: a }, same: function (r) { return r.kind === "apply"; } });
    /* the IQ test and the exam of the job, one after the other */
    const ids = (Array.isArray(body.examIds) ? body.examIds : []).concat(body.examId || []).map(String).filter(function (x, i, all) { return x && all.indexOf(x) === i; }).slice(0, 3);
    for (const id of ids) want.push({ input: { kind: "exam" }, src: { applicant: a, exam: await store.doc("exams", id) }, same: function (r) { return r.kind === "exam" && r.payload.examId === id; } });
    if (!want.length) return json(400, { code: "bad_request", error: "Tick at least one." });
    const at = now();
    const open = (await store.forPerson([body.refId])).filter(function (r) { return r.status === "Open" && Date.parse(r.expires_at) > at.getTime() + 86400000; });
    const made = [];
    let n = 0;
    for (const w of want) {
      const old = open.filter(w.same).pop();
      /* a millisecond apart, so that the applicant's steps keep this order */
      const out = old ? { status: 200, row: old, old: true } : lib.createRow(w.input, w.src, who, new Date(at.getTime() + n), secret);
      n += 1;
      if (out.status !== 200) return no(out);
      if (!old) out.row.expires_at = new Date(at.getTime() + 14 * 86400000).toISOString();
      made.push(out);
    }
    for (const m of made) if (!m.old) await store.insert(m.row);
    return json(200, { ok: true, links: made.map(function (m) { return lib.summary(m.row, originOf(event), secret, at); }) });
  }

  async function list(event) {
    if (store.ensureExams) await store.ensureExams();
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

  /* The applicant's photo, drawn into the paper. */
  async function face(row) {
    const p = row.kind === "apply" && ((row.result.uploads || {}).photo || []).slice(-1)[0];
    if (!p) return "";
    try { return "data:" + p.mime + ";base64," + Buffer.from((await store.readFile(p.path)).bytes).toString("base64"); } catch (e) { return ""; }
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
          body: recordHtml(row, await face(row)),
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
        return door ? json(200, { ok: true, id: door.id, pass: lib.newPass("pass", door.id, door.by, now(), secret) }) : json(401, { code: "needs_reauth", error: "This page was opened too late. Open the interview again from the Hiring Committee page." });
      }
      if (body.pass) {
        const pass = lib.readPass(body.pass, "pass", now(), secret);
        if (!pass) return json(401, { code: "needs_reauth", error: "This interview was open for too long. Open it again from the Hiring Committee page. What you typed is saved." });
        const only = Object.assign({}, body, { id: pass.id });
        if (action === "room") return await room(only);
        if (action === "room-review") return await roomReview(only);
        if (action === "room-paper") return await roomPaper(only);
        if (action === "room-audio") return await roomAudio(only);
        if (action === "room-save") return await save(only, roomRow);
        if (action === "room-submit") return await submit(only, event, roomRow, { email: pass.by });
        return json(403, { code: "not_granted", error: "Open this from the Hiring Committee page." });
      }
      const g = hr();
      if (g.no) return g.no;
      if (action === "room-door") {
        const row = await roomRow(body);
        if (!row) return json(404, { code: "not_found", error: "That interview is not on file." });
        return json(200, { ok: true, url: originOf(event) + "/interview#d=" + lib.newPass("door", row.id, g.who.email || g.who.name || g.who.sub, now(), secret) });
      }
      if (action === "room") return await room(body);
      if (action === "room-review") return await roomReview(body);
      if (action === "room-paper") return await roomPaper(body);
      if (action === "room-audio") return await roomAudio(body);
      if (action === "review") return await reviewPerson(body);
      if (action === "room-save") return await save(body, roomRow);
      if (action === "room-submit") return await submit(body, event, roomRow, g.who);
      if (action === "packet") return await packet(body, g.who, event);
      if (action === "create") return await create(body, g.who, event);
      if (action === "list") return await list(event);
      if (action === "get") return await get(body);
      if (action === "library") return await library(body);
      if (action === "stop") return await patchById(body, function (row) { return row.status === "Done" ? { status: 409, error: { code: "done", error: "This is already finished." } } : { status: 200, patch: { status: "Stopped" } }; });
      if (action === "filed") return await patchById(body, function (row) { return row.status === "Done" ? { status: 200, patch: { filed_at: now().toISOString(), ref_id: row.ref_id || String(body.refId || "") } } : { status: 409, error: { code: "not_done", error: "This is not finished yet." } }; });
      if (action === "unrecord") return await unrecord(body, g.who.name || g.who.email || "HR");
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
exports.originOf = originOf;
