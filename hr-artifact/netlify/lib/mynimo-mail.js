"use strict";

/**
 * Reads the mailbox that Mynimo writes to. Read only: nothing there is marked
 * read, moved or deleted. Only e-mails with Mynimo's wording are downloaded.
 *
 * HR_MYNIMO_MAIL_USER  the address
 * HR_MYNIMO_MAIL_PASS  an app password, never the password used to sign in
 * HR_MYNIMO_MAIL_HOST  optional: imap.gmail.com, or imap.secureserver.net
 *
 * These are not the HR_APPLICANTS_IMAP_* names on purpose: those switch on the
 * old "Pull", which makes an applicant out of every sender in the inbox.
 */

const MAX_MAIL = 40 * 1024 * 1024;

function settings() {
  const user = String(process.env.HR_MYNIMO_MAIL_USER || "").trim(), pass = String(process.env.HR_MYNIMO_MAIL_PASS || "").trim();
  const host = String(process.env.HR_MYNIMO_MAIL_HOST || "").trim() || (/@gmail\.com$/i.test(user) ? "imap.gmail.com" : "imap.secureserver.net");
  return { on: !!(user && pass), user: user, pass: /gmail\.com$/.test(host) ? pass.replace(/\s+/g, "") : pass, host: host };
}

/* mailparser gives no text for an e-mail that is HTML with an attachment, which
   is how Mynimo may send it. Enough to read "Label: value" lines. */
function plain(html) {
  const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ntilde: "\u00f1", Ntilde: "\u00d1", rsquo: "\u2019" };
  return String(html || "").slice(0, 2000000).replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, "").replace(/\s+/g, " ")
    .replace(/<br[^>]{0,200}>|<\/(?:p|div|tr|li|h[1-6]|table)>/gi, "\n").replace(/<[^>]*>/g, "")
    .replace(/&(#x?[0-9a-f]{1,6}|[a-z]{2,8});/gi, function (all, k) {
      if (k.charAt(0) !== "#") return Object.prototype.hasOwnProperty.call(NAMED, k) ? NAMED[k] : all;
      const n = /^#x/i.test(k) ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
      return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : " ";
    }).split("\n").map(function (l) { return l.trim(); }).join("\n");
}

async function toMail(source) {
  const { simpleParser } = require("mailparser");
  const m = await simpleParser(source, { skipImageLinks: true });
  return {
    id: m.messageId || "", from: (((m.from || {}).value || [])[0] || {}).address || "", subject: m.subject || "", text: m.text || plain(m.html), date: m.date || null,
    files: (m.attachments || []).map(function (a) { return { name: a.filename || "", bytes: a.content, inline: !!a.related }; }),
  };
}

/* A connection: {validity, uids(since, after), mail(uid), close()} */
async function open(set) {
  const { ImapFlow } = require("imapflow");
  const c = new ImapFlow({ host: set.host, port: 993, secure: true, auth: { user: set.user, pass: set.pass }, logger: false, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 20000 });
  c.on("error", function () { /* the call that was waiting rejects by itself */ });
  await c.connect();
  const box = await c.mailboxOpen("INBOX", { readOnly: true });
  return {
    validity: String(box.uidValidity || ""),
    async uids(since, after) {
      const q = { since: since, or: [{ from: "mynimo.com" }, { subject: "from Mynimo" }] };
      const got = (await c.search(q, { uid: true })) || [];
      return got.filter(function (u) { return u > (after || 0); }).sort(function (x, y) { return x - y; });
    },
    async mail(uid) {
      const head = await c.fetchOne(String(uid), { size: true }, { uid: true });
      if (!head) return null;
      if (head.size > MAX_MAIL) throw new Error("That e-mail is too big.");
      const got = await c.fetchOne(String(uid), { source: true }, { uid: true });
      return got && got.source ? toMail(got.source) : null;
    },
    async close() { try { await c.logout(); } catch (e) { c.close(); } },
  };
}

module.exports = { open, plain, settings, toMail };
