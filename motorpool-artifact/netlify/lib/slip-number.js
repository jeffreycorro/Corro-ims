"use strict";

/**
 * Assign IWS, RS, and FRS numbers.
 *
 * Each series is one row in motorpool_docs (config/iws-counter,
 * config/rs-counter, config/frs-counter). motorpool_alloc_slip_no
 * increments that row under a lock. WS stays on motorpool_alloc_ws_no.
 * This module refuses to allocate WS.
 *
 * A number already stored is kept. An already-approved VRF that is only
 * being re-saved does not receive a new number.
 */

const slip = require("../../public/slip-number.js");
const stock = require("../../public/stock-fifo.js");

const chains = new WeakMap();
let solo = Promise.resolve();

function missingRpc(err) {
  if (!err) return false;
  if (err.code === "missing_rpc" || err.code === "PGRST202") return true;
  if (err.statusCode === 404) return true;
  const msg = String(err.message || "");
  return /could not find the function|schema cache/i.test(msg);
}

function withLock(io, fn) {
  const key = io && typeof io === "object" ? io : null;
  const prev = key ? chains.get(key) || Promise.resolve() : solo;
  const run = prev.catch(function () {}).then(fn);
  const tail = run.then(
    function () {},
    function () {}
  );
  if (key) chains.set(key, tail);
  else solo = tail;
  return run;
}

function counterId(series) {
  const meta = slip.SERIES[String(series || "").toUpperCase()];
  if (!meta) {
    const err = new Error("Unknown slip series.");
    err.code = "slip_series";
    err.statusCode = 400;
    throw err;
  }
  return meta.counterId;
}

async function readCounter(io, id) {
  if (io && io.getRecord) {
    const rec = await io.getRecord("config", id);
    return {
      data: rec && rec.data && typeof rec.data === "object" ? rec.data : null,
      updated_at: rec && rec.updated_at ? rec.updated_at : null,
    };
  }
  if (io && io.get) {
    const data = await io.get("config", id);
    return { data: data && typeof data === "object" ? data : null, updated_at: null };
  }
  return { data: null, updated_at: null };
}

async function casAlloc(io, series) {
  const id = counterId(series);
  const limit = 12;
  for (let attempt = 0; attempt < limit; attempt++) {
    const rec = await readCounter(io, id);
    const seq = slip.counterSeq(rec.data);
    const next = seq + 1;
    const data = { seq: next };
    if (rec.updated_at && io && io.cas) {
      try {
        await io.cas("config", id, data, rec.updated_at);
        return slip.formatSlipNo(series, next);
      } catch (err) {
        if (err && (err.code === "conflict" || err.statusCode === 409)) continue;
        throw err;
      }
    }
    if (io && io.set) {
      await io.set("config", id, data);
      return slip.formatSlipNo(series, next);
    }
    break;
  }
  const err = new Error("Could not assign a slip number.");
  err.code = "slip_counter";
  err.statusCode = 409;
  throw err;
}

async function allocSeries(io, series, count) {
  const key = String(series || "").toUpperCase();
  if (key === "WS") {
    const err = new Error("Fuel withdrawal numbers stay on motorpool_alloc_ws_no.");
    err.code = "slip_series";
    err.statusCode = 400;
    throw err;
  }
  if (!slip.SERIES[key]) {
    const err = new Error("Unknown slip series.");
    err.code = "slip_series";
    err.statusCode = 400;
    throw err;
  }
  const n = Number(count) > 1 ? Math.floor(Number(count)) : 1;
  if (io && typeof io.allocSlipRpc === "function") {
    try {
      const out = await io.allocSlipRpc(key, n);
      const seq = out && (out.seq != null ? out.seq : out.to);
      const formatted = slip.formatSlipNo(key, seq);
      if (formatted) return formatted;
    } catch (err) {
      if (!missingRpc(err)) throw err;
    }
  }
  if (n !== 1) {
    const err = new Error("Could not assign a slip number.");
    err.code = "slip_counter";
    err.statusCode = 409;
    throw err;
  }
  return withLock(io, function () {
    return casAlloc(io, key);
  });
}

/**
 * Stamp IWS, RS, and FRS onto spec.hold and spec.rows when this save is
 * the approval. Returns the three numbers (empty string when none).
 */
async function stampMovement(spec, io) {
  spec = spec || {};
  const hold = spec.hold || spec.reserve || null;
  const rows = spec.rows || [];
  const plans = slip.planAll({
    hold: hold,
    rows: rows,
    prior: spec.prior || null,
    priorRows: spec.priorRows || [],
    assign: spec.assign === true,
  });
  const out = { iwsNo: "", rsNo: "", frsNo: "" };
  const order = [
    ["IWS", "iwsNo"],
    ["RS", "rsNo"],
    ["FRS", "frsNo"],
  ];
  for (let i = 0; i < order.length; i++) {
    const series = order[i][0];
    const field = order[i][1];
    const plan = plans[series];
    let no = plan && plan.no ? plan.no : "";
    if (plan && plan.allocate) no = await allocSeries(io, series, 1);
    if (no) slip.applyNo(series, hold, rows, no);
    out[field] = no || "";
  }
  return out;
}

function itemKey(row) {
  const cat = String(row && row.cat || "").trim().toUpperCase();
  const item = String(row && row.item || "").trim().toUpperCase();
  return cat + "|" + item;
}

function closed(line) {
  if (!line || line.notBought || line.voided) return true;
  const s = String(line.vstatus || line.status || "").trim().toLowerCase();
  return s === "cancelled" || s === "canceled" || s === "duplicate" ||
    s === "not bought" || s === "rejected" || s === "archived" || s === "void" || s === "voided";
}

/**
 * A manual receipt must not add a second lot when that VRF line is already
 * a purchase into the store.
 */
async function vrfAlreadyReceived(io, row) {
  const ref = String(row && row.reference || "").replace(/\D/g, "");
  if (!ref || !io || typeof io.slipPriors !== "function") return null;
  const found = await io.slipPriors("", ref);
  const lines = found && Array.isArray(found.rows) ? found.rows : [];
  const want = itemKey(row);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || closed(line)) continue;
    if (stock.lineRole(line) !== "store-in") continue;
    if (itemKey(line) !== want) continue;
    const rsNo = slip.canonicalSlipNo("RS", line.rsNo) ||
      slip.canonicalSlipNo("RS", found.reserve && found.reserve.rsNo);
    return { vrf: ref, rsNo: rsNo || "", line: line };
  }
  return null;
}

module.exports = {
  allocSeries,
  missingRpc,
  stampMovement,
  vrfAlreadyReceived,
};
