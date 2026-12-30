"use strict";

/**
 * /.netlify/functions/desk — staff messages to management (netlify/lib/desk.js).
 *
 * POST, anyone:        send {kind, topic, aboutHr, named, pass | name, empNo, text}
 *                      check {code}   answer {code, text}
 * POST, HR signed in:  list   open {id}   reply {id, text, close}   reopen {id}
 *
 * The three staff actions never read the cookies and nothing here writes to
 * the function log: a log line has a time on it, which could point to the
 * sender. The code travels in the body, never in an address.
 */

const crypto = require("crypto");
const { json, readSession } = require("../lib/session");
const { canAccessHr } = require("../lib/hr-access");
const { actorFrom } = require("../lib/hr-operator");
const { clientIp } = require("../lib/rate-limit");
const supabase = require("../lib/supabase");
const lib = require("../lib/desk");
const { readPass } = require("../lib/staff");

const TABLE = "/rest/v1/hr_desk";
const HOUR_MS = 3600 * 1000;
/* one site office shares one address, so these are per office, not per person */
const MAX_SENDS = 20;
const MAX_CHECKS = 120;

function enc(v) { return encodeURIComponent(String(v)); }
function first(rows) { return Array.isArray(rows) && rows[0] ? rows[0] : null; }

function defaultStore() {
  return {
    async insert(row) { await supabase.rest({ method: "POST", path: TABLE, prefer: "return=minimal", body: row }); },
    async byCode(hash) { return first(await supabase.rest({ method: "GET", path: TABLE, query: "code_hash=eq." + enc(hash) + "&select=*" })); },
    async byId(id) { return first(await supabase.rest({ method: "GET", path: TABLE, query: "id=eq." + enc(id) + "&select=*" })); },
    async patch(row, patch) {
      return first(await supabase.rest({ method: "PATCH", path: TABLE, query: "id=eq." + enc(row.id) + "&rev=eq." + enc(row.rev), prefer: "return=representation", body: Object.assign({}, patch, { rev: row.rev + 1 }) }));
    },
    async list(all, now) {
      return (await supabase.rest({ method: "GET", path: TABLE, query: "show_at=lte." + enc(now.toISOString()) + (all ? "" : "&about_hr=is.false") + "&select=*&order=show_at.desc&limit=500" })) || [];
    },
    async employeeNo(id) {
      const row = await supabase.getDoc("employees", id);
      return row && row.data ? row.data.empNo || "" : "";
    },
    async employeeName(no) {
      const row = first(await supabase.rest({ method: "GET", path: "/rest/v1/docs", query: "collection=eq.employees&data->>empNo=eq." + enc(no) + "&select=name:data->>name&limit=1" }));
      return row ? row.name || "" : "";
    },
  };
}

/* Counts per address in memory for an hour. The address is scrambled with a
   key that exists only while this copy of the function runs. */
function makeCounter() {
  const salt = crypto.randomBytes(32);
  let hits = new Map();
  let since = 0;
  return function (event, what, max, at) {
    if (at - since > HOUR_MS) { hits = new Map(); since = at; }
    const key = crypto.createHmac("sha256", salt).update(what + clientIp(event)).digest("base64");
    const n = (hits.get(key) || 0) + 1;
    hits.set(key, n);
    return n > max;
  };
}

function makeHandler(deps) {
  deps = deps || {};
  const store = deps.store || defaultStore();
  const now = deps.now || function () { return new Date(); };
  const session = deps.session || readSession;
  const actor = deps.actor || actorFrom;
  const passOf = deps.pass || readPass;
  const tooMany = makeCounter();

  function no(out) { return json(out.status, out.error); }
  const missing = lib.fail(404, "not_found", "That message is not on file.");
  const badCode = lib.fail(404, "not_found", "No message has that code. Check each letter and number.");

  async function send(body) {
    const p = body.named === true && body.pass ? passOf(body.pass) : null;
    if (body.named === true && body.pass && !p) return json(401, { code: "pass_over", error: "Your sign-in took too long. Press Send again." });
    const made = lib.createRow(body, now(), p && { name: p.name, empNo: String(await store.employeeNo(p.empId)) });
    if (made.status !== 200) return no(made);
    if (made.row.named && !p) made.row.emp_match = lib.nameMatches(made.row.emp_name, await store.employeeName(made.row.emp_no));
    await store.insert(made.row);
    return json(200, { ok: true, code: made.code, shows: made.row.named ? "" : made.row.show_at });
  }
  async function change(find, make, view) {
    for (let i = 0; i < 3; i += 1) {
      const row = await find();
      if (!row) return null;
      const out = make(row);
      if (out.status !== 200) return no(out);
      const saved = await store.patch(row, out.patch);
      if (saved) return json(200, { ok: true, message: view(saved) });
    }
    return json(409, { code: "conflict", error: "Something else saved at the same time. Try again." });
  }

  return async function handler(event) {
    try {
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      let body;
      try { body = JSON.parse(event.body || "{}") || {}; } catch (e) { return json(400, { code: "bad_request", error: "That did not arrive whole. Try again." }); }
      const action = String(body.action || "");

      if (action === "send" || action === "check" || action === "answer") {
        if (tooMany(event, action === "check" ? "c" : "s", action === "check" ? MAX_CHECKS : MAX_SENDS, now().getTime())) return json(429, { code: "rate_limited", error: "Too many messages from this place. Try again in an hour." });
        if (action === "send") return await send(body);
        const hash = lib.codeHash(body.code);
        const find = async function () { return hash ? store.byCode(hash) : null; };
        if (action === "check") {
          const row = await find();
          return row ? json(200, { ok: true, message: lib.staffView(row) }) : no(badCode);
        }
        return (await change(find, function (row) { return lib.answerPatch(row, body, now()); }, lib.staffView)) || no(badCode);
      }

      const who = session(event);
      if (!who) return json(401, { code: "needs_reauth", error: "Sign in to the HR portal first." });
      if (!canAccessHr(who)) return json(403, { code: "not_granted", error: "Only HR and admin can open this." });
      const view = function (row) { return lib.deskView(row, now()); };
      if (action === "list") {
        const rows = (await store.list(lib.readsAll(who), now())).filter(function (r) { return lib.mayRead(r, who, now()); });
        return json(200, { ok: true, all: lib.readsAll(who), messages: rows.map(view) });
      }
      const find = async function () {
        const row = lib.ID_RE.test(String(body.id || "")) ? await store.byId(body.id) : null;
        return lib.mayRead(row, who, now()) ? row : null;
      };
      if (action === "open") return (await change(find, function () { return { status: 200, patch: { seen_at: now().toISOString() } }; }, view)) || no(missing);
      if (action === "reopen") return (await change(find, function () { return { status: 200, patch: { closed_at: null } }; }, view)) || no(missing);
      if (action === "reply") {
        const by = actor(event, who, now());
        if (!by.ok) return json(by.status, by.body);
        return (await change(find, function (row) { return lib.replyPatch(row, body, who, by.name, now()); }, view)) || no(missing);
      }
      return json(400, { error: "Unknown action" });
    } catch (err) {
      const d = (err && err.details) || {};
      if (d.code === "42P01" || d.code === "PGRST205") return json(503, { code: "not_ready", error: "The message desk is not switched on yet." });
      return json(500, { code: "failed", error: "That did not go through. Try again in a minute." });
    }
  };
}

exports.makeHandler = makeHandler;
exports.handler = makeHandler();
