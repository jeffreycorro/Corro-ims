"use strict";

/**
 * The employees Motorpool may pick from: HR's 201 list, active people only.
 * Name, employee number and position. Never pay, contacts or anything else of the 201 file.
 */

function str(value) {
  return value == null ? "" : String(value).trim();
}

/* The same rule as HR's own list (hr_staff_list): someone rehired after the last day counts as working. */
function working(e, today) {
  if (str(e.deleted) === "true") return false;
  const back = str(e.rehireDate);
  if (back && back > str(e.separatedOn) && back <= today) return true;
  if (/^separat/i.test(str(e.status))) return false;
  const last = str(e.separatedOn);
  return !last || last >= today;
}

function staffFrom(rows, deleted, today) {
  const gone = deleted || {};
  const seen = {};
  return (rows || [])
    .map((row) => Object.assign({ id: row.id }, row.data || {}))
    .filter((e) => str(e.name) && !gone[e.id] && working(e, today))
    .map((e) => ({ name: str(e.name).replace(/\s+/g, " "), empNo: str(e.empNo), position: str(e.position) }))
    .filter((p) => {
      const key = p.empNo || p.name.toLowerCase();
      if (seen[key]) return false;
      seen[key] = 1;
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
}

async function listStaff({ rest, today }) {
  const get = (query) => rest({ method: "GET", path: "/rest/v1/docs", query });
  const [rows, meta] = await Promise.all([
    get(
      "collection=eq.employees&select=id,data->>name,data->>empNo,data->>position,data->>status," +
        "data->>separatedOn,data->>rehireDate,data->>deleted&order=id.asc"
    ),
    get("collection=eq.meta&id=eq.employeeTombstones&select=data"),
  ]);
  const gone = Array.isArray(meta) && meta[0] && meta[0].data && meta[0].data.byId;
  return staffFrom((rows || []).map((r) => ({ id: r.id, data: r })), gone, today);
}

module.exports = { listStaff, staffFrom };
