"use strict";

/**
 * /.netlify/functions/committee — the hiring committee's page on the second HR
 * site (see netlify/lib/committee.js). That site passes /api/committee here.
 *
 * POST, HR signed in:     door (two minutes, for the address)
 * POST, with {door}:      enter → a pass for eight hours
 * POST, with {pass}:      list   one {id}   paper {id, paper}   add {name, …}
 *                         save {id, set}   rec {id, …}   decide {id, how, why}
 *                         say {id, say, note}   meet {id, at, reason}
 *                         review {id}
 *                         send {id, apply, examIds}   stop {id, link}
 *                         talk {id, type, guideId}   answers {id, link}
 *                         mark {id, link, marks}   unrecord {id, link}   upload {id, title, size}   attach {id, doc, title, path}
 *                         screen {id, link, does: views | send | back, screen}
 *
 * HR ticks who is on the committee under Staff Training, Sign-in cards (staff
 * function, committee). A member gets the pass from the staff site (staff function,
 * committee-pass) after signing in there. Each call checks again that the
 * person still works here, is still ticked, and has not had the PIN replaced.
 *
 * The links themselves stay with the hire function; this one calls it. Unlike
 * that one it writes applicants, one save at a time and never over a newer
 * copy, and files finished links itself, so nobody has to open the HR portal.
 */

const { json, readSession } = require("../lib/session");
const { canAccessHr } = require("../lib/hr-access");
const supabase = require("../lib/supabase");
const storage = require("../lib/supabase-storage");
const clock = require("../lib/time-clock");
const { formatManilaDate } = require("../lib/manila");
const hire = require("../lib/hire");
const review = require("../lib/hire-review");
const bank = require("../lib/exam-bank");
const staff = require("../lib/staff");
const lib = require("../lib/committee");
const page = require("../../public/hr-hire.js");
const { recordHtml } = require("../lib/hire-record");
const hireFn = require("./hire");
const screenLib = require("../lib/screen");
const files = require("./files");
const googleDrive = require("../lib/google-drive");
const { attachFunctionEvent } = require("../lib/google-sa");

const DOCS = "/rest/v1/docs";
const LINKS = "/rest/v1/hr_hire_links";
const LIST_FIELDS = ["name", "position", "roleId", "stage", "appliedOn", "mobile", "email", "initialInterview", "hrVerdict", "hrOn", "aiVerdict", "hiredEmpId", "hiredOn", "decision", "docs", "resumeLink", "noPapers", "hrRating", "expected", "committee", "finalInterview", "desk>at", "background", "noBackground"];
const FILE_SECONDS = 8 * 3600;

