/**
 * Payment method on a payrun line, and one Request for Disbursement per run.
 * Loaded by claude-shim.js (browser) and required by the approve function (Node).
 *
 * A line is Cash, BDO (ATM), or another bank. An optional cash amount pays
 * that much in cash and the rest by the method. The choice is stored on the
 * payrun line (payMethod, payBank, payCash, payTouched). It is not a new
 * column on the employee table.
 *
 * The request is one document in "rfds", id = payrun id, so a second submit
 * updates that row. The control number is RFD + year + sequence (RFD2026-001)
 * and is not reused.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrDisburse = api;
  if (typeof window !== "undefined" && window) window.hrDisburse = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var SERIES = "RFD";
  var DUP_CODE = "duplicate_rfd_number";
  var FOR_APPROVAL = "For approval";

  function str(v) {
    return v == null ? "" : String(v);
  }

  function values(map) {
    if (!map || typeof map !== "object") return [];
    if (Array.isArray(map)) return map.filter(Boolean);
    return Object.keys(map).map(function (k) { return map[k]; }).filter(Boolean);
  }

  function cents(n) {
    var x = Number(n);
    if (!isFinite(x)) x = 0;
    return Math.round(x * 100);
  }

  function fromCents(c) {
    return c / 100;
  }

  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function peso(n) {
    var c = cents(n);
    var neg = c < 0;
    var s = (Math.abs(c) / 100).toFixed(2);
    var parts = s.split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (neg ? "-" : "") + "\u20b1" + parts.join(".");
  }

  function pesoPlain(n) {
    return peso(n).replace("\u20b1", "PHP ");
  }

  function normalizeMethod(raw) {
    var s = str(raw).trim().toLowerCase();
    if (!s) return "";
    if (s === "cash" || s === "c") return "cash";
    if (s === "bdo" || s === "atm" || s === "bdo (atm)" || s === "bdo atm") return "bdo";
    if (s === "other" || s === "other bank" || s === "bank") return "other";
    return "";
  }

  function methodLabel(method) {
    if (method === "bdo") return "BDO (ATM)";
    if (method === "other") return "Other bank";
    return "Cash";
  }

  /**
   * Standing payout on the 201. payout / payoutMethod / payMethod /
   * paymentMethod wins. "Other: Bank" names the bank. A bank account with
   * no payout field is BDO. Otherwise cash.
   */
  /* 2026-12-15c: the 13th month pay has its own request (payKind "13th") */
  function kindName(payKind) {
    var k = str(payKind).toLowerCase();
    if (k === "semi") return "Semi-monthly";
    if (k === "13th") return "13th month pay";
    return "Weekly";
  }
  function runLine(rec) {
    if (str(rec && rec.payKind).toLowerCase() === "13th") {
      var y = /^(\d{4})/.exec(str(rec.from));
      return "13th Month Pay " + (y ? y[1] : "") + " · " + ((rec.payees || []).length) + " people";
    }
    return rec && rec.payrunId ? "Payrun " + rec.payrunId : "";
  }

  function payoutOf(emp) {
    emp = emp || {};
    var named = str(emp.payoutBank || emp.payBank || emp.bankName).trim();
    var fields = [emp.payout, emp.payoutMethod, emp.payMethod, emp.paymentMethod, emp.payment];
    var i;
    for (i = 0; i < fields.length; i++) {
      var raw = str(fields[i]).trim();
      var other = /^(?:other(?:\s+bank)?)\s*[:\-]\s*(.+)$/i.exec(raw);
      if (other) return { method: "other", bank: other[1].trim() || named };
      var method = normalizeMethod(raw);
      if (method === "other") return { method: "other", bank: named };
      if (method) return { method: method, bank: "" };
    }
    if (str(emp.bankAcct).trim()) return { method: "bdo", bank: "" };
    return { method: "cash", bank: "" };
  }

  function splitNet(net, method, cashPart) {
    var total = cents(net);
    if (total < 0) total = 0;
    var methodName = normalizeMethod(method) || "cash";
    if (methodName === "cash") {
      return { method: "cash", cash: fromCents(total), bdo: 0, other: 0 };
    }
    var want = cashPart == null || cashPart === "" ? 0 : cents(cashPart);
    if (!isFinite(want) || want < 0) want = 0;
    if (want > total) want = total;
    var rest = total - want;
    return {
      method: methodName,
      cash: fromCents(want),
      bdo: methodName === "bdo" ? fromCents(rest) : 0,
      other: methodName === "other" ? fromCents(rest) : 0,
    };
  }

  function choiceOf(emp, saved) {
    saved = saved || {};
    var base = payoutOf(emp);
    var touched = !!saved.payTouched || !!str(saved.payMethod).trim() || saved.payCash != null && saved.payCash !== "" || !!str(saved.payBank).trim();
    if (!touched) return { method: base.method, bank: base.bank, cash: null, touched: false };
    var method = normalizeMethod(saved.payMethod) || base.method;
    var bank = method === "other" ? str(saved.payBank || base.bank).trim() : "";
    var cash = saved.payCash == null || saved.payCash === "" ? null : Number(saved.payCash);
    if (cash != null && !isFinite(cash)) cash = null;
    return { method: method, bank: bank, cash: method === "cash" ? null : cash, touched: true };
  }

  function applyLine(L, emp, saved) {
    if (!L) return L;
    var choice = choiceOf(emp, saved);
    var parts = splitNet(L.net, choice.method, choice.cash);
    L.payMethod = parts.method;
    L.payBank = parts.method === "other" ? choice.bank : "";
    L.payCash = choice.cash;
    L.payCashAmt = parts.cash;
    L.payBdoAmt = parts.bdo;
    L.payOtherAmt = parts.other;
    L.payTouched = choice.touched;
    return L;
  }

  function partsOf(L) {
    if (!L) return { cash: 0, bdo: 0, other: 0, bank: "", method: "cash" };
    if (L.payCashAmt != null || L.payBdoAmt != null || L.payOtherAmt != null) {
      return {
        cash: Number(L.payCashAmt) || 0,
        bdo: Number(L.payBdoAmt) || 0,
        other: Number(L.payOtherAmt) || 0,
        bank: str(L.payBank).trim(),
        method: normalizeMethod(L.payMethod) || "cash",
      };
    }
    var net = Number(L.net) || 0;
    if (str(L.bankAcct).trim()) return { cash: 0, bdo: net, other: 0, bank: "", method: "bdo" };
    return { cash: net, bdo: 0, other: 0, bank: "", method: "cash" };
  }

  function totals(lines) {
    var cash = 0;
    var bdo = 0;
    var other = 0;
    var gross = 0;
    var ded = 0;
    var net = 0;
    var byBank = {};
    (lines || []).forEach(function (L) {
      var p = partsOf(L);
      cash += cents(p.cash);
      bdo += cents(p.bdo);
      other += cents(p.other);
      gross += cents(L && L.gross);
      ded += cents(L && L.ded);
      net += cents(L && L.net);
      if (cents(p.other)) {
        var bank = p.bank || "Other bank";
        byBank[bank] = (byBank[bank] || 0) + cents(p.other);
      }
    });
    var banks = {};
    Object.keys(byBank).forEach(function (k) { banks[k] = fromCents(byBank[k]); });
    return {
      cash: fromCents(cash),
      bdo: fromCents(bdo),
      other: fromCents(other),
      gross: fromCents(gross),
      ded: fromCents(ded),
      net: fromCents(net),
      byBank: banks,
    };
  }

  function payeeRows(lines) {
    return (lines || []).filter(function (L) { return L && cents(L.net) !== 0; }).map(function (L) {
      var p = partsOf(L);
      return {
        empId: L.empId || "",
        empNo: L.empNo || "",
        name: L.name || "",
        method: p.method,
        methodLabel: methodLabel(p.method),
        bank: p.bank,
        cash: p.cash,
        bdo: p.bdo,
        other: p.other,
        gross: Number(L.gross) || 0,
        ded: Number(L.ded) || 0,
        net: Number(L.net) || 0,
      };
    });
  }

  function screenHtml(lines, opts) {
    opts = opts || {};
    var locked = !!opts.locked;
    var t = totals(lines);
    var dis = locked ? " disabled" : "";
    var h = '<div class="card" id="pay-methods" style="margin:0 0 12px"><div class="card-h"><h3>How this run is paid</h3>'
      + '<span class="lbl">Cash, BDO (ATM), or another bank'
      + (locked ? " · locked" : " · a cash amount pays that much in cash and the rest by the method")
      + "</span></div><div class=\"card-b\" style=\"padding-top:0\">";
    h += '<div class="strip" id="pay-method-totals">';
    h += tile(opts, peso(t.cash), "Cash", "paid in cash");
    h += tile(opts, peso(t.bdo), "BDO (ATM)", "paid to BDO");
    h += tile(opts, peso(t.other), "Other banks", Object.keys(t.byBank).join(", ") || "none");
    h += "</div>";
    h += '<div class="tw"><table><thead><tr><th>Employee</th><th class="num">Net</th><th>Method</th><th>Bank</th><th class="num">Cash part</th><th>Rest</th></tr></thead><tbody>';
    (lines || []).forEach(function (L) {
      if (!L) return;
      var p = partsOf(L);
      var id = esc(L.empId || "");
      var rest = p.method === "cash" ? "All cash" : (p.method === "other" ? (p.bank || "Other bank") + " " + peso(p.other) : "BDO " + peso(p.bdo));
      if (p.method !== "cash" && cents(p.cash)) rest = peso(p.cash) + " cash, then " + rest;
      h += "<tr data-paymethod=\"" + id + "\"><td><b>" + esc(L.name || "—") + "</b></td>"
        + '<td class="num mono">' + esc(peso(L.net)) + "</td><td>"
        + '<select data-paym="' + id + '|method"' + dis + ">"
        + option("cash", "Cash", p.method)
        + option("bdo", "BDO (ATM)", p.method)
        + option("other", "Other bank", p.method)
        + "</select></td><td>"
        + '<input data-paym="' + id + '|bank" value="' + esc(p.bank) + '"' + dis
        + ' placeholder="Bank name" style="width:140px"></td><td>'
        + '<input data-paym="' + id + '|cash" type="number" step="0.01" min="0"' + dis
        + ' value="' + (L.payCash == null || L.payCash === "" ? "" : esc(L.payCash)) + '"'
        + ' placeholder="0.00" style="width:100px;text-align:right"></td><td>' + esc(rest) + "</td></tr>";
    });
    if (!(lines || []).length) h += '<tr><td colspan="6"><span class="lbl">Nobody on this run.</span></td></tr>';
    h += "</tbody></table></div></div></div>";
    return h;
  }

  function option(value, label, current) {
    return '<option value="' + value + '"' + (current === value ? " selected" : "") + ">" + esc(label) + "</option>";
  }

  function tile(opts, value, label, sub) {
    if (opts && typeof opts.tile === "function") return opts.tile(value, label, sub, "ok");
    return '<div class="tile ok"><div class="v">' + esc(value) + '</div><div class="k">' + esc(label) + "</div>"
      + (sub ? '<div class="sub">' + esc(sub) + "</div>" : "") + "</div>";
  }

  function formatNo(year, seq) {
    var n = seq | 0;
    if (n < 1) n = 1;
    return "RFD" + (year | 0) + "-" + String(n).padStart(3, "0");
  }

  function parseNo(no) {
    var m = /^RFD\s*[- ]?\s*(20\d{2})\s*[- ]?\s*(\d{1,4})$/i.exec(str(no).trim());
    if (!m) return null;
    return { year: m[1] | 0, seq: m[2] | 0, no: formatNo(m[1], m[2]) };
  }

  function sameNo(a, b) {
    var pa = parseNo(a);
    var pb = parseNo(b);
    if (pa && pb) return pa.year === pb.year && pa.seq === pb.seq;
    return str(a).trim().toLowerCase() === str(b).trim().toLowerCase() && !!str(a).trim();
  }

  function highSeq(S, year) {
    var y = year | 0;
    var mx = 0;
    var counters = S && S.series && S.series[SERIES];
    if (counters) {
      var map = counters.lastByYear || {};
      var c = map[y] != null ? map[y] : map[String(y)];
      if ((c | 0) > mx) mx = c | 0;
    }
    values(S && S.rfds).forEach(function (row) {
      var p = parseNo(row && row.no);
      if (p && p.year === y && p.seq > mx) mx = p.seq;
    });
    return mx;
  }

  function taken(S, no, exceptId) {
    var want = parseNo(no);
    if (!want) return false;
    var hit = false;
    values(S && S.rfds).forEach(function (row) {
      if (!row || str(row.id) === str(exceptId)) return;
      if (sameNo(row.no, want.no)) hit = true;
    });
    return hit;
  }

  function nextNumber(S, year, exceptId) {
    var y = year | 0;
    var seq = highSeq(S, y) + 1;
    if (seq < 1) seq = 1;
    var guard = 0;
    var no = formatNo(y, seq);
    while (taken(S, no, exceptId) && guard < 500) {
      seq += 1;
      no = formatNo(y, seq);
      guard += 1;
    }
    return { year: y, seq: seq, no: no };
  }

  function bumpSeries(S, year, seq) {
    var cur = (S && S.series && S.series[SERIES]) || {};
    var last = Object.assign({}, cur.lastByYear || {});
    if ((seq | 0) > (last[year] | 0)) last[year] = seq | 0;
    return {
      key: SERIES,
      label: "Request for Disbursement",
      prefix: "RFD",
      pad: 3,
      resetYearly: true,
      pattern: "{PREFIX}{YYYY}-{NNN}",
      lastByYear: last,
    };
  }

  function guardSeriesWrite(stored, incoming) {
    var base = Object.assign({}, stored || {}, incoming || {});
    var last = Object.assign({}, (stored && stored.lastByYear) || {});
    var inc = (incoming && incoming.lastByYear) || {};
    Object.keys(inc).forEach(function (y) {
      var n = inc[y] | 0;
      if (n > (last[y] | 0)) last[y] = n;
    });
    base.lastByYear = last;
    base.key = SERIES;
    return base;
  }

  function yearOf(run, opts) {
    var from = str(run && run.from);
    var m = /^(\d{4})/.exec(from);
    if (m) return m[1] | 0;
    if (opts && opts.year) return opts.year | 0;
    return new Date().getFullYear();
  }

  function frozen(rec) {
    if (!rec) return false;
    if (rec.pdfIncludesSignature) return true;
    return str(rec.status) === "Approved";
  }

  /* Each person's project split (2026-12-04): from the payroll's own "Summary by project" rule (hr-project-pay.js
     payPersonSplit) when it is loaded; otherwise what the request already carried for that person. */
  function splitOf(S, lines) {
    try { if (typeof payPersonSplit === "function") return payPersonSplit(lines, S) || null; } catch (e) { return null; }
    return null;
  }
  function withProjects(payees, split, prev) {
    var had = {};
    ((prev && prev.payees) || []).forEach(function (p) { if (p && p.projects && p.projects.length) had[p.empId || p.empNo || p.name] = p.projects; });
    payees.forEach(function (p) {
      var key = p.empId || p.empNo || p.name;
      var parts = split ? (split[key] || split[p.empNo] || split[p.name]) : had[key];
      p.projects = (parts || []).map(function (x) {
        var o = { site: str(x.site) || "Unassigned", days: Number(x.days) || 0, net: Number(x.net) || 0 };
        if (x.cost) o.cost = str(x.cost);
        if (x.gross != null) o.gross = Number(x.gross) || 0;
        return o;
      });
    });
    return payees;
  }
  function projectsText(p) {
    return (p.projects || []).map(function (x) { return x.site + " " + peso(x.net); }).join(" · ");
  }

  function buildRecord(run, lines, existing, opts) {
    var id = str(run && (run.id || run.runId));
    var payees = withProjects(payeeRows(lines), opts && opts.split, existing);
    var sum = totals(lines);
    var prev = existing || {};
    var rec = {
      id: id,
      payrunId: id,
      kind: "rfd",
      no: prev.no || "",
      year: prev.year || 0,
      seq: prev.seq || 0,
      payKind: (run && run.kind) || "",
      from: (run && run.from) || "",
      to: (run && run.to) || "",
      status: prev.status || "Draft",
      gross: sum.gross,
      ded: sum.ded,
      net: sum.net,
      cash: sum.cash,
      bdo: sum.bdo,
      other: sum.other,
      byBank: sum.byBank,
      payees: payees,
      createdAt: prev.createdAt || (opts && opts.now) || new Date().toISOString(),
      updatedAt: (opts && opts.now) || new Date().toISOString(),
    };
    if (prev.approvedAt) rec.approvedAt = prev.approvedAt;
    if (prev.approvedBy) rec.approvedBy = prev.approvedBy;
    if (prev.approvedOn) rec.approvedOn = prev.approvedOn;
    if (prev.signatureStamp) rec.signatureStamp = prev.signatureStamp;
    if (prev.pdfIncludesSignature) rec.pdfIncludesSignature = prev.pdfIncludesSignature;
    if (prev.approvedPdfLink) rec.approvedPdfLink = prev.approvedPdfLink;
    if (prev.approvedPdfPath) rec.approvedPdfPath = prev.approvedPdfPath;
    if (prev.signedLink) rec.signedLink = prev.signedLink;
    if (prev.officialPrint) rec.officialPrint = prev.officialPrint;
    return rec;
  }

  /**
   * mode save: update an existing draft, do not create.
   * mode submit / finalize: create or update, status For approval.
   * mode return: send it back to Draft unless it is already approved.
   * An approved request is not rewritten.
   */
  function sync(S, run, lines, opts) {
    opts = opts || {};
    S = S || {};
    var mode = opts.mode || "save";
    var id = str(run && (run.id || run.runId));
    if (!id) return { ok: false, error: "This run has no id.", rfd: null };
    var existing = S.rfds && S.rfds[id];
    if (frozen(existing)) return { ok: true, rfd: existing, series: null, frozen: true };
    if ((mode === "save" || mode === "return") && !existing) return { ok: true, rfd: null, series: null, skipped: true };
    var prepared = (lines || []).map(function (L) {
      if (!L) return L;
      if (L.payCashAmt != null || L.payBdoAmt != null || L.payOtherAmt != null) return L;
      var emp = S.employees && L.empId ? S.employees[L.empId] : null;
      var saved = run && run.lines ? run.lines[L.empId] : null;
      return applyLine(Object.assign({}, L), emp, saved);
    });
    var rec = buildRecord(run, prepared, existing, Object.assign({}, opts, { split: opts.split || splitOf(S, prepared) }));
    /* The request is filed on submit and stays a draft while the payrun can
       still change. Finalize is what puts it in the approver queue. */
    if (mode === "finalize") rec.status = FOR_APPROVAL;
    else rec.status = "Draft";
    var series = null;
    if (!str(rec.no)) {
      var nxt = nextNumber(S, yearOf(run, opts), id);
      rec.no = nxt.no;
      rec.year = nxt.year;
      rec.seq = nxt.seq;
      series = bumpSeries(S, nxt.year, nxt.seq);
    } else {
      var parsed = parseNo(rec.no);
      if (parsed) {
        rec.no = parsed.no;
        rec.year = parsed.year;
        rec.seq = parsed.seq;
        series = bumpSeries(S, parsed.year, parsed.seq);
      }
    }
    return { ok: true, rfd: rec, series: series, frozen: false };
  }

  function preview(run, lines) {
    var rec = buildRecord(run || {}, lines || [], null, { split: splitOf({}, lines || []) });
    rec.no = "";
    rec.status = "Draft";
    rec.preview = true;
    return rec;
  }

  function conflictForWrite(id, data, store) {
    if (!data || !str(data.no).trim()) return null;
    var parsed = parseNo(data.no);
    if (!parsed) {
      return { message: "Request for disbursement number " + data.no + " is not a control number.", code: DUP_CODE };
    }
    data.no = parsed.no;
    var hit = false;
    values(store && store.rfds).forEach(function (row) {
      if (!row || str(row.id) === str(id)) return;
      if (sameNo(row.no, parsed.no)) hit = true;
    });
    if (!hit) return null;
    return { message: "Request for disbursement number " + parsed.no + " is already on another record.", code: DUP_CODE };
  }

  /* One sheet, the same shape the portal prints: letterhead, boxed
     totals, one payee table. Chromium paginates it. Pre-cutting the
     table into short pages is what made a text fallback run to a
     page per handful of names. */
  function approvalWhen(value) {
    var raw = str(value).trim();
    if (!raw) return null;
    var d;
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) d = new Date(raw + "T00:00:00+08:00");
    else if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(raw)) d = new Date(raw.replace(" ", "T") + "+08:00");
    else d = new Date(raw);
    if (!d || isNaN(d.getTime())) return { day: raw, clockShort: "", text: raw };
    var fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    var parts = {};
    fmt.formatToParts(d).forEach(function (part) {
      if (part.type !== "literal") parts[part.type] = part.value;
    });
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    var day = String(Number(parts.day)) + " " + (months[Number(parts.month) - 1] || parts.month) + " " + parts.year;
    var hour = Number(parts.hour);
    if (hour === 24) hour = 0;
    var ap = hour >= 12 ? "PM" : "AM";
    var h12 = hour % 12;
    if (!h12) h12 = 12;
    var mi = parts.minute || "00";
    var se = parts.second || "00";
    return {
      day: day,
      clockShort: h12 + ":" + mi + " " + ap,
      text: day + ", " + h12 + ":" + mi + ":" + se + " " + ap + " Asia/Manila",
    };
  }

  function reportCss() {
    return "<style>"
      + "@page{size:A4 portrait;margin:12mm 12mm 14mm}"
      + "html,body{margin:0;padding:0;background:#fff}"
      + ".pf,.pf *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}"
      + ".pf{background:#fff;color:#000;font-family:\"Times New Roman\",Times,serif;font-size:10pt;line-height:1.3;width:186mm;margin:0 auto}"
      + ".pf-head{display:flex;align-items:center;gap:12px;border:1.4px solid #000;padding:8px 10px}"
      + ".pf-co{font-weight:700;font-size:11pt;letter-spacing:.02em;line-height:1.25}"
      + ".pf-addr{margin-left:auto;text-align:right;font-size:8.5pt;font-style:italic;line-height:1.35}"
      + ".pf-title{background:#3f3f3f;color:#fff;text-align:center;font-weight:700;font-size:14pt;letter-spacing:.06em;padding:5px 6px;border:1.4px solid #000;border-top:0}"
      + ".pf-sub{text-align:center;font-weight:700;font-size:10pt;padding:4px 6px;border:1.4px solid #000;border-top:0}"
      + ".pf-t{width:100%;border-collapse:collapse;table-layout:fixed;margin-top:8px}"
      + ".pf-t th,.pf-t td{border:1px solid #000;padding:3px 6px;vertical-align:top}"
      + ".pf-t th{background:#ececec;font-weight:700;text-align:left;font-size:9pt}"
      + ".pf-t td.num,.pf-t th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}"
      + ".pf-t thead{display:table-header-group}"
      + ".pf-t tr{break-inside:avoid;page-break-inside:avoid}"
      + ".rfd-totals{margin-top:8px}"
      + ".rfd-totals td.k{width:28%;font-weight:700;background:#f4f4f4}"
      + ".rfd-signoff{break-inside:avoid;page-break-inside:avoid;margin-top:12px}"
      + ".pf-sign{width:100%;border-collapse:collapse;table-layout:fixed}"
      + ".pf-sign td{border:1px solid #000;padding:4px 6px;text-align:center;vertical-align:top}"
      + ".pf-sign .who{font-weight:700;background:#f4f4f4}"
      + ".pf-sign .ink{height:52px;vertical-align:middle}"
      + ".pf-sign .nm{font-weight:700;font-size:10pt;border-top:1px solid #000;display:block;margin:0 8px;padding-top:2px}"
      + ".pay-approval-sig{max-height:42px;max-width:150px;display:block;margin:0 auto 2px;background:#fff}"
      + ".rfd-stamp{border:3px solid #0F6C5A;background:#ECFDF5;color:#0F6C5A;text-align:center;padding:8px 6px;font-weight:800;letter-spacing:.03em}"
      + ".rfd-stamp .when{font-weight:700;font-size:9pt;margin-top:4px}"
      + ".rfd-waiting{margin-top:10px;font-style:italic}"
      + "</style>";
  }

  function printHtml(rec, opts) {
    rec = rec || {};
    opts = opts || {};
    var sig = str(opts.signature || (rec.pdfIncludesSignature ? rec.signatureStamp : "")).trim();
    var approved = str(rec.status) === "Approved" || !!rec.pdfIncludesSignature;
    var showSig = approved && !!sig && rec.pdfIncludesSignature !== false;
    var when = approved ? approvalWhen(rec.approvedAt || rec.approvedOn) : null;
    var stampWhen = when ? when.day + (when.clockShort ? ", " + when.clockShort : "") : "";
    var kindWord = kindName(rec.payKind);
    var h = reportCss();
    h += '<div class="pf" data-rfd="1" data-rfd-report="1" data-rfd-print="portal">';
    h += '<header class="pf-head" data-rfd-letterhead="1"><div class="pf-co">CORRO CONSTRUCTION DEVELOPMENT AND TRADE CORPORATION</div>'
      + '<div class="pf-addr">15 First Street, La Guardia, Lahug, Cebu City<br>(032) 324 1790<br>admin@corcondev.com</div></header>';
    h += '<div class="pf-title">REQUEST FOR DISBURSEMENT</div>';
    h += '<div class="pf-sub">' + esc(rec.no || "Not filed") + " · " + esc(kindWord)
      + " · " + esc(rec.from || "") + " to " + esc(rec.to || "")
      + " · " + esc(rec.status || "Draft") + "</div>";
    if (approved) {
      h += '<div class="rfd-stamp" data-pay-pill="approved" data-rfd-approved="1" data-rfd-stamp="approved" data-pay-approval="approved">'
        + "<div>APPROVED by Jeffrey James Corro" + (stampWhen ? ", " + esc(stampWhen) : "") + "</div>"
        + '<div class="pay-approval-mark">APPROVED BY JEFFREY JAMES CORRO</div>'
        + (when ? '<div class="when">' + esc(when.text) + "</div>" : "")
        + "</div>";
    }
    if (runLine(rec)) h += '<p style="margin:6px 0 0">' + esc(runLine(rec)) + "</p>";
    h += '<table class="pf-t rfd-totals" data-rfd-totals="1"><tbody>';
    [["Gross", rec.gross], ["Deductions", rec.ded], ["Net", rec.net], ["Cash", rec.cash], ["BDO (ATM)", rec.bdo], ["Other banks", rec.other]].forEach(function (pair) {
      h += '<tr><td class="k">' + esc(pair[0]) + '</td><td class="num">' + esc(peso(pair[1])) + "</td></tr>";
    });
    Object.keys(rec.byBank || {}).sort().forEach(function (bank) {
      h += '<tr><td class="k">' + esc(bank) + '</td><td class="num">' + esc(peso(rec.byBank[bank])) + "</td></tr>";
    });
    h += "</tbody></table>";
    h += '<table class="pf-t rfd-payees"><thead><tr><th>Employee</th><th>Method</th><th class="num">Cash</th><th class="num">BDO</th><th class="num">Other</th><th class="num">Net</th><th>Project(s)</th></tr></thead><tbody>';
    (rec.payees || []).forEach(function (p) {
      h += '<tr class="rfd-row"><td>' + esc(p.name || "—") + (p.empNo ? " · " + esc(p.empNo) : "") + "</td><td>"
        + esc(p.methodLabel || methodLabel(p.method)) + (p.bank ? " · " + esc(p.bank) : "") + "</td>"
        + '<td class="num">' + esc(peso(p.cash)) + "</td>"
        + '<td class="num">' + esc(peso(p.bdo)) + "</td>"
        + '<td class="num">' + esc(peso(p.other)) + "</td>"
        + '<td class="num">' + esc(peso(p.net)) + "</td>"
        + "<td>" + esc(projectsText(p) || "—") + "</td></tr>";
    });
    h += "</tbody></table>";
    if (approved) {
      var img = showSig
        ? '<img class="pay-approval-sig" src="' + esc(sig) + '" alt="E-signature of ' + esc(rec.approvedBy || "Jeffrey James M. Corro") + '">'
        : "";
      var cap = esc(rec.approvedBy || "Jeffrey James M. Corro");
      if (when) cap += "<br>" + esc(when.text);
      h += '<section class="rfd-signoff" data-rfd-signoff="1"><table class="pf-sign"><tr>'
        + '<td class="who">Prepared by</td><td class="who">Approved by</td></tr><tr>'
        + '<td class="ink">&nbsp;</td>'
        + '<td class="ink" data-rfd-approved-by="1">' + img + "</td></tr><tr>"
        + '<td><span class="nm">Name and date</span></td>'
        + "<td><span class=\"nm\">" + cap + "</span></td></tr></table></section>";
    } else if (rec.status === FOR_APPROVAL) {
      h += '<p class="rfd-waiting" data-rfd-waiting="1">For approval. The approver signature is not on this copy yet.</p>';
    }
    h += "</div>";
    return h;
  }

  function moneyRow(label, amount) {
    return "<tr><td>" + esc(label) + '</td><td class="num">' + esc(peso(amount)) + "</td></tr>";
  }

  function dataUrlBytes(url) {
    var raw = str(url).trim();
    var comma = raw.indexOf(",");
    if (raw.slice(0, 5).toLowerCase() !== "data:" || comma < 0) return null;
    var meta = raw.slice(5, comma);
    if (!/;base64/i.test(meta)) return null;
    var b64 = raw.slice(comma + 1).replace(/\s/g, "");
    var bytes;
    if (typeof Buffer !== "undefined") bytes = Uint8Array.from(Buffer.from(b64, "base64"));
    else {
      var bin = atob(b64);
      bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    }
    return { mime: (meta.split(";")[0] || "").trim().toLowerCase(), bytes: bytes };
  }

  async function pdfBytes(rec, signature, PDFLib) {
    var lib = PDFLib || (typeof globalThis !== "undefined" ? globalThis.PDFLib : null);
    if (!lib || !lib.PDFDocument) throw new Error("PDF library is not loaded.");
    rec = rec || {};
    var doc = await lib.PDFDocument.create();
    var font = await doc.embedFont(lib.StandardFonts.Helvetica);
    var bold = await doc.embedFont(lib.StandardFonts.HelveticaBold);
    var page = doc.addPage([612, 792]);
    var y = 750;
    function draw(text, size, useBold) {
      if (y < 72) {
        page = doc.addPage([612, 792]);
        y = 750;
      }
      page.drawText(str(text).replace(/[^\x20-\x7E]/g, " ").slice(0, 110), { x: 48, y: y, size: size || 11, font: useBold ? bold : font });
      y -= (size || 11) + 6;
    }
    draw("REQUEST FOR DISBURSEMENT", 16, true);
    draw((rec.no || "Not filed") + "  ·  " + kindName(rec.payKind), 12, true);
    draw((rec.from || "") + " to " + (rec.to || "") + "  ·  " + (rec.status || ""), 11, false);
    if (runLine(rec)) draw(runLine(rec), 10, false);
    y -= 6;
    draw("Gross " + pesoPlain(rec.gross) + "    Deductions " + pesoPlain(rec.ded) + "    Net " + pesoPlain(rec.net), 11, true);
    draw("Cash " + pesoPlain(rec.cash) + "    BDO (ATM) " + pesoPlain(rec.bdo) + "    Other banks " + pesoPlain(rec.other), 11, false);
    Object.keys(rec.byBank || {}).sort().forEach(function (bank) {
      draw(bank + " " + pesoPlain(rec.byBank[bank]), 10, false);
    });
    y -= 6;
    (rec.payees || []).forEach(function (p) {
      var method = (p.methodLabel || methodLabel(p.method)) + (p.bank ? " " + p.bank : "");
      draw((p.name || "Employee") + "  " + method + "  cash " + pesoPlain(p.cash) + "  net " + pesoPlain(p.net), 9, false);
    });
    var sig = str(signature || rec.signatureStamp).trim();
    var image = dataUrlBytes(sig);
    if (image && rec.pdfIncludesSignature) {
      y -= 8;
      draw("APPROVED " + (rec.approvedBy || ""), 11, true);
      try {
        var embedded = image.mime.indexOf("png") >= 0 ? await doc.embedPng(image.bytes) : await doc.embedJpg(image.bytes);
        if (y < 100) {
          page = doc.addPage([612, 792]);
          y = 750;
        }
        page.drawImage(embedded, { x: 48, y: y - 42, width: 120, height: 36 });
        y -= 52;
      } catch (e) {
        draw("E-signature on file", 10, false);
      }
    }
    return await doc.save();
  }

  return {
    SERIES: SERIES,
    DUP_CODE: DUP_CODE,
    FOR_APPROVAL: FOR_APPROVAL,
    normalizeMethod: normalizeMethod,
    methodLabel: methodLabel,
    kindName: kindName,
    choiceOf: choiceOf,
    payoutOf: payoutOf,
    splitNet: splitNet,
    applyLine: applyLine,
    partsOf: partsOf,
    totals: totals,
    screenHtml: screenHtml,
    formatNo: formatNo,
    parseNo: parseNo,
    sameNo: sameNo,
    nextNumber: nextNumber,
    guardSeriesWrite: guardSeriesWrite,
    sync: sync,
    preview: preview,
    conflictForWrite: conflictForWrite,
    printHtml: printHtml,
    pdfBytes: pdfBytes,
    peso: peso,
  };
});
