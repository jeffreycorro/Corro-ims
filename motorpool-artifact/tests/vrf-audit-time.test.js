"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");
const ManilaStamp = require("../public/manila-stamp");
const { mayPrint } = require("../public/fuel-audit");
const { variancePrintBlocked, liquidatedVariance, originalApprovedSource } = require("../public/liquidation-print");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/;

function seal(no, rows) {
  return { numbers: { [no]: { no: no, at: "2026-10-01", snapshot: { rows: rows } } } };
}

describe("Manila audit timestamps", () => {
  it("stamps the clock in Asia/Manila with a +08:00 offset", () => {
    assert.equal(ManilaStamp.stamp(new Date("2026-12-10T06:31:22Z")), "2026-12-10T14:31:22+08:00");
    assert.equal(ManilaStamp.stamp(new Date("2026-12-09T16:00:00Z")), "2026-12-10T00:00:00+08:00");
    assert.match(ManilaStamp.stamp(new Date()), STAMP);
  });

  it("shows a full stamp as Manila time and a date-only value as the date", () => {
    assert.equal(ManilaStamp.formatWhen("2026-12-10T14:31:00+08:00"), "Dec 10, 2026 2:31 PM");
    assert.equal(ManilaStamp.formatWhen("2026-12-10T00:05:00+08:00"), "Dec 10, 2026 12:05 AM");
    assert.equal(ManilaStamp.formatWhen("2026-12-10T12:00:00+08:00"), "Dec 10, 2026 12:00 PM");
    assert.equal(ManilaStamp.formatWhen("2026-12-10T06:31:00Z"), "Dec 10, 2026 2:31 PM");
    assert.equal(ManilaStamp.formatWhen("2026-12-10"), "Dec 10, 2026");
    assert.equal(ManilaStamp.formatWhen(""), "");
    assert.equal(ManilaStamp.formatWhen("not-a-date"), "not-a-date");
    assert.equal(ManilaStamp.formatWhen("Invalid Date"), "");
    assert.equal(ManilaStamp.formatWhen("2026-12-10T14:31:00").includes("Invalid Date"), false);
    assert.equal(ManilaStamp.formatWhen("2026-12-10").includes("AM"), false);
    assert.equal(ManilaStamp.formatWhen("2026-12-10").includes("PM"), false);
  });

  it("renders the detail and print trail for a new record and a legacy date-only record", () => {
    const legacy = {
      date: "2026-12-10",
      approvedAt: "2026-12-10",
      approvedBy: "Ada Approver",
      liquidatedAt: "2026-12-10",
      encoderChecklist: { by: "Ada Encoder", at: "2026-12-10" },
      audit: [{ at: "2026-12-10", by: "Ada Encoder", field: "price", from: "10.00", to: "12.00" }],
      liq: { at: "2026-12-10", by: "Ada Encoder" },
    };
    const fresh = {
      date: "2026-12-10",
      createdAt: "2026-12-10T14:31:00+08:00",
      createdBy: "Ada Encoder",
      submittedAt: "2026-12-10T14:31:05+08:00",
      encoderChecklist: { by: "Ada Encoder", at: "2026-12-10", atTime: "2026-12-10T14:40:00+08:00" },
      audit: [{ at: "2026-12-10T14:45:00+08:00", by: "Ada Encoder", field: "amount", from: "10.00", to: "12.00" }],
      approvedAt: "2026-12-10",
      approvedAtTime: "2026-12-10T15:00:00+08:00",
      approvedBy: "Nico Approver",
      liquidatedAt: "2026-12-10",
      liquidatedAtTime: "2026-12-10T16:10:00+08:00",
      liq: { at: "2026-12-10", atTime: "2026-12-10T16:10:30+08:00", by: "Ada Encoder" },
      varianceApprovedAt: "2026-12-10",
      varianceApprovedAtTime: "2026-12-10T17:02:00+08:00",
      varianceApprovedBy: "Nico Approver",
      reopenedAt: "2026-12-10T18:00:00+08:00",
      reopenedBy: "Ada Encoder",
      cancelledAt: "2026-12-10",
      cancelledAtTime: "2026-12-10T19:15:00+08:00",
      cancelledBy: "Ada Encoder",
    };

    const oldRows = ManilaStamp.trail(legacy);
    const newRows = ManilaStamp.trail(fresh);
    assert.equal(oldRows.map((row) => row.text).join("\n").includes("Invalid Date"), false);
    assert.equal(newRows.map((row) => row.text).join("\n").includes("Invalid Date"), false);
    oldRows.forEach((row) => {
      assert.equal(/\d:\d\d [AP]M/.test(row.when), false, row.text);
    });
    assert.equal(oldRows.find((row) => row.label === "Created").when, "Dec 10, 2026");
    assert.equal(oldRows.find((row) => row.label === "Encoder checklist").when, "Dec 10, 2026");
    assert.match(oldRows.find((row) => row.label.indexOf("price") === 0).text, /Dec 10, 2026$/);
    assert.equal(oldRows.some((row) => row.label === "Submitted"), false);

    assert.equal(newRows.find((row) => row.label === "Created").text, "Created · Ada Encoder · Dec 10, 2026 2:31 PM");
    assert.equal(newRows.find((row) => row.label === "Submitted").when, "Dec 10, 2026 2:31 PM");
    assert.equal(newRows.find((row) => row.label === "Encoder checklist").when, "Dec 10, 2026 2:40 PM");
    assert.equal(newRows.find((row) => row.label.indexOf("amount") === 0).when, "Dec 10, 2026 2:45 PM");
    assert.equal(newRows.find((row) => row.label === "Approved").when, "Dec 10, 2026 3:00 PM");
    assert.equal(newRows.find((row) => row.label === "Liquidated").when, "Dec 10, 2026 4:10 PM");
    assert.equal(newRows.find((row) => row.label === "Liquidation proof").when, "Dec 10, 2026 4:10 PM");
    assert.equal(newRows.find((row) => row.label === "Variance approved").when, "Dec 10, 2026 5:02 PM");
    assert.equal(newRows.find((row) => row.label === "Reopened").when, "Dec 10, 2026 6:00 PM");
    assert.equal(newRows.find((row) => row.label === "Cancelled").when, "Dec 10, 2026 7:15 PM");

    const dom = new JSDOM("<!doctype html><body><div id='detail'></div><div id='print'></div></body>");
    const detail = dom.window.document.getElementById("detail");
    const print = dom.window.document.getElementById("print");
    ManilaStamp.render(detail, oldRows);
    ManilaStamp.render(print, newRows);
    assert.equal(detail.querySelector("[data-audit-trail]").firstChild.textContent, "Audit trail");
    assert.equal(print.querySelector("[data-audit-trail]").firstChild.textContent, "Audit trail");
    assert.equal(detail.textContent.includes("Invalid Date"), false);
    assert.equal(print.textContent.includes("Invalid Date"), false);
    assert.match(detail.textContent, /Created · Dec 10, 2026/);
    assert.equal(/\d:\d\d [AP]M/.test(detail.textContent), false);
    assert.match(print.textContent, /Dec 10, 2026 2:31 PM/);
    assert.match(print.textContent, /Dec 10, 2026 3:00 PM/);
  });

  it("wires the trail into the VRF detail view and the printout", () => {
    assert.match(html, /function paintAuditTrail/);
    assert.match(html, /paintAuditTrail\(b, entry\)/);
    assert.match(html, /paintAuditTrail\(d, entry\)/);
    assert.match(html, /paintAuditTrail\(b, r\)/);
    assert.match(html, /createdAt:stamped, createdBy:creator, submittedAt:stamped/);
    assert.match(html, /var BUILD = "2026-12-11 a"/);
  });

  it("does not let the new time fields change print or variance gates", () => {
    const requested = { vrf: "1", status: "Requested" };
    const stamped = Object.assign({}, requested, {
      createdAt: "2026-12-10T14:31:00+08:00",
      createdBy: "Ada Encoder",
      submittedAt: "2026-12-10T14:31:00+08:00",
      approvedAtTime: "2026-12-10T15:00:00+08:00",
      liquidatedAtTime: "2026-12-10T16:00:00+08:00",
      varianceApprovedAtTime: "2026-12-10T17:00:00+08:00",
    });
    assert.deepEqual(mayPrint(requested), mayPrint(stamped));
    assert.equal(mayPrint(requested).ok, false);

    assert.equal(variancePrintBlocked(1000, 1500), false);
    assert.equal(variancePrintBlocked(1000, 1500.01), true);
    const rows = [{ qty: 2, price: 800, cat: "Bolt" }];
    const src = originalApprovedSource("7001", seal("7001", [{ qty: 1, price: 1000, cat: "Bolt" }]), { approvedBudget: 1000 });
    const plain = { varianceApprovedBy: "", varianceApprovedAt: "" };
    const timeOnly = Object.assign({}, plain, { varianceApprovedAtTime: "2026-12-10T17:02:00+08:00", createdAt: "2026-12-10T14:31:00+08:00" });
    assert.equal(liquidatedVariance(rows, src, plain).printBlocked, true);
    assert.equal(liquidatedVariance(rows, src, timeOnly).printBlocked, true);
    const approved = {
      varianceApprovedBy: "Nico Approver",
      varianceApprovedAt: "2026-12-10",
      varianceApprovedAtTime: "2026-12-10T17:02:00+08:00",
    };
    assert.equal(liquidatedVariance(rows, src, approved).printBlocked, false);
  });
});
