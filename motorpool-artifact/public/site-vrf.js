/* Site VRF requests — decided here, not in the Corro Materials web app (2026-11-27).
 * Jeffrey: "can you find a way to connect the request to the portal of motorpool so that motorpool will not have to
 * open the webapp?" Sites file VRFs on their PSRF; this card lists the ones waiting for motorpool, and approving sends
 * the decision through /.netlify/functions/site-vrf to the web app, which does the rest (P.O. form to the station,
 * Fuel Withdrawal Slip, cash desks). A Fuel reserve approval then opens Fuel → dispense with the litres filled in, so
 * the drums' stock is taken off the motorpool's own way.
 * Needs the page's el(), toast(), peso(), go() and S. */
(function () {
  "use strict";
  var API = "/.netlify/functions/site-vrf";
  var ROUTES = [
    ["P.O.", "P.O. — P.O. form to the fuel station"],
    ["Fuel reserve", "Fuel reserve — diesel from our drums (withdrawal slip)"],
    ["GCash", "GCash desk"],
    ["Petty Cash", "Petty Cash desk"],
    ["Cash", "Cash — either desk"]
  ];
  var SUPPLIERS = null;

  function getJson(q) {
    return fetch(API + q, { credentials: "include", headers: { accept: "application/json" } }).then(function (r) {
      return r.json().then(function (b) { if (!r.ok || !b.ok) throw new Error(b.error || ("answer " + r.status)); return b; });
    });
  }
  function postJson(body) {
    return fetch(API, { method: "POST", credentials: "include", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (b) { if (!r.ok || !b.ok) throw new Error(b.error || ("answer " + r.status)); return b; }); });
  }
  function unitOf(text) {
    var m = String(text || "").toUpperCase().match(/\b([A-Z]{2,3})\s*-?\s*(\d{2})\b/);
    return m ? (m[1] + "-" + m[2]) : "";
  }
  function odoOf(text) {
    var m = String(text || "").match(/ODO[:\s]*([\d,.]+)/i);
    return m ? m[1].replace(/,/g, "") : "";
  }
  function driverOf(text) {
    var m = String(text || "").match(/Driver[:\s]*([^/]+)/i);
    return m ? m[1].trim() : "";
  }

  function card() {
    var c = el("div", "card");
    var hd = el("div", "hd");
    hd.appendChild(el("h3", null, "Site VRF requests"));
    hd.appendChild(el("span", "note", "VRFs the sites filed on their PSRF. Decide them here — the web app makes the P.O. form, the withdrawal slip or the cash-desk item."));
    c.appendChild(hd);
    var bd = el("div", "bd");
    bd.appendChild(el("div", "hint", "Loading…"));
    c.appendChild(bd);
    var sel = {}, data = null, me = "";

    function load() {
      getJson("?view=queue").then(function (b) { data = b.data || {}; me = b.me || ""; draw(); })
        .catch(function (e) { bd.innerHTML = ""; bd.appendChild(el("div", "banner warn", "Site VRFs could not be loaded: " + e.message)); });
    }

    function lineOf(row) {
      var out = null;
      (data.psrfs || []).forEach(function (p) { (p.lines || []).forEach(function (l) { if (String(l.row) === String(row)) out = { p: p, l: l }; }); });
      return out;
    }

    function draw() {
      bd.innerHTML = "";
      var ps = data.psrfs || [];
      if (!me) bd.appendChild(el("div", "banner warn", "You are signed in without a name (shared passcode). Sign in with your own account to decide — the decision carries your name."));
      if (!ps.length) { bd.appendChild(el("div", "hint", "No site VRF is waiting. New ones appear here as the sites file them.")); return; }
      ps.forEach(function (p) {
        var box = el("div"); box.style.cssText = "border-top:1px solid var(--line,#ddd);padding:8px 0";
        var h = el("div"); h.style.cssText = "display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap";
        h.appendChild(el("b", null, "PSRF " + p.psrf));
        h.appendChild(el("span", "hint", [p.project, p.reqby, p.date].filter(Boolean).join(" · ")));
        box.appendChild(h);
        (p.lines || []).forEach(function (l) {
          var r = el("label"); r.style.cssText = "display:flex;gap:8px;align-items:center;padding:4px 0;cursor:pointer";
          var cb = el("input"); cb.type = "checkbox"; cb.checked = !!sel[l.row];
          cb.addEventListener("change", function () { if (cb.checked) sel[l.row] = 1; else delete sel[l.row]; drawActions(); });
          r.appendChild(cb);
          var t = el("div"); t.style.flex = "1";
          t.appendChild(el("div", null, l.item));
          if (l.note) t.appendChild(el("div", "hint", l.note));
          t.appendChild(el("div", "hint", (l.qtyText || l.qty) + " " + (l.unit || "") + " · " + (l.status || "Pending")));
          r.appendChild(t);
          var q = el("input"); q.type = "number"; q.min = "0"; q.step = "any"; q.className = "mono"; q.style.width = "90px";
          q.value = String(l.apprQty || l.qty || ""); q.title = "Approved quantity"; q.id = "svq_" + l.row;
          q.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); });
          r.appendChild(q);
          box.appendChild(r);
        });
        bd.appendChild(box);
      });
      var act = el("div"); act.id = "svAct"; act.style.marginTop = "10px";
      bd.appendChild(act);
      drawActions();
    }

    function drawActions() {
      var act = bd.querySelector("#svAct"); if (!act) return;
      act.innerHTML = "";
      var rows = Object.keys(sel);
      if (!rows.length) { act.appendChild(el("div", "hint", "Tick the lines to decide.")); return; }
      var first = lineOf(rows[0]), proj = first ? first.p.project : "";
      var remembered = (data.routes || {})[proj] || null;
      var payDefault = remembered ? ({ PO: "P.O.", GC: "GCash", PC: "Petty Cash" }[remembered.to] || "P.O.") : "P.O.";
      var row = el("div"); row.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center";
      row.appendChild(el("span", "hint", "Paid by"));
      var pay = el("select");
      ROUTES.forEach(function (x) { var o = new Option(x[1], x[0]); if (x[0] === payDefault) o.selected = true; pay.appendChild(o); });
      row.appendChild(pay);
      var sup = el("input"); sup.placeholder = "Fuel station (Supplier List)"; sup.setAttribute("list", "svSupList"); sup.style.minWidth = "220px";
      if (remembered && remembered.supplier) sup.value = remembered.supplier;
      var dl = el("datalist"); dl.id = "svSupList";
      row.appendChild(sup); row.appendChild(dl);
      function syncSup() { sup.style.display = pay.value === "P.O." ? "" : "none"; if (pay.value === "P.O." && !SUPPLIERS) loadSuppliers(dl); else if (SUPPLIERS) fillSup(dl); }
      pay.addEventListener("change", syncSup); syncSup();
      act.appendChild(row);
      var btns = el("div"); btns.style.cssText = "display:flex;gap:8px;margin-top:8px;flex-wrap:wrap";
      [["Approved", "Approve " + rows.length, "btn pri"], ["On Hold", "Hold", "btn"], ["Rejected", "Reject", "btn"]].forEach(function (b) {
        var x = el("button", b[2], b[1]);
        x.addEventListener("click", function () { decide(b[0], pay.value, sup.value.trim(), x); });
        btns.appendChild(x);
      });
      act.appendChild(btns);
      if (me) act.appendChild(el("div", "hint", "Decided as " + me + "."));
    }

    function fillSup(dl) { dl.innerHTML = ""; (SUPPLIERS || []).forEach(function (n) { dl.appendChild(new Option(n, n)); }); }
    function loadSuppliers(dl) {
      SUPPLIERS = [];
      getJson("?view=suppliers").then(function (b) { SUPPLIERS = b.data || []; fillSup(dl); }).catch(function () { SUPPLIERS = null; });
    }

    function decide(decision, payBy, supplier, btn) {
      var rows = Object.keys(sel).map(Number);
      var qtys = rows.map(function (r) { var q = document.getElementById("svq_" + r); return q ? q.value : ""; });
      var route = decision === "Approved" ? { payBy: payBy, supplier: payBy === "P.O." ? supplier : "" } : null;
      if (route && route.payBy === "P.O." && !route.supplier) { toast("Paid by P.O.: name the fuel station."); return; }
      if (decision === "Approved" && !confirm("Approve " + rows.length + " VRF line(s), paid by " + payBy + (route && route.supplier ? (" to " + route.supplier) : "") + "?")) return;
      var picked = rows.map(function (r, i) { var x = lineOf(r); if (x) x.litres = Number(qtys[i]) || Number(x.l.apprQty) || Number(x.l.qty) || 0; return x; }).filter(Boolean);
      btn.disabled = true; btn.textContent = "Saving…";
      postJson({ action: "decide", rows: rows, decision: decision, qtys: qtys, route: route }).then(function (b) {
        var res = b.data || {};
        var msg = (res.count || rows.length) + " VRF line(s) " + String(res.decision || decision).toLowerCase() + ".";
        if (res.toPo && res.toPo.pofs && res.toPo.pofs.length) msg += " P.O. form " + res.toPo.pofs.join(", ") + " made for Finance.";
        if (res.desk) msg += " Sent to the " + (res.desk === "GC" ? "GCash" : "Petty Cash") + " desk.";
        if (res.toPoError) msg += " Not on P.O.: " + res.toPoError;
        toast(msg);
        sel = {};
        if (res.slips && res.slips.length) { showSlips(res.slips, picked); return; }
        load();
      }).catch(function (e) {
        btn.disabled = false; btn.textContent = decision === "Approved" ? "Approve" : decision;
        toast(/timed? ?out|502|504/i.test(e.message) ? "The web app is still working on it — reload in a minute before trying again." : e.message);
      });
    }

    /* Fuel reserve: the slip is made; take the litres off the drums with the portal's own dispense step */
    function showSlips(slips, picked) {
      bd.innerHTML = "";
      bd.appendChild(el("div", "banner info", "Issued from the fuel reserve — no P.O. Record each dispense so the litres come off the drums."));
      slips.forEach(function (s) {
        var box = el("div"); box.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:6px 0;border-top:1px solid var(--line,#ddd)";
        box.appendChild(el("b", null, s.slip));
        box.appendChild(el("span", "hint", "PSRF " + s.psrf + " · " + s.project));
        if (s.form) { var a = el("a", "btn", "Open slip"); a.href = s.form; a.target = "_blank"; a.rel = "noopener"; box.appendChild(a); }
        picked.filter(function (x) { return x.p.psrf === s.psrf; }).forEach(function (x) {
          var txt = x.l.item + " " + (x.l.note || "");
          var litres = x.litres;
          var b = el("button", "btn pri", "Record dispense — " + (unitOf(txt) || "unit?") + ", " + litres + " L");
          b.addEventListener("click", function () {
            if (typeof window.siteVrfDispense === "function")
              window.siteVrfDispense({ unit: unitOf(txt), litres: litres, odo: odoOf(txt), operator: driverOf(txt), ref: s.slip + " · PSRF " + s.psrf, project: "" });
          });
          box.appendChild(b);
        });
        bd.appendChild(box);
      });
      var again = el("button", "btn", "Back to the list"); again.addEventListener("click", load); bd.appendChild(again);
    }

    load();
    return c;
  }

  window.SiteVrf = { card: card };
})();
