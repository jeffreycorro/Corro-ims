/* 2026-12-09a/09b — Phone Time Clock: HR's own times at Accept, GPS error, readable Daily Manpower.
 * 09b (Jeffrey, 9 Dec 2026): "if its below 8:15 rule we accept so that we will
 * have the exact time rather than editing it to 8am ... then we just compute in
 * the payroll" — 09a's 8:00 rounding and the early-OT exception are gone; the
 * exact phone time goes in, and payroll's own 8:15 grace decides late.
 *
 * Jeffrey, 9 Dec 2026: "after time in, usually its 8:00AM if its before 8:15
 * not unless there a early time in approved. let HR edit the time" — "in the
 * approve or reject stage". And: "yesterday we started the linking but we
 * timed in late only after the build of the time in time out and some only
 * time out, if i accept maybe they will be considered absent".
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const tc = require("../public/hr-timeclock");
const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
require("../public/hr-payroll-sheet");
const pay = globalThis.hrPaySheet; /* the sheet sets its global, no module.exports */

/* Manila clock on 8 Dec 2026 → ISO */
function at(hm, date) {
  const [h, m] = hm.split(":").map(Number);
  const d = date || "2026-12-08";
  return new Date(Date.parse(d + "T00:00:00Z") + ((h - 8) * 60 + m) * 60000).toISOString();
}
function punch(id, kind, hm, extra) {
  return Object.assign({
    id: id, emp_id: "e1277", emp_name: "Jaranilla, Rosalie R.", emp_no: "1277", emp_project: "ADMINS",
    kind: kind, work_date: "2026-12-08", punched_at: at(hm), taken_at: at(hm), counted_at: at(hm), offline: false,
    status: "New", lat: 10.33, lng: 123.9, accuracy_m: 7,
  }, extra || {});
}
function group(list) { return tc.groupPunches(list)[0]; }
const DM_EMPTY = { in: "", out: "" };
describe("2026-12-09b time in: the exact phone time", () => {
  it("Accept proposes the phone's own time, early or within the grace", () => {
    const g = group([punch("p1", "in", "7:10"), punch("p2", "out", "17:02")]);
    const plan = tc.planAccept(g, DM_EMPTY);
    assert.deepEqual(plan.set, { in: "7:10 AM", out: "5:02 PM" });
    assert.deepEqual(plan.proposed, plan.punched);
    assert.equal(plan.lateMin, 0);
    assert.deepEqual(tc.planAccept(group([punch("p1", "in", "8:15")]), DM_EMPTY).set, { in: "8:15 AM" });
    assert.equal(tc.planAccept(group([punch("p1", "in", "8:15")]), DM_EMPTY).lateMin, 0, "8:15 is on time on payroll");
    assert.equal(tc.planAccept(group([punch("p1", "in", "8:16")]), DM_EMPTY).lateMin, 16);
  });

  it("payroll charges nothing for an exact time up to 8:15, so no rounding is needed", () => {
    ["5:40 AM", "7:10 AM", "7:52 AM", "8:08 AM", "8:15 AM"].forEach((t) => {
      assert.equal(pay.lateForRow({ in: t, s: "Present", day: 1 }, 600).amount, 0, t);
    });
    assert.equal(pay.lateForRow({ in: "8:16 AM", s: "Present", day: 1 }, 600).minutes, 16);
  });

  it("the 8:00 rule and the early-OT lookup are gone", () => {
    assert.equal(tc.ruleIn, undefined);
    assert.equal(tc.earlyOtFor, undefined);
  });
});

