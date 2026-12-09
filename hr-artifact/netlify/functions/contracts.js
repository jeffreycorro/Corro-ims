"use strict";

const { json, requireSession } = require("../lib/session");
const { codedError, errorBody } = require("../lib/coded-error");
const { commitUpload, prepareUpload, removeUpload } = require("../lib/contract-files");
const { getDoc, setDoc } = require("../lib/supabase");
const { ensureBucket, removeObject, signUpload, statObject } = require("../lib/supabase-storage");

function deps() {
  return { ensureBucket, getDoc, removeObject, setDoc, signUpload, statObject };
}

exports.handler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
    const session = requireSession(event);
    if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
    const body = JSON.parse(event.body || "{}");
    const op = String((body && body.op) || "").trim();
    const io = deps();
    if (op === "prepare") return json(200, await prepareUpload(session, body, io));
    if (op === "commit") return json(200, await commitUpload(session, body, io));
    if (op === "remove") return json(200, await removeUpload(session, body, io));
    throw codedError("bad_request", "Unknown contract op.");
  } catch (err) {
    const status = err.statusCode || (err instanceof SyntaxError ? 400 : 500);
    return json(status, errorBody(err));
  }
};
