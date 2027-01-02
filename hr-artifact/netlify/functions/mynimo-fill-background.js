"use strict";

/* A long list of Mynimo e-mails, up to 12 minutes at a time. Called only by
   mynimo-sync, with a key made from the site's own secret. */
const crypto = require("crypto");
const run = require("../lib/mynimo-run");

function makeHandler(deps) {
  const api = (deps && deps.api) || run.make();
  return async function (event) {
    const want = Buffer.from(run.fillKey()), got = Buffer.from(String(((event || {}).headers || {})["x-mynimo-fill"] || ""));
    if (!want.length || want.length !== got.length || !crypto.timingSafeEqual(want, got)) return { statusCode: 403, body: "" };
    const out = await api.run(run.FILL_MS);
    console.log(JSON.stringify({ op: "mynimo-fill", done: out.done, left: out.left, error: out.error }));
    return { statusCode: 200, body: "" };
  };
}

exports.handler = makeHandler();
exports.makeHandler = makeHandler;
exports.config = { background: true };
