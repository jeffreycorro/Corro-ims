"use strict";

/**
 * Reusable HR notice and written-warning e-sign links.
 *
 * HR creates a notice in the portal. The office iPad opens
 * /notice#t=<token> (the token stays in the fragment, so it is not a query
 * parameter and does not land in server logs). Staff type their answers,
 * save a draft, and sign with a finger or Apple Pencil — one signer at a
 * time, or several together.
 *
 * token_hash is the SHA-256 hex of the raw token. token_cipher is that same
 * token sealed with AES-256-GCM so a signed-in HR user can show the QR
 * again. The public response never includes the token, the hash, or the
 * cipher. Real notice text is stored only in Supabase, never in git.
 */

const crypto = require("crypto");
const { formatManilaIso } = require("./manila");

const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;
const PNG_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/;
const MIN_SIG = 600;
const MAX_SIG = 300000;
const MAX_SIGNERS = 6;
const MAX_PROMPTS = 12;
const MAX_SECTIONS = 40;
const MAX_TEXT = 8000;

const LIST_COLUMNS = [
  "id", "title", "subject", "notice_date", "status", "signers", "created_at", "updated_at",
];

function str(v) {
  return v == null ? "" : String(v);
}

function cleanLine(v) {
  return str(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/\s+/g, " ").trim();
}

function cleanBlock(v) {
  return str(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/\r\n/g, "\n").trim().slice(0, MAX_TEXT);
}

function sha256(text) {
  return crypto.createHash("sha256").update(str(text), "utf8").digest("hex");
}

function newToken() {
  return crypto.randomBytes(24).toString("base64url");
}

/** SHA-256 hex of the raw token. Empty when the token is not a link token. */
function tokenHash(token) {
  const t = str(token).trim();
  if (!TOKEN_RE.test(t)) return "";
  return sha256(t);
}

function newId(now) {
  const stamp = (now || new Date()).toISOString().replace(/\D/g, "").slice(0, 14);
  return "ntc_" + stamp + "_" + crypto.randomBytes(4).toString("hex");
}

function cipherSecret(explicit) {
  if (explicit) return String(explicit);
  return (
    process.env.NOTICE_TOKEN_KEY ||
    process.env.SUPABASE_SERVICE_ROLE ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ""
  );
}

function cipherKey(secret) {
  return crypto.createHash("sha256").update(String(secret), "utf8").digest();
}

