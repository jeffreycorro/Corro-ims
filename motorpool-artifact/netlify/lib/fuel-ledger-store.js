"use strict";

const { rest } = require("./supabase");

function missingTable(err) {
  const msg = String((err && err.message) || "");
  const code = err && (err.code || (err.details && err.details.code));
  return code === "PGRST205" || code === "42P01" || /does not exist|schema cache/i.test(msg);
}

async function listTable(table, query) {
  try {
    const rows = await rest({
      method: "GET",
      path: "/rest/v1/" + table,
      query: query || "select=*&order=occurred_on.asc",
    });
    return { ok: true, rows: Array.isArray(rows) ? rows : [] };
  } catch (err) {
    if (missingTable(err) || (err && err.statusCode === 404)) {
      return { ok: false, missing: true, rows: [] };
    }
    throw err;
  }
}

async function readLedgerStore() {
  const stock = await listTable("motorpool_fuel_stock", "select=*&order=occurred_on.asc");
  const fills = await listTable("motorpool_fuel_fills", "select=*&order=occurred_on.asc");
  const audit = await listTable("motorpool_vrf_audit", "select=*&order=acted_at.desc");
  return {
    tablesReady: stock.ok && fills.ok && audit.ok,
    stock: stock.rows,
    fills: fills.rows,
    audit: audit.rows,
  };
}

async function upsertStock(rows) {
  return rest({
    method: "POST",
    path: "/rest/v1/rpc/motorpool_fuel_ledger_upsert",
    body: { p: rows },
  });
}

async function upsertFills(rows) {
  return rest({
    method: "POST",
    path: "/rest/v1/rpc/motorpool_fuel_fill_upsert",
    body: { p: rows },
  });
}

async function adminCorrect(payload) {
  return rest({
    method: "POST",
    path: "/rest/v1/rpc/motorpool_admin_correct_vrf",
    body: { p: payload },
  });
}

module.exports = {
  missingTable,
  readLedgerStore,
  upsertStock,
  upsertFills,
  adminCorrect,
};
