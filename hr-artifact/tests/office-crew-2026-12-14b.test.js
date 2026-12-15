"use strict";

/* 2026-12-14b. Jeffrey, 14 Dec 2026: the CORCONDEV Office site reports listed
   about 112 people, most unticked ("Yes, fix it"), and "take out separated
   people from time clock". 61 201 records had a name and nothing else (no
   status, employee number, hire date or project): the roster counted a blank
   status as active and the crew list put anyone with no project at the
   office. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const clock = require(path.join(ROOT, "netlify", "lib", "time-clock.js"));
const sr = require(path.join(ROOT, "netlify", "lib", "site-report.js"));
const TODAY = "2026-12-14";

describe("2026-12-14b empty 201 records and the office list", () => {
  it("is build 2026-12-14c", () => {
    const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
    assert.match(html, /const BUILD = "2026-12-15f"/);
  });

  it("a record with only a name is not on the time clock or the report name list", () => {
    const shell = { id: "cfCCD2021029-x", name: "Old, Folder", status: "", empNo: "", dateHired: "", project: "", docs: { coe: {} } };
    assert.equal(clock.emptyRecord(shell), true);
    assert.equal(clock.activeOn(shell, null, TODAY), false);
    const list = clock.rosterOf([shell, { id: "e1253", name: "Dela Cruz, Juan", status: "Project-based", empNo: "1253", project: "UP She Shelter" }], { today: TODAY });
    assert.deepEqual(list.map((p) => p.empId), ["e1253"]);
  });

  it("any one of status, employee number, hire date, project or rehire date keeps a person on", () => {
    const base = { name: "New, Hire", status: "", empNo: "", dateHired: "", project: "" };
    assert.equal(clock.activeOn(Object.assign({}, base, { status: "Probationary" }), null, TODAY), true);
    assert.equal(clock.activeOn(Object.assign({}, base, { empNo: "1401" }), null, TODAY), true);
    assert.equal(clock.activeOn(Object.assign({}, base, { dateHired: "2026-12-10" }), null, TODAY), true);
    assert.equal(clock.activeOn(Object.assign({}, base, { project: "Tawason Yard 2" }), null, TODAY), true);
    assert.equal(clock.activeOn(Object.assign({}, base, { rehireDate: "2026-12-01" }), null, TODAY), true);
  });

  it("separated people stay off as before; their last day still counts", () => {
    assert.equal(clock.activeOn({ name: "A", status: "Separated", empNo: "9", separatedOn: "2026-11-30" }, null, TODAY), false);
    assert.equal(clock.activeOn({ name: "A", status: "Resigned", empNo: "9", separatedOn: TODAY }, null, TODAY), true);
  });

  it("nobody is put on the office list just for having no site and no project", () => {
    const list = [{ id: "p1", empId: "e1", name: "Admin, Staff" }, { id: "p2", empId: "e2", name: "No, Site" }, { id: "p3", empId: "e3", name: "Office, By201" }, { id: "p4", empId: "e4", name: "Clocked, Here" }];
    const employees = [{ id: "e1", project: "" }, { id: "e2", project: "" }, { id: "e3", project: "CORCONDEV Office" }, { id: "e4", project: "" }];
    const day = { rows: { e1: { site: "ADMINS" } } };
    const punches = [{ emp_id: "e4", kind: "in", near_site: "CORCONDEV Office" }];
    const office = sr.crewOf({ site: "CORCONDEV Office", list: list, employees: employees, day: day, punches: punches });
    assert.deepEqual(office.map((p) => [p.name, p.fromElsewhere]), [["Admin, Staff", false], ["Clocked, Here", true], ["Office, By201", false]],
      "Daily Manpower ADMINS, the 201 project, and a phone time-in at the office; not the person with no site");
    for (const s of ["UP She Shelter", "Tawason Yard 2"]) {
      assert.equal(sr.crewOf({ site: s, list: list, employees: employees, day: day, punches: [] }).some((p) => p.name === "No, Site"), false);
    }
  });
});