function sealToken(token, secret) {
  const key = cipherKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(String(token), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64url");
}

function openToken(payload, secret) {
  const buf = Buffer.from(String(payload || ""), "base64url");
  if (buf.length < 29) throw new Error("short cipher");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const enc = buf.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", cipherKey(secret), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
}

function linkUrl(origin, token) {
  const base = str(origin).replace(/\/+$/, "") || "https://corcondev-hr.netlify.app";
  return base + "/notice#t=" + token;
}

function asArray(v) {
  if (Array.isArray(v)) return v;
  if (typeof v === "string" && v.trim()) {
    try {
      const parsed = JSON.parse(v);
      if (Array.isArray(parsed)) return parsed;
    } catch (e) { /* not JSON */ }
  }
  return [];
}

function normalizeSections(input) {
  const out = [];
  asArray(input).slice(0, MAX_SECTIONS).forEach(function (raw) {
    if (!raw || typeof raw !== "object") return;
    const type = str(raw.type || "paragraph").toLowerCase();
    if (type === "bullets" || type === "list") {
      const items = (Array.isArray(raw.items) ? raw.items : str(raw.text).split("\n"))
        .map(cleanLine).filter(Boolean).slice(0, 40);
      if (items.length) out.push({ type: "bullets", items: items });
      return;
    }
    if (type === "table") {
      const headers = asArray(raw.headers).map(cleanLine).slice(0, 8);
      const rows = asArray(raw.rows).slice(0, 40).map(function (row) {
        const cells = Array.isArray(row) ? row : str(row).split("|");
        return cells.map(cleanLine).slice(0, Math.max(headers.length, 1));
      }).filter(function (row) { return row.some(Boolean); });
      const footer = asArray(raw.footer).map(cleanLine).slice(0, 8);
      const title = cleanLine(raw.title).slice(0, 160);
      if (headers.length || rows.length) {
        out.push({ type: "table", title: title, headers: headers, rows: rows, footer: footer });
      }
      return;
    }
    const text = cleanBlock(raw.text || raw.body || "");
    if (text) out.push({ type: "paragraph", text: text });
  });
  return out;
}

function normalizePrompts(input) {
  const out = [];
  const seen = {};
  asArray(input).slice(0, MAX_PROMPTS).forEach(function (raw, i) {
    if (!raw || typeof raw !== "object") return;
    const label = cleanLine(raw.label).slice(0, 200);
    if (!label) return;
    let key = str(raw.key).toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
    if (!key) key = "q" + (i + 1);
    while (seen[key]) key = key + "_" + (i + 1);
    seen[key] = true;
    const required = !(raw.required === false || raw.required === "false" || raw.required === 0 || raw.required === "0");
    out.push({
      key: key,
      label: label,
      helper: cleanLine(raw.helper).slice(0, 300),
      required: raw.required == null ? false : required,
    });
  });
  return out;
}

function normalizeSigners(input) {
  const list = asArray(input);
  if (!list.length) return { error: { code: "no_signers", error: "Add at least one person who will sign." } };
  const out = [];
  const seen = {};
  list.slice(0, MAX_SIGNERS).forEach(function (raw, i) {
    if (!raw || typeof raw !== "object") return;
    const name = cleanLine(raw.name).slice(0, 120);
    if (name.length < 2) return;
    let id = str(raw.id).toLowerCase().replace(/[^a-z0-9_-]+/g, "").slice(0, 32);
    if (!id) id = "s" + (i + 1);
    while (seen[id]) id = id + (i + 1);
    seen[id] = true;
    out.push({
      id: id,
      name: name,
      role: cleanLine(raw.role).slice(0, 80),
      signed_at: "",
      signed_at_manila: "",
      signature_png: "",
      ip: "",
      user_agent: "",
    });
  });
  if (!out.length) return { error: { code: "no_signers", error: "Each signer needs a name." } };
  return { signers: out };
}

function createRow(input, session, now, secret) {
  const body = input || {};
  const title = cleanLine(body.title).slice(0, 200);
  if (title.length < 2) return { error: { code: "bad_request", error: "Give the notice a title." } };
  const madeSigners = normalizeSigners(body.signers);
  if (madeSigners.error) return { error: madeSigners.error };
  const key = cipherSecret(secret);
  if (!key) return { error: { code: "not_configured", error: "Notice links are not configured on this server." } };
  const token = newToken();
  const at = now || new Date();
  const row = {
    id: newId(at),
    token_hash: tokenHash(token),
    token_cipher: sealToken(token, key),
    title: title,
    notice_date: cleanLine(body.notice_date || body.noticeDate).slice(0, 40),
    to_line: cleanLine(body.to_line || body.toLine).slice(0, 300),
    from_line: cleanLine(body.from_line || body.fromLine).slice(0, 300),
    subject: cleanLine(body.subject).slice(0, 300),
    reference_line: cleanLine(body.reference_line || body.referenceLine).slice(0, 300),
    issuer_name: cleanLine(body.issuer_name || body.issuerName).slice(0, 160),
    issuer_title: cleanLine(body.issuer_title || body.issuerTitle).slice(0, 160),
    sections: normalizeSections(body.sections),
    prompts: normalizePrompts(body.prompts),
    responses: {},
    signers: madeSigners.signers,
    status: "open",
    created_by: str(session && (session.email || session.sub)).slice(0, 160),
    created_at: at.toISOString(),
    updated_at: at.toISOString(),
  };
  return { token: token, row: row };
}

function promptsOf(row) {
  return Array.isArray(row && row.prompts) ? row.prompts : [];
}

function signersOf(row) {
  return Array.isArray(row && row.signers) ? row.signers : [];
}

function responsesOf(row) {
  const cur = row && row.responses;
  return cur && typeof cur === "object" && !Array.isArray(cur) ? cur : {};
}

function mergeResponses(prompts, current, incoming) {
  const allowed = {};
  (prompts || []).forEach(function (p) { if (p && p.key) allowed[p.key] = true; });
  const src = Object.assign({}, current || {}, incoming && typeof incoming === "object" ? incoming : {});
  const next = {};
  Object.keys(src).forEach(function (key) {
    if (!allowed[key]) return;
    next[key] = str(src[key]).replace(/\u0000/g, "").slice(0, MAX_TEXT);
  });
  return next;
}

function missingRequired(prompts, responses) {
  return (prompts || []).filter(function (p) {
    return p && p.required && !str(responses && responses[p.key]).trim();
  }).map(function (p) { return p.label || p.key; });
}

function statusOf(signers) {
  const list = signers || [];
  const signed = list.filter(function (s) { return s && s.signed_at; }).length;
  if (!list.length || signed === 0) return "open";
  if (signed >= list.length) return "completed";
  return "partially_signed";
}

function checkPng(png) {
  if (!PNG_RE.test(png)) return { status: 400, code: "no_signature", error: "Sign in the box first." };
  if (png.length < MIN_SIG) return { status: 400, code: "no_signature", error: "The signature box is empty. Sign in the box first." };
  if (png.length > MAX_SIG) return { status: 400, code: "too_large", error: "That signature is too large. Clear it and sign again." };
  return null;
}

function copySigner(s) {
  return {
    id: s.id,
    name: s.name,
    role: s.role || "",
    signed_at: s.signed_at || "",
    signed_at_manila: s.signed_at_manila || "",
    signature_png: s.signature_png || "",
    ip: s.ip || "",
    user_agent: s.user_agent || "",
  };
}

/**
 * Apply new signatures. A signer who already has signed_at is copied through
 * unchanged — a later tap cannot replace their mark.
 */
function applySignatures(signers, incoming, meta, now) {
  const byId = {};
  asArray(incoming).forEach(function (item) {
    if (!item || typeof item !== "object") return;
    const id = str(item.signer_id || item.signerId || item.id).trim();
    if (!id || byId[id]) return;
    byId[id] = item;
  });
  const ids = Object.keys(byId);
  if (!ids.length) return { error: { status: 400, code: "no_signature", error: "Sign in a box first." } };
  const next = signers.map(copySigner);
  let fresh = 0;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const idx = next.findIndex(function (s) { return s.id === id; });
    if (idx < 0) return { error: { status: 400, code: "bad_signer", error: "That signer is not on this notice." } };
    if (next[idx].signed_at) continue;
    const png = str(byId[id].signature_png || byId[id].signaturePng);
    const bad = checkPng(png);
    if (bad) return { error: bad };
    fresh += 1;
    next[idx] = Object.assign({}, next[idx], {
      signed_at: now.toISOString(),
      signed_at_manila: formatManilaIso(now),
      signature_png: png,
      ip: str(meta && meta.ip).slice(0, 80),
      user_agent: str(meta && meta.userAgent).slice(0, 400),
    });
  }
  if (!fresh) {
    return { error: { status: 409, code: "already_signed", error: "Those signatures are already on this notice." } };
  }
  return { signers: next, status: statusOf(next) };
}

