"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  inferJob,
  fuelGates,
  missingJoCloseFields,
  missingTaskCloseFields,
  missingFuelApproveFields,
  isFuelBypass,
  bypassAttribution,
  fuelAskApprovalBlockedByPhoto,
  fuelPostBlocked,
  fuelVrfGatesEnabled,
  fuelVrfRequiresApprovedReserve,
  fuelVrfRequiresBypass,
  reserveCreatePathAllowed,
  reservesAreLogOnly,
  workRefStates,
  checkOfficeHash,
  sha256hexSync,
  masterList,
  asProject,
  photoOwnersForReserve,
  photoOwnersForVrf,
  mergePhotoLists,
} = require("./lib/rules");
const { TYPES } = require("./lib/worktypes");

describe("infer job and gates", () => {
  it("labels the longest phrase as the key category (score 3) and labour as 0", () => {
    const result = inferJob(
      [
        { description: "labour helper overtime" },
        { description: "hydraulic hose burst on boom" },
        { description: "fasteners and rags" },
      ],
      TYPES
    );
    assert.equal(result.inferred, true);
    assert.equal(result.workType && result.workType.id, "hyd-hose");
  });

  it("fuel gates catch reverse meter and need an override reason", () => {
    const gates = fuelGates(
      { litres: 80, meter: 100, meterKind: "km" },
      [{ litres: 40, meter: 200 }],
      { meterReadingHardStop: false }
    );
    assert.ok(gates.issues.some((i) => i.code === "reverse"));
    assert.equal(gates.needsOverride, true);
    assert.equal(gates.blocked, false);
    const hard = fuelGates(
      { litres: 80, meter: 100, meterKind: "km" },
      [{ litres: 40, meter: 200 }],
      { meterReadingHardStop: true }
    );
    assert.equal(hard.blocked, true);
  });

  it("JO and task close lists are hard gates", () => {
    assert.ok(missingJoCloseFields({ checklist: [], proofs: [], resolution: "" }).length >= 3);
    assert.ok(missingTaskCloseFields({ closerName: "", photos: [], links: [] }).includes("Closer name"));
    assert.ok(missingTaskCloseFields({ closerName: "A", photos: [], links: [] }).includes("Photo or link"));
    assert.deepEqual(
      missingTaskCloseFields({ closerName: "A", photos: [{ id: "p1" }], links: [] }),
      []
    );
  });

  it("VRF work-ref default includes For verification", () => {
    assert.deepEqual(workRefStates({}), ["Open", "In progress", "For verification"]);
    assert.deepEqual(workRefStates({ joForVerificationInVrfDropdown: false }), [
      "Open",
      "In progress",
    ]);
  });

  it("fuel ask-approval is not blocked by a missing gauge photo or reading", () => {
    assert.equal(fuelAskApprovalBlockedByPhoto(), false);
    assert.deepEqual(
      missingFuelApproveFields({
        kind: "fuel-issue",
        gauge: "1/4",
      }),
      []
    );
    assert.ok(
      !missingFuelApproveFields({
        kind: "fuel-issue",
        gauge: "1/4",
      }).includes("Gauge photo")
    );
    assert.deepEqual(missingFuelApproveFields({ kind: "fuel-issue", gauge: "" }), []);
  });

  it("staff can post a fuel VRF with no gauge, fuel check, reserve or bypass, and cannot invent a reserve", () => {
    assert.equal(fuelVrfGatesEnabled(), false);
    assert.equal(fuelVrfRequiresApprovedReserve(), false);
    assert.equal(fuelVrfRequiresBypass(), false);
    assert.equal(reserveCreatePathAllowed(), false);
    assert.equal(reservesAreLogOnly(), true);
    assert.equal(
      fuelPostBlocked({
        kind: "fuel-issue",
        reserve: "",
        gateOverride: null,
        gauge: "",
        photos: [],
      }),
      false
    );
  });

  it("bypass override skips approval and names who / when / unit / litres / reason", () => {
    assert.equal(isFuelBypass(null), false);
    assert.equal(isFuelBypass({ reason: "Emergency dispatch", by: "Jun" }), false);
    const ov = {
      bypass: true,
      reason: "Emergency dispatch",
      by: "Jun Cruz",
      at: "2026-09-14",
      note: "night pour",
    };
    assert.equal(isFuelBypass(ov), true);
    const note = bypassAttribution(ov, { unit: "DT-12", litres: 40 });
    assert.match(note, /Bypass — no office approval/);
    assert.match(note, /Jun Cruz/);
    assert.match(note, /2026-09-14/);
    assert.match(note, /DT-12/);
    assert.match(note, /40 L/);
    assert.match(note, /Emergency dispatch/);
    assert.match(note, /night pour/);
  });

  it("reads project masters from rows or projects[] and harvests reserve owners", () => {
    assert.deepEqual(masterList({ projects: [{ code: "CTU Barili" }] }, "projects"), [
      { code: "CTU Barili" },
    ]);
    assert.deepEqual(masterList({ rows: [{ code: "Pardo" }] }, "projects"), [{ code: "Pardo" }]);
    assert.equal(asProject("  CTU Barili Vet Med ").code, "CTU Barili Vet Med");
    assert.equal(asProject({ name: "BFP San Remigio", status: "Active" }).code, "BFP San Remigio");
    assert.equal(asProject({ code: "Old Road", archived: true }).status, "Archived");
    assert.deepEqual(photoOwnersForReserve({ no: "3", vrfNo: "5795", vrfs: ["5795"] }), [
      "RSV-3",
      "5795",
    ]);
    assert.deepEqual(photoOwnersForVrf({ vrf: "5795", reserve: "3" }), ["5795"]);
    const data = "data:image/png;base64,AAAABBBB";
    const merged = mergePhotoLists([
      [{ id: "vrf-RSV-1__1", vrf: "RSV-1", idx: 1, data: data, bytes: 12, w: 64, h: 40, caption: "Gauge before filling" }],
      [{ id: "vrf-5793__1", vrf: "5793", idx: 1, data: data, bytes: 12, w: 64, h: 40, caption: "Gauge before filling" }],
    ]);
    assert.equal(merged.length, 1);
    const sameFile = { bytes: 48211, w: 1024, h: 768, caption: "Gauge before fill" };
    const owners = mergePhotoLists([
      [{ id: "vrf-6494__1", vrf: "6494", idx: 1, bytes: sameFile.bytes, w: sameFile.w, h: sameFile.h, caption: sameFile.caption }],
      [{ id: "vrf-RSV-480__1", vrf: "RSV-480", idx: 1, bytes: sameFile.bytes, w: sameFile.w, h: sameFile.h, filename: sameFile.caption }],
    ]);
    assert.equal(owners.length, 1);
    assert.equal(owners[0].id, "vrf-6494__1");
    const distinct = mergePhotoLists([
      [{ id: "vrf-6494__1", vrf: "6494", idx: 1, bytes: 48211, w: 1024, h: 768, caption: "Gauge before fill" }],
      [{ id: "vrf-6494__2", vrf: "6494", idx: 2, bytes: 900, w: 400, h: 300, caption: "Receipt" }],
    ]);
    assert.equal(distinct.length, 2);
  });

  it("office hash compare is hex-only and never stores plaintext", () => {
    const hex = sha256hexSync("alpha");
    assert.match(hex, /^[a-f0-9]{64}$/);
    assert.equal(checkOfficeHash(hex, hex), true);
    assert.equal(checkOfficeHash("not-a-hash", hex), false);
  });
});
