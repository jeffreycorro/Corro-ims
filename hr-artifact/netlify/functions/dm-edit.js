"use strict";

/**
 * POST /.netlify/functions/dm-edit — HR's phone editor for Daily Manpower (2026-12-09f).
 *
 * HR (signed in):  issue  {date, vocab, roster, by}          → {url, expiresAt}
 *                  close  {date}                             → {closed}
 * HR (phone link): load   {token}                            → the day, person by person
 *                  save   {token, empId, changes, why}       → {person}
 *
 * See netlify/lib/dm-edit.js. Link records live in the docs table as
 * collection "dmlinks" (server only); days are the "daily" docs the portal
 * already writes, guarded here the same way db.js guards them.
 */

const { json, readSession } = require("../lib/session");
const supabase = require("../lib/supabase");
const dmEdit = require("../lib/dm-edit");
const hrOperator = require("../lib/hr-operator");
const dailyLog = require("../lib/daily-edit-log");
const dmLock = require("../../public/hr-dm-lock");
const printLock = require("../../public/hr-print-lock");
const { preserveDailyOt } = require("../../public/hr-ot-sync");
const { formatManilaIso } = require("../lib/manila");

function defaultStore() {
  return {
    async getLink(id) {
      const row = await supabase.getDoc(dmEdit.COLLECTION, id);
      return row && row.data ? row.data : null;
    },
    async setLink(id, data) {
      await supabase.setDoc(dmEdit.COLLECTION, id, data);
    },
    async listLinks() {
      const rows = await supabase.listCollection(dmEdit.COLLECTION);
      return (rows || []).map((r) => ({ id: r.id, data: r.data }));
    },
    async getDay(id) {
      const row = await supabase.getDoc("daily", id);
      return row && row.data ? row.data : null;
    },
    async setDay(id, data) {
      await supabase.setDoc("daily", id, data);
    },
    async recordEdits(rows) {
      try { await dailyLog.insertRows(rows); }
      catch (err) {
        console.log(JSON.stringify({ op: "daily_edit_log", error: String(err && err.message || err).slice(0, 200) }));
      }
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

  async function issue(body, who, event) {
    const actor = hrOperator.actorFrom(event, who, now());
    if (!actor.ok) return json(actor.status || 401, actor.body);
    const signed = hrOperator.forDecision(who, actor);
    const made = dmEdit.makeLink(body, signed, now());
    if (made.error) return json(400, made.error);
    await store.setLink(made.id, made.doc);
    return json(200, {
      ok: true,
      url: originOf(event).replace(/\/$/, "") + "/dm#" + made.token,
      expiresAt: made.doc.expiresAt,
      by: made.doc.by,
    });
  }

  /* "Done" on the computer closes every open link for that day. */
  async function close(body) {
    const date = String(body.date || "").trim();
    const t = now().getTime();
    const links = await store.listLinks();
    let closed = 0;
    for (const l of links) {
      const d = l.data || {};
      if (d.date !== date || d.revoked || Date.parse(d.expiresAt) <= t) continue;
      await store.setLink(l.id, Object.assign({}, d, { revoked: true, revokedAt: now().toISOString() }));
      closed++;
    }
    return json(200, { ok: true, closed });
  }

  async function openLink(body) {
    const id = dmEdit.idForToken(body.token);
    const link = id ? await store.getLink(id) : null;
    const state = dmEdit.linkState(link, now());
    return { id, link, state };
  }

  async function load(body) {
    const { link, state } = await openLink(body);
    if (!state.ok) return json(state.status, { code: state.code, error: state.error });
    const rec = await store.getDay(dmEdit.dailyId(link.date));
    if (!rec) return json(409, { code: "not_saved", error: "This day is not saved yet. Press Save on the computer, then scan a new QR." });
    return json(200, Object.assign({ ok: true }, dmEdit.loadView(link, rec)));
  }

  async function save(body) {
    const { link, state } = await openLink(body);
    if (!state.ok) return json(state.status, { code: state.code, error: state.error });
    const dayId = dmEdit.dailyId(link.date);
    const stored = await store.getDay(dayId);
    if (printLock.isLocked(stored) && !printLock.reasonOk(body && body.why)) {
      return json(400, {
        code: "print_lock_reason",
        error: "This day was locked when it was first printed. Write a reason of at least 8 characters.",
      });
    }
    const out = dmEdit.applySave(link, stored, body, now());
    if (out.error) return json(out.error.status || 400, { code: out.error.code, error: out.error.error });
    let payload = preserveDailyOt(stored, out.rec);
    payload = dmLock.preserveDailyClock(stored, payload);
    payload = printLock.preserve(stored, payload);
    if (printLock.isLocked(stored)) {
      payload = printLock.recordEdits(stored, payload, {
        by: String(link.by || "HR") + " (phone)",
        at: formatManilaIso(now()),
        why: String(body.why || "").trim(),
        byEmail: link.byEmail || "",
        bySub: link.bySub || "",
      });
    }
    await store.setDay(dayId, payload);
    if (typeof store.recordEdits === "function" && out.changes && out.changes.length) {
      const rows = dailyLog.rowsFor({
        workDate: link.date,
        email: link.loginEmail || link.byEmail || "",
        empId: link.operatorEmpId || "",
        name: link.operatorName || link.by || "",
        reason: String(body.why || ""),
        source: "manual",
      }, out.changes);
      await store.recordEdits(rows);
    }
    return json(200, { ok: true, person: out.person, changes: out.changes, editedOn: payload.editedOn });
  }

  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const body = JSON.parse(event.body || "{}");
      const action = String(body.action || "").trim();
      if (action === "load") return await load(body);
      if (action === "save") return await save(body);
      const who = session(event);
      if (!who) return json(401, { code: "needs_reauth", error: "Sign in to the HR portal first." });
      if (action === "issue") return await issue(body, who, event);
      if (action === "close") return await close(body);
      return json(400, { code: "bad_request", error: "Unknown action." });
    } catch (err) {
      const code = err && err.statusCode ? err.statusCode : err instanceof SyntaxError ? 400 : 500;
      return json(code, { code: "server_error", error: (err && err.message) || "Something went wrong." });
    }
  };
}

exports.handler = makeHandler();
exports.makeHandler = makeHandler;
