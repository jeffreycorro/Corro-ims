"use strict";

/**
 * Nightly copy of time-clock selfies into Netlify Blobs.
 * 23:00 Asia/Manila is 15:00 UTC. Manila does not observe daylight saving.
 * Scheduled functions run only on the published production deploy, and only
 * for about 30 seconds, so each night copies one batch. The next night
 * continues. A path already backed up is skipped. Nothing is deleted.
 */

const backup = require("../lib/selfie-backup");

async function handler() {
  const result = await backup.runScheduled();
  console.log(JSON.stringify({
    op: "selfie-backup",
    copied: result.copied,
    skipped: result.skipped,
    total: result.total,
    backedUp: result.backedUp,
    remaining: result.remaining || 0,
    degraded: !!result.degraded,
  }));
  return { statusCode: 200, body: "" };
}

exports.handler = handler;
exports.config = { schedule: "0 15 * * *" };
