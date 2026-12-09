"use strict";

const crypto = require("crypto");
const files = require("../../public/hr-contract-files");
const { canAccessHr } = require("./hr-access");
const { codedError } = require("./coded-error");
const { formatManilaDate, formatManilaIso } = require("./manila");

function assertHr(session) {
  if (!canAccessHr(session)) {
    throw codedError("not_granted", "Only HR and admin can upload or open employee contracts.");
  }
}

function actorFrom(session) {
  const name = String((session && (session.name || session.email)) || "").trim();
  return name.replace(/[\u0000-\u001f]/g, "").slice(0, 120) || "HR";
}

function newId() {
  return "ec-" + crypto.randomUUID();
}

async function prepareUpload(session, body, deps) {
  assertHr(session);
  const check = files.validateMeta(body);
  if (!check.ok) throw codedError("bad_request", check.error);
  const id = newId();
  const month = formatManilaDate((deps && deps.now) || new Date()).slice(0, 7);
  const path = files.buildObjectPath({
    empId: check.doc.empId,
    id,
    title: check.doc.title,
    month,
  });
  if (!files.pathMatches(path, check.doc.empId, id)) {
    throw codedError("bad_request", "That file path is not allowed.");
  }
  await deps.ensureBucket();
  const signed = await deps.signUpload(path);
  if (!signed || !signed.uploadUrl) {
    throw codedError("upstream_error", "Supabase did not return an upload URL.");
  }
  return { id, path, uploadUrl: signed.uploadUrl, mime: check.doc.mime };
}

async function commitUpload(session, body, deps) {
  assertHr(session);
  const check = files.validateMeta(body);
  if (!check.ok) throw codedError("bad_request", check.error);
  const id = String((body && body.id) || "").trim();
  const path = String((body && body.path) || "").trim();
  if (!files.pathMatches(path, check.doc.empId, id)) {
    throw codedError("bad_request", "That file path is not allowed.");
  }
  const existing = await deps.getDoc(files.COLLECTION, id);
  if (existing && existing.data) {
    if (existing.data.path === path && !existing.data.removed) {
      return { doc: Object.assign({ id }, existing.data) };
    }
    throw codedError("bad_request", "That upload was already recorded.");
  }
  const arrived = await deps.statObject(path);
  if (!arrived) throw codedError("bad_request", "The file did not arrive. Choose it again.");
  const doc = {
    id,
    empId: check.doc.empId,
    kind: check.doc.kind,
    title: check.doc.title,
    mime: check.doc.mime,
    size: check.doc.size,
    path,
    effective: check.doc.effective,
    end: check.doc.end,
    rate: check.doc.rate,
    rateType: check.doc.rateType,
    uploadedBy: actorFrom(session),
    uploadedAt: formatManilaIso((deps && deps.now) || new Date()),
    removed: false,
    removedBy: "",
    removedAt: "",
  };
  await deps.setDoc(files.COLLECTION, id, doc);
  return { doc };
}

async function removeUpload(session, body, deps) {
  assertHr(session);
  const id = String((body && body.id) || "").trim();
  if (!/^ec-[0-9a-f-]{36}$/i.test(id)) {
    throw codedError("bad_request", "That upload was not found.");
  }
  const existing = await deps.getDoc(files.COLLECTION, id);
  if (!existing || !existing.data) throw codedError("bad_request", "That upload was not found.");
  const data = existing.data;
  if (data.removed) return { doc: Object.assign({ id }, data) };
  if (data.path) await deps.removeObject(data.path);
  const doc = Object.assign({}, data, {
    id,
    removed: true,
    removedBy: actorFrom(session),
    removedAt: formatManilaIso((deps && deps.now) || new Date()),
    path: "",
  });
  await deps.setDoc(files.COLLECTION, id, doc);
  return { doc };
}

module.exports = {
  actorFrom,
  assertHr,
  commitUpload,
  prepareUpload,
  removeUpload,
};
