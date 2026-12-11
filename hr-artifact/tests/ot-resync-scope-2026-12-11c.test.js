"use strict";

/* Editing one Morning OT Report used to re-sync the whole day. Reports that
 * were confirmed by a received signed scan, but did not have the portal HR
 * tick, were treated as zero and those hours were wiped with no change-log
 * line. Names and ids here are synthetic. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("path");

const sync = require("../public/hr-ot-sync");
const run = require("../netlify/lib/ot-sync-run");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");

const DATE = "2026-12-08";
const SCAN = "otr_scan";
const EDIT = "otr_edit";

function signedScan() {
  return {
    id: SCAN,
    otDate: DATE,
    site: "North Yard",
    deptSign: { signed: false },
    hrSign: { signed: false },
    signedLink: "https://drive.example/signed-scan.pdf",
    signedStatus: "Signed copy received / Confirmed",
    signedCopy: {
      url: "https://drive.example/signed-scan.pdf",
      status: "Signed copy received / Confirmed",
      by: "Sample HR",
      at: "2026-12-11T02:00:00.000Z",
    },
    rows: [
      { empId: "eScan1", name: "Sample, Kai", hours: 4 },
      { empId: "eScan2", name: "Sample, Ram", hours: 4 },
      { empId: "eScan3", name: "Sample, Gab", hours: 4 },
    ],
  };
}

function editReport(hours) {
  return {
    id: EDIT,
    otDate: DATE,
    site: "North Yard",
    deptSign: { signed: true, name: "Dept", at: "2026-12-11T01:00:00.000Z", by: "Dept" },
    hrSign: { signed: true, name: "HR", at: "2026-12-11T01:10:00.000Z", by: "HR" },
    rows: [{ empId: "eEdit", name: "Sample, Rio", hours: hours, timeFrom: "18:00", timeTo: "21:00" }],
  };
}

function day() {
  return {
    id: "d20261208",
    date: DATE,
    rows: {
      eScan1: { s: "Present", site: "North Yard", ot: 4, otSynced: 4 },
      eScan2: { s: "Present", site: "North Yard", ot: 4, otSynced: 4 },
      eScan3: { s: "Present", site: "North Yard", ot: 4, otSynced: 4 },
      eEdit: { s: "Present", site: "North Yard", ot: 3, otSynced: 3 },
      eHand: { s: "Present", site: "North Yard", ot: 2 },
    },
    log: [{ at: "2026-12-11 10:00", by: "HR", why: "earlier sync", n: 1, ch: [{ id: "eScan1", f: "ot", from: "", to: "4" }] }],
  };
}

function memoryIo(store) {
  return {
    async getDoc(collection, id) {
      const hit = store[collection] && store[collection][id];
      return hit ? { id: id, data: JSON.parse(JSON.stringify(hit.data)) } : null;
    },
    async setDoc(collection, id, data) {
      store[collection][id] = { data: JSON.parse(JSON.stringify(data)) };
    },
    async listCollection() {
      return [];
    },
    async rest() {
      return Object.keys(store.otreps).map(function (id) {
        return { id: id, data: JSON.parse(JSON.stringify(store.otreps[id].data)) };
      });
    },
  };
}

describe("OT re-sync from one report", () => {
  it("is build 2026-12-11c", () => {
    assert.match(html, /const BUILD = "2026-12-11c"/);
  });

  it("counts a received signed scan even when the portal HR tick is off", () => {
    const scan = signedScan();
    assert.equal(sync.signedCopyReceived(scan), true);
    assert.equal(sync.reportCounts(scan, {}), true);
    assert.equal(sync.reportCounts(Object.assign({}, scan, { signedLink: "", signedCopy: {}, signedStatus: "" }), {}), false);
    const daily = day();
    const plan = sync.planDaySync(daily, [scan], DATE, {}, {});
    assert.equal(plan.next.rows.eScan1.ot, 4);
    assert.equal(plan.next.rows.eScan2.ot, 4);
    assert.equal(plan.next.rows.eScan3.ot, 4);
  });

  it("editing one report does not clear other reports' hours, a signed scan, or hours typed on the sheet", async () => {
    const store = {
      otreps: {
        [SCAN]: { data: signedScan() },
        [EDIT]: { data: editReport(3) },
      },
      daily: { d20261208: { data: day() } },
      otbak: {},
      meta: { settings: { data: {} } },
    };
    const io = memoryIo(store);
    const result = await run.runReportEdit({
      reportId: EDIT,
      empId: "eEdit",
      hours: 0,
      timeFrom: "18:00",
      timeTo: "18:00",
      reason: "Did not stay",
      by: "Sample HR <hr@example.test>",
      at: "2026-12-11T03:02:00+08:00",
      io: io,
    });
    assert.equal(result.error, undefined, result.error);
    assert.equal(result.changed, true);
    assert.equal(store.otreps[EDIT].data.rows[0].hours, 0);

    const rows = store.daily.d20261208.data.rows;
    assert.equal(rows.eEdit.ot, 0);
    assert.equal(rows.eEdit.otSynced, 0);
    assert.equal(rows.eScan1.ot, 4);
    assert.equal(rows.eScan1.otSynced, 4);
    assert.equal(rows.eScan2.ot, 4);
    assert.equal(rows.eScan3.ot, 4);
    assert.equal(rows.eHand.ot, 2, "hours typed on the sheet, with no report, stay");

    const log = store.daily.d20261208.data.log;
    assert.equal(log[0].why, "OT re-sync from " + EDIT);
    assert.equal(log[0].sourceReport, EDIT);
    assert.equal(log[0].by, "Sample HR <hr@example.test>");
    assert.deepEqual(log[0].ch.map(function (c) { return c.id + " " + c.f + " " + c.from + "→" + c.to; }), ["eEdit ot 3→0"]);
    assert.equal(log[0].ch[0].sourceReport, EDIT);
    assert.equal(log[1].why, "earlier sync");
    assert.equal(log[1].ch[0].id, "eScan1");
  });
});
