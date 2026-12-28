"use strict";

/**
 * Employment contracts signed on the office iPad, in order:
 *   1. the employee, 2. the company (president), 3. the witness.
 *
 * This is the reverse of doc-sign.js, where the company approves first and
 * only the employee signs. Here the contract is still waiting for approval
 * when the employee signs it, and nobody can sign out of turn.
 *
 * Each signer has their own link. A link holds the row id and that signer's
 * own token in the #fragment, so neither reaches the server logs. The row
 * keeps the SHA-256 of each token, plus the token sealed with AES-256-GCM so
 * a signed-in HR user can show the QR of the person whose turn it is.
 * The company's link also needs the president's own portal sign-in: HR can
 * show that QR, but cannot sign for the president with it.
 *
 * The photo taken after the employee signs is an attachment. It is never put
 * in the contract's own pages: it has its own file, its own SHA-256 and its
 * own page, so the notarized contract and its page count stay as they are.
 */

const crypto = require("crypto");
const docSign = require("./doc-sign");
const notice = require("./notice-sign");
const hrOperator = require("./hr-operator");

const LINK_DAYS = 30;
const MAX_HTML = 1500000;
const MAX_CSS = 400000;
const MIN_PHOTO = 4000;
const MAX_PHOTO = 1000000;
const ID_RE = /^cs_[a-f0-9]{24}$/;
const JPEG_RE = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/;

/* The clear pictures the portal puts on the three lines. Same constants as
   public/hr-contract-sign.js. */
const CLEAR = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const ORDER = Object.freeze(["employee", "company", "witness"]);
const LABEL = Object.freeze({ employee: "Employee", company: "For the company", witness: "Witness" });

/* What the two people in the photo read before it is taken (RA 10173,
   Sec. 16(b)). A new wording gets a new version; the row keeps the version
   that was shown. */
const PHOTO_NOTICE = Object.freeze({
  version: "2026-12-28",
  en: "Corro Const. Development and Trade Corporation will take one photo of the employee and the witness. It shows who signed this contract and when. "
    + "It is kept with this contract in the HR portal, for as long as the contract is kept. Only people with HR portal access can open it, "
    + "and the notary or a labor office if they ask for proof of signing. It is not used for anything else, and no face matching is done. "
    + "You can ask HR to see it, correct it or object to it, and you can complain to the National Privacy Commission. "
    + "You may say no: the contract is still valid without the photo. HR: hr@corroconstruction.com, 15 1st St., La Guardia, Lahug, Cebu City.",
  ceb: "Kuhaan og usa ka litrato ang empleyado ug ang saksi isip pamatuod kung kinsa ang mipirma niini nga kontrata. "
    + "Itago kini uban sa kontrata sa HR portal. Pwede kang mobalibad: balido gihapon ang kontrata bisan walay litrato.",
});

function str(v) {
  return v == null ? "" : String(v);
}

function markOf(key) {
  return CLEAR + "#" + key;
}

function fail(status, code, error) {
  return { status: status, error: { code: code, error: error } };
}

/* A contract on the register that nobody has approved or voided. */
function sendable(reg) {
  if (!reg || typeof reg !== "object") return { ok: false, code: "not_found", error: "That contract is not on the register." };
  if (str(reg.seriesKey).toUpperCase() !== "CON") return { ok: false, code: "not_contract", error: "Only employment contracts are signed this way." };
  if (reg.status === "Void" || reg.status === "Superseded") return { ok: false, code: "void", error: "That contract is " + str(reg.status).toLowerCase() + "." };
  if (reg.approverStatus === "Rejected") return { ok: false, code: "rejected", error: "That contract was rejected. Correct it first." };
  if (reg.pdfIncludesSignature) {
    return { ok: false, code: "already_stamped", error: "The president's signature is already on that contract. Use Send to employee instead." };
  }
  return { ok: true };
}

/* Blanks still showing on the sheet: a missing field prints as
   <span class="merge">[DAILY_RATE]</span>. */
