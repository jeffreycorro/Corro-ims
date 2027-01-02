"use strict";

/* Every 15 minutes: applications sent through Mynimo go on the applicant
   (netlify/lib/mynimo.js). Does nothing until the mailbox is connected. What
   does not fit in its 20 seconds goes to mynimo-fill-background. */
const run = require("../lib/mynimo-run");

function makeHandler(deps) {
  deps = deps || {};
  const api = deps.api || run.make(), call = deps.fetch || fetch;
  return async function () {
    const out = await api.run(run.TIMER_MS), site = process.env.URL || "", key = run.fillKey();
    let more = 0;
    if (out.left > 0 && site && key) {
      try { more = (await call(site + "/.netlify/functions/mynimo-fill-background", { method: "POST", headers: { "x-mynimo-fill": key } })).status; } catch (e) { more = -1; }
    }
    console.log(JSON.stringify({ op: "mynimo", on: out.on, done: out.done, left: out.left, more: more, error: out.error }));
    return { statusCode: 200, body: "" };
  };
}

exports.handler = makeHandler();
exports.makeHandler = makeHandler;
exports.config = { schedule: "*/15 * * * *" };
