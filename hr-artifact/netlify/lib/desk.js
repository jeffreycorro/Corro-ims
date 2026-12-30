"use strict";

/**
 * Message desk (2026-12-30): staff write to management, with a name or not.
 *
 * Jeffrey, 30 Dec 2026: "if they have a request , concerns or things to share
 * to management , i want to build an compalint desk and they can be
 * anonymous ?"
 *
 * Who reads them: "Only me can read", "Not HR" (Jeffrey, 30 Dec 2026), and
 * since then Claude, to help Jeffrey (isHelper). The pages say so to staff.
 *
 * What keeps an anonymous message anonymous:
 *   - nothing about the sender is stored: no name, ID number, IP or device;
 *   - the time sent is not stored. Readers get it at the next 8 AM, 12 NN or
 *     5 PM, so a message cannot be matched to who was on a phone just then;
 *   - the sender holds a private code; the row has only its SHA-256.
 * Anything that would tell a reader that a message is waiting (a count, a
 * reopened status) must be worked out from visible messages only.
 */

const crypto = require("crypto");
const { isPresident } = require("./hr-operator");

const KINDS = Object.freeze({ request: "Request", concern: "Concern", idea: "Idea", complaint: "Complaint" });
const SLOTS = [8, 12, 17]; /* Manila hours */
const MIN_WAIT_MS = 30 * 60 * 1000;
const MANILA_MS = 8 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; /* no 0 O 1 I L */
const CODE_LEN = 12;
const MAX_TEXT = 4000;
const MAX_MESSAGES = 60;
const ID_RE = /^m_[a-f0-9]{24}$/;

function str(v) { return v == null ? "" : String(v); }
function line(v, max) { return str(v).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max); }
function block(v) { return str(v).replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim(); }
function fail(status, code, error) { return { status: status, error: { code: code, error: error } }; }
function ms(t) { return Date.parse(t) || 0; }

function makeCode() {
  let c = "";
  while (c.length < CODE_LEN) c += LETTERS[crypto.randomInt(LETTERS.length)];
  return c;
}
function showCode(c) { return c.match(/.{4}/g).join("-"); }
function codeHash(v) {
  const c = str(v).toUpperCase().replace(/[^A-Z0-9]/g, "");
  return c.length === CODE_LEN ? crypto.createHash("sha256").update("hr-desk:" + c).digest("hex") : "";
}

/* When readers may see an anonymous message sent now. */
function nextSlot(now) {
  const from = now.getTime() + MIN_WAIT_MS;
  const day = Math.floor((from + MANILA_MS) / DAY_MS) * DAY_MS - MANILA_MS;
  const all = SLOTS.concat(SLOTS[0] + 24).map(function (h) { return day + h * 3600 * 1000; });
  return new Date(all.filter(function (t) { return t >= from; })[0]);
}

function textOf(body) {
  const text = block(body.text);
  if (text.length < 5) return { no: fail(400, "bad_request", "Write your message first.") };
  if (text.length > MAX_TEXT) return { no: fail(400, "bad_request", "That is too long. Keep it under " + MAX_TEXT + " letters.") };
  return { text: text };
}

/* staff: who they are on the 201, from their sign-in on the staff site, else
   null. A name is never typed: nobody can write under another person's name. */
function createRow(body, now, staff) {
  const kind = str(body.kind);
  if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) return fail(400, "bad_request", "Choose what kind of message this is.");
  if (typeof body.named !== "boolean") return fail(400, "bad_request", "Choose to give your name or stay anonymous.");
  const t = textOf(body);
  if (t.no) return t.no;
  const name = body.named && staff ? line(staff.name, 120) : "";
  const no = body.named && staff ? line(staff.empNo, 20) : ""; /* Jeffrey and Marian have none */
  if (body.named && !name) return fail(401, "sign_in", "Sign in to give your name, or stay anonymous.");
  const at = (body.named ? now : nextSlot(now)).toISOString();
  const code = makeCode();
  return {
    status: 200,
    code: showCode(code),
    row: {
      id: "m_" + crypto.randomBytes(12).toString("hex"), code_hash: codeHash(code), kind: kind, about_hr: false, /* column of the first design; Jeffrey reads all */
      named: body.named, emp_no: no, emp_name: name, emp_match: body.named ? true : null, signed_in: body.named, messages: [{ from: "staff", at: at, text: t.text }], show_at: at, seen_at: null, closed_at: null, rev: 1,
    },
  };
}

