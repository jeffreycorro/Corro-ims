"use strict";

/**
 * /.netlify/functions/staff — handbook, training and exams for staff
 * (see netlify/lib/staff.js). The staff site passes /api/staff here.
 *
 * POST, no sign-in:     code {token}   claim {token, pin}   login {empNo, pin}   logout
 *                       look {door}
 * POST, staff cookie:   home   module {id}   read {id, …}   pass
 *                       slides-pass (HR staff only)   committee-pass (hiring committee)
 *                       asks   ask {ref, kind, form, signature, agree}   unask {id}
 *                       heads   raise {ref, form}   eval {id}   eval-save {id, answers}
 *                       eval-send {id, answers, signature, agree}
 *                       lookup (questions and answers)   practice (practice exams)
 *                       exam {id}   start {id, privacy}   save {id, draft}   submit {id, draft}
 * POST, HR signed in:   board   record-list {empId}   codes {ids}   qr {id, on}
 *                       retake {id}   answers {id}   mark {id, marks}   filed {id}
 *                       look-door (the staff page, view only)
 *                       ask-list   ask-get {id}   ask-take {id}   ask-filed {id, no}
 *                       ask-answer {id, how, note}
 *                       committee {id, on}   head {id, on}   head-list   head-get {id}   head-back {id, note}
 *                       raise-filed {id, recId, no}   eval-ask {supervisor, ids, from, to, due, note}
 *                       eval-drop {id}   eval-take {id}   eval-filed {id, no}
 *                       faq-list   faq-save {id, g, q, a}   faq-drop {id}   faq-hide {id, on}
 * GET ?record=<id>, HR signed in: the finished paper.
 *
 * It reads employees, resources, exams, leaves and advances and never writes them. Rows live in
 * public.hr_staff_access and public.hr_staff_records
 * (supabase/migrations/20261230000030_hr_staff_site.sql). Requests
 * (netlify/lib/asks.js) live in public.hr_staff_requests
 * (supabase/migrations/20261230000050_hr_staff_requests.sql), and so do salary
 * increase recommendations and evaluations (netlify/lib/heads.js,
 * supabase/migrations/20261230000060_hr_heads.sql).
 */

const { json, readSession } = require("../lib/session");
const { canAccessHr } = require("../lib/hr-access");
const supabase = require("../lib/supabase");
const storage = require("../lib/supabase-storage");
const clock = require("../lib/time-clock");
const { formatManilaDate } = require("../lib/manila");
const hire = require("../lib/hire");
const lib = require("../lib/staff");
const slides = require("../lib/slides");
const asks = require("../lib/asks");
const heads = require("../lib/heads");
const { recordHtml } = require("../lib/hire-record");
const committee = require("../lib/committee");
const faq = require("../lib/staff-faq");
const practice = require("../lib/staff-practice");
const view = require("../lib/claude-view");

const ACCESS = "/rest/v1/hr_staff_access";
const RECORDS = "/rest/v1/hr_staff_records";
const ASKS = "/rest/v1/hr_staff_requests";
const ASK_LIST = "id,emp_id,person_name,kind,payload,status,note,record_id,record_no,taken_by,taken_at,handled_by,handled_at,rev,created_at";
const FILE_SECONDS = 3600;
const EMP_FIELDS = ["name", "empNo", "status", "separatedOn", "rehireDate", "dateHired", "project", "deleted", "dept", "position"];
const EMP_SELECT = ["id"].concat(EMP_FIELDS.map(function (f) { return f + ":data->>" + f; })).join(",");
const LIST = "id,emp_id,kind,ref_id,round,title,status,retake,done_at,filed_at,sha256:payload->>sha256,row:payload->>row,on:result->>on,score:result->score,max:result->max,passing:result->passing";

function enc(v) { return encodeURIComponent(String(v == null ? "" : v)); }
function first(rows) { return Array.isArray(rows) && rows[0] ? rows[0] : null; }
/* A listed row in the shape the rules read. */
function light(r) { return Object.assign({}, r, { result: { on: r.on, score: r.score, max: r.max, passing: r.passing } }); }

