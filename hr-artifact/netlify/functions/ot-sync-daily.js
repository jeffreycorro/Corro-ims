"use strict";

const { formatManilaDate, formatManilaIso } = require("../lib/manila");
const sync = require("../../public/hr-ot-sync");
const { defaultIo, runDates } = require("../lib/ot-sync-run");

/* 22:00 Asia/Manila is 14:00 UTC. Manila does not observe daylight saving.
   Sync today and the previous two days so a signature filed after the
   previous night is still picked up. Scheduled functions run only on the
   published production deploy. */
async function handler() {
  const today = formatManilaDate();
  const dates = [sync.addIsoDays(today, -2), sync.addIsoDays(today, -1), today];
  const result = await runDates({
    dates: dates,
    dryRun: false,
    by: "scheduled",
    at: formatManilaIso(),
    io: defaultIo(),
  });
  console.log(JSON.stringify({
    op: "scheduled",
    dates: dates,
    rows: result.rows.length,
    backups: result.backups.length,
    missing: result.missing,
  }));
  return { statusCode: 200, body: "" };
}

exports.handler = handler;
exports.config = { schedule: "0 14 * * *" };
