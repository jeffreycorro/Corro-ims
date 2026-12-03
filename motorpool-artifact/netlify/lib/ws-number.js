"use strict";

/**
 * Assign the next fuel-reserve withdrawal slip number.
 *
 * The live counter is one row in motorpool_docs: collection "config",
 * id "ws-counter", data { seq }. motorpool_alloc_ws_no increments it
 * inside one row lock, so two approvals cannot take the same number.
 * If that function is not installed yet, this falls back to a
 * compare-and-swap on the same document.
 *
 * A number already stored on the reserve or a ledger row is kept.
 * An Approved fuel reserve whose wsNo is still blank is numbered on the
 * save or the approval. Opening or viewing a slip does not allocate.
 */

const ws = require("../../public/ws-number.js");
const { stampMovement } = require("./slip-number");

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

async function readCounter(io) {
  if (io && io.getRecord) {
    const rec = await io.getRecord(ws.COUNTER_COLLECTION, ws.COUNTER_ID);
    return {
      data: rec && rec.data && typeof rec.data === "object" ? rec.data : null,
      updated_at: rec && rec.updated_at ? rec.updated_at : null,
    };
  }
  if (io && io.get) {
    const data = await io.get(ws.COUNTER_COLLECTION, ws.COUNTER_ID);
    return { data: data && typeof data === "object" ? data : null, updated_at: null };
  }
  return { data: null, updated_at: null };
}

async function casAlloc(io) {
  const limit = 12;
  for (let attempt = 0; attempt < limit; attempt++) {
    const rec = await readCounter(io);
    const seq = ws.counterSeq(rec.data);
    const next = seq + 1;
    const data = { seq: next };
    if (rec.updated_at && io && io.cas) {
      try {
        await io.cas(ws.COUNTER_COLLECTION, ws.COUNTER_ID, data, rec.updated_at);
        return ws.formatWsNo(next);
      } catch (err) {
        if (err && (err.code === "conflict" || err.statusCode === 409)) continue;
        throw err;
      }
    }
    if (io && io.set) {
      await io.set(ws.COUNTER_COLLECTION, ws.COUNTER_ID, data);
      return ws.formatWsNo(next);
    }
    break;
  }
  const err = new Error("Could not assign a withdrawal slip number.");
  err.code = "ws_counter";
  err.statusCode = 409;
  throw err;
}

async function allocNext(io) {
  if (io && typeof io.allocWsRpc === "function") {
    try {
      const out = await io.allocWsRpc(1);
      const seq = out && (out.seq != null ? out.seq : out.to);
      const formatted = ws.formatWsNo(seq);
      if (formatted) return formatted;
    } catch (err) {
      if (!missingRpc(err)) throw err;
    }
  }
  return withLock(io, function () {
    return casAlloc(io);
  });
}

/**
 * Stamp spec.reserve and spec.rows. Returns the slip number, or "".
 * Safe to call twice: the second call keeps the number the first stored.
 */
async function assignSlipOnSpec(spec, io) {
  spec = spec || {};
  const kind = spec.kind;
  if (kind !== "bundle" && kind !== "reserve" && kind !== "ledger") return "";
  const reserve = spec.reserve && typeof spec.reserve === "object" ? spec.reserve : null;
  const vrf = String(spec.vrf || (reserve && reserve.vrfNo) || "").trim();
  const reserveNo = reserve && reserve.no != null ? String(reserve.no) : "";
  let prior = null;
  let priorRows = [];
  if (io && typeof io.slipPriors === "function" && (reserveNo || vrf)) {
    const found = await io.slipPriors(reserveNo, vrf);
    prior = found && found.reserve ? found.reserve : null;
    priorRows = found && Array.isArray(found.rows) ? found.rows : [];
  }
  if (kind === "ledger") {
    const wsNo = ws.readWsNo({ rows: priorRows });
    if (wsNo) ws.applyWs(null, spec.rows || [], wsNo);
    ["iwsNo", "rsNo", "frsNo"].forEach((field) => {
      const kept = (function () {
        let n = "";
        priorRows.forEach((row) => {
          if (!n && row && row[field]) n = String(row[field]);
        });
        return n;
      })();
      if (!kept) return;
      (spec.rows || []).forEach((row) => { if (row) row[field] = kept; });
    });
    return wsNo || "";
  }
  const plan = ws.planSlip({
    hold: reserve,
    rows: spec.rows || [],
    prior: prior,
    priorRows: priorRows,
    assign: true,
  });
  let wsNo = plan.wsNo;
  if (plan.allocate) wsNo = await allocNext(io);
  if (wsNo) ws.applyWs(reserve, spec.rows || [], wsNo);
  await stampMovement({
    hold: reserve,
    rows: spec.rows || [],
    prior: prior,
    priorRows: priorRows,
    assign: true,
  }, io);
  return wsNo || "";
}

/**
 * API / bot approval and an already-approved save. assign is true for the
 * write. A repeat that already has a number does not take another.
 */
async function stampHold(hold, rows, opts) {
  opts = opts || {};
  const prior = Object.assign({}, opts.prior || {});
  const already = ws.readWsNo(hold, { rows: rows || [] }, { rows: opts.priorRows || [] });
  if (already && !ws.readWsNo(prior)) prior.wsNo = already;
  const plan = ws.planSlip({
    hold: hold,
    rows: rows || [],
    prior: prior,
    priorRows: opts.priorRows || [],
    assign: opts.assign === true,
  });
  let wsNo = plan.wsNo;
  if (plan.allocate) wsNo = await allocNext(opts.io);
  if (wsNo) ws.applyWs(hold, rows || [], wsNo);
  await stampMovement({
    hold: hold,
    rows: rows || [],
    prior: prior,
    priorRows: opts.priorRows || [],
    assign: opts.assign === true,
  }, opts.io);
  return wsNo || "";
}

function copyMovement(payload, hold, rows) {
  if (!payload) return;
  ["iwsNo", "rsNo", "frsNo"].forEach((field) => {
    let n = hold && hold[field] ? String(hold[field]) : "";
    if (!n) {
      (rows || []).some((row) => {
        if (row && row[field]) { n = String(row[field]); return true; }
        return false;
      });
    }
    if (n) payload[field] = n;
  });
}

async function attachApprovalSlip(result, store) {
  if (!result || !result.hold) return "";
  const existing = ws.readWsNo(result.hold, { rows: result.rows || [] });
  const fuel = ws.isReserveWithdrawal(result.hold) || ws.isReserveWithdrawal({
    rows: result.rows || [],
    work: result.hold.work,
    supplier: result.hold.supplier,
    kind: result.hold.kind,
  });
  const approvedBlank = fuel && String(result.hold.status || "") === "Approved" && !existing;
  if ((result.noop || result.heal || !result.writeReserve) && !approvedBlank) {
    if (existing && result.payload) result.payload.wsNo = existing;
    copyMovement(result.payload, result.hold, result.rows);
    return existing || "";
  }
  const wsNo = await stampHold(result.hold, result.rows || [], {
    io: store,
    assign: true,
    prior: { status: result.heal || result.noop ? "Approved" : "Requested" },
    priorRows: [],
  });
  const kept = wsNo || existing;
  if (kept && !existing) result.writeReserve = true;
  if (kept && result.payload) result.payload.wsNo = kept;
  copyMovement(result.payload, result.hold, result.rows);
  return kept || "";
}

module.exports = {
  allocNext,
  assignSlipOnSpec,
  attachApprovalSlip,
  missingRpc,
  stampHold,
};
