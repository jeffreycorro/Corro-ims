"use strict";

const { formatManilaDate, formatManilaIso } = require("../lib/manila");
const sync = require("../../public/hr-ot-sync");
const { defaultIo, runDates } = require("../lib/ot-sync-run");

/* 22:00 Asia/Manila is 14:00 UTC. Manila does not observe daylight saving.
   Sync today and the previous seven days so a signature filed after the
   previous night — including a Sunday report or one entered several days
   late — is still picked up. Scheduled functions run only on the
   published production deploy. */
function datesFor(today) {
  const dates = [];
  for (let back = 7; back >= 0; back -= 1) dates.push(sync.addIsoDays(today, -back));
  return dates;
}

async function handler() {
  const today = formatManilaDate();
  const dates = datesFor(today);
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
exports.datesFor = datesFor;
exports.config = { schedule: "0 14 * * *" };
