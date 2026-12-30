"use strict";

/**
 * Presentations HR makes and shows (2026-12-30).
 *
 * Jeffrey, 30 Dec 2026: "also for making presentations like onboarding etc ?"
 * and "so that during presentation other staff cant see that hr is navigating
 * through portal".
 *
 * HR edits slides on the second HR site (/presentations). Staff only ever see /present#t=<token>, which
 * needs no sign-in and gets nothing but the slides:
 *   - speaker notes and hidden slides stay on the server
 *   - a line with [[something HR still has to fill in]] is left out
 *   - only pictures under slides/ are ever signed
 */

const crypto = require("crypto");
const notice = require("./notice-sign");
const { APPLICANT_SITE } = require("./hire");
const { sessionSecret, signSession, verifySession } = require("./session");

const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;
const ID_RE = /^s_[a-f0-9]{24}$/;
const IMG_RE = /^slides\/[A-Za-z0-9._/-]+$/;
const GAP_RE = /\[\[[\s\S]*?\]\]/;
const KINDS = ["cover", "section", "list", "steps", "table", "quiz"];
const MAX_SLIDES = 120;
const MAX_LINES = 14;

function str(v) { return v == null ? "" : String(v); }
function line(v, max) { return str(v).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max || 200); }
function block(v, max) { return str(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/\r\n/g, "\n").trim().slice(0, max || 4000); }
function sha256(t) { return crypto.createHash("sha256").update(t).digest("hex"); }
function tokenHash(token) {
  const t = str(token).trim();
  return TOKEN_RE.test(t) ? sha256("hr-slides:" + t) : "";
}
function safeImg(p) {
  const v = str(p).trim();
  return v.length <= 512 && v.indexOf("..") < 0 && IMG_RE.test(v) ? v : "";
}
function hasGap(v) { return GAP_RE.test(str(v)); }

function cleanSlide(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const lines = (Array.isArray(s.lines) ? s.lines : []).map(function (l) { return line(l, 400); }).filter(Boolean).slice(0, MAX_LINES);
  const answer = Math.floor(Number(s.answer));
  return {
    kind: KINDS.indexOf(s.kind) >= 0 ? s.kind : "list",
    title: line(s.title, 200),
    text: block(s.text, 600),
    lines: lines,
    answer: answer >= 0 && answer < lines.length ? answer : 0,
    img: safeImg(s.img),
    alt: line(s.alt, 200),
    notes: block(s.notes, 4000),
    hidden: !!s.hidden,
  };
}
function cleanSlides(list) { return (Array.isArray(list) ? list : []).slice(0, MAX_SLIDES).map(cleanSlide); }

/* What HR still has to fill in: one entry per slide that has a gap. */
function gapCount(slides) {
  return (slides || []).reduce(function (n, s) {
    return n + (s.hidden ? 0 : [s.title, s.text].concat(s.lines).filter(hasGap).length);
  }, 0);
}

/* The slides as staff see them. `src` is the place in HR's own list. */
function forShow(slides) {
  const out = [];
  (slides || []).forEach(function (s, i) {
    if (s.hidden || hasGap(s.title)) return;
    const quizGap = s.kind === "quiz" && s.lines.some(hasGap);
    if (quizGap) return;
    const lines = s.lines.filter(function (l) { return !hasGap(l); });
    const text = hasGap(s.text) ? "" : s.text;
    const lost = lines.length !== s.lines.length || text !== s.text;
    if (lost && !lines.length && !text && !s.img) return;
    if (!s.title && !text && !lines.length && !s.img) return;
    out.push({ kind: s.kind, title: s.title, text: text, lines: lines, answer: s.answer, img: s.img, alt: s.alt, src: i });
  });
  return out;
}

function newId() { return "s_" + crypto.randomBytes(12).toString("hex"); }
function newLink(secret) {
  const token = notice.newToken();
  return { token_hash: tokenHash(token), token_cipher: notice.sealToken(token, notice.cipherSecret(secret)) };
}
function linkOf(row, origin, secret) {
  if (!row.token_cipher) return "";
  try {
    return (str(origin).replace(/\/+$/, "") || APPLICANT_SITE) + "/present#t=" + notice.openToken(row.token_cipher, notice.cipherSecret(secret));
  } catch (e) { return ""; }
}
function summary(row, origin, secret) {
  return { id: row.id, title: row.title, rev: row.rev, count: (row.slides || []).length, gaps: gapCount(row.slides), updatedAt: row.updated_at, updatedBy: row.updated_by, url: linkOf(row, origin, secret) };
}

/* The way into the slides room on the second site, which has no HR sign-in:
     pass  for HR staff signed in there, or for whoever came through the door
     door  a one-time jump from the HR portal, short because it is in an address
   Signed with a key of its own, so it opens nothing else. */
const PASS_MS = { staff: 10 * 60000, portal: 12 * 3600000, door: 2 * 60000 };
function passKey(secret) {
  const base = secret || sessionSecret();
  return base ? sha256("hr-slides-room:" + base) : "";
}
function newPass(kind, by, now, secret) { return signSession({ kind: "slides-" + (kind === "door" ? "door" : "pass"), by: line(by, 160), exp: now.getTime() + PASS_MS[kind] }, passKey(secret)); }
function readPass(token, kind, secret) {
  const p = verifySession(str(token), passKey(secret));
  return p && p.kind === "slides-" + kind ? { by: line(p.by, 160) || "HR" } : null;
}

module.exports = { newPass, readPass, GAP_RE, ID_RE, KINDS, MAX_LINES, MAX_SLIDES, cleanSlide, cleanSlides, forShow, gapCount, hasGap, line, newId, newLink, safeImg, summary, tokenHash };
