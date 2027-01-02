"use strict";

/**
 * One look at the mailbox, and HR's answer for an e-mail that waits. Used by
 * the timer (functions/mynimo-sync.js) and by the button (functions/mynimo.js).
 */

const crypto = require("crypto");
const supabase = require("./supabase");
const storage = require("./supabase-storage");
const committee = require("./committee");
const mailbox = require("./mynimo-mail");
const files = require("../functions/files");
const lib = require("./mynimo");

const DOCS = "/rest/v1/docs";
/* HR's button answers within 10 seconds. The timer has 30; Netlify calls it
   again when it has not answered in 15, and BUSY_MS turns that call away. */
const WORK_MS = 8000, TIMER_MS = 20000, FILL_MS = 720000, BUSY_MS = 60000, SAVE_MS = 15000;
const TRIES = 3;
const BY = "Mynimo e-mail";

function enc(v) { return encodeURIComponent(String(v == null ? "" : v)); }
function str(v) { return v == null ? "" : String(v); }

function defaultStore() {
  return {
    async people() {
      const out = [], f = ["name", "email", "mobile", "stage", "appliedOn", "hiredEmpId", "position", "mynimo"].map(function (k) { return k + ":data->" + k; }).join(",");
      for (let from = 0; from < 50000; from += 1000) {
        const rows = (await supabase.rest({ method: "GET", path: DOCS, query: "collection=eq.applicants&select=id," + f + "&order=id.asc", range: from + "-" + (from + 999) })) || [];
        out.push.apply(out, rows);
        if (rows.length < 1000) break;
      }
      return out;
    },
    async roles() { return (await supabase.listCollection("roles")).map(function (r) { return Object.assign({}, r.data, { id: r.id }); }); },
    async applicant(id) { const r = await supabase.getDoc("applicants", id); return r && r.data ? { a: Object.assign({}, r.data, { id: r.id }), at: r.updated_at } : null; },
    /* Saved only if nobody saved since it was read. */
    async put(got, next) {
      const rows = await supabase.rest({ method: "PATCH", path: DOCS, query: "collection=eq.applicants&id=eq." + enc(next.id) + "&updated_at=eq." + enc(got.at), prefer: "return=representation", body: { data: next } });
      return Array.isArray(rows) && rows.length > 0;
    },
    async add(next) {
      await supabase.rest({ method: "POST", path: DOCS, query: "on_conflict=collection,id", prefer: "resolution=ignore-duplicates,return=representation", body: { collection: "applicants", id: next.id, data: next } });
    },
    async row(id) { const r = await supabase.getDoc(lib.COLLECTION, id); return r ? r.data : null; },
    async save(id, data) { await supabase.setDoc(lib.COLLECTION, id, data); },
    async rows() { return (await supabase.listCollection(lib.COLLECTION)).filter(function (r) { return r.id !== "state"; }).map(function (r) { return Object.assign({}, r.data, { id: r.id }); }); },
    async file(path, bytes) { await storage.putObject(path, bytes); },
    async drop(path) { await storage.removeObject(path); },
  };
}

