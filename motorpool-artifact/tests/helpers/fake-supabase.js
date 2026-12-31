"use strict";
/* The few PostgREST reads the first load uses, answered from made-up rows. */
function matches(value, cond) {
  const v = value == null ? "" : String(value);
  if (cond.startsWith("eq.")) return v === cond.slice(3);
  if (cond.startsWith("in.(")) return cond.slice(4, -1).split(",").includes(v);
  throw new Error("filter " + cond);
}
function fakeFetch(tables, opts) {
  const o = opts || {};
  const calls = [];
  const f = async (url) => {
    const u = new URL(url);
    calls.push(u.pathname + u.search);
    if (o.delay) await new Promise((r) => setTimeout(r, o.delay));
    let rows = (tables[u.pathname.split("/").pop()] || []).slice();
    let limit = Infinity, offset = 0;
    u.searchParams.forEach((val, key) => {
      if (key === "limit") limit = Number(val);
      else if (key === "offset") offset = Number(val);
      else if (key === "order") rows.sort((a, b) => (a.id < b.id ? -1 : 1));
      else if (key !== "select") rows = rows.filter((r) => matches(r[key], val));
    });
    rows = rows.slice(offset, offset + Math.min(limit, o.maxRows || 1000));
    if (u.searchParams.get("select") === "id") rows = rows.map((r) => ({ id: r.id }));
    return { ok: true, status: 200, text: async () => JSON.stringify(rows) };
  };
  f.calls = calls;
  return f;
}
/* Shaped like the live tables on 31 Dec 2026: 571 reserves, 2,512 ledger records, 33 old months. */
function sampleTables(n) {
  const k = n || 1, recs = [], docs = [], pad = "x".repeat(420);
  const months = [];
  for (let y = 2024; y <= 2026; y++) for (let m = 1; m <= 12; m++) if (months.length < 33) months.push(y + "-" + String(m).padStart(2, "0"));
  for (let i = 0; i < 571 * k; i++) recs.push({ id: "reserve:" + (i + 1), kind: "reserve", reserve_no: String(i + 1), vrf_no: String(6000 + i), live: true, year: "2026", month: null, updated_at: "2026-12-01T00:00:00Z", data: { no: String(i + 1), vrfNo: String(6000 + i), date: "2026-" + String((i % 12) + 1).padStart(2, "0") + "-05", status: "Approved", scope: pad, lines: [{ item: pad }] } });
  for (let i = 0; i < 2512 * k; i++) recs.push({ id: "ledger:" + (i + 1), kind: "ledger", reserve_no: null, vrf_no: String(3000 + i), live: true, year: null, month: months[14 + (i % 19)], updated_at: "2026-12-01T00:00:00Z", data: { rows: [{ vrf: String(3000 + i), date: months[14 + (i % 19)] + "-04", item: pad, qty: 1, unitPrice: 5, total: 5 }] } });
  for (let i = 0; i < 516 * k; i++) recs.push({ id: "issued:" + (i + 1), kind: "issued", reserve_no: String(i + 1), vrf_no: String(6000 + i), live: true, year: null, month: null, updated_at: "2026-12-01T00:00:00Z", data: { no: String(6000 + i), reserveNo: String(i + 1), sealed: true, snapshot: { month: "2026-05", rows: [{ item: pad }], reserve: { no: String(i + 1) } } } });
  const add = (collection, id, data) => docs.push({ collection, id, data, updated_at: "2026-12-01T00:00:00Z" });
  months.forEach((m, i) => add("ledger", m, { rows: Array.from({ length: 5 }, (_, j) => ({ vrf: "OLD" + i + "-" + j, date: m + "-02", item: pad })) }));
  add("ledger", "index", { months });
  add("reserves", "2026", { rows: [{ no: "1", stale: true }] });
  add("reserves", "index", { years: ["2026"] });
  add("config", "issued", { numbers: { 6000: { no: "6000", reserveNo: "77" }, 6033: { no: "6033", sealed: true } } });
  add("config", "app", { nextVrf: 6571, nextReserve: 572, pass: "0a1b2c" });
  add("config", "requesters", { names: ["Sample Requester"], aliases: {} });
  add("config", "esigs", { approved: { data: "data:image/png;base64," + "A".repeat(150000), name: "Sample" } });
  add("master", "vehicles", { rows: [{ code: "DT-09", name: "Dump truck" }] });
  add("ops", "photoindex", { counts: { 6000: 2 } });
  add("ops", "fuel-slip-1", { no: 1 });
  return { motorpool_records: recs, motorpool_docs: docs, docs: [{ id: "e1", collection: "employees", name: "Sample Person", empNo: "9001", position: "Driver", status: "Active" }] };
}
module.exports = { fakeFetch, sampleTables };
