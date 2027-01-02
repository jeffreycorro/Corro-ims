"use strict";

/**
 * Send to screen (2027-01-02). Jeffrey: "also aside from QR , can it be copy to
 * screen ? so that similar to Finance ?" and "also all needing signature in HR
 * from contracts etc". Same way as Finance's signing screens in corro-portal:
 *
 * - A tablet is paired once with an 8-digit code (10 minutes, used once) and
 *   keeps a random key in a cookie no script can read. Only hashes are stored.
 * - One paper at a time on one tablet. It opens there by itself and leaves when
 *   it is finished, taken back, closed, left alone or never picked up.
 * - The tablet's key opens nothing else: no list and no sign-in.
 *
 * One row of docs for each screen, collection hr_screens, so no SQL:
 *   {name, code, codeUntil, device, pairedAt, seen, n, job, last}
 *   job  {n, ref, url, person, what, by, at, opened}
 *   last {n, ref, person, what, how, at}
 *
 * url is a page of this site, shown in a frame. What starts with "hire:" follows
 * its hiring link by itself; for any other ref the function that saves the
 * signature calls ended(ref).
 */

const crypto = require("crypto");
const supabase = require("./supabase");
const hire = require("./hire");

const COLLECTION = "hr_screens";
const COOKIE = "hr_screen";
const COOKIE_PATH = "/.netlify/functions/screen";
const MIN = 60000;
const CODE_MS = 10 * MIN, MISSED_MS = 10 * MIN, LONGEST_MS = 4 * 3600000, ENDED_MS = 10 * MIN, ON_MS = 75000, TOUCH_MS = 20000;
/* Pages made for the person who signs. Each checks its own link. */
const PAGES = /^\/(hire|contract|notice|sign|ask|pad)(\.html)?([?#][\x21-\x7e]*)?$/;

function str(v) { return v == null ? "" : String(v); }
function line(v, max) { return str(v).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max || 120); }
function hash(t) { return crypto.createHash("sha256").update("hr-screen:" + t).digest("hex"); }
function fail(status, error) { return { status: status, body: { code: status === 404 ? "not_found" : "bad_request", error: error } }; }
function ok(body) { return { status: 200, body: Object.assign({ ok: true }, body) }; }

function defaultStore() {
  const enc = encodeURIComponent, DOCS = "/rest/v1/docs", of = "collection=eq." + COLLECTION;
  const shape = function (rows) { return (rows || []).map(function (r) { return { id: r.id, at: r.updated_at, d: r.data }; }); };
  return {
    async all() { return shape(await supabase.rest({ method: "GET", path: DOCS, query: of + "&select=id,data,updated_at&order=id.asc" })); },
    async byDevice(h) { return shape(await supabase.rest({ method: "GET", path: DOCS, query: of + "&data->>device=eq." + enc(h) + "&select=id,data,updated_at" }))[0] || null; },
    async add(id, d) { await supabase.rest({ method: "POST", path: DOCS, body: { collection: COLLECTION, id: id, data: d } }); },
    /* only if nobody saved since it was read */
    async put(row, d) { return ((await supabase.rest({ method: "PATCH", path: DOCS, query: of + "&id=eq." + enc(row.id) + "&updated_at=eq." + enc(row.at), prefer: "return=representation", body: { data: d } })) || []).length > 0; },
    async drop(id) { await supabase.rest({ method: "DELETE", path: DOCS, query: of + "&id=eq." + enc(id) }); },
    async link(id) { return hire.ID_RE.test(str(id)) ? ((await supabase.rest({ method: "GET", path: "/rest/v1/hr_hire_links", query: "id=eq." + enc(id) + "&select=*" })) || [])[0] || null : null; },
    async linksOf(ref) { return (await supabase.rest({ method: "GET", path: "/rest/v1/hr_hire_links", query: "ref_id=eq." + enc(ref) + "&select=*&order=created_at.asc&limit=100" })) || []; },
  };
}

function endJob(d, how, at) {
  if (!d.job) return d;
  const j = d.job;
  return Object.assign({}, d, { job: null, last: { n: j.n, ref: j.ref, person: j.person, what: j.what, how: how, at: at.toISOString() } });
}

/* The parts an applicant does one after the other: bio-data, exam, questions. */
function partsOf(rows, first, now) {
  const own = function (r) { return r.kind === "apply" || r.kind === "exam" || hire.isWritten(r); };
  const live = function (r) { return r.status === "Started" || (r.status === "Open" && Date.parse(r.expires_at) > now.getTime()); };
  const rank = function (r) { return r.kind === "apply" ? 0 : r.kind === "exam" ? 1 : 2; };
  return (first.kind === "onboard" ? rows.filter(function (r) { return r.id === first.id; }) : rows.filter(own)).filter(live).sort(function (a, b) { return rank(a) - rank(b) || (str(a.created_at) < str(b.created_at) ? -1 : 1); });
}

function make(deps) {
  deps = deps || {};
  const store = deps.store || defaultStore();
  const now = deps.now || function () { return new Date(); };
  const secret = deps.secret;

  async function change(id, edit) {
    for (let i = 0; i < 5; i += 1) {
      const row = (await store.all()).filter(function (r) { return r.id === str(id); })[0];
      if (!row) return fail(404, "That screen was removed.");
      const out = await edit(row.d);
      if (out.status) return out;
      if (out === row.d || await store.put(row, out)) return ok({});
    }
    return fail(409, "Somebody else used the screen at the same time. Try again.");
  }

  const code = function () { return String(crypto.randomInt(0, 100000000)).padStart(8, "0"); };
  async function add(name) {
    const n = line(name, 40);
    if (n.length < 2) return fail(400, "Give the screen a name, like HR iPad.");
    if ((await store.all()).some(function (r) { return r.d.name.toLowerCase() === n.toLowerCase(); })) return fail(409, "There is already a screen named " + n + ".");
    const c = code(), id = "s_" + crypto.randomBytes(9).toString("hex");
    await store.add(id, { name: n, code: hash(c), codeUntil: new Date(now().getTime() + CODE_MS).toISOString(), device: "", pairedAt: "", seen: "", n: 0, job: null, last: null });
    return ok({ id: id, code: c });
  }
  async function newCode(id) {
    const c = code();
    const out = await change(id, function (d) { return Object.assign({}, d, { code: hash(c), codeUntil: new Date(now().getTime() + CODE_MS).toISOString() }); });
    return out.status === 200 ? ok({ id: id, code: c }) : out;
  }
  async function remove(id) { await store.drop(str(id)); return ok({}); }

  /* The tablet's side of pairing. */
  async function pair(typed) {
    const c = str(typed).replace(/\D/g, ""), wrong = fail(400, "That code is not right, or its 10 minutes are over. Ask HR for a new one.");
    const row = c.length === 8 ? (await store.all()).filter(function (r) { return r.d.code && r.d.code === hash(c) && Date.parse(r.d.codeUntil) > now().getTime(); })[0] : null;
    if (!row) return wrong;
    const key = crypto.randomBytes(32).toString("base64url"), at = now();
    const d = Object.assign(endJob(row.d, "removed", at), { code: "", codeUntil: "", device: hash(key), pairedAt: at.toISOString(), seen: at.toISOString() });
    return await store.put(row, d) ? { status: 200, body: { ok: true, name: d.name }, key: key } : wrong;
  }

  /* job: {ref, url, person, what}. For a hiring link {link}. */
  async function send(id, job, by) {
    const at = now(), next = { by: line(by), at: at.toISOString(), opened: "" };
    if (job.link) {
      const l = await store.link(job.link), parts = l && l.ref_id ? partsOf(await store.linksOf(l.ref_id), l, at) : l ? partsOf([l], l, at) : [];
      if (!l || (l.kind === "interview" && !hire.isWritten(l))) return fail(404, "That link is not for the applicant to answer.");
      if (!parts.length) return fail(409, "That link is finished or closed. Make a new one.");
      Object.assign(next, { ref: "hire:" + l.id, url: "", person: line(l.person_name) || "New applicant", what: l.kind === "onboard" ? "Onboarding" : "Hiring forms" });
    } else {
      if (!line(job.ref, 200)) return fail(400, "Which paper?");
      Object.assign(next, { ref: line(job.ref, 200), person: line(job.person), what: line(job.what) });
      const url = str(job.url).replace(/^https:\/\/corcondev-(hr|applicants)\.netlify\.app(?=\/)/, "");
      if (!PAGES.test(url) || url.length > 2000) return fail(400, "That page cannot be shown on a screen.");
      next.url = url;
    }
    const all = await store.all();
    const other = all.filter(function (r) { return r.id !== str(id) && r.d.job && r.d.job.ref === next.ref && !stale(r.d.job); })[0];
    if (other) return fail(409, "It is already on the " + other.d.name + " screen.");
    return change(id, function (d) {
      if (!d.device) return fail(409, "No tablet is paired to the " + d.name + " screen yet.");
      const j = d.job;
      if (j && j.ref === next.ref && !stale(j)) return d;
      if (j && !stale(j)) return fail(409, "The " + d.name + " screen has a paper for " + (j.person || "somebody") + ". Take it back first.");
      const n = (d.n || 0) + 1;
      return Object.assign({}, d, { n: n, job: Object.assign({ n: n }, next) });
    });
  }
  function stale(j) { const t = now().getTime(); return j.opened ? t - Date.parse(j.opened) >= LONGEST_MS : t - Date.parse(j.at) >= MISSED_MS; }

  async function back(id, n) { return change(id, function (d) { return d.job && d.job.n === Number(n) ? endJob(d, "back", now()) : d; }); }

  /* The signature was saved, on the screen or anywhere else. */
  async function ended(ref) {
    for (const r of (await store.all()).filter(function (x) { return x.d.job && x.d.job.ref === str(ref); })) await change(r.id, function (d) { return d.job && d.job.ref === str(ref) ? endJob(d, "signed", now()) : d; });
  }

  async function views() {
    const t = now().getTime(), rows = await store.all();
    /* signed on the person's own phone while the tablet slept */
    for (const r of rows) if (r.d.job && /^hire:/.test(r.d.job.ref) && !r.d.job.opened && !stale(r.d.job) && !(await nextPart(r.d.job))) { await ended(r.d.job.ref); r.d = endJob(r.d, "signed", now()); }
    return ok({ screens: rows.map(function (r) {
      const d = r.d, j = d.job && !stale(d.job) ? d.job : null, l = d.job && !j ? endJob(d, d.job.opened ? "left" : "missed", now()).last : d.last;
      return { id: r.id, name: d.name, paired: !!d.device, code: !!d.code && Date.parse(d.codeUntil) > t, on: !!d.device && t - (Date.parse(d.seen) || 0) < ON_MS, now: j ? { n: j.n, ref: j.ref, person: j.person, what: j.what, by: j.by, opened: !!j.opened } : null,
        last: l && t - Date.parse(l.at) < ENDED_MS ? { n: l.n, ref: l.ref, person: l.person, what: l.what, how: l.how } : null };
    }) });
  }
  async function nextPart(job) {
    const l = await store.link(job.ref.slice(5));
    return l ? partsOf(l.ref_id ? await store.linksOf(l.ref_id) : [l], l, now())[0] || null : null;
  }

  /* The tablet asks what to show; left is a paper the person closed. */
  async function ask(key, left) {
    const find = async function () { return key && str(key).length < 100 ? store.byDevice(hash(key)) : null; };
    let row = await find();
    if (!row) return ok({ state: "unpaired" });
    for (let i = 0; i < 4 && row; i += 1) {
      const at = now(), t = at.getTime();
      let d = row.d;
      const j = d.job;
      let url = j ? j.url : "";
      if (j && j.n === Number(left)) d = endJob(d, "left", at);
      else if (j && stale(j)) d = endJob(d, j.opened ? "left" : "missed", at);
      else if (j && /^hire:/.test(j.ref)) {
        const part = await nextPart(j);
        if (!part) d = endJob(d, "signed", at);
        else url = hire.linkOf(part, "", secret).replace(/^https?:\/\/[^/]+/, "").replace("#t=", "#p=1&t=");
        if (part && !url) d = endJob(d, "left", at);
      }
      if (d.job && !d.job.opened) d = Object.assign({}, d, { job: Object.assign({}, d.job, { opened: at.toISOString() }) });
      if (t - (Date.parse(d.seen) || 0) > TOUCH_MS) d = Object.assign({}, d, { seen: at.toISOString() });
      /* taken back or sent in the same second: read it again */
      if (d !== row.d && !(await store.put(row, d))) { row = await find(); continue; }
      if (d.job) return ok({ state: "show", name: d.name, n: d.job.n, url: url, wait: 4000 });
      const hour = new Date(t + 8 * 3600000).getUTCHours(), l = d.last;
      return ok({ state: "waiting", name: d.name, last: l ? { n: l.n, how: l.how } : null, wait: l && t - Date.parse(l.at) < 30 * MIN ? 3000 : hour >= 6 && hour < 20 ? 5000 : 60000 });
    }
    return fail(409, "Try again.");
  }

  return { add: add, newCode: newCode, remove: remove, pair: pair, send: send, back: back, ended: ended, views: views, ask: ask };
}

/* For the functions that save a signature. Never stops the signing itself. */
async function ended(ref) { try { await make().ended(ref); } catch (e) { console.error("hr screen: could not close", str(ref), e && e.message); } }

module.exports = { COOKIE: COOKIE, COOKIE_PATH: COOKIE_PATH, ended: ended, make: make };