function defaultStore() {
  const get = function (path, query) { return supabase.rest({ method: "GET", path: path, query: query }); };
  const docs = async function (c) { return ((await get("/rest/v1/docs", "collection=eq." + c + "&select=id,data")) || []).map(function (r) { return Object.assign({}, r.data, { id: r.id }); }); };
  return {
    async employees() { return (await get("/rest/v1/docs", "collection=eq.employees&select=" + EMP_SELECT)) || []; },
    async tombstones() { const row = await supabase.getDoc("meta", "employeeTombstones"); return (row && row.data && row.data.byId) || {}; },
    resources() { return docs("resources"); },
    exams() { return docs("exams"); },
    /* Who HR put on the hiring committee. */
    async committee() { const row = await supabase.getDoc("meta", committee.MEMBERS); return (row && row.data) || {}; },
    async putCommittee(data) { await supabase.setDoc("meta", committee.MEMBERS, data); },
    /* What HR wrote under Questions and answers. */
    async faq() { const row = await supabase.getDoc("meta", faq.FAQ_DOC); return (row && row.data) || {}; },
    async putFaq(data) { await supabase.setDoc("meta", faq.FAQ_DOC, data); },
    async access(empId) { return first(await get(ACCESS, "emp_id=eq." + enc(empId) + "&select=*")); },
    async accessBySetup(hash) { return first(await get(ACCESS, "setup_hash=eq." + enc(hash) + "&select=*")); },
    async accessAll() { return (await get(ACCESS, "select=emp_id,setup_hash,setup_expires_at,pin_hash,can_qr,can_head,last_in_at")) || []; },
    async putAccess(empId, patch) {
      return first(await supabase.rest({ method: "POST", path: ACCESS, query: "on_conflict=emp_id", prefer: "resolution=merge-duplicates,return=representation", body: Object.assign({ emp_id: empId }, patch) }));
    },
    /* Changes the row only if nobody changed it since it was read. */
    async patchAccess(row, patch) {
      return first(await supabase.rest({ method: "PATCH", path: ACCESS, query: "emp_id=eq." + enc(row.emp_id) + "&rev=eq." + enc(row.rev), prefer: "return=representation", body: Object.assign({}, patch, { rev: row.rev + 1 }) }));
    },
    async records(empId) { return ((await get(RECORDS, (empId ? "emp_id=eq." + enc(empId) + "&" : "") + "select=" + LIST + "&order=created_at.desc&limit=5000")) || []).map(light); },
    async record(id) { return first(await get(RECORDS, "id=eq." + enc(id) + "&select=*")); },
    async insert(row) {
      return first(await supabase.rest({ method: "POST", path: RECORDS, query: "on_conflict=id", prefer: "return=representation", body: row }));
    },
    async patch(row, patch) {
      return first(await supabase.rest({ method: "PATCH", path: RECORDS, query: "id=eq." + enc(row.id) + "&rev=eq." + enc(row.rev), prefer: "return=representation", body: Object.assign({}, patch, { rev: row.rev + 1 }) }));
    },
    async asks(empId) { return (await get(ASKS, (empId ? "emp_id=eq." + enc(empId) + "&" : "") + "select=" + ASK_LIST + "&order=created_at.desc&limit=" + (empId ? 200 : 2000))) || []; },
    async ask(id) { return first(await get(ASKS, "id=eq." + enc(id) + "&select=*")); },
    async addAsk(row) { return first(await supabase.rest({ method: "POST", path: ASKS, prefer: "return=representation", body: row })); },
    async patchAsk(row, patch) {
      return first(await supabase.rest({ method: "PATCH", path: ASKS, query: "id=eq." + enc(row.id) + "&rev=eq." + enc(row.rev), prefer: "return=representation", body: Object.assign({}, patch, { rev: row.rev + 1 }) }));
    },
    async leaves(empId) { return (await get("/rest/v1/docs", "collection=eq.leaves&data->>empId=eq." + enc(empId) + "&select=id,no:data->>no,status:data->>status,from:data->>from,to:data->>to")) || []; },
    async advances(empId) { return (await get("/rest/v1/docs", "collection=eq.advances&data->>empId=eq." + enc(empId) + "&select=id,no:data->>no,status:data->>status")) || []; },
    /* The salary increase forms, without a rate. */
    async raiseForms(ids) { return ids.length ? (await get("/rest/v1/docs", "collection=eq.docreg&id=in.(" + ids.map(enc).join(",") + ")&select=id,no:data->>no,status:data->>status,approver:data->>approverStatus")) || [] : []; },
    async fileUrl(path) { return (await storage.signDownload(path, FILE_SECONDS)).signedUrl; },
  };
}

