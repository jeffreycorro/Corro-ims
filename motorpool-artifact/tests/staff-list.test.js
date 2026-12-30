"use strict";

/* Names come from HR's 201 list. Everybody here is made up. */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const R = require("../public/requesters");
const { listStaff, staffFrom } = require("../netlify/lib/staff-list");
const { makeHandler } = require("../netlify/functions/staff");

const HR = [{ name: "Cruz, Ana L.", empNo: "1001" }, { name: "Reyes, Benito D.", empNo: "1002" }, { name: "Lim, Cora", empNo: "" }];
const DOC = {
  names: [
    { name: "Cruz, Anna L.", empNo: "1001", status: "Regular" },
    { name: "Benito Reyes", empNo: "", status: "" },
    { name: "Santos, Dan", empNo: "1009", status: "Regular" },
    { name: "Yard Dept.", empNo: "", status: "n/a" },
  ],
  aliases: { "Engr. Ana": "Cruz, Anna L.", Yard: "Yard Dept." },
};

describe("the roster is HR's list", () => {
  const m = R.withStaff(DOC, HR);
  it("takes the name and number from HR and keeps outsiders", () => {
    assert.deepEqual(R.choices(m).map(R.label), ["Cruz, Ana L. (1001)", "Lim, Cora", "Reyes, Benito D. (1002)", "Yard Dept."]);
  });
  it("still reads old spellings, and someone who left stays readable but not offered", () => {
    assert.equal(R.canon("Engr. Ana", m), "Cruz, Ana L.");
    assert.equal(R.canon("Cruz, Anna L.", m), "Cruz, Ana L.");
    assert.equal(R.canon("Benito Reyes", m), "Reyes, Benito D.");
    assert.equal(R.findPerson("Santos, Dan", m).status, "Separated");
  });
  it("matches a loose spelling only when one person fits", () => {
    assert.equal(R.resolve("Ana Cruz", m).empNo, "1001");
    assert.equal(R.resolve("Cruz", m), null);
    assert.equal(R.resolve("Ana Cruz", { names: [{ name: "Cruz, Ana L." }, { name: "Cruz, Ana M." }] }), null);
  });
  it("keeps the stored roster when HR's list does not answer", () => {
    assert.deepEqual(R.withStaff(DOC, []), R.normalize(DOC));
  });
});

describe("the staff function", () => {
  const rows = [
    { id: "a", name: "Cruz, Ana L.", empNo: "1001", position: "Clerk", status: "Regular", dailyRate: 999 },
    { id: "b", name: "Gone, Gil", empNo: "1003", status: "Separated", separatedOn: "2026-01-01" },
    { id: "c", name: "Back, Bea", empNo: "1004", status: "Separated", separatedOn: "2026-01-01", rehireDate: "2026-05-01" },
    { id: "d", name: "Dup, Del", empNo: "1005", status: "Regular" },
    { id: "e", name: "Last, Leo", empNo: "1006", status: "Regular", separatedOn: "2026-06-01" },
  ];
  it("lists only people who work here, with name, number and position", () => {
    const got = staffFrom(rows.map((data) => ({ id: data.id, data })), { d: 1 }, "2026-12-31");
    assert.deepEqual(got, [{ name: "Back, Bea", empNo: "1004", position: "" }, { name: "Cruz, Ana L.", empNo: "1001", position: "Clerk" }]);
  });
  const rest = async ({ query }) => (query.includes("eq.meta") ? [{ data: { byId: { d: 1 } } }] : rows);
  it("never asks the database for pay", async () => {
    const asked = [];
    await listStaff({ today: "2026-12-31", rest: async (q) => { asked.push(q.query); return rest(q); } });
    assert.doesNotMatch(asked.join(), /dailyRate|salary|sss|address|mobile|select=\*/i);
  });
  it("answers a person signed in by name, and nobody else", async () => {
    const as = (s) => makeHandler({ requireSession: () => s, rest, now: () => "2026-12-31T08:00:00+08:00" })({ httpMethod: "GET" });
    assert.equal(JSON.parse((await as({ method: "supabase", role: "staff" })).body).people.length, 2);
    assert.equal((await as({ method: "open" })).statusCode, 403);
    assert.equal((await as({ method: "password" })).statusCode, 403);
  });
});
