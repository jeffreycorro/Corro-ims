/**
 * Manila clock stamps for VRF audit times.
 * YYYY-MM-DDTHH:MM:SS+08:00 at the moment of the action.
 * Display is Manila wall time. A date-only value stays a date.
 * Works in the browser (window.ManilaStamp) and under node.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ManilaStamp = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var OFFSET = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
  var NAIVE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?$/;
  var DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

  function parts(date) {
    var fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    var out = {};
    fmt.formatToParts(date || new Date()).forEach(function (p) {
      if (p.type !== "literal") out[p.type] = p.value;
    });
    if (out.hour === "24") out.hour = "00";
    return out;
  }

  function stamp(date) {
    var p = parts(date || new Date());
    return p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute + ":" + p.second + "+08:00";
  }

  function clockLabel(year, month, day, hour, minute, withTime) {
    var mo = MONTHS[Number(month) - 1];
    var d = Number(day);
    if (!mo || !(d >= 1 && d <= 31) || !/^\d{4}$/.test(String(year))) return "";
    var text = mo + " " + d + ", " + year;
    if (!withTime) return text;
    var h = Number(hour);
    var mins = Number(minute);
    if (!isFinite(h) || h < 0 || h > 23 || !isFinite(mins) || mins < 0 || mins > 59) return text;
    var ampm = h >= 12 ? "PM" : "AM";
    var h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return text + " " + h12 + ":" + String(mins).padStart(2, "0") + " " + ampm;
  }

  function hasClock(value) {
    return /T\d{2}:\d{2}:\d{2}/.test(String(value == null ? "" : value));
  }

  function formatWhen(value) {
    var s = String(value == null ? "" : value).trim();
    if (!s || /^invalid date$/i.test(s)) return "";
    var day = DAY.exec(s);
    if (day) return clockLabel(day[1], day[2], day[3], null, null, false) || s;
    var full = OFFSET.exec(s);
    if (full) {
      if (full[6] === "+08:00") return clockLabel(full[1], full[2], full[3], full[4], full[5], true) || s;
      var parsed = Date.parse(s);
      if (!isFinite(parsed)) return clockLabel(full[1], full[2], full[3], null, null, false) || s;
      var p = parts(new Date(parsed));
      return clockLabel(p.year, p.month, p.day, p.hour, p.minute, true) || s;
    }
    var naive = NAIVE.exec(s);
    if (naive) return clockLabel(naive[1], naive[2], naive[3], naive[4], naive[5], true) || s;
    var prefix = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (prefix) return clockLabel(prefix[1], prefix[2], prefix[3], null, null, false) || s;
    return s;
  }

  function joinLine(label, by, whenShown) {
    var bits = [];
    if (label) bits.push(String(label));
    if (by) bits.push(String(by));
    if (whenShown) bits.push(whenShown);
    return bits.join(" · ");
  }

  function addRow(rows, label, by, when) {
    var shown = formatWhen(when);
    var who = String(by || "").trim();
    if (!shown && !who) return;
    rows.push({
      label: label,
      by: who,
      when: shown,
      text: joinLine(label, who, shown),
    });
  }

  function auditWhen(n) {
    if (!n) return "";
    if (hasClock(n.at)) return n.at;
    if (n.atTime) return n.atTime;
    return n.at || "";
  }

  function auditLabel(n) {
    var field = String(n.field || "Edit");
    var from = n.from == null || n.from === "" ? "" : String(n.from);
    var to = n.to == null || n.to === "" ? "" : String(n.to);
    if (from || to) return field + " " + (from || "—") + " → " + (to || "—");
    return field;
  }

  function hasField(list, test) {
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i] && test(String(list[i].field || ""))) return true;
    }
    return false;
  }

  function trail(rec) {
    rec = rec || {};
    var rows = [];
    var audit = Array.isArray(rec.audit) ? rec.audit : [];
    addRow(rows, "Created", rec.createdBy, rec.createdAt || rec.date || "");
    if (rec.submittedAt) addRow(rows, "Submitted", rec.submittedBy || rec.createdBy || rec.requestedBy, rec.submittedAt);
    var chk = rec.encoderChecklist;
    if (chk && (chk.at || chk.atTime || chk.by)) addRow(rows, "Encoder checklist", chk.by, chk.atTime || chk.at);
    audit.forEach(function (n) {
      if (!n || !n.field) return;
      addRow(rows, auditLabel(n), n.by, auditWhen(n));
    });
    if (rec.approvedAt || rec.approvedAtTime || rec.approvedBy) {
      addRow(rows, "Approved", rec.approvedBy, rec.approvedAtTime || rec.approvedAt);
    }
    if (rec.liquidatedAt || rec.liquidatedAtTime) {
      addRow(rows, "Liquidated", rec.liquidatedBy, rec.liquidatedAtTime || rec.liquidatedAt);
    }
    var liq = rec.liq;
    if (liq && (liq.at || liq.atTime)) addRow(rows, "Liquidation proof", liq.by, liq.atTime || liq.at);
    if (rec.varianceApprovedAt || rec.varianceApprovedAtTime || rec.varianceApprovedBy) {
      addRow(rows, "Variance approved", rec.varianceApprovedBy, rec.varianceApprovedAtTime || rec.varianceApprovedAt);
    }
    if (rec.varianceAt || rec.varianceAtTime || rec.varianceBy) {
      addRow(rows, "Variance", rec.varianceBy, rec.varianceAtTime || rec.varianceAt);
    }
    if ((rec.reopenedAt || rec.reopenedBy) && !hasField(audit, function (f) { return f === "reopen"; })) {
      addRow(rows, "Reopened", rec.reopenedBy, rec.reopenedAt);
    }
    if ((rec.cancelledAt || rec.cancelledAtTime || rec.cancelledBy) && !hasField(audit, function (f) { return f.indexOf("cancel") === 0; })) {
      addRow(rows, "Cancelled", rec.cancelledBy, rec.cancelledAtTime || rec.cancelledAt);
    }
    return rows;
  }

  function render(parent, rows) {
    if (!parent || !rows || !rows.length) return null;
    var doc = parent.ownerDocument;
    if (!doc || !doc.createElement) return null;
    var box = doc.createElement("div");
    box.setAttribute("data-audit-trail", "1");
    var title = doc.createElement("div");
    title.className = "k";
    title.textContent = "Audit trail";
    box.appendChild(title);
    rows.forEach(function (row) {
      var line = doc.createElement("div");
      line.setAttribute("data-audit-line", row.label || "");
      line.textContent = row.text || "";
      box.appendChild(line);
    });
    parent.appendChild(box);
    return box;
  }

  return {
    stamp: stamp,
    formatWhen: formatWhen,
    hasClock: hasClock,
    trail: trail,
    render: render,
  };
});