let SEP = null;
function sepRoster() {
  if (!SEP) { try { SEP = clock.sepRosterMap(require("../../public/separated-roster.json")); } catch (e) { SEP = {}; } }
  return SEP;
}
function duplicate(err) { return err && (err.statusCode === 409 || /duplicate key|23505/i.test(JSON.stringify(err.details || "") + err.message)); }

function makeHandler(deps) {
  deps = deps || {};
  const store = deps.store || defaultStore();
  const now = deps.now || function () { return new Date(); };
  const session = deps.session || readSession;
  const secret = deps.secret;
  /* a slow guess across many numbers from one phone; the PIN lock is on the row */
  const tries = new Map();

  function no(out) { return json(out.status, Object.assign({}, out.error, out.extra)); }
  function busy() { return json(409, { code: "conflict", error: "Something else saved at the same time. Try again." }); }
  function tooMany(event) {
    const ip = clock.clientIp(event.headers) || "unknown", t = now().getTime();
    const rec = tries.get(ip);
    if (!rec || t - rec.at > 15 * 60000) { tries.set(ip, { at: t, n: 1 }); if (tries.size > 5000) tries.clear(); return false; }
    rec.n += 1;
    return rec.n > 60;
  }

  async function staffNow() {
    const got = await Promise.all([store.employees(), store.tombstones()]);
    return lib.activeStaff(got[0], { tombstones: got[1], sepRoster: sepRoster(), today: formatManilaDate(now()) });
  }
  async function items() {
    const got = await Promise.all([store.resources(), store.exams()]);
    return { resources: got[0], exams: got[1], list: lib.itemsOf(got[0], got[1]) };
  }
  const wall = function () { return json(401, { code: "signed_out", error: "Please sign in." }); };

  /* The person behind the cookie: still at work, and the PIN not replaced since. */
  async function me(event) {
    const looking = lib.readViewCookie(event, now(), secret);
    if (looking) return { e: looking, access: { can_qr: true, can_head: true }, view: true };
    const c = lib.readCookie(event, secret);
    if (!c) return null;
    const got = await Promise.all([staffNow(), store.access(c.empId)]);
    const e = got[0].filter(function (x) { return x.id === c.empId; })[0];
    return e && got[1] && got[1].pin_hash && got[1].pin_version === c.pv ? { e: e, access: got[1] } : null;
  }
  /* HR staff, and who HR ticked. Looking in does not open applicants. */
  async function onCommittee(who) { return !who.view && (lib.isHrStaff(who.e) || committee.isMember(store.committee ? await store.committee() : {}, who.e.id)); }
  async function home(who) {
    const got = await Promise.all([items(), store.records(who.e.id), store.asks(who.e.id), onCommittee(who)]);
    const evals = got[2].filter(heads.toAnswer);
    return Object.assign(lib.homeOf(who.e, who.access, got[0].list, got[1], now()), { head: heads.mayHead(who.e, who.access), evals: evals.length, committee: got[3], look: who.e === lib.LOOKER });
  }

  /* ---- signing in ---- */

  async function byCode(body) {
    const hash = lib.setupHash(body.token);
    const access = hash ? await store.accessBySetup(hash) : null;
    if (!access || Date.parse(access.setup_expires_at) < now().getTime()) return null;
    const e = (await staffNow()).filter(function (x) { return x.id === access.emp_id; })[0];
    return e ? { access: access, e: e } : null;
  }
  const spent = function () { return json(410, { code: "code_used", error: "This code was already used or has expired. Ask HR for a new one." }); };
  async function code(body) {
    const hit = await byCode(body);
    return hit ? json(200, { ok: true, name: lib.line(hit.e.name), empNo: lib.line(hit.e.empNo, 20) }) : spent();
  }
  async function claim(body, event) {
    const hit = await byCode(body);
    if (!hit) return spent();
    const out = lib.claimPatch(hit.access, body.pin, now());
    if (out.status !== 200) return no(out);
    const saved = await store.patchAccess(hit.access, out.patch);
    if (!saved) return busy();
    return json(200, { ok: true, home: await home({ e: hit.e, access: saved }) }, { "set-cookie": lib.cookieFor(saved, now(), event, secret) });
  }
  async function login(body, event) {
    if (tooMany(event)) return json(429, { code: "locked", error: "Too many tries. Wait 15 minutes, or ask HR." });
    const n = lib.number(body.empNo);
    const same = n ? (await staffNow()).filter(function (e) { return lib.number(e.empNo) === n; }) : [];
    if (same.length > 1) return json(409, { code: "two_files", error: "Two 201 files have this employee number. Tell HR." });
    const e = same[0];
    for (let i = 0; i < 4; i += 1) {
      const access = e ? await store.access(e.id) : null;
      const out = lib.loginPatch(access, body.pin, now());
      const saved = out.patch ? await store.patchAccess(access, out.patch) : null;
      /* tries sent at the same moment are each counted */
      if (out.patch && !saved) continue;
      if (out.status !== 200) return no(out);
      return json(200, { ok: true, home: await home({ e: e, access: saved }) }, { "set-cookie": lib.cookieFor(saved, now(), event, secret) });
    }
    return busy();
  }

  /* ---- modules ---- */

  async function mine(who, kind, id) {
    const all = await items();
    const item = all.list.filter(function (i) { return i.kind === kind && i.id === String(id || "") && lib.fits(i.staff, who.e); })[0];
    return item ? { item: item, exams: all.exams } : null;
  }
  const gone = function () { return json(404, { code: "not_found", error: "This is no longer on your list. Go back to your page." }); };

  async function pictures(list) {
    await Promise.all((list || []).map(async function (it) {
      const img = it.img;
      delete it.img;
      if (/^exam-art\//.test(img || "")) it.picture = "/" + img;
      else if (img) { try { it.picture = await store.fileUrl(img); } catch (e) { it.picture = ""; } }
    }));
  }
  async function module_(who, body) {
    const hit = await mine(who, "read", body.id);
    if (!hit) return gone();
    const v = lib.moduleView(hit.item, hit.exams);
    if (v.path) {
      v.url = await store.fileUrl(v.path);
      v.stamp = v.version + "|" + hit.item.doc.file.sha256.slice(0, 12);
    }
    delete v.path;
    if (v.quiz) await pictures(v.quiz.items);
    const rec = lib.recordFor(hit.item, who.e.id, await store.records(who.e.id));
    v.done = rec ? rec.on || rec.result.on : "";
    return json(200, v);
  }
  function metaOf(event) { const h = event.headers || {}; return { ip: clock.clientIp(h), userAgent: h["user-agent"] || h["User-Agent"] || "" }; }
  async function read(who, body, event) {
    const hit = await mine(who, "read", body.id);
    if (!hit) return gone();
    const old = lib.recordFor(hit.item, who.e.id, await store.records(who.e.id));
    if (old || hit.item.staff.ref) return json(200, { ok: true });
    const out = lib.readRow(hit.item, hit.exams, who.e, { ...body, version: body.stamp }, metaOf(event), now());
    if (out.status !== 200) return no(out);
    /* signed before for an older file: that paper stays, set aside */
    const was = (await store.records(who.e.id)).filter(function (r) { return r.kind === "read" && r.ref_id === hit.item.id && r.round === hit.item.staff.round && !r.retake; })[0];
    if (was) { const full = await store.record(was.id); if (full) await store.patch(full, { retake: true }); }
    try { await store.insert(out.row); } catch (err) { if (!duplicate(err)) throw err; }
    return json(200, { ok: true });
  }

  /* ---- exams ---- */

  async function examRec(who, item) {
    const hit = lib.recordFor(item, who.e.id, await store.records(who.e.id));
    if (!hit) return null;
    const row = await store.record(hit.id);
    const patch = hire.expirePatch(row, now());
    if (!patch) return row;
    patch.result.via = "staff site";
    return (await store.patch(row, patch)) || store.record(row.id);
  }
  async function examView(row) {
    if (row.status === "Done") return json(200, lib.examDone(row));
    const out = hire.viewOf(row, now(), []);
    if (out.status !== 200) return no(out);
    await pictures(out.body.items);
    await pictures(out.body.written);
    return json(200, out.body);
  }
  async function exam(who, body) {
    const hit = await mine(who, "exam", body.id);
    if (!hit) return gone();
    const row = await examRec(who, hit.item);
    if (row) return examView(row);
    const x = hit.item.doc;
    return json(200, { kind: "exam", status: "Open", title: lib.line(x.title), name: lib.line(who.e.name), minutes: Math.min(240, Math.max(1, Number(x.timeMin) || 45)), count: (x.items || []).length, writtenCount: (x.written || []).length, notice: lib.NOTICE });
  }
  async function start(who, body) {
    const hit = await mine(who, "exam", body.id);
    if (!hit) return gone();
    if (!(await examRec(who, hit.item))) {
      const out = lib.examRow(hit.item, who.e, body, now());
      if (out.status !== 200) return no(out);
      /* two taps on Start: the first one counts */
      try { await store.insert(out.row); } catch (err) { if (!duplicate(err)) throw err; }
    }
    return exam(who, body);
  }
  async function change(who, body, make) {
    const hit = await mine(who, "exam", body.id);
    if (!hit) return gone();
    for (let i = 0; i < 2; i += 1) {
      const row = await examRec(who, hit.item);
      if (!row) return json(409, { code: "not_started", error: "Press Start first." });
      const out = make(row);
      if (out.status !== 200) return no(out);
      const saved = await store.patch(row, out.patch);
      if (saved) return json(200, saved.status === "Done" ? lib.examDone(saved) : { ok: true });
    }
    return busy();
  }

  /* ---- requests ---- */

  const isAsk = function (r) { return r.kind !== "raise" && r.kind !== "eval"; };
  async function myAsks(who) {
    const got = await Promise.all([store.asks(who.e.id), store.leaves(who.e.id), store.advances(who.e.id)]);
    return json(200, { ok: true, asks: asks.mineOf(got[0].filter(isAsk), got[1].concat(got[2])), choices: { leaves: asks.LEAVES, purposes: asks.PURPOSES, others: asks.OTHERS }, project: lib.line(who.e.project, 160) });
  }
  async function ask(who, body, event) {
    const got = await Promise.all([store.asks(who.e.id), store.leaves(who.e.id)]);
    /* the same form sent twice, on a weak signal */
    if (got[0].some(function (r) { return r.id === "q_" + body.ref; })) return json(200, { ok: true });
    const out = asks.newRow(who.e, body, metaOf(event), now(), got[1], got[0].filter(isAsk));
    if (out.status !== 200) return no(out);
    try { await store.addAsk(out.row); } catch (err) { if (!duplicate(err)) throw err; }
    return json(200, { ok: true });
  }
  const askId = function (body) { return /^q_[a-f0-9]{24}$/.test(String(body.id || "")) ? store.ask(String(body.id)) : null; };
  async function changeAsk(row, out) {
    if (out.status !== 200) return no(out);
    const saved = await store.patchAsk(row, out.patch);
    return saved ? json(200, { ok: true, ask: saved }) : busy();
  }
  async function unask(who, body) {
    const row = await askId(body);
    if (!row || row.emp_id !== who.e.id || row.kind === "eval") return gone();
    const out = asks.cancelPatch(row, now());
    if (out.status !== 200) return no(out);
    return (await store.patchAsk(row, out.patch)) ? json(200, { ok: true }) : busy();
  }
  async function hrAsk(action, body, by) {
    if (action === "ask-list") return json(200, { ok: true, asks: (await store.asks("")).filter(isAsk) });
    const row = await askId(body);
    if (!row || !isAsk(row)) return json(404, { code: "not_found", error: "That request is not on file." });
    if (action === "ask-get") return json(200, { ok: true, ask: row });
    if (action === "ask-take") return changeAsk(row, asks.takePatch(row, by, now()));
    if (action === "ask-filed") return changeAsk(row, asks.filedPatch(row, body.no, by, now()));
    const recs = row.status === "Taken" ? await (row.kind === "leave" ? store.leaves : store.advances)(row.emp_id) : [];
    return changeAsk(row, asks.answerPatch(row, body.how === "Done" ? "Done" : "Returned", body.note, by, now(), recs.some(function (r) { return r.id === row.record_id; })));
  }

  /* ---- heads and engineers ---- */

  async function headPage(who) {
    const may = heads.mayHead(who.e, who.access);
    const got = await Promise.all([store.asks(who.e.id), may ? staffNow() : []]);
    const ids = got[0].filter(function (r) { return r.kind === "raise" && r.record_id; }).map(function (r) { return r.record_id; });
    return json(200, Object.assign({ ok: true }, heads.pageOf(got[0], await store.raiseForms(ids), got[1], who.e, may)));
  }
  async function raise(who, body, event) {
    if (!heads.mayHead(who.e, who.access)) return json(403, { code: "not_granted", error: "Only heads and engineers can recommend. Ask HR to add you." });
    const got = await Promise.all([store.asks(who.e.id), staffNow()]);
    if (got[0].some(function (r) { return r.id === "q_" + body.ref; })) return json(200, { ok: true });
    const out = heads.raiseRow(who.e, body, metaOf(event), now(), got[1], got[0]);
    if (out.status !== 200) return no(out);
    try { await store.addAsk(out.row); } catch (err) { if (!duplicate(err)) throw err; }
    return json(200, { ok: true });
  }
  async function evaluate(who, action, body, event) {
    const row = await askId(body);
    if (!row || row.kind !== "eval" || row.emp_id !== who.e.id || row.status === "Cancelled") return gone();
    if (action === "eval") return json(200, Object.assign({ ok: true }, heads.evalView(row)));
    /* the reply to the first try was lost */
    if (action === "eval-send" && row.status === "Sent" && row.signature === body.signature) return json(200, { ok: true });
    const out = action === "eval-save" ? heads.savePatch(row, body.answers) : heads.sendPatch(row, body, metaOf(event), now());
    if (out.status !== 200) return no(out);
    return (await store.patchAsk(row, out.patch)) ? json(200, { ok: true }) : busy();
  }
  async function hrHead(action, body, by) {
    if (action === "head") { await store.putAccess(String(body.id || ""), { can_head: body.on === true, updated_at: now().toISOString(), updated_by: by }); return json(200, { ok: true }); }
    if (action === "head-list") return json(200, { ok: true, rows: (await store.asks("")).filter(function (r) { return !isAsk(r); }) });
    if (action === "eval-ask") {
      const got = await Promise.all([staffNow(), store.asks(""), store.access(String(body.supervisor || ""))]);
      const out = heads.evalRows(body, got[0], got[1], by, now());
      if (out.status !== 200) return no(out);
      for (const row of out.rows) await store.addAsk(row);
      return json(200, { ok: true, made: out.rows.length, canSignIn: !!(got[2] && got[2].pin_hash) });
    }
    const row = await askId(body);
    if (!row || isAsk(row)) return json(404, { code: "not_found", error: "That is not on file." });
    if (action === "head-get") return json(200, { ok: true, ask: row, form: heads.FORM });
    const patch = { "head-back": function () { return heads.backPatch(row, body.note, by, now()); }, "raise-filed": function () { return heads.raiseFiled(row, body.recId, body.no, by, now()); }, "eval-drop": function () { return heads.dropPatch(row, by, now()); }, "eval-take": function () { return heads.takePatch(row, by, now()); }, "eval-filed": function () { return heads.filedPatch(row, body.no, by, now()); } }[action];
    return changeAsk(row, patch());
  }

  /* ---- HR ---- */

  async function board() {
    const got = await Promise.all([staffNow(), items(), store.accessAll(), store.records(""), store.committee ? store.committee() : {}]);
    const all = got[1];
    const off = all.resources.map(function (r) { return ["read", r]; }).concat(all.exams.filter(function (x) { return x.kind === "exam"; }).map(function (x) { return ["exam", x]; }))
      .filter(function (p) { return lib.cleanStaff(p[1].staff).on; }).map(function (p) { return { key: p[0] + ":" + p[1].id, problem: lib.problem(p[0], p[1], all.exams) }; }).filter(function (p) { return p.problem; });
    return json(200, { ok: true, committee: got[4].ids || [], items: all.list.map(function (i) { return { key: i.kind + ":" + i.id, kind: i.kind, id: i.id, title: lib.line(i.doc.title), round: i.staff.round, due: i.staff.due, sign: i.staff.sign }; }), problems: off,
      people: lib.boardOf(got[0], got[2], all.list, got[3], now()),
      records: got[3].map(function (r) { return { id: r.id, empId: r.emp_id, kind: r.kind, refId: r.ref_id, title: r.title, round: r.round, status: r.status, retake: r.retake, doneAt: r.done_at, filedAt: r.filed_at, row: r.row || (r.payload || {}).row || "", on: r.result.on, score: r.result.score, max: r.result.max, passing: r.result.passing }; }) });
  }
  async function codes(body, by) {
    const ids = (Array.isArray(body.ids) ? body.ids : []).map(String).slice(0, 300);
    const people = (await staffNow()).filter(function (e) { return ids.indexOf(e.id) >= 0; });
    const out = [];
    for (const e of people) {
      const made = lib.newSetup(now());
      /* a PIN already chosen keeps working until the new code is used */
      const row = await store.putAccess(e.id, Object.assign(made.patch, { updated_at: now().toISOString(), updated_by: by }));
      if (row) out.push({ id: e.id, name: lib.line(e.name), empNo: lib.line(e.empNo, 20), position: lib.line(e.position), url: hire.APPLICANT_SITE + "/staff#k=" + made.token });
    }
    return json(200, { ok: true, codes: out });
  }
  async function hrFaq(action, body, by) {
    const was = await store.faq();
    if (action === "faq-list") return json(200, Object.assign({ ok: true }, faq.forHr(was)));
    const out = action === "faq-save" ? faq.save(was, body, by, now(), function () { return lib.newId("f_"); }) : action === "faq-drop" ? faq.drop(was, body.id) : faq.hide(was, body.id, body.on === true, by, now());
    if (out.status !== 200) return no(out);
    await store.putFaq(out.data);
    return json(200, Object.assign({ ok: true }, faq.forHr(out.data)));
  }
  async function hr(action, body, who) {
    const by = String(who.email || who.name || "HR").slice(0, 160);
    if (action.indexOf("ask-") === 0) return hrAsk(action, body, by);
    if (HEAD.indexOf(action) >= 0) return hrHead(action, body, by);
    if (action === "board") return board();
    if (action.indexOf("faq-") === 0) return hrFaq(action, body, by);
    if (action === "codes") return codes(body, by);
    if (action === "look-door") return json(200, { ok: true, url: hire.APPLICANT_SITE + "/staff#look=" + lib.newLookDoor(now(), secret) });
    if (action === "committee") { await store.putCommittee(committee.setMember(await store.committee(), String(body.id || ""), body.on === true)); return json(200, { ok: true }); }
    if (action === "qr") { await store.putAccess(String(body.id || ""), { can_qr: body.on === true, updated_at: now().toISOString(), updated_by: by }); return json(200, { ok: true }); }
    const row = /^t_[a-f0-9]{24}$/.test(String(body.id || "")) ? await store.record(String(body.id)) : null;
    if (!row) return json(404, { code: "not_found", error: "That record is not on file." });
    if (action === "answers") return json(200, { ok: true, written: (row.result.written || []).map(function (w, i) { return Object.assign({}, w, { model: (((row.payload || {}).written || [])[i] || {}).model || "" }); }) });
    let patch = null;
    if (action === "retake") patch = { retake: true };
    if (action === "filed") patch = { filed_at: now().toISOString() };
    if (action === "mark") { const out = hire.markPatch(row, body, who); if (out.status !== 200) return no(out); patch = { result: out.patch.result }; }
    if (!patch) return json(400, { code: "bad_request", error: "Unknown action." });
    return (await store.patch(row, patch)) ? json(200, { ok: true }) : busy();
  }

  const VIEW_READS = ["home", "module", "asks", "heads", "exam", "slides-pass", "lookup", "practice"];
  const HEAD = ["head", "head-list", "head-get", "head-back", "raise-filed", "eval-ask", "eval-drop", "eval-take", "eval-filed"];
  const HR = HEAD.concat(["board", "codes", "look-door", "committee", "qr", "retake", "answers", "mark", "filed", "ask-list", "ask-get", "ask-take", "ask-filed", "ask-answer", "faq-list", "faq-save", "faq-drop", "faq-hide"]);
  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      const q = event.queryStringParameters || {};
      if (event.httpMethod === "GET" && q.record) {
        const who = session(event);
        if (!who || !canAccessHr(who)) return json(401, { error: "Sign in to the HR portal first." });
        const row = /^t_[a-f0-9]{24}$/.test(q.record) ? await store.record(q.record) : null;
        if (!row || row.status !== "Done") return json(404, { error: "That record is not on file." });
        return { statusCode: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "content-security-policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'" }, body: recordHtml(row) };
      }
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const body = JSON.parse(event.body || "{}");
      const action = String(body.action || "");
      if (HR.indexOf(action) >= 0) {
        const who = session(event);
        if (!who) return json(401, { code: "needs_reauth", error: "Sign in to the HR portal first." });
        if (!canAccessHr(who)) return json(403, { code: "not_granted", error: "Only HR and admin can open this." });
        return await hr(action, body, who);
      }
      if (action === "code") return await code(body);
      if (action === "claim") return await claim(body, event);
      if (action === "login") return await login(body, event);
      if (action === "view-enter") {
        if (!view.readPass(body.pass, "staff", secret)) return wall();
        return json(200, { ok: true }, { "set-cookie": lib.viewCookie(now(), event, secret) });
      }
      if (action === "look") {
        if (!lib.readLookDoor(body.door, now(), secret)) return json(401, { code: "look_over", error: "This link from the HR portal has expired. Press See the staff page there again." });
        return json(200, { ok: true }, { "set-cookie": lib.viewCookie(now(), event, secret, true) });
      }
      if (action === "logout") return json(200, { ok: true }, { "set-cookie": lib.clearCookie(event) });
      const who = await me(event);
      if (!who) return wall();
      /* Claude's view-only sign-in, or a look from the HR portal: nobody on the 201, and it can only look. */
      if (who.view && VIEW_READS.indexOf(action) < 0) return json(403, { code: "view_only", error: "This sign-in can only look. Nothing was changed." });
      if (action === "home") return json(200, { ok: true, home: await home(who) });
      if (action === "pass") return json(200, { ok: true, name: lib.line(who.e.name), empNo: lib.line(who.e.empNo, 20), pass: lib.newPass(who.e, now(), secret) });
      if (action === "slides-pass") {
        if (!lib.isHrStaff(who.e)) return json(403, { code: "not_granted", error: "Presentations are for HR staff only." });
        return json(200, { ok: true, pass: slides.newPass("staff", who.e.name, now(), secret) });
      }
      if (action === "committee-pass") {
        if (!(await onCommittee(who))) return json(403, { code: "not_granted", error: "This page is for the hiring committee. HR can add you." });
        return json(200, { ok: true, pass: committee.newPass("pass", { emp: who.e.id, pv: who.access.pin_version, name: lib.line(who.e.name, 120) }, now(), secret) });
      }
      if (action === "lookup") return json(200, { ok: true, groups: faq.forStaff(await store.faq()) });
      if (action === "practice") return json(200, Object.assign({ ok: true }, practice.forStaff(who.e.position)));
      if (action === "module") return await module_(who, body);
      if (action === "read") return await read(who, body, event);
      if (action === "asks") return await myAsks(who);
      if (action === "ask") return await ask(who, body, event);
      if (action === "unask") return await unask(who, body);
      if (action === "heads") return await headPage(who);
      if (action === "raise") return await raise(who, body, event);
      if (action === "eval" || action === "eval-save" || action === "eval-send") return await evaluate(who, action, body, event);
      if (action === "exam") return await exam(who, body);
      if (action === "start") return await start(who, body);
      if (action === "save") return await change(who, body, function (row) { return hire.savePatch(row, body, now()); });
      if (action === "submit") return await change(who, body, function (row) {
        const out = hire.submitPatch(row, { draft: body.draft, timedOut: body.timedOut }, metaOf(event), now());
        if (out.patch) out.patch.result.via = "staff site";
        return out;
      });
      return json(400, { code: "bad_request", error: "Unknown action." });
    } catch (err) {
      const status = err && err.statusCode ? err.statusCode : err instanceof SyntaxError ? 400 : 500;
      let msg = (err && err.message) || "Something went wrong.";
      if (/hr_staff_|schema cache/i.test(msg)) msg = "The staff site is not switched on yet: its tables have to be added in Supabase first.";
      return json(status, { code: "server_error", error: msg });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(makeHandler(), { get: true, reads: ["board", "answers", "ask-list", "ask-get", "head-list", "head-get", "faq-list"] });
exports.makeHandler = makeHandler;
