"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("path");
const { compose, tighten, KINDS } = require("../public/hr-memo-body");

const BRIEF = "Reporting time moves to 7:00 AM starting Monday because of the road closure.\nAnyone arriving after 7:15 is marked late.";

function memo(cat, extra) {
  return Object.assign(
    {
      cat: cat,
      subject: "Revised site reporting time",
      audience: "Department",
      audienceDetail: "Site",
      date: "2026-12-01",
      effectivity: "2026-12-08",
      brief: BRIEF,
      company: "CorConDev",
    },
    extra || {}
  );
}

describe("memo body template", () => {
  it("writes a deterministic body for every memo category from the fields HR entered", () => {
    const cats = Object.keys(KINDS);
    assert.deepEqual(cats, [
      "Policy",
      "Directive",
      "Announcement",
      "Reminder",
      "Safety",
      "Payroll",
      "Schedule",
      "Personnel Movement",
    ]);
    cats.forEach((cat) => {
      const first = compose(memo(cat));
      const second = compose(memo(cat));
      assert.equal(first.source, "template");
      assert.equal(first.category, cat);
      assert.equal(first.text, second.text);
      assert.match(first.text, /Revised site reporting time/);
      assert.match(first.text, /All Site Personnel/);
      assert.match(first.text, /8 December 2026/);
      assert.match(first.text, /Reporting time moves to 7:00 AM/);
      assert.match(first.text, /Anyone arriving after 7:15 is marked late/);
      assert.match(first.text, /CorConDev/);
      assert.doesNotMatch(first.text, /write the body|For strict compliance|₱|PHP \d/i);
      assert.doesNotMatch(first.text, /^MEMORANDUM/m);
    });
    const policy = compose(memo("Policy"));
    assert.match(policy.text, /company policy/);
    assert.match(policy.text, /1\. Reporting time moves to 7:00 AM/);
    assert.match(policy.text, /2\. Anyone arriving after 7:15 is marked late/);
    const announcement = compose(memo("Announcement"));
    assert.match(announcement.text, /announces the matter/);
    assert.doesNotMatch(announcement.text, /^1\. /m);
    const reminder = compose(memo("Reminder"));
    assert.match(reminder.text, /not a notice to explain/);
    const movement = compose(memo("Personnel Movement"));
    assert.match(movement.text, /personnel movement/);
  });

  it("still drafts when the brief is empty and does not invent a figure", () => {
    const out = compose(
      memo("Schedule", {
        brief: "",
        audience: "All",
        audienceDetail: "",
        effectivity: "",
        date: "2026-12-01",
      })
    );
    assert.match(out.text, /schedule/);
    assert.match(out.text, /All Employees/);
    assert.match(out.text, /1 December 2026/);
    assert.match(out.text, /The schedule is the subject stated above/);
    assert.doesNotMatch(out.text, /7:00|7:15|₱|PHP/);
  });

  it("uses the audience already resolved by the editor", () => {
    const out = compose(
      memo("Directive", {
        audience: "Individual",
        audienceDetail: "e1353",
        audienceText: "Ada Santos, Painter",
        brief: "Bring the gate key to the site office.",
      })
    );
    assert.match(out.text, /Ada Santos, Painter/);
    assert.doesNotMatch(out.text, /e1353/);
    assert.match(out.text, /Bring the gate key to the site office/);
    assert.doesNotMatch(out.text, /1\. /);
  });

  it("tightens spacing without changing the words", () => {
    const raw = "Line one.  \n\n\nLine two.";
    assert.equal(tighten(raw), "Line one.\n\nLine two.");
    assert.equal(tighten("  "), "");
  });
});

describe("memo editor wiring", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  const shim = fs.readFileSync(path.join(__dirname, "../public/claude-shim.js"), "utf8");

  it("is build 2026-12-02a and drafts a memo body without telling HR to write it", () => {
    assert.match(html, /const BUILD = "2026-12-11a"/);
    assert.match(html, /window\.hrMemoBody/);
    assert.match(html, /id="m-draft"/);
    assert.match(html, /Drafted from the /);
    assert.doesNotMatch(html, /write the body directly/i);
    assert.match(shim, /hr-memo-body\.js/);
    assert.match(html, /function memoPaper/);
    assert.match(html, /companySigForChain/);
  });
});
