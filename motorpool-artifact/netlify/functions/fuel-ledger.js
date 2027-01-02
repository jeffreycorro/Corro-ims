"use strict";

/**
 * Read the fuel tank ledger store: imported stock rows, fill history, and
 * the correction audit trail. Session required. Does not write.
 */

const { json, requireSession } = require("../lib/session");
const { readLedgerStore } = require("../lib/fuel-ledger-store");
const { formatManilaIso } = require("../lib/manila");

exports.handler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
    if (event.httpMethod !== "GET" && event.httpMethod !== "POST") {
      return json(405, { error: "Method not allowed" });
    }
    requireSession(event);
    const store = await readLedgerStore();
    return json(200, {
      tablesReady: store.tablesReady,
      stock: store.stock,
      fills: store.fills,
      audit: store.audit,
      timezone: "Asia/Manila",
      serverTime: formatManilaIso(),
    });
  } catch (err) {
    return json(err.statusCode || 500, { error: err.message || "fuel ledger failed" });
  }
};