function locked(row) {
  return !!(row && row.status === "completed");
}

function notFound() {
  return { status: 404, error: { code: "not_found", error: "This link is not valid. Ask HR for a new one." } };
}

function lockError() {
  return { status: 409, error: { code: "locked", error: "This notice is fully signed and can no longer be changed." } };
}

function draftPatch(row, input, now) {
  if (!row) return notFound();
  if (locked(row)) return lockError();
  const at = now || new Date();
  return {
    status: 200,
    patch: {
      responses: mergeResponses(promptsOf(row), responsesOf(row), input && input.responses),
      updated_at: at.toISOString(),
    },
  };
}

function signPatch(row, input, meta, now) {
  if (!row) return notFound();
  if (locked(row)) return lockError();
  const at = now || new Date();
  const responses = mergeResponses(promptsOf(row), responsesOf(row), input && input.responses);
  const missing = missingRequired(promptsOf(row), responses);
  if (missing.length) {
    return {
      status: 400,
      error: { code: "required", error: "Answer the required questions before signing: " + missing.join(", ") + "." },
    };
  }
  const applied = applySignatures(signersOf(row), input && input.signatures, meta, at);
  if (applied.error) return { status: applied.error.status, error: { code: applied.error.code, error: applied.error.error } };
  return {
    status: 200,
    patch: {
      responses: responses,
      signers: applied.signers,
      status: applied.status,
      updated_at: at.toISOString(),
    },
  };
}

