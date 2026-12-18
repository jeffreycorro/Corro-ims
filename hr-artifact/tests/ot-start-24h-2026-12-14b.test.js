"use strict";

/* 2026-12-14b. HR: overtime on the daily report can start at any time of
   day, not only 3:00 PM to 8:00 PM. The usual start stays 6:00 PM when
   nothing has been chosen. A span that crosses midnight still counts, and
   the 12 h / 14 h caps stay. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const clock = require("../netlify/lib/time-clock");
const lib = require("../netlify/lib/site-report");
const sr = require("../public/hr-sitereport");
const otSync = require("../public/hr-ot-sync");

const page = fs.readFileSync(path.join(ROOT, "public/report.html"), "utf8");
const src = page.split("<script>")[1].split("</script>")[0];
const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
const SECRET = "test-secret";
const pid = (id) => clock.publicId(SECRET, id);

function phoneTimes() {
  const start = src.indexOf("function hm(t)");
  const end = src.indexOf("function dayLabel");
  assert.ok(start > 0 && end > start, "hm/startOptions are in the report page");
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(
    src.slice(start, end) + "\nmodule.exports = { hm: hm, tval: tval, tlabel: tlabel, untilOptions: untilOptions, startOptions: startOptions };",
    sandbox
  );
  return sandbox.module.exports;
}

function options(htmlOptions) {
  return [...htmlOptions.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)<\/option>/g)].map((m) => ({
    value: m[1],
    selected: !!m[2],
    label: m[3],
  }));
}

const phone = phoneTimes();
const byPid = { [pid("e1253")]: { empId: "e1253", name: "Dela Cruz, Juan" } };
const here = [{ empId: "e1253", present: true }];

describe("2026-12-14b OT start is any half hour", () => {
  it("is build 2026-12-14b", () => {
    assert.match(html, /const BUILD = "2026-12-18c"/);
  });

  it("the Starts list is 12:00 AM through 11:30 PM, and 6:00 PM is selected when nothing is chosen", () => {
    const list = options(phone.startOptions("18:00"));
    assert.equal(list.length, 48, "every 30 minutes for 24 hours");
    assert.deepEqual(list.map((o) => o.value).filter((v, i, all) => all.indexOf(v) !== i), [], "no duplicate times");
    assert.equal(list[0].value, "00:00");
    assert.equal(list[0].label, "12:00 AM");
    assert.equal(list[list.length - 1].value, "23:30");
    assert.equal(list[list.length - 1].label, "11:30 PM");
    assert.deepEqual(list.filter((o) => o.selected).map((o) => o.value), ["18:00"]);
    assert.equal(list.find((o) => o.value === "18:00").label, "6:00 PM");
    assert.equal(list.find((o) => o.value === "06:00").label, "6:00 AM");
    assert.equal(list.find((o) => o.value === "12:00").label, "12:00 PM");
    assert.ok(list.some((o) => o.value === "00:30" && o.label === "12:30 AM"));
    assert.ok(list.some((o) => o.value === "14:30" && o.label === "2:30 PM"), "before 3:00 PM is on the list");
    assert.ok(list.some((o) => o.value === "20:30"), "after 8:00 PM is on the list");

    assert.deepEqual(options(phone.startOptions("")).filter((o) => o.selected).map((o) => o.value), ["18:00"]);
    assert.deepEqual(options(phone.startOptions()).filter((o) => o.selected).map((o) => o.value), ["18:00"]);
    const morning = options(phone.startOptions("06:00"));
    assert.deepEqual(morning.filter((o) => o.selected).map((o) => o.value), ["06:00"]);
    assert.equal(morning.find((o) => o.value === "00:00").selected, false);

    assert.match(src, /var otPm = \{ on: false, start: "18:00",/);
    assert.match(src, /select data-ot-start>' \+ startOptions\(otPm\.start\)/);
    assert.match(src, /select data-ot-xstart="' \+ i \+ '">' \+ startOptions\(from\)/);
    assert.doesNotMatch(src, /m = 15 \* 60/);
  });

  it("until times from a morning start, and a span that crosses midnight, stay inside the hour cap", () => {
    const morning = options(phone.untilOptions("06:00", 12, "09:30"));
    assert.equal(morning[0].value, "");
    assert.equal(morning[1].value, "06:30");
    assert.equal(morning[1].label, "6:30 AM (0.5 h)");
    const picked = morning.find((o) => o.selected);
    assert.equal(picked.value, "09:30");
    assert.equal(picked.label, "9:30 AM (3.5 h)");
    assert.equal(morning[morning.length - 1].value, "18:00");
    assert.equal(morning[morning.length - 1].label, "6:00 PM (12 h)");
    assert.equal(morning.some((o) => o.value === "18:30"), false, "12 h cap: 6:30 PM is not offered");

    const midnightStart = options(phone.untilOptions("00:00", 12, "02:00"));
    assert.equal(midnightStart[1].value, "00:30", "midnight is a real start, not the 6 PM fallback");
    assert.equal(midnightStart[1].label, "12:30 AM (0.5 h)");
    assert.equal(midnightStart.find((o) => o.selected).label, "2:00 AM (2 h)");
    assert.equal(midnightStart[midnightStart.length - 1].value, "12:00");

    const overnight = options(phone.untilOptions("22:00", 12, "02:00"));
    assert.equal(overnight.find((o) => o.value === "00:00").label, "12:00 AM (2 h)");
    assert.equal(overnight.find((o) => o.selected).label, "2:00 AM (4 h)");
    assert.equal(overnight[overnight.length - 1].value, "10:00");
    assert.equal(overnight[overnight.length - 1].label, "10:00 AM (12 h)");
    assert.equal(overnight.some((o) => o.value === "10:30"), false);

    const done = options(phone.untilOptions("11:00", 14, "01:00"));
    assert.equal(done.find((o) => o.selected).label, "1:00 AM (14 h)");
    assert.equal(done.some((o) => o.value === "01:30"), false, "14 h cap on a morning confirm");

    assert.equal(phone.hm("06:00"), 360);
    assert.equal(phone.tval(22 * 60 + 4 * 60), "02:00");
    assert.match(src, /if \(ds < 30 \|\| ds > 12 \* 60\) otPm\.pick\[id\] = ""/);
    assert.match(src, /if \(d0 < 30 \|\| d0 > 14 \* 60\) xs\.until = ""/);
  });
});

describe("2026-12-14b the server accepts a start before 3 PM and a span past midnight", () => {
  it("hours wrap at midnight and do not treat a morning start as invalid", () => {
    assert.equal(lib.OT_START, "18:00");
    assert.equal(lib.otHours("06:00", "10:30"), 4.5);
    assert.equal(lib.otHours("14:30", "17:00"), 2.5);
    assert.equal(lib.otHours("22:00", "02:00"), 4);
    assert.equal(lib.otHours("23:30", "00:00"), 0.5);
    assert.equal(lib.otHours("00:00", "00:30"), 0.5);
    assert.equal(lib.otHours("06:00", "06:00"), 0);
    const lsrc = fs.readFileSync(path.join(ROOT, "netlify/lib/site-report.js"), "utf8");
    assert.equal((lsrc.match(/"18:00"/g) || []).length, 1, "one OT_START constant");
    assert.doesNotMatch(lsrc, /3-8 PM|15 \* 60|m <= 20 \* 60/);
    assert.match(lsrc, /const OT_PLAN_MAX_HOURS = 12;/);
    assert.match(lsrc, /const OT_DONE_MAX_HOURS = 14;/);
    assert.equal(lib.LATE_OT_FILING_DAYS, 2);
  });

  it("an afternoon plan can start in the morning or run past midnight, and still stops at 12 hours", () => {
    const morning = lib.otPlanOf(
      { start: "06:00", task: "layout", reason: "inspection at dawn", people: [{ id: pid("e1253"), until: "10:30" }] },
      { byPid: byPid }, here
    );
    assert.equal(morning.status, undefined, JSON.stringify(morning));
    assert.equal(morning.ot.start, "06:00");
    assert.equal(morning.ot.rows[0].hours, 4.5);

    const beforeThree = lib.otPlanOf(
      { start: "14:30", task: "haul", reason: "truck early", people: [{ id: pid("e1253"), until: "17:00" }] },
      { byPid: byPid }, here
    );
    assert.equal(beforeThree.status, undefined, JSON.stringify(beforeThree));
    assert.equal(beforeThree.ot.start, "14:30");
    assert.equal(beforeThree.ot.rows[0].hours, 2.5);

    const overnight = lib.otPlanOf(
      { start: "22:00", task: "cure", reason: "slab", people: [{ id: pid("e1253"), until: "02:00" }] },
      { byPid: byPid }, here
    );
    assert.equal(overnight.ot.rows[0].until, "02:00");
    assert.equal(overnight.ot.rows[0].hours, 4);

    const twelve = lib.otPlanOf(
      { start: "06:00", task: "layout", reason: "inspection", people: [{ id: pid("e1253"), until: "18:00" }] },
      { byPid: byPid }, here
    );
    assert.equal(twelve.ot.rows[0].hours, 12);

    const over = lib.otPlanOf(
      { start: "06:00", task: "layout", reason: "inspection", people: [{ id: pid("e1253"), until: "18:30" }] },
      { byPid: byPid }, here
    );
    assert.equal(over.status, 400);
    assert.match(over.error.error, /more than 12 hours/);

    const usual = lib.otPlanOf(
      { task: "layout", reason: "inspection", people: [{ id: pid("e1253"), until: "21:00" }] },
      { byPid: byPid }, here
    );
    assert.equal(usual.ot.start, "18:00", "no start sent: still 6 PM");
    assert.equal(usual.ot.rows[0].hours, 3);

    const doc = sr.planDoc(
      { employees: { e1253: { empNo: "1253" } } },
      { site: "Tawason Yard 2" },
      { id: "sr_dawn", part: "pm", work_date: "2026-12-14", filer_name: "Dela Cruz, Juan", counted_at: "2026-12-14T00:00:00Z", ot: morning.ot },
      "HR",
      "2026-12-14T01:00:00Z"
    );
    assert.equal(doc.rows[0].timeFrom, "06:00");
    assert.equal(doc.rows[0].timeTo, "10:30");
    assert.equal(doc.rows[0].expectedHours, 4.5);
  });

  it("the morning confirm keeps a planned overnight span and an extra person's own morning start", () => {
    const night = {
      otDate: "2026-12-13",
      start: "22:00",
      planIds: ["otp_n"],
      rows: [{ empId: "e1253", name: "Dela Cruz, Juan", until: "02:00", hours: 4, start: "22:00" }],
    };
    const did = lib.otConfirmOf(
      { description: "Poured the slab", people: [{ id: pid("e1253"), did: true, until: "03:30" }] },
      { byPid: byPid },
      "2026-12-14",
      night
    );
    assert.equal(did.status, undefined, JSON.stringify(did));
    assert.equal(did.ot.rows[0].start, "22:00");
    assert.equal(did.ot.rows[0].hours, 5.5, "10:00 PM to 3:30 AM");

    const extra = lib.otConfirmOf(
      { description: "Early layout", people: [{ id: pid("e1253"), did: true, start: "05:30", until: "09:00", notInPlanReason: "Inspection at dawn" }] },
      { byPid: byPid },
      "2026-12-14",
      null
    );
    assert.equal(extra.status, undefined, JSON.stringify(extra));
    assert.equal(extra.ot.rows[0].start, "05:30");
    assert.equal(extra.ot.rows[0].hours, 3.5);

    const tooLong = lib.otConfirmOf(
      { description: "All day", people: [{ id: pid("e1253"), did: true, until: "01:00" }] },
      { byPid: byPid },
      "2026-12-14",
      { otDate: "2026-12-13", start: "06:00", planIds: ["otp_m"], rows: [{ empId: "e1253", name: "Dela Cruz, Juan", until: "10:00", hours: 4, start: "06:00" }] }
    );
    assert.equal(tooLong.status, 400);
    assert.match(tooLong.error.error, /more than 14 hours/);

    const am = {
      id: "sr_amnight",
      part: "am",
      work_date: "2026-12-14",
      filer_name: "Dela Cruz, Juan",
      counted_at: "2026-12-14T00:30:00Z",
      ot: did.ot,
    };
    const rep = sr.reportDoc({ employees: { e1253: { empNo: "1253" } } }, { site: "Tawason Yard 2" }, am, { id: "otp_n", rows: night.rows }, "HR", "2026-12-14T01:00:00Z");
    assert.equal(rep.rows[0].timeFrom, "22:00");
    assert.equal(rep.rows[0].timeTo, "03:30");
    assert.equal(rep.rows[0].hours, 5.5);
    const rowsOnDay = { e1253: { site: "Tawason Yard 2", empNo: "1253" } };
    const paid = otSync.syncedHoursFor([rep], "2026-12-13", "e1253", rowsOnDay.e1253, rowsOnDay, {});
    assert.equal(typeof paid === "object" ? paid.hours : paid, 5.5);
  });
});
