"use strict";

/**
 * Message desk (2026-12-30): staff write to management, with a name or not.
 *
 * Jeffrey, 30 Dec 2026: "if they have a request , concerns or things to share
 * to management , i want to build an compalint desk and they can be
 * anonymous ?"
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
/* true: HR cannot act on it without knowing who asks */
const TOPICS = Object.freeze({ "Leave": true, "Certificate of employment": true, "Pay or payslip": true, "Cash advance": true, "Tools, PPE or supplies": false, "Something else": false });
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

/* staff: who they are when they signed in on the staff site, else null */
function createRow(body, now, staff) {
  const kind = str(body.kind);
  if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) return fail(400, "bad_request", "Choose what kind of message this is.");
  if (typeof body.aboutHr !== "boolean") return fail(400, "bad_request", "Say if it is about someone in HR.");
  if (typeof body.named !== "boolean") return fail(400, "bad_request", "Choose to give your name or stay anonymous.");
  const topic = kind === "request" ? str(body.topic) : "";
  if (kind === "request" && !Object.prototype.hasOwnProperty.call(TOPICS, topic)) return fail(400, "bad_request", "Choose what you are requesting.");
  if (TOPICS[topic] && !body.named) return fail(400, "need_name", "This request needs your name, so HR knows who it is for.");
  const t = textOf(body);
  if (t.no) return t.no;
  const sure = body.named && staff ? staff : null;
  const name = sure ? sure.name : body.named ? line(body.name, 120) : "";
  const no = sure ? sure.empNo : body.named ? line(body.empNo, 20) : "";
  if (body.named && (!name || !no)) return fail(400, "bad_request", "Type your name and ID number.");
  const at = (body.named ? now : nextSlot(now)).toISOString();
  const code = makeCode();
  return {
    status: 200,
    code: showCode(code),
    row: {
      id: "m_" + crypto.randomBytes(12).toString("hex"), code_hash: codeHash(code), kind: kind, topic: topic, about_hr: body.aboutHr,
      named: body.named, emp_no: no, emp_name: name, emp_match: sure ? true : null, signed_in: !!sure, messages: [{ from: "staff", at: at, text: t.text }], show_at: at, seen_at: null, closed_at: null, rev: 1,
    },
  };
}

/* Does the typed name go with the typed ID number on the 201? */
function nameMatches(typed, onFile) {
  const words = function (v) { return str(v).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z]+/).filter(function (w) { return w.length > 2; }); };
  const file = words(onFile);
  return words(typed).filter(function (w) { return file.indexOf(w) >= 0; }).length >= 2;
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
    kind: KINDS[row.kind], topic: row.topic, aboutHr: row.about_hr, named: row.named, closed: closed,
    state: closed ? "Closed" : last.from !== "staff" ? "Answered" : ms(row.seen_at) >= ms(mine[mine.length - 1].at) ? "Read" : "Sent",
    messages: row.messages.map(function (m) { return { from: m.from, by: m.from === "staff" ? "" : m.from === "ceo" ? "Jeffrey Corro" : "HR", at: row.named || m.from !== "staff" ? m.at : "", text: m.text }; }),
  };
}

/* Who may read a row. Jeffrey, on his own sign-in, reads all. HR and the other
   admins read all except what staff marked as about HR. */
function readsAll(who) { return isPresident(who); }
function mayRead(row, who, now) {
  return !!row && ms(row.show_at) <= now.getTime() && (!row.about_hr || readsAll(who));
}
function deskView(row, now) {
  const seen = row.messages.filter(function (m) { return ms(m.at) <= now.getTime(); });
  const staff = seen.filter(function (m) { return m.from === "staff"; });
  const closed = isClosed(row, seen);
  return {
    id: row.id, kind: KINDS[row.kind], topic: row.topic, aboutHr: row.about_hr, named: row.named, empNo: row.emp_no, name: row.emp_name, match: row.emp_match, signedIn: row.signed_in,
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
function replyPatch(row, body, who, by, now) {
  const at = now.toISOString();
  const text = block(body.text);
  if (!text && body.close) return { status: 200, patch: { seen_at: at, closed_at: at } };
  const t = textOf(body);
  if (t.no) return t.no;
  const out = addPatch(row, { from: isPresident(who) ? "ceo" : "hr", by: by, at: at, text: t.text });
  if (out.patch) { out.patch.seen_at = at; out.patch.closed_at = body.close ? at : null; }
  return out;
}

module.exports = { ID_RE, KINDS, TOPICS, answerPatch, codeHash, createRow, deskView, fail, mayRead, nameMatches, nextSlot, readsAll, replyPatch, staffView };