function enc(v) { return encodeURIComponent(String(v == null ? "" : v)); }
function str(v) { return v == null ? "" : String(v); }
function driveId(url) { return (/^https:\/\/drive\.google\.com\/file\/d\/([\w-]{20,80})(?:[/?#]|$)/.exec(str(url)) || [])[1] || ""; }

function defaultStore() {
  const get = function (path, query) { return supabase.rest({ method: "GET", path: path, query: query }); };
  const all = async function (query) {
    const out = [];
    for (let from = 0; from < 20000; from += 1000) {
      const rows = (await supabase.rest({ method: "GET", path: DOCS, query: query, range: from + "-" + (from + 999) })) || [];
      out.push.apply(out, rows);
      if (rows.length < 1000) break;
    }
    return out;
  };
  const docs = async function (c) { return (await all("collection=eq." + c + "&select=id,data&order=id.asc")).map(function (r) { return Object.assign({}, r.data, { id: r.id }); }); };
  return {
    /* Only what the tiles need: the answers and notes stay in the database. */
    async applicants() {
      const pick = LIST_FIELDS.map(function (f) { const p = f.split(">"); return (p[1] ? "deskAt" : f) + ":data->" + p.join("->"); }).concat(["scores:data->exams", "talks:data->interviews"]);
      return (await all("collection=eq.applicants&select=id," + pick.join(",") + "&order=id.asc")).map(function (r) {
        return Object.assign({}, r, { desk: { at: r.deskAt || "" }, exams: r.scores || [], interviews: r.talks || [] });
      });
    },
    async applicant(id) { const r = id ? await supabase.getDoc("applicants", String(id)) : null; return r && r.data ? { a: Object.assign({}, r.data, { id: r.id }), at: r.updated_at } : null; },
    /* Saved only if nobody saved since it was read. */
    async put(got, next) {
      const rows = await supabase.rest({ method: "PATCH", path: DOCS, query: "collection=eq.applicants&id=eq." + enc(next.id) + "&updated_at=eq." + enc(got.at), prefer: "return=representation", body: { data: next } });
      return Array.isArray(rows) && rows.length > 0;
    },
    /* False when the id is already there. */
    async add(next) {
      const rows = await supabase.rest({ method: "POST", path: DOCS, query: "on_conflict=collection,id", prefer: "resolution=ignore-duplicates,return=representation", body: { collection: "applicants", id: next.id, data: next } });
      return Array.isArray(rows) && rows.length > 0;
    },
    async doc(c, id) { const r = id ? await supabase.getDoc(c, String(id)) : null; return r && r.data ? Object.assign({ id: String(id) }, r.data) : null; },
    roles() { return docs("roles"); },
    async exams() { await bank.ensure(); return docs("exams"); },
    async links() { return (await get(LINKS, "select=" + hire.LIST_COLUMNS.concat(["score:result->score"]).join(",") + "&order=created_at.desc&limit=1000")) || []; },
    async linksOf(id) { return (await get(LINKS, "ref_id=eq." + enc(id) + "&select=*&order=created_at.asc&limit=100")) || []; },
    async link(id) { return ((await get(LINKS, "id=eq." + enc(id) + "&select=*")) || [])[0] || null; },
    async employees() {
      const f = ["name", "empNo", "status", "separatedOn", "rehireDate", "dateHired", "project", "deleted", "dept", "position", "mobile"];
      return (await get(DOCS, "collection=eq.employees&select=id," + f.map(function (x) { return x + ":data->>" + x; }).join(","))) || [];
    },
    async tombstones() { const r = await supabase.getDoc("meta", "employeeTombstones"); return (r && r.data && r.data.byId) || {}; },
    async access(id) { return ((await get("/rest/v1/hr_staff_access", "emp_id=eq." + enc(id) + "&select=emp_id,pin_hash,pin_version")) || [])[0] || null; },
    async upload(path) { return (await storage.signUpload(path)).uploadUrl; },
    async there(path) { return !!(await storage.statObject(path)); },
    async fileUrl(path) { return (await storage.signDownload(path, FILE_SECONDS)).signedUrl; },
    async driveFile(id, event) { attachFunctionEvent(event); return (await googleDrive.downloadFile({ fileId: id })).payload.base64Content; },
  };
}

let SEP = null;
function sepRoster() {
  if (!SEP) { try { SEP = clock.sepRosterMap(require("../../public/separated-roster.json")); } catch (e) { SEP = {}; } }
  return SEP;
}

function makeHandler(deps) {
  deps = deps || {};
  const store = deps.store || defaultStore();
  const now = deps.now || function () { return new Date(); };
  const session = deps.session || readSession;
  const secret = deps.secret;
  const askAi = deps.askAi;
  const screens = deps.screens || screenLib.make({ now: deps.now, secret: deps.secret });
  /* the hire function, called as the person on this page */
  const links = deps.hire || function (who) { return hireFn.makeHandler({ session: function () { return { email: who.name, name: who.name, role: "hr" }; } }); };

  function bad(status, code, error) { return json(status, { code: code, error: error }); }
  function no(out) { return json(out.status, out.error); }
  function busy() { return bad(409, "conflict", "Somebody else saved at the same time. Try again."); }
  function gone() { return bad(404, "not_found", "That applicant is not on file any more."); }
  const today = function () { return formatManilaDate(now()); };

  async function viaHire(who, event, body) {
    const r = await links(who)({ httpMethod: "POST", headers: event.headers || {}, body: JSON.stringify(body) });
    return { status: r.statusCode, body: JSON.parse(r.body || "{}"), raw: r };
  }

  /* Who is behind the pass, as things are now. */
  async function member(body) {
    const p = lib.readPass(body.pass, "pass", now(), secret);
    if (!p) return null;
    if (!p.emp) return p;
    const got = await Promise.all([store.employees(), store.tombstones(), store.access(p.emp)]);
    const e = staff.activeStaff(got[0], { tombstones: got[1], sepRoster: sepRoster(), today: today() }).filter(function (x) { return x.id === p.emp; })[0];
    if (!e || !got[2] || !got[2].pin_hash || got[2].pin_version !== p.pv) return null;
    return staff.isHrStaff(e) ? p : null;
  }

  /* One change, made again on the newest copy if somebody saved in between. */
  async function change(id, by, make) {
    for (let i = 0; i < 4; i += 1) {
      const got = await store.applicant(id);
      if (!got) return gone();
      const out = await make(got.a);
      if (out.status !== 200) return no(out);
      if (await store.put(got, lib.stamp(got.a, out.next, by, now()))) return json(200, { ok: true });
    }
    return busy();
  }

  /* ---- finished links go on the applicant by themselves ---- */

  function canFile(r) { return r.status === "Done" && !r.filed_at && r.kind !== "onboard" && !(r.kind === "exam" && r.score == null && (r.result || {}).score == null); }
  async function fileOne(who, event, id) {
    const got = (await viaHire(who, event, { action: "get", id: id })).body;
    if (!got.ok || got.filedAt) return false;
    const put = function (a) { return got.kind === "apply" ? page.fileApplication(a, got) : got.kind === "exam" ? page.fileExam(a, got) : page.fileInterview(a, got); };
    let ref = got.refId;
    if (ref || await store.applicant("a_" + got.id)) {
      ref = ref || "a_" + got.id;
      const out = await change(ref, "Filed from the link", function (a) { return { status: 200, next: put(a) }; });
      if (out.statusCode !== 200) return false; /* deleted in the portal: it says so under Paperless Hiring */
    } else {
      if (got.kind !== "apply") return false;
      /* the same id the HR portal gives, so one application never becomes two */
      ref = "a_" + got.id;
      const n = put(page.blankApplicant(ref, got.result.on));
      const twin = lib.twins(n, await store.applicants())[0];
      if (twin) n.notes = "May already be on file: " + twin.name + ", applied " + (twin.on || "earlier") + " (" + twin.stage + ").";
      await store.add(lib.stamp(n, n, "Filed from the link", now()));
    }
    await viaHire(who, event, { action: "filed", id: got.id, refId: ref });
    return true;
  }
  /* A few at a time, so the page never waits long; the next look takes more. */
  async function fileAll(who, event, rows) {
    let n = 0;
    for (const r of rows.filter(canFile).slice(0, 8)) { try { if (await fileOne(who, event, r.id)) n += 1; } catch (e) { /* tried again next time */ } }
    return n;
  }
  function brief(r, event) {
    const l = hire.summary(r, hireFn.originOf(event), secret, now());
    l.toMark = r.status === "Done" && r.kind === "exam" && (r.score == null && (r.result || {}).score == null);
    return l;
  }

  async function list(who, event) {
    let got = await Promise.all([store.applicants(), store.links(), store.roles(), store.employees()]);
    if (await fileAll(who, event, got[1])) got = (await Promise.all([store.applicants(), store.links()])).concat([got[2], got[3]]);
    const by = {};
    got[1].forEach(function (r) { if (r.ref_id) (by[r.ref_id] = by[r.ref_id] || []).push(brief(r, event)); });
    const rows = lib.oncePerPerson(got[0].map(function (a) { return lib.rowOf(a, (by[a.id] || []).concat(by[a.hiredEmpId] || []), now(), got[3], lib.sayer(who)); })).sort(function (x, y) { return x.on < y.on ? 1 : x.on > y.on ? -1 : x.name.localeCompare(y.name); });
    return json(200, { ok: true, me: who.name, today: today(), tiles: lib.TILES, rows: rows, roles: rolesOf(got[2]), sources: lib.SOURCES });
  }
  function rolesOf(all) { return all.filter(function (r) { return str(r.title).trim(); }).map(function (r) { return { id: r.id, title: str(r.title) }; }).sort(function (x, y) { return x.title.localeCompare(y.title); }); }

  async function one(who, event, id) {
    let rows = await store.linksOf(id);
    if (await fileAll(who, event, rows)) rows = await store.linksOf(id);
    const got = await Promise.all([store.applicant(id), store.applicants(), store.roles(), store.exams(), store.employees()]);
    if (!got[0]) return gone();
    const a = got[0].a, role = got[2].filter(function (r) { return r.id === a.roleId; })[0] || null;
    const mine = a.hiredEmpId ? (await store.linksOf(a.hiredEmpId)).map(function (r) { return brief(r, event); }) : [];
    const ls = rows.map(function (r) { return brief(r, event); }), was = page.hiredAmong(a, got[1], got[4]), at = was ? { tile: "closed", k: "none" } : lib.placeOf(a, ls.concat(mine), now()), p = page.progressOf(a, ls);
    const sheet = hire.sheetOf(a, rows), input = review.inputOf(a, rows, role);
    const signed = async function (path) { try { return await store.fileUrl(path); } catch (e) { return ""; } };
    const mineDocs = a.hiredEmpId ? {} : lib.uploaded(a);
    const face = /^\/\.netlify\/functions\/files\?path=([^&#]+)$/.exec(sheet.photo);
    if (face) sheet.photo = await signed(hire.safePath(decodeURIComponent(face[1])));
    await Promise.all(sheet.docs.map(async function (d) { if (d.path) { const u = "/.netlify/functions/files?path=" + encodeURIComponent(d.path); if (mineDocs[u]) { d.fix = lib.fileRef(u); d.row = mineDocs[u]; } d.pic = /\.(jpe?g|png|webp)$/i.test(d.path); d.file = !d.pic && !d.audio; d.url = await signed(d.path); delete d.path; } else if (driveId(d.url)) d.drive = lib.fileRef(d.url); }));
    const last = (a.interviews || []).slice(-1)[0] || {}, final = at.k === "bg" || at.k === "final" || at.k === "decide", first = (final ? a.finalInterview : a.initialInterview) || {};
    return json(200, {
      ok: true, me: who.name, id: a.id, tile: at.tile, k: at.k, link: at.id || "", next: was ? lib.hiredText(was) : lib.NEXT[at.k],
      missing: a.hiredEmpId ? [] : page.missingPapers(a), needs: page.askedPapers(a).needs, also: page.askedPapers(a).also, held: page.heldPapers(a),
      steps: { papers: page.papersIn(a), send: !!(p.apply.done || p.apply.open || p.exam.open || p.talked || p.judged), answer: !!((p.apply.done && (p.exam.done || p.examined) && !p.mark) || p.talked || p.judged), interview: p.talked, rec: p.judged, bg: p.checked, final: p.finished, decide: /^(offer|hired|rejected)$/i.test(str(a.stage)) },
      board: at.tile === "offer" ? at.k : a.hiredEmpId && (a.decision || {}).how === "hire" ? page.boardStep(a, mine).k : "",
      part: { apply: !!p.apply.done, exam: !!p.exam.done || p.examined },
      f: { name: str(a.name), roleId: str(a.roleId), position: str(a.position), stage: str(a.stage) || "Applied", appliedOn: str(a.appliedOn).slice(0, 10), source: str(a.source), expected: str(a.expected), mobile: str(a.mobile), email: str(a.email), hired: /^hired$/i.test(str(a.stage)) },
      sheet: sheet,
      review: a.aiReview && a.aiReview.comment ? a.aiReview : null, fresh: !!(a.aiReview && a.aiReview.basis === review.basisOf(input)), canReview: !!input,
      rec: { verdict: str(a.hrVerdict) || str(last.verdict), rating: str(a.hrVerdict ? a.hrRating : last.overall) || "3", notes: str(a.hrNotes) || str(last.notes), from: a.hrVerdict || !last.verdict ? "" : str(last.type || "interview") + " by " + str(last.interviewer || "HR") },
      hr: !who.emp, mySay: ((a.committee || []).filter(function (x) { return x && x.id === lib.sayer(who); })[0] || {}).say || "", meet: { at: str(first.at).slice(0, 16), status: str(first.status), final: final }, said: a.committee || [], decision: a.decision || null,
      nobody: str(a.noBackground), nobodyWhy: lib.NOBODY,
      twins: lib.twins(a, got[1]), role: role ? { title: str(role.title), purpose: str(role.purpose), competencies: [].concat(role.competencies || []).map(str), quals: [].concat(role.quals || []).map(str) } : null,
      choices: lib.choicesFor(a, role, got[3]), papers: a.hiredEmpId ? null : lib.PAPERS, close: a.hiredEmpId || /^(hired|rejected|archived)$/i.test(str(a.stage).trim()) ? null : lib.CLOSE.map(function (x) { return x.k; }), reopen: !a.hiredEmpId && /^(rejected|archived)$/i.test(str(a.stage).trim()), roles: rolesOf(got[2]), stages: lib.STAGES, sources: lib.SOURCES,
      links: ls.slice().reverse().map(function (l) { return { id: l.id, kind: l.kind, typed: l.kind === "interview" && l.by === "applicant", title: l.title, examId: l.examId, status: l.status, toMark: l.toMark, createdAt: l.createdAt, openedAt: l.openedAt, doneAt: l.doneAt, url: l.url }; }),
      log: ((a.desk || {}).log || []).slice(-15).reverse().map(function (c) { return { at: c.at, by: c.by, f: c.f, from: typeof c.from === "object" ? "" : str(c.from).slice(0, 80), to: typeof c.to === "object" ? "" : str(c.to).slice(0, 80) }; }),
    });
  }

  async function add(who, body) {
    const id = /^c_[a-z0-9]{12,40}$/.test(str(body.key)) ? "a_" + body.key : "";
    if (!id) return bad(400, "bad_request", "Open the page again, then add the person.");
    const base = page.blankApplicant(id, today()), set = {};
    ["name", "roleId", "mobile", "email", "source"].forEach(function (k) { if (body[k] != null) set[k] = body[k]; });
    const out = lib.editPatch(base, Object.assign({ name: "" }, set), await store.roles());
    if (out.status !== 200) return no(out);
    if (!out.next.roleId) return bad(400, "bad_request", "Choose the position applied for.");
    const like = lib.twins(out.next, await store.applicants()).concat((await store.employees()).filter(function (e) { return !e.deleted && page.samePerson(out.next, e); }).slice(0, 3)
      .map(function (e) { return { id: "", name: str(e.name), position: str(e.position), stage: "Has a 201, employee No. " + str(e.empNo), on: str(e.dateHired).slice(0, 10) }; }));
    if (like.length && body.anyway !== true) return json(409, { code: "twin", error: "This person may already be on file.", twins: like });
    await store.add(lib.stamp(base, out.next, who.name, now()));
    return json(200, { ok: true, id: id });
  }

  async function paper(body) {
    const row = hire.ID_RE.test(str(body.paper)) ? await store.link(body.paper) : null;
    if (!row || row.ref_id !== str(body.id) || row.status !== "Done" || row.kind === "onboard") return bad(404, "not_found", "That paper is not on file.");
    return json(200, { ok: true, html: recordHtml(row, "").replace(/<a href="[^"]*files\?path=[^"]*"[^>]*>([\s\S]*?)<\/a>/g, "$1") });
  }

  /* A resume HR keeps in Google Drive, read for the preview. Only a link that
     is on this applicant's record, never an id sent by the page. */
  async function drive(body, event) {
    const got = await store.applicant(body.id);
    if (!got) return gone();
    const d = hire.sheetOf(got.a, await store.linksOf(got.a.id)).docs.filter(function (x) { return driveId(x.url) && lib.fileRef(x.url) === str(body.ref); })[0];
    if (!d) return bad(404, "not_found", "That document is not on file any more.");
    try { return json(200, { ok: true, data: await store.driveFile(driveId(d.url), event) }); }
    catch (e) { return bad(502, "drive", "Google Drive did not give the file."); }
  }

  /* The AI's reading, kept on the applicant. */
  async function read(who, body) {
    const got = await store.applicant(body.id);
    if (!got) return gone();
    const role = got.a.roleId ? await store.doc("roles", got.a.roleId) : null;
    const input = review.inputOf(got.a, await store.linksOf(got.a.id), role);
    if (!input) return bad(409, "nothing", "There are no answers to review yet.");
    const made = await (askAi || review.ask)(input, now());
    return change(got.a.id, "AI review", function (a) { return { status: 200, next: page.fileReview(a, made, today()) }; });
  }

  /* A link of this applicant only, so a wrong id cannot touch another person's. */
  async function mine(body) {
    const row = hire.ID_RE.test(str(body.link)) ? await store.link(body.link) : null;
    return row && row.ref_id && row.ref_id === str(body.id) ? row : null;
  }

  /* Send to screen: names of the tablets, and only this link's own state. A
     paper of somebody else shows as busy, without the name. */
  async function screen(who, body) {
    const ref = "hire:" + str(body.link);
    if (body.does === "send") { const r = await screens.send(body.screen, { link: body.link }, who.name); return json(r.status, r.body); }
    const all = (await screens.views()).body.screens;
    if (body.does === "back") {
      const s = all.filter(function (x) { return x.id === str(body.screen) && x.now && x.now.ref === ref; })[0];
      if (s) { const r = await screens.back(s.id, s.now.n); return json(r.status, r.body); }
    }
    return json(200, { ok: true, screens: all.map(function (x) {
      const own = function (j) { return j && j.ref === ref ? j : null; };
      return { id: x.id, name: x.name, paired: x.paired, on: x.on, now: own(x.now) || (x.now ? { ref: "" } : null), last: own(x.last) };
    }) });
  }

  /* A file goes straight to private storage, then its path is put on the record. */
  async function upload(body) {
    const title = str(body.title), size = Number(body.size);
    if (!/\.(pdf|jpe?g|png|webp|heic|docx?|xlsx?)$/i.test(title)) return bad(400, "bad_file", "Only PDF, pictures, Word and Excel files.");
    if (!(size > 0 && size <= 25 * 1024 * 1024)) return bad(400, "bad_file", "That file is empty or over 25 MB.");
    if (!(await store.applicant(body.id))) return gone();
    const path = files.buildUploadPath({ parentId: "hire-" + str(body.id), title: title, now: now() });
    return json(200, { ok: true, path: path, url: await store.upload(path) });
  }
  async function attachPaper(body, by) {
    const path = str(body.path);
    if (path.indexOf(files.parentSegment("hire-" + str(body.id)) + "/") !== 0 || /\.\.|[\\?#]/.test(path) || !(await store.there(path))) return bad(400, "bad_file", "That file did not arrive. Try again.");
    return change(str(body.id), by, function (a) { return lib.attachPatch(a, body, today()); });
  }

  /* the applicant's own links stop with it */
  async function closeOne(who, body, event) {
    const out = await change(str(body.id), who.name, function (a) { return lib.closePatch(a, body, who.name, today()); });
    if (out.statusCode !== 200) return out;
    for (const r of await store.linksOf(str(body.id))) if ((r.kind === "apply" || r.kind === "exam") && (r.status === "Open" || r.status === "Started")) await viaHire(who, event, { action: "stop", id: r.id });
    return out;
  }

  async function act(who, action, body, event) {
    const id = str(body.id), by = who.name;
    if (action === "list") return list(who, event);
    if (action === "add") return add(who, body);
    if (action === "one") return one(who, event, id);
    if (action === "paper") return paper(body);
    if (action === "drive") return drive(body, event);
    if (action === "review") return read(who, body);
    if (action === "upload") return upload(body);
    if (action === "attach") return attachPaper(body, by);
    if (action === "nopapers") return change(id, by, function (a) { return lib.noPapersPatch(a, by, today()); });
    if (action === "save") { const roles = await store.roles(); return change(id, by, function (a) { return lib.editPatch(a, body.set, roles); }); }
    if (action === "rec") return change(id, by, function (a) { return lib.recPatch(a, body, by, today()); });
    if (action === "decide") return change(id, by, function (a) { return lib.decidePatch(a, body, by, today()); });
    if (action === "close") return closeOne(who, body, event);
    if (action === "reopen") return change(id, by, function (a) { return lib.reopenPatch(a); });
    if (action === "say") return change(id, by, function (a) { return lib.sayPatch(a, body, who, now()); });
    if (action === "refile") return change(id, by, function (a) { return lib.refilePatch(a, body, today()); });
    if (action === "nobackground") return change(id, by, function (a) { return lib.noBackgroundPatch(a, body, by, today()); });
    if (action === "background") return change(id, by, function (a) { return lib.backgroundPatch(a, body); });
    if (action === "meet") return change(id, by, function (a) { return lib.meetPatch(a, body, by, now()); });
    if (action === "send") return (await viaHire(who, event, { action: "packet", refId: id, apply: body.apply === true, examId: body.examId, examIds: body.examIds })).raw;
    if (action === "talk") {
      let link = str(body.link);
      if (link) { if (!(await mine(body))) return bad(404, "not_found", "That interview is not on file."); } else {
        let guide = str(body.guideId);
        if (body.type === "Final") {
          const got = await store.applicant(id);
          if (!got) return gone();
          guide = lib.finalGuide(got.a, got.a.roleId ? await store.doc("roles", got.a.roleId) : null, await store.exams());
        }
        const made = await viaHire(who, event, { action: "create", kind: "interview", refId: id, guideId: guide, type: body.type === "Final" ? "Final" : "Initial Interview", interviewer: by, room: true });
        if (made.status !== 200) return made.raw;
        link = made.body.link.id;
      }
      return (await viaHire(who, event, { action: "room-door", id: link })).raw;
    }
    if (["stop", "answers", "mark", "screen", "unrecord"].indexOf(action) >= 0) {
      if (!(await mine(body))) return bad(404, "not_found", "That form is not on file.");
      if (action === "screen") return screen(who, body);
      if (action === "stop") return (await viaHire(who, event, { action: "stop", id: body.link })).raw;
      if (action === "unrecord") return (await viaHire(who, event, { action: "unrecord", id: body.link })).raw;
      if (action === "mark") return (await viaHire(who, event, { action: "mark", id: body.link, marks: body.marks })).raw;
      const got = (await viaHire(who, event, { action: "get", id: body.link })).body;
      return got.ok && got.kind === "exam" ? json(200, { ok: true, title: got.info.examTitle, right: got.result.right, count: (got.result.answers || []).length, written: got.result.written }) : bad(404, "not_found", "That exam is not finished.");
    }
    return bad(400, "bad_request", "Unknown action.");
  }

  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const body = JSON.parse(event.body || "{}"), action = str(body.action);
      if (action === "enter") {
        const d = lib.readPass(body.door, "door", now(), secret);
        return d ? json(200, { ok: true, pass: lib.newPass("pass", d, now(), secret) }) : bad(401, "needs_reauth", "This page was opened too late. Open it again from the HR portal.");
      }
      if (action === "door") {
        const hr = session(event);
        if (!hr) return bad(401, "needs_reauth", "Sign in to the HR portal first.");
        if (!canAccessHr(hr)) return bad(403, "not_granted", "Only HR and admin can open this.");
        return json(200, { ok: true, url: hireFn.originOf(event) + "/committee#d=" + lib.newPass("door", { name: hr.name || hr.email || "HR" }, now(), secret) });
      }
      const who = body.pass ? await member(body) : null;
      if (!who) return bad(401, "needs_reauth", "Open this page again from your staff page, or from the HR portal.");
      return await act(who, action, body, event);
    } catch (err) {
      const code = err && err.statusCode ? err.statusCode : err instanceof SyntaxError ? 400 : 500;
      return json(code, { code: "server_error", error: (err && err.message) || "Something went wrong." });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(makeHandler(), { reads: [] });
exports.makeHandler = makeHandler;
