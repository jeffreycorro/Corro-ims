"use strict";

/* Jeffrey or HR opening the staff page from the HR portal, to look only. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { makeHandler } = require("../netlify/functions/staff");
const lib = require("../netlify/lib/staff");

const SECRET = "test-secret-for-the-look";
const ev = (body, cookie) => ({ httpMethod: "POST", headers: { host: "x.test", cookie: cookie || "" }, body: JSON.stringify(body) });
function world(who) {
  const w = { at: new Date("2027-01-02T01:00:00Z"), wrote: [], who };
  const store = new Proxy({}, { get: (_, k) => async () => {
    if (/^(put|patch|insert|add)/.test(String(k))) w.wrote.push(k);
    if (k === "tombstones") return {};
    if (k === "resources") return [{ id: "r1", title: "Handbook", link: "https://example.org/a", staff: { on: true, who: "positions", positions: ["driver"] } }, { id: "r2", title: "Not given", link: "https://example.org/b" }];
    return k === "access" ? null : [];
  } });
  const h = makeHandler({ store, now: () => w.at, session: () => w.who, secret: SECRET });
  w.post = async (body, cookie) => { const r = await h(ev(body, cookie)); return { status: r.statusCode, body: JSON.parse(r.body), cookie: String((r.headers || {})["set-cookie"] || "").split(";")[0] }; };
  return w;
}

test("the HR portal opens the staff page to look, and nothing can be changed", async () => {
  const w = world({ email: "owner@example.test", role: "admin" });
  const door = (await w.post({ action: "look-door" })).body.url.split("#look=")[1];
  w.who = null;
  const mine = (await w.post({ action: "look", door })).cookie;
  const home = (await w.post({ action: "home" }, mine)).body.home;
  assert.equal(home.look, true);
  assert.equal(home.empNo, "");
  assert.equal(home.slides, false);
  assert.deepEqual(home.items.map((i) => i.id), ["r1"]);
  for (const a of ["module", "asks", "heads"]) assert.equal((await w.post({ action: a, id: "r1" }, mine)).status, 200, a);
  for (const a of ["pass", "read", "ask", "unask", "raise", "eval", "eval-save", "eval-send", "start", "save", "submit", "slides-pass", "anything"]) assert.equal((await w.post({ action: a, id: "r1" }, mine)).status, 403, a);
  for (const a of ["codes", "qr", "board", "look-door"]) assert.equal((await w.post({ action: a }, mine)).status, 401, a);
  assert.deepEqual(w.wrote, []);
  w.at = new Date(w.at.getTime() + 2 * 3600000 + 1000);
  assert.equal((await w.post({ action: "home" }, mine)).status, 401);
});

test("only HR and admins get the link, and it is good for two minutes", async () => {
  assert.equal((await world(null).post({ action: "look-door" })).status, 401);
  assert.equal((await world({ email: "a@example.test", role: "staff", department: "finance" }).post({ action: "look-door" })).status, 403);
  const w = world(null);
  const door = lib.newLookDoor(w.at, SECRET);
  assert.equal((await w.post({ action: "look", door: door + "x" })).status, 401);
  assert.equal((await w.post({ action: "home" }, "hr_staff=" + door)).status, 401);
  w.at = new Date(w.at.getTime() + 121000);
  assert.equal((await w.post({ action: "look", door })).status, 401);
});

test("Staff Training has the button", () => {
  const page = require("../public/hr-staff.js");
  page.state.board = { people: [], items: [], records: [], problems: [] };
  assert.match(page.viewHtml(), /data-stf="look"[^>]*>See the staff page</);
});
