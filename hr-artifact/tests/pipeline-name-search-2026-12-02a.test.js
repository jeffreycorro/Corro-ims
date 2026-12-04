"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");

function loadRecruit(windowLike) {
  vm.runInNewContext(fs.readFileSync(path.join(root, "public/hr-applicant-dedupe.js"), "utf8"), windowLike);
  vm.runInNewContext(fs.readFileSync(path.join(root, "public/hr-applicants-export.js"), "utf8"), windowLike);
  vm.runInNewContext(fs.readFileSync(path.join(root, "public/hr-recruit.js"), "utf8"), windowLike);
  return windowLike.hrRecruit;
}

function orderedParent() {
  const kids = [];
  const parent = {
    kids,
    insertBefore(el, ref) {
      const i = kids.indexOf(el);
      if (i >= 0) kids.splice(i, 1);
      const at = ref ? kids.indexOf(ref) : -1;
      kids.splice(at < 0 ? kids.length : at, 0, el);
      el.parentNode = parent;
      return el;
    },
    appendChild(el) {
      return parent.insertBefore(el, null);
    },
    removeChild(el) {
      const i = kids.indexOf(el);
      if (i >= 0) kids.splice(i, 1);
      el.parentNode = null;
      return el;
    },
  };
  return parent;
}

function pipelineWindow(applicants) {
  const byId = {};
  const listeners = [];
  const view = orderedParent();
  const sect = orderedParent();
  function make(id) {
    const el = {
      id: id || "",
      className: "",
      innerHTML: "",
      value: "",
      hidden: false,
      style: {},
      parentNode: null,
      nextElementSibling: null,
      attrs: {},
      getAttribute(name) {
        if (name === "id") return this.id;
        return this.attrs[name] == null ? null : this.attrs[name];
      },
      setAttribute(name, value) {
        this.attrs[name] = String(value);
        if (name === "id") {
          this.id = String(value);
          byId[this.id] = this;
        }
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
    };
    if (id) byId[id] = el;
    return el;
  }
  const counts = make("hr-stage-counts");
  const newApp = make("new-app");
  const header = make("stage-h");
  header.className = "sect-h";
  header.querySelector = function () {
    return { textContent: "" };
  };
  const card = make("stage-card");
  card.className = "card";
  const rows = {};
  function row(id) {
    const tr = { style: {}, querySelector: function () {
      return { getAttribute: function (name) { return name === "data-open-app" ? id : null; } };
    } };
    rows[id] = tr;
    return tr;
  }
  card.querySelectorAll = function (sel) {
    if (sel === "tbody tr") return [row("a_rosa"), row("a_jose"), row("a_ana")];
    return [];
  };
  view.insertBefore(counts, null);
  view.insertBefore(sect, null);
  sect.insertBefore(newApp, null);
  view.insertBefore(header, null);
  view.insertBefore(card, null);
  sect.nextElementSibling = header;
  header.nextElementSibling = card;
  newApp.parentNode = sect;
  const document = {
    getElementById(id) {
      return byId[id] || null;
    },
    createElement() {
      return make("");
    },
    addEventListener(type, fn) {
      listeners.push({ type, fn });
    },
    readyState: "complete",
    fire(type, event) {
      listeners.filter((l) => l.type === type).forEach((l) => l.fn(event));
    },
  };
  const windowLike = {
    document,
    listeners,
    view,
    rows,
    S: {
      applicants: applicants,
      roles: {
        ro06: { id: "ro06", title: "Procurement Officer", dept: "Procurement" },
        ro02: { id: "ro02", title: "Project Manager", dept: "Technical" },
      },
      employees: {},
      ui: {},
    },
    TODAY: "2026-12-02",
  };
  windowLike.window = windowLike;
  return windowLike;
}

const people = {
  a_rosa: {
    id: "a_rosa",
    name: "García, Rosa",
    stage: "Interview",
    roleId: "ro02",
    position: "Project Manager",
    initialInterview: { at: "2026-12-02T09:00", status: "Scheduled" },
  },
  a_jose: {
    id: "a_jose",
    name: "García, José",
    stage: "Hired",
    roleId: "ro06",
    position: "Procurement Officer",
    hiredOn: "2026-11-02",
    initialInterview: { at: "2026-10-01T09:00", status: "Done/Passed" },
  },
  a_ana: {
    id: "a_ana",
    name: "Cruz, Ana",
    stage: "Interview",
    roleId: "ro02",
    position: "Project Manager",
  },
  a_lila: {
    id: "a_lila",
    name: "Dela Cruz, Lila",
    stage: "Rejected",
    roleId: "ro02",
    rejectedOn: "2026-09-20",
    initialInterview: { at: "2026-09-15T14:00", status: "No-show" },
  },
  a_mara: {
    id: "a_mara",
    name: "Santos, Mara",
    stage: "Rejected",
    roleId: "ro06",
    rejectedOn: "2026-10-20",
  },
  a_nico: {
    id: "a_nico",
    name: "Reyes, Nico",
    stage: "Archived",
    roleId: "ro02",
    archivedOn: "2026-07-04",
  },
  a_pia: {
    id: "a_pia",
    name: "Bautista, Pia",
    stage: "Screening",
    roleId: "ro02",
    removed: true,
    removedOn: "2026-08-15",
  },
  a_inigo: {
    id: "a_inigo",
    name: "Nuñez, Iñigo",
    stage: "Archived",
    roleId: "ro06",
    archivedOn: "2026-06-01",
  },
};

describe("pipeline name search 2026-12-02a", () => {
  it("is build 2026-12-02a", () => {
    assert.match(html, /const BUILD = "2026-12-04a"/);
    assert.match(readme, /build 2026-12-02a/);
    assert.match(readme, /Search applicant name/);
    assert.match(readme, /Scheduled before/);
  });

  it("matches first, last, and full names without case or accents", () => {
    const w = pipelineWindow(people);
    const hr = loadRecruit(w);
    const jose = people.a_jose;
    const inigo = people.a_inigo;
    assert.equal(hr.applicantMatchesSearch(jose, "josé", w.S.roles), true);
    assert.equal(hr.applicantMatchesSearch(jose, "GARCIA", w.S.roles), true);
    assert.equal(hr.applicantMatchesSearch(jose, "José García", w.S.roles), true);
    assert.equal(hr.applicantMatchesSearch(jose, "garcia jose", w.S.roles), true);
    assert.equal(hr.applicantMatchesSearch(people.a_rosa, "rosa", w.S.roles), true);
    assert.equal(hr.applicantMatchesSearch(people.a_rosa, "García", w.S.roles), true);
    assert.equal(hr.applicantMatchesSearch(inigo, "iñigo", w.S.roles), true);
    assert.equal(hr.applicantMatchesSearch(inigo, "nunez", w.S.roles), true);
    assert.equal(hr.applicantMatchesSearch(inigo, "Iñigo Nuñez", w.S.roles), true);
    assert.equal(hr.applicantMatchesSearch(people.a_ana, "cruz", w.S.roles), true);
    assert.equal(hr.applicantMatchesSearch(people.a_ana, "ana cruz", w.S.roles), true);
    assert.equal(hr.applicantMatchesSearch(jose, "tristan", w.S.roles), false);
  });

  it("keeps active applicants on the pipeline and lists past ones underneath", () => {
    const w = pipelineWindow(people);
    const hr = loadRecruit(w);
    assert.equal(hr.isPastPipelineApplicant(people.a_rosa), false);
    assert.equal(hr.isPastPipelineApplicant(people.a_ana), false);
    assert.equal(hr.isPastPipelineApplicant(people.a_jose), true);
    assert.equal(hr.isPastPipelineApplicant(people.a_lila), true);
    assert.equal(hr.isPastPipelineApplicant(people.a_mara), true);
    assert.equal(hr.isPastPipelineApplicant(people.a_nico), true);
    assert.equal(hr.isPastPipelineApplicant(people.a_pia), true);
    assert.equal(hr.wasScheduledBefore(people.a_jose), true);
    assert.equal(hr.wasScheduledBefore(people.a_mara), false);
    assert.equal(hr.pastApplicantTag(people.a_jose), "Scheduled before");
    assert.equal(hr.pastApplicantStageLabel(people.a_jose), "Hired");
    assert.equal(hr.pastApplicantDateLabel(people.a_jose), "2 Nov 2026");
    assert.equal(hr.pastApplicantTag(people.a_lila), "Scheduled before");
    assert.equal(hr.pastApplicantStageLabel(people.a_lila), "Rejected");
    assert.equal(hr.pastApplicantDateLabel(people.a_lila), "20 Sep 2026");
    assert.equal(hr.pastApplicantTag(people.a_mara), "Rejected");
    assert.equal(hr.pastApplicantDateLabel(people.a_mara), "20 Oct 2026");
    assert.equal(hr.pastApplicantTag(people.a_nico), "Archived");
    assert.equal(hr.pastApplicantDateLabel(people.a_nico), "4 Jul 2026");
    assert.equal(hr.pastApplicantTag(people.a_pia), "Removed");
    assert.equal(hr.pastApplicantStageLabel(people.a_pia), "Screening");
    assert.equal(hr.pastApplicantDateLabel(people.a_pia), "15 Aug 2026");

    const ids = (list) => Array.from(list, (a) => a.id);
    assert.deepEqual(ids(hr.pastApplicantMatches("josé")), ["a_jose"]);
    assert.deepEqual(ids(hr.pastApplicantMatches("")), []);
    assert.deepEqual(ids(hr.pastApplicantMatches("nunez", "ro02")), []);
    assert.deepEqual(ids(hr.pastApplicantMatches("nunez", "ro06")), ["a_inigo"]);
    assert.equal(hr.pastApplicantMatches("rosa").length, 0);
  });

  it("puts the search at the top and opens a past record from the list below active matches", () => {
    const w = pipelineWindow(people);
    const hr = loadRecruit(w);
    const wrap = hr.injectSearch();
    assert.equal(wrap.className, "card");
    assert.equal(wrap.style.width, "100%");
    assert.match(wrap.innerHTML, /placeholder="Search applicant name"/);
    assert.equal(w.view.kids[0], wrap);
    assert.equal(w.view.kids[1].id, "hr-stage-counts");

    w.document.fire("input", { target: { id: "hr-recruit-search", value: "García" } });
    assert.equal(hr.currentSearch(), "García");
    assert.equal(w.rows.a_rosa.style.display, "");
    assert.equal(w.rows.a_ana.style.display, "none");
    assert.equal(w.rows.a_jose.style.display, "none");
    const past = w.document.getElementById("hr-pipeline-past");
    assert.ok(past);
    assert.ok(w.view.kids.indexOf(past) > w.view.kids.indexOf(w.document.getElementById("stage-card")));
    assert.match(past.innerHTML, /Earlier applicants/);
    assert.match(past.innerHTML, /García, José/);
    assert.match(past.innerHTML, /Scheduled before/);
    assert.match(past.innerHTML, /Hired/);
    assert.match(past.innerHTML, /2 Nov 2026/);
    assert.match(past.innerHTML, /data-open-app="a_jose"/);
    assert.match(past.innerHTML, />Open</);
    assert.doesNotMatch(past.innerHTML, /Rosa/);
    assert.doesNotMatch(past.innerHTML, /Cruz, Ana/);

    w.document.fire("input", { target: { id: "hr-recruit-search", value: "" } });
    assert.equal(w.rows.a_rosa.style.display, "");
    assert.equal(w.rows.a_ana.style.display, "");
    assert.equal(w.rows.a_jose.style.display, "");
    assert.equal(past.innerHTML, "");
  });
});
