"use strict";

/* Jeffrey, 15 Dec 2026: "add my name to the phone list so i can check". */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const lib = require("../netlify/lib/time-clock");
const match = require("../public/hr-ot-match");

const empty = (id, name) => ({ id, name, status: "", empNo: "", project: "" });
const him = empty("cfx-corrojeff", "Corro, Jeffrey J.");
const other = empty("cfCCD2021001", "Sample, Empty File");
const worker = { id: "e1", name: "Sample, Worker", empNo: "1", status: "Regular" };
const names = (opts) => lib.rosterOf([him, other, worker], Object.assign({ today: "2026-12-15" }, opts || {})).map((p) => p.name);

describe("2026-12-15i Jeffrey on the phone list", () => {
  it("adds him and no other empty 201 file", () => {
    assert.deepEqual(names({ also: lib.PHONE_ONLY_IDS }), ["Corro, Jeffrey J.", "Sample, Worker"]);
  });

  it("leaves the site reports' list as it was", () => {
    assert.deepEqual(names(), ["Sample, Worker"]);
    assert.match(fs.readFileSync(path.join(ROOT, "netlify/functions/time-clock.js"), "utf8"), /also: clock\.PHONE_ONLY_IDS/);
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, "netlify/functions/site-report.js"), "utf8"), /PHONE_ONLY_IDS/);
  });

  it("a deleted or separated file stays off", () => {
    const gone = (e, opts) => lib.rosterOf([Object.assign({}, him, e)], Object.assign({ today: "2026-12-15", also: lib.PHONE_ONLY_IDS }, opts || {})).length;
    assert.equal(gone({ deleted: true }), 0);
    assert.equal(gone({}, { tombstones: { "cfx-corrojeff": {} } }), 0);
    assert.equal(gone({ status: "Resigned", separatedOn: "2026-12-01" }), 0);
  });

  it("Match with phone shows the same minute as the Phone Time Clock", () => {
    const tap = { emp_id: "e1", kind: "ot_in", status: "New", work_date: "2026-12-14", counted_at: "2026-12-14T10:14:40Z" };
    const row = match.build({ from: "2026-12-14", to: "2026-12-14", punches: [tap], reports: [] })[0];
    assert.equal(match.clock(row.phone.in), "6:14 PM");
  });
});