describe("2026-12-09a HR edits the times before Accept", () => {
  it("yesterday's late start: 11:48 AM would cost 228 minutes; HR types 8:00", () => {
    const g = group([punch("p1", "in", "11:48")]);
    const as = tc.planAccept(g, DM_EMPTY);
    assert.deepEqual(as.set, { in: "11:48 AM" });
    assert.equal(as.lateMin, 228, "what payroll would deduct");
    const paid = pay.lateForRow({ in: "11:48 AM", day: 1 }, 600);
    assert.equal(paid.minutes, 228, "same count as the payroll sheet");
    const fixed = tc.planAccept(g, DM_EMPTY, null, { edit: { in: "8:00" } });
    assert.deepEqual(fixed.set, { in: "8:00 AM" });
    assert.equal(fixed.edited.in, true);
    assert.equal(fixed.lateMin, 0);
    assert.equal(fixed.punched.in, "11:48 AM", "the phone's time is kept for the record");
  });

  it("a time out with no time in: HR may type the time in", () => {
    const g = group([punch("p2", "out", "17:05")]);
    assert.deepEqual(tc.planAccept(g, DM_EMPTY).set, { out: "5:05 PM" }, "nothing is written for the time in");
    assert.deepEqual(tc.planAccept(g, DM_EMPTY, null, { edit: { in: "8:00 am" } }).set, { in: "8:00 AM", out: "5:05 PM" });
  });

  it("a cleared box leaves that Daily Manpower cell alone; a bad time blocks Accept", () => {
    const g = group([punch("p1", "in", "11:48"), punch("p2", "out", "17:05")]);
    assert.deepEqual(tc.planAccept(g, DM_EMPTY, null, { edit: { in: "" } }).set, { out: "5:05 PM" });
    const bad = tc.planAccept(g, DM_EMPTY, null, { edit: { out: "five" } });
    assert.equal(bad.errors.length, 1);
    assert.match(bad.errors[0], /Time out: type a time like 8:00 AM/);
  });

  it("an HR time still respects a time Daily Manpower already has unless HR picks it", () => {
    const g = group([punch("p1", "in", "11:48")]);
    const kept = tc.planAccept(g, { in: "8:05 AM", out: "" }, null, { edit: { in: "8:00 AM" } });
    assert.deepEqual(kept.set, {});
    assert.deepEqual(kept.kept, { in: "8:05 AM" });
    assert.equal(kept.conflicts[0].phone, "8:00 AM");
    const used = tc.planAccept(g, { in: "8:05 AM", out: "" }, { in: "phone" }, { edit: { in: "8:00 AM" } });
    assert.deepEqual(used.set, { in: "8:00 AM" });
  });

  it("late minutes match the payroll sheet", () => {
    [["8:15 AM", 0], ["8:16 AM", 16], ["11:48 AM", 228], ["12:50 PM", 0], ["1:15 PM", 0], ["1:20 PM", 20], ["", 0]].forEach(([t, m]) => {
      assert.equal(tc.lateMinutes(t), m, t);
      if (t) assert.equal(pay.lateForRow({ in: t }, 600).minutes, m, "payroll " + t);
    });
  });
});

