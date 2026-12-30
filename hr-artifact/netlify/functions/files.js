"use strict";

const crypto = require("crypto");
const { json, requireSession } = require("../lib/session");
const { canAccessHr } = require("../lib/hr-access");
const { codedError, errorBody } = require("../lib/coded-error");
const { formatManilaDate } = require("../lib/manila");
const {
  FILE_SIZE_LIMIT,
  ensureBucket,
  signDownload,
  signUpload,
} = require("../lib/supabase-storage");

const DOWNLOAD_TTL = 120;

function parentSegment(parentId) {
  const cleaned = String(parentId || "")
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "")
    .slice(0, 80);
  return cleaned || "misc";
}

function sanitizeTitle(title) {
  const base = String(title || "file").split(/[/\\]/).pop().trim() || "file";
  const cleaned = base
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 80);
  return cleaned || "file";
}

function buildUploadPath({ parentId, title, now, id } = {}) {
  const parent = parentSegment(parentId);
  const month = formatManilaDate(now || new Date()).slice(0, 7);
  const name = sanitizeTitle(title);
  const uuid = id || crypto.randomUUID();
  return `${parent}/${month}/${uuid}-${name}`;
}

function assertSafePath(path) {
  const value = String(path || "").trim();
  if (!value || value.length > 512) {
    throw codedError("bad_request", "A file path is required.");
  }
  if (
    value.startsWith("/") ||
    value.includes("\\") ||
    value.includes("..") ||
    value.includes("://") ||
    value.includes("\0") ||
    !/^[A-Za-z0-9._/-]+$/.test(value)
  ) {
    throw codedError("bad_request", "That file path is not allowed.");
  }
  return value;
}

function queryPath(event) {
  const q = (event && event.queryStringParameters) || {};
  if (q.path) return String(q.path);
  const raw = String((event && event.rawQuery) || "");
  const match = /(?:^|&)path=([^&]*)/.exec(raw);
  if (!match) return "";
  try {
    return decodeURIComponent(match[1].replace(/\+/g, " "));
  } catch {
    return "";
  }
}

function isContractPath(path) {
  /* contracts, applicants' and new hires' papers, and exam pictures */
  return /^(contracts|hire|hire-exam)\//.test(String(path || ""));
}

function assertContractAccess(session, path) {
  if (!isContractPath(path)) return;
  if (!canAccessHr(session)) {
    throw codedError("not_granted", "Only HR and admin can open this file.");
  }
}

function downloadName(path) {
  const base = String(path || "").split("/").pop() || "contract";
  return base.slice(0, 180);
}

async function uploadUrl(body, session) {
  const size = Number(body && body.size);
  if (!Number.isFinite(size) || size < 0) {
    throw codedError("bad_request", "size is required.");
  }
  if (size > FILE_SIZE_LIMIT) {
    throw codedError("bad_request", "That file is over 50 MB.");
  }
  const path = buildUploadPath({
    parentId: body && body.parentId,
    title: body && body.title,
  });
  assertContractAccess(session, path);
  await ensureBucket();
  const signed = await signUpload(path);
  return { uploadUrl: signed.uploadUrl, path };
}

const handler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") {
      return { statusCode: 204, body: "" };
    }

    const session = requireSession(event);

    if (event.httpMethod === "GET") {
      const path = assertSafePath(queryPath(event));
      /* pictures that came with the exam papers are files of this site */
      if (/^exam-art\/[a-z0-9-]+\.svg$/.test(path)) return { statusCode: 302, headers: { location: "/" + path }, body: "" };
      assertContractAccess(session, path);
      const q = (event && event.queryStringParameters) || {};
      const signed = await signDownload(path, DOWNLOAD_TTL, q.download ? downloadName(path) : "");
      return {
        statusCode: 302,
        headers: {
          location: signed.signedUrl,
          "cache-control": "no-store",
          "x-robots-tag": "noindex, nofollow",
        },
        body: "",
      };
    }

    if (event.httpMethod !== "POST") {
      return json(405, { error: "Method not allowed" });
    }

    const body = JSON.parse(event.body || "{}");
    const op = String(body.op || body.tool || "").trim();
    if (op !== "upload_url") {
      throw codedError("bad_request", `Unknown file op: ${op || "(none)"}`);
    }
    return json(200, await uploadUrl(body, session));
  } catch (err) {
    const status = err.statusCode || (err instanceof SyntaxError ? 400 : 500);
    return json(status, errorBody(err));
  }
};

exports.DOWNLOAD_TTL = DOWNLOAD_TTL;
exports.assertSafePath = assertSafePath;
exports.buildUploadPath = buildUploadPath;
exports.parentSegment = parentSegment;
exports.sanitizeTitle = sanitizeTitle;

exports.handler = require("../lib/claude-view").guard(handler, { get: true });
