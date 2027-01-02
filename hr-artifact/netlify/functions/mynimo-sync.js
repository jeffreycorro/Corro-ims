"use strict";

/* Every 15 minutes: applications sent through Mynimo go on the applicant
   (netlify/lib/mynimo.js). Does nothing until the mailbox is connected. */
const run = require("../lib/mynimo-run");

exports.handler = async function () {
  const out = await run.make().run(run.TIMER_MS);
  console.log(JSON.stringify({ op: "mynimo", on: out.on, done: out.done, left: out.left, error: out.error }));
  return { statusCode: 200, body: "" };
};
exports.config = { schedule: "*/15 * * * *" };