function blanksIn(html) {
  const out = [];
  const re = /<span class="merge">\[([A-Z_]+)\]<\/span>|\{\{([A-Z_]+)\}\}/g;
  let m;
  while ((m = re.exec(str(html)))) {
    const k = (m[1] || m[2]).toLowerCase().replace(/_/g, " ");
    if (out.indexOf(k) < 0) out.push(k);
  }
  return out;
}

function countOf(html, needle) {
  return str(html).split(needle).length - 1;
}

function newId() {
  return "cs_" + crypto.randomBytes(12).toString("hex");
}

function createRow(input, reg, session, now, secret) {
  const body = input || {};
  const check = sendable(reg);
  if (!check.ok) return { error: check };
  const html = docSign.cleanHtml(body.html);
  const css = docSign.cleanCss(body.css);
  if (!html.trim()) return { error: { code: "no_form", error: "The contract did not draw. Open it again." } };
  if (html.length > MAX_HTML || css.length > MAX_CSS) return { error: { code: "too_large", error: "The contract is too large to send." } };
  const blanks = blanksIn(html);
  if (blanks.length) return { error: { code: "has_blanks", error: "Fill these in before anyone signs: " + blanks.join(", ") + "." } };
  const names = {
    employee: docSign.cleanName(body.empName),
    company: docSign.cleanName(body.companyName),
    witness: docSign.cleanName(body.witnessName),
  };
  for (const key of ORDER) {
    if (names[key].length < 3) return { error: { code: "no_name", error: "The name for this line is missing: " + LABEL[key] + "." } };
    const n = countOf(html, markOf(key) + '"');
    if (n !== 1) return { error: { code: "no_line", error: "This contract form needs exactly one signature line for this signer: " + LABEL[key] + "." } };
  }
  if (sameName(names.witness, names.employee) || sameName(names.witness, names.company)) {
    return { error: { code: "bad_witness", error: "The witness has to be someone other than the employee and the president." } };
  }
  const key = notice.cipherSecret(secret);
  if (!key) return { error: { code: "not_configured", error: "Signing links are not configured on this server." } };
  const at = now || new Date();
  const signers = ORDER.map(function (k) {
    const token = docSign.newToken();
    return {
      key: k, name: names[k], role: LABEL[k],
      token_hash: notice.tokenHash(token), token_cipher: notice.sealToken(token, key),
      signed_at: "", signed_name: "", signature: "", ip: "", user_agent: "", account: "",
    };
  });
  return {
    row: {
      id: newId(),
      reg_id: str(reg.id || body.regId),
      doc_no: str(reg.no),
      emp_id: str(reg.empId),
      title: str(reg.title || "Employment Contract").slice(0, 200),
      snapshot: { html: html, css: css },
      doc_sha256: docSign.sha256(html),
      signers: signers,
      status: "Open",
      photo: {},
      rev: 1,
      created_at: at.toISOString(),
      created_by: str(session && (session.email || session.sub)).slice(0, 160),
      expires_at: new Date(at.getTime() + LINK_DAYS * 86400000).toISOString(),
    },
  };
}

function signersOf(row) {
  return Array.isArray(row && row.signers) ? row.signers : [];
}

/* The one person who may sign now. Null when everyone has. */
function currentSigner(row) {
  return signersOf(row).find(function (s) { return !s.signed_at; }) || null;
}

function signerFor(row, token) {
  const hash = notice.tokenHash(token);
  if (!hash) return null;
  return signersOf(row).find(function (s) { return s.token_hash === hash; }) || null;
}

function linkUrl(origin, id, token) {
  const base = str(origin).replace(/\/+$/, "") || "https://corcondev-hr.netlify.app";
  return base + "/contract#c=" + id + "&t=" + token;
}

function expired(row, now) {
  const at = Date.parse(str(row && row.expires_at));
  return row.status === "Open" && Number.isFinite(at) && at < (now || new Date()).getTime();
}