describe("2026-12-09a the screen", () => {
  function setup(list, extraS) { /* extraS: more portal state */
    const saved = [];
    const calls = [];
    const toasts = [];
    const day = { id: "d20261208", date: "2026-12-08", rows: { e1277: { s: "Special Holiday", in: "", out: "", site: "ADMINS" } } };
    const S = Object.assign({
      ui: { view: "timeclock", tc: { date: "2026-12-08", loadedFor: "2026-12-08", rows: list, photos: {}, choice: {}, show: "waiting", site: "" } },
      employees: { e1277: { id: "e1277", name: "Jaranilla, Rosalie R.", empNo: "1277", project: "ADMINS" } },
      projects: {},
      daily: { d20261208: day },
    }, extraS || {});
    const listeners = {};
    const host = {
      __hrS: S,
      document: { getElementById: () => null, addEventListener: (t, f) => { listeners[t] = f; } },
      dailyGet: (d) => S.daily["d" + d.replace(/-/g, "")] || null,
      dailyBlank: (d) => ({ id: "d" + d.replace(/-/g, ""), date: d, rows: {} }),
      dailySiteOf: (rec, e) => (rec.rows[e.id] && rec.rows[e.id].site) || e.project,
      clone: (x) => JSON.parse(JSON.stringify(x)),
      persistRosterOnDay: () => {},
      dailySave: async (rec, why) => { saved.push({ rec, why }); S.daily[rec.id] = rec; return rec; },
      toast: (m, k) => toasts.push({ m, k }),
      render() {},
      renderNav() {},
    };
    global.fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      return { ok: true, json: async () => ({ ok: true, rows: body.ids.map((id) => ({ id, status: body.status, applied: body.applied })) }) };
    };
    tc.attach(host);
    const key = "2026-12-08|e1277";
    return {
      S, host, saved, calls, toasts, key,
      type(field, value) {
        const el = { value, hasAttribute: (a) => a === "data-tc-time" || a === "data-tc-field", getAttribute: (a) => (a === "data-tc-time" ? key : field) };
        listeners.change({ target: el });
      },
      async accept() {
        const btn = { disabled: false, hasAttribute: (a) => a === "data-tc-accept", getAttribute: () => key };
        listeners.click({ target: { closest: () => btn } });
        await new Promise((r) => setTimeout(r, 20));
      },
    };
  }

  it("shows the boxes, the 8:00 note and the late warning on a waiting row", () => {
    const t = setup([punch("p1", "in", "11:48")]);
    let out = tc.viewHtml(t.host, t.S);
    assert.match(out, /data-tc-time="2026-12-08\|e1277" data-tc-field="in" value="11:48 AM"/);
    assert.match(out, /data-tc-time="2026-12-08\|e1277" data-tc-field="out" value=""/);
    /* 15h: no peso figure; since 15d payroll prices late at the hourly rate */
    assert.match(out, /Late 228 min on payroll<\/span>/);
    t.type("in", "8:00 AM");
    out = tc.viewHtml(t.host, t.S);
    assert.match(out, /value="8:00 AM"/);
    assert.match(out, /Edited by HR: <b>8:00 AM<\/b> · phone 11:48 AM/);
    assert.doesNotMatch(out, /Late 228 min/);

    const early = setup([punch("p1", "in", "7:40")]);
    const html40 = tc.viewHtml(early.host, early.S);
    assert.match(html40, /data-tc-field="in" value="7:40 AM"/, "the exact time (2026-12-09b)");
    assert.doesNotMatch(html40, /counts as 8:00 AM|Late \d+ min/);
  });

  it("Accept writes HR's time and keeps the phone's time on the punch", async () => {
    const t = setup([punch("p1", "in", "11:48")]);
    t.type("in", "8:00");
    await t.accept();
    assert.equal(t.saved.length, 1);
    assert.equal(t.saved[0].rec.rows.e1277.in, "8:00 AM");
    assert.equal(t.saved[0].rec.rows.e1277.s, "Special Holiday", "Accept never changes the status");
    const applied = t.calls[0].applied;
    assert.deepEqual(applied.set, { in: "8:00 AM" });
    assert.deepEqual(applied.punched, { in: "11:48 AM", out: "" });
    assert.equal(applied.edited.in, true);
    assert.equal(applied.lateMin, 0);
    assert.equal(t.S.ui.tc.edit[t.key], undefined, "the typed time is cleared after Accept");
    const after = tc.viewHtml(t.host, Object.assign(t.S, { ui: Object.assign(t.S.ui, { tc: Object.assign(t.S.ui.tc, { show: "all" }) }) }));
    assert.match(after, /Daily Manpower got <b>8:00 AM<\/b> \(HR edited\)/);
    assert.doesNotMatch(after, /data-tc-choice=/, "no keep/use choice on an accepted day");
  });

  it("a bad time blocks Accept and writes nothing", async () => {
    const t = setup([punch("p1", "in", "11:48")]);
    t.type("in", "eight");
    await t.accept();
    assert.equal(t.saved.length, 0);
    assert.equal(t.calls.length, 0);
    assert.match(t.toasts.pop().m, /Time in: type a time like 8:00 AM/);
  });

  it("the build is 2026-12-09a", () => {
    assert.match(html, /const BUILD = "2026-12-18c";/);
  });
});