function make(deps) {
  deps = deps || {};
  const store = deps.store || defaultStore();
  const settings = deps.settings || mailbox.settings;
  const open = deps.open || mailbox.open;
  const now = deps.now || function () { return new Date(); };

  async function change(id, by, patch) {
    for (let i = 0; i < 4; i += 1) {
      const got = await store.applicant(id);
      if (!got) return { status: 404, error: { error: "That applicant is not on file any more." } };
      const out = patch(got.a);
      if (out.status !== 200) return out;
      if (out.next === got.a || await store.put(got, committee.stamp(got.a, out.next, by, now()))) return { status: 200 };
    }
    return { status: 409, error: { error: "Somebody else saved at the same time. Try again." } };
  }

  /* The same e-mail always gives the same path, so a retry leaves no copies. */
  async function keepFiles(app, parent) {
    const out = [];
    for (let i = 0; i < app.files.length; i += 1) {
      const f = app.files[i];
      const path = files.buildUploadPath({ parentId: parent, title: f.name, now: new Date(app.at), id: app.key + "-" + i });
      await store.file(path, f.bytes);
      out.push({ doc: f.doc, title: f.name, path: path });
    }
    return out;
  }
  function plain(app) { const o = Object.assign({}, app); delete o.files; return o; }

  /* "on" | "new" | "ask" | "old" (not on file, and from before this started) | "" (done before) */
  async function fileOne(mail, people, roles, since, own) {
    if (!mail || !lib.isMynimo(mail, own)) return "";
    const app = lib.readMail(mail);
    if (!app) throw new Error("The name could not be read.");
    if (people.some(function (p) { return (p.mynimo || []).some(function (x) { return x && x.key === app.key; }); }) || await store.row(app.key)) return "";
    const w = lib.whose(app, people);
    if (w.how === "hired") return "";
    if (w.how === "new") {
      if (app.at < since) return "old";
      const a = lib.newApplicant(app, roles), out = lib.putOn(a, app, await keepFiles(app, "hire-" + a.id));
      if (out.status !== 200) throw new Error(out.error.error);
      await store.add(committee.stamp(a, out.next, BY, now()));
      people.push(out.next);
      return "new";
    }
    if (w.how === "ask") {
      await store.save(app.key, { app: plain(app), ids: w.ids, why: w.why, files: await keepFiles(app, "hire-mynimo"), at: now().toISOString() });
      return "ask";
    }
    const kept = await keepFiles(app, "hire-" + w.id);
    const out = await change(w.id, BY, function (a) { return lib.putOn(a, app, kept); });
    if (out.status !== 200) throw new Error(out.error.error);
    return "on";
  }

  async function run(ms) {
    const set = settings();
    if (!set.on) return { on: false };
    const began = now().getTime(), state = (await store.row("state")) || {}, done = { on: 0, new: 0, ask: 0, old: 0 };
    const day = 86400000;
    if (state.busy && began - state.busy < BUSY_MS) return { on: true, done: done, left: 0, error: "" };
    state.busy = began;
    if (!state.since) state.since = new Date(began - lib.NEW_DAYS * day).toISOString();
    if (!state.from) state.from = new Date(began - lib.BACK_DAYS * day).toISOString();
    /* kept while it works, so a long look keeps its place and its "busy" */
    const was = { on: state.n_on || 0, new: state.n_new || 0, ask: state.n_ask || 0, old: state.n_old || 0 };
    const keep = async function () {
      Object.keys(was).forEach(function (k) { state["n_" + k] = was[k] + done[k]; });
      await store.save("state", state);
    };
    await keep();
    let box = null, left = 0, saved = began;
    try {
      box = await open(set);
      const where = set.user.toLowerCase() + "|" + box.validity;
      if (state.box !== where) { state.box = where; state.last = 0; state.retry = {}; }
      const fresh = await box.uids(new Date(state.from), state.last || 0);
      const todo = Object.keys(state.retry || {}).map(Number).concat(fresh);
      if (todo.length) {
        const people = await store.people(), roles = await store.roles();
        for (let i = 0; i < todo.length; i += 1) {
          if (now().getTime() - began > (ms || WORK_MS)) { left = todo.length - i; break; }
          const uid = todo[i];
          let mail = null;
          try {
            mail = await box.mail(uid);
            const how = await fileOne(mail, people, roles, state.since, set.user);
            if (how) done[how] += 1;
            if (state.retry) delete state.retry[uid];
          } catch (e) {
            const n = ((state.retry || {})[uid] || 0) + 1;
            state.retry = Object.assign({}, state.retry, { [uid]: n });
            if (n >= TRIES) {
              delete state.retry[uid];
              state.failed = (state.failed || []).concat([{ on: str(mail && mail.date && new Date(mail.date).toISOString()).slice(0, 10), subject: str(mail && mail.subject).slice(0, 200), why: str(e && e.message).slice(0, 200) }]).slice(-20);
            }
          }
          state.last = Math.max(state.last || 0, uid);
          if (now().getTime() - saved > SAVE_MS) { saved = state.busy = now().getTime(); state.left = todo.length - i - 1; await keep(); }
        }
      }
      state.error = "";
      state.okAt = now().toISOString();
    } catch (e) {
      /* the server's own words can hold the address; only the kind is kept */
      state.error = e && e.authenticationFailed ? "The mailbox refused the app password." : "The mailbox did not answer.";
    } finally {
      if (box) await box.close();
    }
    state.busy = 0;
    state.left = left;
    state.at = now().toISOString();
    await keep();
    return { on: true, done: done, left: left, error: state.error };
  }

  /* What HR sees. */
  async function view() {
    const set = settings(), got = await Promise.all([store.row("state"), store.rows(), store.people()]), s = got[0] || {};
    const by = {};
    got[2].forEach(function (p) { by[p.id] = p; });
    return {
      on: set.on, mailbox: set.user, okAt: str(s.okAt), error: str(s.error), filed: s.n_on || 0, added: s.n_new || 0, failed: s.failed || [],
      ask: got[1].filter(function (r) { return r.app && !r.done; }).sort(function (x, y) { return str(x.app.at) < str(y.app.at) ? 1 : -1; }).map(function (r) {
        return { key: r.id, name: r.app.name, email: r.app.email, mobile: r.app.mobile, position: r.app.position, on: r.app.on, why: r.why, files: (r.files || []).map(function (f) { return { title: f.title, url: "/.netlify/functions/files?path=" + enc(f.path) }; }),
          people: (r.ids || []).map(function (id) { return by[id]; }).filter(Boolean).map(function (p) { return { id: p.id, name: str(p.name), position: str(p.position), stage: str(p.stage) || "Applied", on: str(p.appliedOn).slice(0, 10), hired: !!str(p.hiredEmpId) }; }) };
      }),
    };
  }

  /* HR picks: an applicant's id, "new", or "skip". */
  async function pick(key, to, by) {
    const r = /^[a-f0-9]{24}$/.test(str(key)) ? await store.row(key) : null;
    if (!r || r.done || !r.app) return { status: 404, error: { error: "Somebody already did this one." } };
    if (to === "skip") {
      for (const f of r.files || []) await store.drop(f.path);
    } else if (to === "new") {
      const a = lib.newApplicant(r.app, await store.roles()), out = lib.putOn(a, r.app, r.files || []);
      if (out.status !== 200) return out;
      await store.add(committee.stamp(a, out.next, by, now()));
    } else {
      if ((r.ids || []).indexOf(to) < 0) return { status: 400, error: { error: "Pick one of the people on the list." } };
      const out = await change(to, by, function (a) { return lib.putOn(a, r.app, r.files || []); });
      if (out.status !== 200) return out;
    }
    /* only that it was done stays here, not the person's details */
    await store.save(key, { done: to === "skip" ? "skip" : "filed", by: by, at: now().toISOString() });
    return { status: 200 };
  }

  return { pick, run, view };
}

/* The timer hands a long list to functions/mynimo-fill-background.js. Only this
   site can call it. */
function fillKey() {
  const k = process.env.SUPABASE_SERVICE_ROLE || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  return k ? crypto.createHmac("sha256", k).update("mynimo-fill").digest("hex") : "";
}

module.exports = { FILL_MS, TIMER_MS, fillKey, make };