function usable(row, signer, now) {
  if (!row || !signer) return fail(404, "not_found", "This link is not valid. Ask HR for a new one.");
  if (row.status === "Stopped") return fail(410, "stopped", "HR stopped this link. Ask HR for a new one.");
  if (expired(row, now)) return fail(410, "expired", "This link has expired. Ask HR for a new one.");
  return null;
}

/* The contract with every signature given so far on its own line. The stored
   form itself is never changed. */
function signedHtml(row) {
  let html = str(row && row.snapshot && row.snapshot.html);
  signersOf(row).forEach(function (s) {
    if (s.signed_at && s.signature) html = html.split(markOf(s.key) + '"').join(s.signature + '"');
  });
  return html;
}

function publicSigner(s) {
  return { key: s.key, name: s.name, role: s.role, signedAt: s.signed_at, signedName: s.signed_name };
}

/* Contract numbers and signatures only: no IP, browser, account or token. */
function viewOf(row, signer, now) {
  const bad = usable(row, signer, now);
  if (bad) return bad;
  const cur = currentSigner(row);
  const mine = cur && cur.key === signer.key;
  const wait = !signer.signed_at && !mine;
  const body = {
    title: row.title, no: row.doc_no, status: row.status, turn: mine ? "yours" : signer.signed_at ? "signed" : "waiting",
    me: publicSigner(signer),
    signers: signersOf(row).map(publicSigner),
    waitingFor: cur ? cur.name : "",
    needsAccount: signer.key === "company",
    askPhoto: signer.key === "employee" && !!signer.signed_at && row.status === "Open" && !(row.photo && (row.photo.path || row.photo.declined_at)),
    photoNotice: PHOTO_NOTICE,
    witness: (signersOf(row).find(function (s) { return s.key === "witness"; }) || {}).name || "",
  };
  if (!wait) {
    body.html = signedHtml(row);
    body.css = str(row.snapshot && row.snapshot.css);
  }
  return { status: 200, body: body };
}

function tokensOfName(name) {
  return str(name).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z\s-]/g, " ").split(/[\s-]+/)
    .filter(function (w) { return w.length > 1 && !/^(jr|sr|ii|iii|iv|engr|mr|ms|mrs)$/.test(w); });
}

function sameName(a, b) {
  const x = tokensOfName(a).sort().join(" ");
  return !!x && x === tokensOfName(b).sort().join(" ");
}

/* First and last name both have to be on the line's own name. */
function nameFits(typed, expected) {
  const want = tokensOfName(expected);
  const got = tokensOfName(typed);
  const last = want[want.length - 1];
  return got.length >= 2 && got.every(function (w) { return want.indexOf(w) >= 0; })
    && got.indexOf(want[0]) >= 0 && got.indexOf(last) >= 0;
}

function signPatch(row, token, input, meta, session, now) {
  const signer = signerFor(row, token);
  const bad = usable(row, signer, now);
  if (bad) return bad;
  if (signer.signed_at) return fail(409, "already_signed", "You already signed this contract.");
  const cur = currentSigner(row);
  if (!cur || cur.key !== signer.key) return fail(409, "not_your_turn", "It is not your turn yet. Waiting for " + cur.name + " to sign first.");
  if (signer.key === "company" && !hrOperator.isPresident(session)) {
    return fail(401, "needs_account", "Sign in to the HR portal with the president's own account on this device, then open this link again.");
  }
  if (input.agree !== true) return fail(400, "not_agreed", "Tick the box to confirm.");
  const name = docSign.cleanName(input.name);
  if (!nameFits(name, signer.name)) return fail(400, "wrong_name", "Type your first and last name as printed on your line: " + signer.name + ".");
  const png = str(input.signature);
  const badPng = notice.checkPng(png);
  if (badPng) return fail(badPng.status, badPng.code, badPng.error);
  const at = (now || new Date()).toISOString();
  const signers = signersOf(row).map(function (s) {
    if (s.key !== signer.key) return s;
    return Object.assign({}, s, {
      signed_at: at, signed_name: name, signature: png,
      ip: str(meta && meta.ip).slice(0, 80), user_agent: str(meta && meta.userAgent).slice(0, 400),
      account: signer.key === "company" ? str(session.email).slice(0, 160) : "",
    });
  });
  const done = signers.every(function (s) { return s.signed_at; });
  const patch = { signers: signers, status: done ? "Signed" : "Open", rev: row.rev + 1 };
  if (done) patch.completed_at = at;
  return { status: 200, patch: patch };
}