describe("2026-12-09a distance: the phone's GPS error counts in their favour", () => {
  /* Jeffrey, 9 Dec 2026: "also noticed that there distance is wrong even if
     they are in the office". The office pin is right (26 good readings centre
     about 13 m from it); Moran read 56 m at ±16 m, Jaranilla 57 m at ±160 m. */
  const OFFICE = { lat: 10.329943, lng: 123.902873, radius: 50 };
  const north = (m) => 10.329943 + m / 111195;
  function flags(m, acc) {
    const g = group([punch("p1", "in", "8:00", { lat: north(m), lng: 123.902873, accuracy_m: acc })]);
    return tc.flagsFor(g, { pin: OFFICE, site: "ADMINS", dm: { exists: true, onDay: true } }).map((f) => f.k);
  }

  it("56 m at ±16 m and 57 m at ±160 m are not outside", () => {
    assert.ok(!flags(56, 16).includes("outside"));
    const weak = flags(57, 160);
    assert.ok(!weak.includes("outside"));
    assert.ok(weak.includes("weak_gps"), "the weak GPS still shows");
  });

  it("991 m at ±7 m (Rose at home) is still outside; a weak reading gets at most 100 m", () => {
    assert.ok(flags(991, 7).includes("outside"));
    assert.ok(flags(160, 2000).includes("outside"), "160 m − 100 m > 50 m");
    assert.ok(!flags(140, 2000).includes("outside"));
    assert.ok(flags(70, 10).includes("outside"), "70 m − 10 m > 50 m");
    assert.equal(tc.gpsSlack(16), 16);
    assert.equal(tc.gpsSlack(500), 100);
    assert.equal(tc.gpsSlack(null), 0);
  });

  it("the phone page uses the same 100 m allowance", () => {
    const page = fs.readFileSync(path.join(ROOT, "public/clock.html"), "utf8");
    assert.match(page, /if \(m - Math\.min\(acc, 100\) <= own\.radius\) return \{ level: "ok"/);
  });
});

describe("2026-12-09a Daily Manpower: status, in and out stay readable", () => {
  /* Jeffrey, 9 Dec 2026: "time in and out and present status is not clear here" —
     at 1440 px the status was 40 px ("P"), in 14 px and out 20 px (the grey
     "5:00 PM" hint showed as "5"). */
  it("gives the status, in and out boxes a floor and an empty-looking hint", () => {
    assert.match(html, /<select data-dms="'\+esc\(e\.id\)\+'" style="'\+sty\+';min-width:136px/);
    /* 2026-12-09f: the in/out boxes are drawn by dailyClockCell (a phone-clock time shows locked).
       2026-12-11d: the cell can also say "edited after print". The floor widths stay. */
    assert.match(html, /dailyClockCell\(e\.id, r, "in", sty\)/);
    assert.match(html, /dailyClockCell\(e\.id, r, "out", sty\)/);
    const cell = html.slice(html.indexOf("function dailyClockCell("), html.indexOf("async function dailyClockEdit("));
    assert.match(cell, /placeholder="—" title="'/);
    assert.match(cell, /"Time in, like 8:00 AM\. Required for Present\/Late":"Time out, like 5:00 PM\. Required for Undertime"/);
    assert.match(cell, /style="'\+sty\+';min-width:82px'/);
  });
});

describe("2026-12-09c a time typed without AM/PM", () => {
  /* Live 8 Dec, Adiong: phone out 5:04 PM, HR typed the out box and it was
     saved as 5:00 AM. */
  it("a time out of 5:00 is 5:00 PM", () => {
    const g = group([punch("p1", "in", "11:48"), punch("p2", "out", "17:04")]);
    const plan = tc.planAccept(g, DM_EMPTY, null, { edit: { in: "8:00", out: "5:00" } });
    assert.deepEqual(plan.set, { in: "8:00 AM", out: "5:00 PM" });
    assert.equal(tc.planAccept(g, DM_EMPTY, null, { edit: { out: "5" } }).set.out, "5:00 PM");
    const same = tc.planAccept(g, DM_EMPTY, null, { edit: { out: "5:04" } });
    assert.equal(same.edited.out, undefined, "5:04 is the phone's own 5:04 PM, not an edit");
    assert.equal(same.set.out, "5:04 PM");
  });

  it("reads the hours the way a work day runs", () => {
    const hm = (m) => (m == null ? null : Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0"));
    [["5:00", "out", "17:00"], ["7:30", "out", "19:30"], ["12:00", "out", "12:00"], ["17:00", "out", "17:00"],
     ["5:00 am", "out", "5:00"], ["5 p.m.", "out", "17:00"], ["8", "in", "8:00"], ["7:45", "in", "7:45"],
     ["1:00", "in", "13:00"], ["12:30", "in", "12:30"], ["eight", "in", null]].forEach(([v, f, want]) => {
      assert.equal(hm(tc.typedMinutes(v, f)), want, f + " " + v);
    });
  });

  it("the box says how the typed time was read", () => {
    const g = group([punch("p2", "out", "17:04")]);
    const S = { ui: { tc: { date: "2026-12-08", loadedFor: "2026-12-08", rows: [punch("p2", "out", "17:04")], photos: {}, choice: {}, show: "waiting", site: "", edit: { "2026-12-08|e1277": { out: "5:00" } } } }, employees: {}, projects: {}, daily: {} };
    const host = { __hrS: S, document: { getElementById: () => null, addEventListener() {} }, dailyGet: () => null };
    assert.ok(g);
    assert.match(tc.viewHtml(host, S), /Edited by HR: <b>5:00 PM<\/b> · phone 5:04 PM/);
  });
});
