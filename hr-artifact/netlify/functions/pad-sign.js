"use strict";

/**
 * POST /.netlify/functions/pad-sign: one signature, taken on another screen (2027-01-02).
 *
 * Jeffrey, 2 Jan 2027: "also all needing signature in HR from contracts etc
 * can also copy to screen ?"
 *
 * For papers HR's own window signs and files (hr-emp-sign.js): the window puts
 * the paper here, the tablet shows it at /pad and sends back the signature,
 * and the window, still open, collects it once and saves it as if it was signed there.
 *
 * HR (signed in): create {title, html, css, lead, say, name?, names?} → {id, url}
 *                 result {id}  → {state: waiting|signed|gone, name?, png?}; signed is given once
 *                 cancel {id}
 * Tablet (token): view {token} → the paper;  sign {token, name, png, agree} → {ok}
 *
 * Rows: docs collection "hrpads", id = SHA-256 of the token, gone when
 * collected, cancelled or an hour old.
 */

const { json, readSession } = require("../lib/session");
const supabase = require("../lib/supabase");
const docSign = require("../lib/doc-sign");

const COLL = "hrpads";
const MINUTES = 60;
const MAX_HTML = 1500000;
const MAX_CSS = 400000;
const MAX_PNG = 300000;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;
const PNG_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/;

function str(v) { return v == null ? "" : String(v); }
function idOf(token) { return TOKEN_RE.test(str(token)) ? docSign.sha256("hr-pad:" + token) : ""; }

function makeHandler(deps) {
  deps = deps || {};
  const db = deps.db || supabase;
  const now = deps.now || Date.now;
  const session = deps.session || readSession;
  const ended = deps.ended || async function (ref) { await require("../lib/screen").ended(ref); };

  async function live(id) {
    const row = /^[a-f0-9]{64}$/.test(str(id)) ? await db.getDoc(COLL, id) : null;
    const d = row && row.data;
    if (!d) return null;
    if (now() - Date.parse(d.at) > MINUTES * 60000) { await db.deleteDoc(COLL, id); return null; }
    return d;
  }
  const gone = () => json(410, { code: "gone", error: "This paper is no longer here. Ask HR to send it again." });

  return async function handler(event) {
    if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
    let b;
    try { b = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Invalid request" }); }

    if (b.action === "view" || b.action === "sign") {
      const id = idOf(b.token), d = id ? await live(id) : null;
      if (!d) return gone();
      if (b.action === "view") return json(200, d.signed ? { signed: true } : { title: d.title, html: d.html, css: d.css, lead: d.lead, say: d.say, name: d.name, names: d.names });
      if (d.signed) return json(409, { code: "signed", error: "This was already signed." });
      const name = d.name || str(b.name).trim().slice(0, 120);
      if (b.agree !== true) return json(400, { error: "Tick the box first." });
      if (name.length < 3) return json(400, { error: "Type your name first." });
      if (!PNG_RE.test(str(b.png)) || b.png.length > MAX_PNG) return json(400, { error: "Sign in the box first." });
      await db.setDoc(COLL, id, { at: d.at, by: d.by, signed: { name: name, png: b.png } });
      try { await ended("pad:" + id); } catch (e) { /* the screen closes by itself later */ }
      return json(200, { ok: true });
    }

    const who = session(event);
    if (!who) return json(401, { error: "Sign in first." });
    const me = str(who.email || who.sub);

    if (b.action === "create") {
      const html = docSign.cleanHtml(b.html), css = docSign.cleanCss(b.css);
      if (!html.trim()) return json(400, { error: "The form did not draw. Open it again." });
      if (html.length > MAX_HTML || css.length > MAX_CSS) return json(400, { error: "The form is too large to send." });
      /* what nobody collected */
      for (const r of await db.listCollection(COLL)) if (now() - Date.parse(r.data && r.data.at) > MINUTES * 60000) await db.deleteDoc(COLL, r.id);
      const token = docSign.newToken(), id = idOf(token);
      await db.setDoc(COLL, id, { at: new Date(now()).toISOString(), by: me, title: str(b.title).slice(0, 200), html: html, css: css,
        lead: str(b.lead).slice(0, 500), say: (Array.isArray(b.say) ? b.say : [b.say]).slice(0, 2).map(function (x) { return str(x).slice(0, 500); }),
        name: str(b.name).trim().slice(0, 120), names: (Array.isArray(b.names) ? b.names : []).slice(0, 400).map(function (x) { return str(x).slice(0, 120); }) });
      return json(200, { id: id, url: "/pad#t=" + token });
    }
    if (b.action === "result" || b.action === "cancel") {
      const d = await live(b.id);
      if (!d || d.by !== me) return json(200, { state: "gone" });
      if (b.action === "cancel") { await db.deleteDoc(COLL, b.id); return json(200, { state: "gone" }); }
      if (!d.signed) return json(200, { state: "waiting" });
      await db.deleteDoc(COLL, b.id);
      return json(200, { state: "signed", name: d.signed.name, png: d.signed.png });
    }
    return json(400, { error: "Unknown action" });
  };
}

exports.makeHandler = makeHandler;
exports.handler = makeHandler();