/* The photo, or a "no photo" answer. Only from the employee's own link, once
   the employee has signed, and only one. */
function photoPatch(row, token, input, now) {
  const signer = signerFor(row, token);
  const bad = usable(row, signer, now);
  if (bad) return bad;
  if (signer.key !== "employee" || !signer.signed_at) return fail(409, "sign_first", "The photo comes right after the employee signs.");
  if (row.photo && row.photo.path) return fail(409, "have_photo", "The photo is already with this contract.");
  if (row.status !== "Open") return fail(409, "closed", "Everyone has signed. The photo can no longer be added.");
  const at = (now || new Date()).toISOString();
  if (input.decline === true) {
    return { status: 200, patch: { photo: { declined_at: at, notice: PHOTO_NOTICE.version }, rev: row.rev + 1 } };
  }
  if (input.agree !== true || input.witnessAgree !== true) {
    return fail(400, "not_agreed", "Both people in the photo have to agree first.");
  }
  const m = JPEG_RE.exec(str(input.photo));
  if (!m) return fail(400, "no_photo", "Take the picture first.");
  const bytes = Buffer.from(m[1], "base64");
  if (bytes.length < MIN_PHOTO || bytes[0] !== 0xff || bytes[1] !== 0xd8) return fail(400, "no_photo", "The picture did not come through. Take it again.");
  if (bytes.length > MAX_PHOTO) return fail(400, "too_large", "The picture is too large. Take it again.");
  const path = row.id + "/" + crypto.randomBytes(8).toString("hex") + ".jpg";
  return {
    status: 200, bytes: bytes,
    patch: {
      photo: {
        path: path, sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
        taken_at: at, notice: PHOTO_NOTICE.version, employee_agreed: true, witness_agreed: true,
      },
      rev: row.rev + 1,
    },
  };
}

/* What a signed-in HR user sees in the contract's window. The link is only
   for the person whose turn it is. */
function adminSummary(row, origin, secret, now) {
  const cur = row.status === "Open" ? currentSigner(row) : null;
  let url = "";
  if (cur && !expired(row, now)) {
    try { url = linkUrl(origin, row.id, notice.openToken(cur.token_cipher, notice.cipherSecret(secret))); } catch (e) { url = ""; }
  }
  const p = row.photo || {};
  return {
    id: row.id, regId: row.reg_id, no: row.doc_no, status: expired(row, now) ? "Expired" : row.status,
    signers: signersOf(row).map(publicSigner),
    turn: cur ? { key: cur.key, name: cur.name, url: url } : null,
    photo: p.path ? "taken" : p.declined_at ? "declined" : "",
    createdAt: row.created_at, expiresAt: row.expires_at, completedAt: row.completed_at || "",
  };
}

/* The whole file for HR: the contract, then the attachment page. */
function adminFile(row, photoUrl) {
  const p = row.photo || {};
  return {
    id: row.id, title: row.title, no: row.doc_no, status: row.status,
    html: signedHtml(row), css: str(row.snapshot && row.snapshot.css), docSha256: row.doc_sha256,
    signers: signersOf(row).map(publicSigner),
    completedAt: row.completed_at || "",
    photo: { url: photoUrl || "", takenAt: p.taken_at || "", sha256: p.sha256 || "", declinedAt: p.declined_at || "" },
  };
}

module.exports = {
  CLEAR, ID_RE, LABEL, LINK_DAYS, ORDER, PHOTO_NOTICE,
  adminFile, adminSummary, blanksIn, createRow, currentSigner, linkUrl, markOf,
  nameFits, photoPatch, sendable, signPatch, signedHtml, signerFor, viewOf,
};
