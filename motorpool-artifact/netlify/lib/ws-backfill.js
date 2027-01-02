"use strict";

const ws = require("../../public/ws-number");
const { rest, allocWsNo, getDoc, setDoc } = require("./supabase");

function digits(v) {
  return String(v == null ? "" : v).replace(/\D/g, "");
}

async function loadApprovedMissing() {
  const reserves = await rest({
    method: "GET",
    path: "/rest/v1/motorpool_records",
    query: "kind=eq.reserve&select=id,reserve_no,vrf_no,data,updated_at",
  });
  const ledgers = await rest({
    method: "GET",
    path: "/rest/v1/motorpool_records",
    query: "kind=eq.ledger&select=id,vrf_no,data,updated_at",
  });
  const counter = await getDoc("config", "ws-counter");
  const ledgerWs = {};
  (Array.isArray(ledgers) ? ledgers : []).forEach((rec) => {
    const no = digits(rec.vrf_no);
    const rows = rec.data && Array.isArray(rec.data.rows) ? rec.data.rows : [];
    const found = ws.readWsNo({ rows: rows });
    if (no && found) ledgerWs[no] = found;
  });
  const records = (Array.isArray(reserves) ? reserves : [])
    .map((rec) => {
      const data = rec.data || {};
      const row = {
        vrf: digits(rec.vrf_no || data.vrfNo),
        vrfNo: String(rec.vrf_no || data.vrfNo || ""),
        no: data.no != null ? String(data.no) : String(rec.reserve_no || ""),
        status: data.status || "",
        approvedAt: data.approvedAt || "",
        liquidatedAt: data.liquidatedAt || "",
        cancelledAt: data.cancelledAt || "",
        cancelOutcome: data.cancelOutcome || "",
        wsNo: ws.canonicalWsNo(data.wsNo),
        work: data.work || "",
        supplier: data.supplier || "",
        kind: data.kind || "",
        date: data.date || "",
        reserveId: rec.id,
        ledgerId: rec.vrf_no ? "ledger:" + digits(rec.vrf_no) : "",
      };
      if (!row.wsNo && ledgerWs[row.vrf]) row.wsNo = ledgerWs[row.vrf];
      return row;
    })
    .filter((row) => ws.isReserveWithdrawal(row));
  return {
    reserves: Array.isArray(reserves) ? reserves : [],
    ledgers: Array.isArray(ledgers) ? ledgers : [],
    records,
    counter: counter,
  };
}

function planFromLoaded(loaded, opts) {
  return ws.planBackfill(loaded.records, loaded.counter && loaded.counter.data, opts || { allApproved: true });
}

async function applyPlan(loaded, plan) {
  const byVrf = {};
  loaded.reserves.forEach((rec) => {
    const no = digits(rec.vrf_no);
    if (no) byVrf[no] = rec;
  });
  const ledgerByVrf = {};
  loaded.ledgers.forEach((rec) => {
    const no = digits(rec.vrf_no);
    if (no) ledgerByVrf[no] = rec;
  });
  for (const change of plan.changes) {
    const reserve = byVrf[change.vrf];
    if (!reserve) throw new Error("VRF " + change.vrf + " disappeared before the write.");
    const data = Object.assign({}, reserve.data || {}, { wsNo: change.wsNo });
    await rest({
      method: "PATCH",
      path: "/rest/v1/motorpool_records",
      query: "id=eq." + encodeURIComponent(reserve.id),
      body: { data: data },
      prefer: "return=representation",
    });
    const ledger = ledgerByVrf[change.vrf];
    if (ledger && ledger.data) {
      const rows = Array.isArray(ledger.data.rows)
        ? ledger.data.rows.map((row) => Object.assign({}, row, { wsNo: change.wsNo }))
        : [];
      await rest({
        method: "PATCH",
        path: "/rest/v1/motorpool_records",
        query: "id=eq." + encodeURIComponent(ledger.id),
        body: { data: Object.assign({}, ledger.data, { rows: rows }) },
        prefer: "return=representation",
      });
    }
  }
  if (plan.counterChanges || plan.counterAfter !== plan.counterBefore) {
    await setDoc("config", "ws-counter", { seq: plan.counterAfter });
  }
  return plan;
}

module.exports = {
  loadApprovedMissing,
  planFromLoaded,
  applyPlan,
  allocWsNo,
};