function publicSigner(s) {
  const signed = !!s.signed_at;
  return {
    id: s.id,
    name: s.name || "",
    role: s.role || "",
    signed_at: s.signed_at || "",
    signed_at_manila: s.signed_at_manila || "",
    signature_png: signed ? (s.signature_png || "") : "",
  };
}

function publicView(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title || "",
    notice_date: row.notice_date || "",
    to_line: row.to_line || "",
    from_line: row.from_line || "",
    subject: row.subject || "",
    reference_line: row.reference_line || "",
    issuer_name: row.issuer_name || "",
    issuer_title: row.issuer_title || "",
    sections: Array.isArray(row.sections) ? row.sections : [],
    prompts: promptsOf(row).map(function (p) {
      return { key: p.key, label: p.label, helper: p.helper || "", required: !!p.required };
    }),
    responses: mergeResponses(promptsOf(row), responsesOf(row), {}),
    signers: signersOf(row).map(publicSigner),
    status: row.status || "open",
    locked: locked(row),
    updated_at: row.updated_at || "",
  };
}

function summary(row) {
  const signers = signersOf(row);
  const signed = signers.filter(function (s) { return s.signed_at; }).length;
  return {
    id: row.id,
    title: row.title || "",
    subject: row.subject || "",
    notice_date: row.notice_date || "",
    status: row.status || "open",
    signer_summary: {
      total: signers.length,
      signed: signed,
      signers: signers.map(function (s) {
        return { id: s.id, name: s.name || "", role: s.role || "", signed: !!s.signed_at, signed_at: s.signed_at || "" };
      }),
    },
    created_at: row.created_at || "",
    updated_at: row.updated_at || "",
  };
}

function adminView(row, origin, secret) {
  const view = publicView(row);
  if (!view) return null;
  let token = "";
  try { token = openToken(row.token_cipher, cipherSecret(secret)); } catch (e) { token = ""; }
  view.url = token ? linkUrl(origin, token) : "";
  view.token = token;
  view.created_by = row.created_by || "";
  view.created_at = row.created_at || "";
  view.signers = signersOf(row).map(function (s) {
    return Object.assign(publicSigner(s), { ip: s.ip || "", user_agent: s.user_agent || "" });
  });
  return view;
}

function clientIp(headers) {
  const h = headers || {};
  const pick = h["x-nf-client-connection-ip"] || h["X-Nf-Client-Connection-Ip"] || h["x-forwarded-for"] || h["X-Forwarded-For"] || "";
  return str(pick).split(",")[0].trim();
}

function headerValue(headers, name) {
  const h = headers || {};
  const want = String(name || "").toLowerCase();
  const keys = Object.keys(h);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === want) return str(h[keys[i]]);
  }
  return "";
}

module.exports = {
  LIST_COLUMNS,
  MAX_SIG,
  MIN_SIG,
  adminView,
  applySignatures,
  checkPng,
  cipherSecret,
  clientIp,
  createRow,
  draftPatch,
  headerValue,
  linkUrl,
  mergeResponses,
  missingRequired,
  newToken,
  normalizePrompts,
  normalizeSections,
  normalizeSigners,
  openToken,
  publicView,
  sealToken,
  signPatch,
  statusOf,
  summary,
  tokenHash,
};