function isClosed(row, seen) {
  return !!row.closed_at && !seen.some(function (m) { return m.from === "staff" && ms(m.at) > ms(row.closed_at); });
}

/* What the sender gets back with the code: every message, and where it stands. */
function staffView(row) {
  const mine = row.messages.filter(function (m) { return m.from === "staff"; });
  const last = row.messages[row.messages.length - 1];
  const closed = isClosed(row, row.messages);
  return {
    kind: KINDS[row.kind], named: row.named, closed: closed,
    state: closed ? "Closed" : last.from !== "staff" ? "Answered" : ms(row.seen_at) >= ms(mine[mine.length - 1].at) ? "Read" : "Sent",
    messages: row.messages.map(function (m) { return { from: m.from, by: m.from === "staff" ? "" : "Jeffrey Corro", at: row.named || m.from !== "staff" ? m.at : "", text: m.text }; }),
  };
}

/* Jeffrey only, on his own sign-in: not HR, not the other admins. */
function isReader(who) { return isPresident(who); }

/* Claude reads too, to help Jeffrey ("You can have access", 30 Dec 2026), and
   only looks. Staff were told "only Jeffrey" before, so it gets no message from
   before CLAUDE_DESK_FROM, the time the page began to say so. Unset: none. An
   anonymous row holds its 8/12/5 slot, not its time, so it must be past the
   slot that a message sent at that moment would have had. */
function deskFrom() { return ms(process.env.CLAUDE_DESK_FROM); }
function isHelper(who) { return !!(who && who.view === true && deskFrom()); }
function helperMay(row) {
  const from = deskFrom();
  return !!from && ms(row.show_at) > (row.named ? from : nextSlot(new Date(from)).getTime());
}
function isShown(row, now) { return !!row && ms(row.show_at) <= now.getTime(); }
function deskView(row, now) {
  const seen = row.messages.filter(function (m) { return ms(m.at) <= now.getTime(); });
  const staff = seen.filter(function (m) { return m.from === "staff"; });
  const closed = isClosed(row, seen);
  return {
    id: row.id, kind: KINDS[row.kind], named: row.named, empNo: row.emp_no, name: row.emp_name, match: row.emp_match, signedIn: row.signed_in,
    messages: seen, lastAt: seen[seen.length - 1].at, closed: closed,
    isNew: !closed && ms(staff[staff.length - 1].at) > ms(row.seen_at), waiting: !closed && seen[seen.length - 1].from === "staff",
  };
}

function addPatch(row, message) {
  if (row.messages.length >= MAX_MESSAGES) return fail(400, "full", "This conversation is full. Send a new message.");
  return { status: 200, patch: { messages: row.messages.concat([message]) } };
}
function answerPatch(row, body, now) {
  const t = textOf(body);
  if (t.no) return t.no;
  return addPatch(row, { from: "staff", at: (row.named ? now : nextSlot(now)).toISOString(), text: t.text });
}
function replyPatch(row, body, now) {
  const at = now.toISOString();
  const text = block(body.text);
  if (!text && body.close) return { status: 200, patch: { seen_at: at, closed_at: at } };
  const t = textOf(body);
  if (t.no) return t.no;
  const out = addPatch(row, { from: "ceo", at: at, text: t.text });
  if (out.patch) { out.patch.seen_at = at; out.patch.closed_at = body.close ? at : null; }
  return out;
}

module.exports = { ID_RE, KINDS, answerPatch, codeHash, createRow, deskView, fail, helperMay, isHelper, isReader, isShown, nextSlot, replyPatch, staffView };
