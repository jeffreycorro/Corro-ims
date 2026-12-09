/* Site requests → motorpool VRFs (2026-11-28). Jeffrey: "it is me who will approve the site vrf" — "so motorpool has
 * to make the vrf". Sites file VRF requests on their PSRF (Corro Materials web app). Motorpool sees them here on New VRF,
 * presses "Make VRF" (the form fills itself in, source PSRF + number), and sends it. Jeffrey approves it in Office →
 * Approvals as any VRF; that approval settles the site's PSRF lines in the web app with the route motorpool chose:
 * P.O. form to the station, Fuel Withdrawal Slip (FUEL RESERVE lines — the approved VRF itself takes the litres off
 * the drums), or the GCash / Petty Cash desk.
 * Talks to /.netlify/functions/site-vrf. The page calls SiteVrf.init() with el, toast, go,
 * blankVrfDraft, esc and getS before the first paint — those helpers live inside the
 * page function and are not visible from this file. */
(function () {
  "use strict";
  var API = "/.netlify/functions/site-vrf";
  var ROUTES = [
    ["P.O.", "P.O. — P.O. form to the fuel station"],
    ["Fuel reserve", "Fuel reserve — from our drums (withdrawal slip)"],
    ["GCash", "GCash desk"],
    ["Petty Cash", "Petty Cash desk"],
    ["Cash", "Cash — either desk"],
    /* the third out (vrf-orf.js, 2026-12-09): an ORF for the office, filed when Jeffrey approves */
    ["ORF — Cash", "ORF — Cash (the office picks Petty Cash, GCash or DV)"],
    ["ORF — Check", "ORF — Check"]
  ];
  var SUPPLIERS = null;
  var SUPPLIERS_LOADING = false;
  /* Selects on the open Site requests card. draw() replaces this list. */
  var stationSelects = [];
  /* Page helpers. init() fills these before New VRF paints. Calling one that
     was not handed over throws the same kind of ReferenceError a bare name
     would, instead of reading a global that is not there. */
  var deps = { el: null, toast: null, go: null, blankVrfDraft: null, esc: null, getS: null };
  function init(next) {
    next = next || {};
    ["el", "toast", "go", "blankVrfDraft", "esc", "getS"].forEach(function (key) {
      if (typeof next[key] === "function") deps[key] = next[key];
    });
  }
  function missing(name) { throw new ReferenceError(name + " is not defined"); }
  function el(t, c, txt) {
    if (typeof deps.el !== "function") missing("el");
    return deps.el(t, c, txt);
  }
  function toast(msg) {
    if (typeof deps.toast !== "function") missing("toast");
    return deps.toast(msg);
  }
  function go(v) {
    if (typeof deps.go !== "function") missing("go");
    return deps.go(v);
  }
  function blankVrfDraft() {
    if (typeof deps.blankVrfDraft !== "function") missing("blankVrfDraft");
    return deps.blankVrfDraft();
  }
  function esc(s) {
    if (typeof deps.esc !== "function") missing("esc");
    return deps.esc(s);
  }
  function pageState() {
    if (typeof deps.getS !== "function") missing("S");
    return deps.getS();
  }

  function req(method, q, body) {
    return fetch(API + (q || ""), { method: method, credentials: "include",
      headers: body ? { "content-type": "application/json", accept: "application/json" } : { accept: "application/json" },
      body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (b) { if (!r.ok || !b.ok) throw new Error(b.error || ("answer " + r.status)); return b; }); });
  }
  function unitOf(text) { var m = String(text || "").toUpperCase().match(/\b([A-Z]{2,3})\s*-?\s*(\d{2})\b/); return m ? (m[1] + "-" + m[2]) : ""; }
  function odoOf(text) { var m = String(text || "").match(/ODO[:\s]*([\d,.]+)/i); return m ? m[1].replace(/,/g, "") : ""; }
  function driverOf(text) { var m = String(text || "").match(/Driver[:\s]*([^/]+)/i); return m ? m[1].trim() : ""; }
  function fuelCat(text) {
    var t = String(text || "").toLowerCase();
    if (/diesel|diel/.test(t)) return "Fuel — Diesel";
    if (/gasoline|unleaded|premium/.test(t)) return "Fuel — Gasoline";
    return /fuel/.test(t) ? "Fuel — Diesel" : "";
  }

  /* the New VRF form, filled in from the site's lines */
  function make(p, lines, route) {
    if (typeof deps.blankVrfDraft !== "function") { toast("Reload the page — the VRF form did not load."); return; }
    var d = blankVrfDraft(), txt = lines.map(function (l) { return l.item + " " + (l.note || ""); }).join(" ");
    d.veh = unitOf(txt); d.driver = driverOf(txt); d.odo = odoOf(txt);
    d.purpose = "Site request PSRF " + p.psrf + " (" + p.project + ")" + (p.reqby ? (" — " + p.reqby) : "");
    d.source = "PSRF"; d.sourceNo = p.psrf;
    d.lines = lines.map(function (l) {
      var t = l.item + " " + (l.note || ""), cat = fuelCat(t), q = Number(l.apprQty || l.qty) || 1;
      var line = { cat: cat, item: l.item, supplier: "", qty: String(q), unit: cat ? "liters" : (l.unit || "pc"), price: "", liters: cat ? String(q) : "", work: "", remarks: l.note || "" };
      if (cat && route.payBy === "Fuel reserve") { line.supplier = "FUEL RESERVE"; line.work = "FUEL-RES"; }
      else if (cat && route.payBy === "P.O.") { line.supplier = route.supplier || ""; line.work = "FUEL-STN"; }
      return line;
    });
    if (route.payBy === "Fuel reserve") d.work = "FUEL-RES"; else if (route.payBy === "P.O.") d.work = "FUEL-STN";
    /* travels with the request; Approve / Reject settle the site's lines (siteVrfSettle) */
    d.site = { psrf: p.psrf, project: p.project, rows: lines.map(function (l) { return Number(l.row); }),
               qtys: lines.map(function (l) { return String(Number(l.apprQty || l.qty) || ""); }), route: route };
    pageState().draft = d;
    toast("PSRF " + p.psrf + " is on the form — add the price, check it, then send it for approval.");
    if (typeof deps.go === "function") go("vrf");
  }

  function card() {
    var c = el("div", "card");
    var hd = el("div", "hd");
    hd.appendChild(el("h3", null, "Site requests"));
    hd.appendChild(el("span", "note", "VRF requests the sites filed on their PSRF. Make each into a VRF here; Jeffrey approves it."));
    c.appendChild(hd);
    var bd = el("div", "bd");
    bd.appendChild(el("div", "hint", "Loading…"));
    c.appendChild(bd);

    req("GET", "?view=queue").then(function (b) { draw(b.data || {}); })
      .catch(function (e) { bd.innerHTML = ""; bd.appendChild(el("div", "banner warn", "Site requests could not be loaded: " + e.message)); });

    function draw(data) {
      bd.innerHTML = "";
      stationSelects = [];
      var ps = data.psrfs || [];
      if (!ps.length) { bd.appendChild(el("div", "hint", "No site request is waiting.")); return; }
      ps.forEach(function (p) {
        var box = el("div"); box.style.cssText = "border-top:1px solid var(--line,#ddd);padding:8px 0";
        var h = el("div"); h.style.cssText = "display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap";
        h.appendChild(el("b", null, "PSRF " + p.psrf));
        h.appendChild(el("span", "hint", [p.project, p.reqby, p.date].filter(Boolean).join(" · ")));
        box.appendChild(h);
        var picks = [];
        (p.lines || []).forEach(function (l) {
          var r = el("label"); r.style.cssText = "display:flex;gap:8px;align-items:center;padding:4px 0;cursor:pointer";
          var cb = el("input"); cb.type = "checkbox"; cb.checked = true; picks.push({ cb: cb, l: l });
          r.appendChild(cb);
          var t = el("div"); t.style.flex = "1";
          t.appendChild(el("div", null, l.item));
          if (l.note) t.appendChild(el("div", "hint", l.note));
          t.appendChild(el("div", "hint", (l.qtyText || l.qty) + " " + (l.unit || "")));
          r.appendChild(t);
          box.appendChild(r);
        });
        var remembered = (data.routes || {})[p.project] || null;
        var payDefault = remembered ? ({ PO: "P.O.", GC: "GCash", PC: "Petty Cash" }[remembered.to] || "P.O.") : "P.O.";
        var row = el("div"); row.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:6px";
        row.appendChild(el("span", "hint", "Paid by"));
        var pay = el("select");
        ROUTES.forEach(function (x) { var o = new Option(x[1], x[0]); if (x[0] === payDefault) o.selected = true; pay.appendChild(o); });
        row.appendChild(pay);
        /* P.O. fuel station: only the Supplier List names loadSuppliers() fetched. */
        var sup = el("select");
        sup.setAttribute("data-sv-station", "1");
        sup.setAttribute("aria-label", "Fuel station");
        sup.style.minWidth = "220px";
        if (remembered && remembered.supplier) sup.setAttribute("data-remembered", String(remembered.supplier));
        stationSelects.push(sup);
        fillStationSelect(sup);
        row.appendChild(sup);
        var stationHint = el("span", "hint", "Not listed? Ask Procurement to add it to the Supplier List.");
        row.appendChild(stationHint);
        function syncSup() {
          var show = pay.value === "P.O.";
          sup.style.display = show ? "" : "none";
          stationHint.style.display = show ? "" : "none";
          if (show) loadSuppliers();
        }
        pay.addEventListener("change", syncSup); syncSup();
        var mk = el("button", "btn pri", "Make VRF");
        mk.addEventListener("click", function () {
          var lines = picks.filter(function (x) { return x.cb.checked; }).map(function (x) { return x.l; });
          if (!lines.length) { toast("Tick at least one line."); return; }
          if (pay.value === "P.O." && !String(sup.value || "").trim()) { toast("Paid by P.O.: name the fuel station."); return; }
          make(p, lines, { payBy: pay.value, supplier: pay.value === "P.O." ? String(sup.value || "").trim() : "" });
        });
        row.appendChild(mk);
        box.appendChild(row);
        bd.appendChild(box);
      });
    }
    return c;
  }

  function stationName(n) {
    return typeof n === "string" ? n.trim() : "";
  }
  function stationKey(raw) {
    return String(raw == null ? "" : raw).trim().toLowerCase();
  }
  /* Placeholder until the list arrives, then only those names. An empty list
     stays empty — staff cannot type a station that Procurement has not added. */
  function fillStationSelect(sel) {
    var want = stationKey(sel.getAttribute("data-remembered") || "");
    while (sel.options.length) sel.remove(0);
    if (SUPPLIERS == null) {
      sel.appendChild(new Option("Loading stations…", ""));
      sel.value = "";
      return;
    }
    if (!SUPPLIERS.length) {
      sel.appendChild(new Option("No stations on Supplier List — ask Procurement", ""));
      sel.value = "";
      return;
    }
    sel.appendChild(new Option("— pick fuel station —", ""));
    var matched = "";
    SUPPLIERS.forEach(function (name) {
      sel.appendChild(new Option(name, name));
      if (!matched && want && stationKey(name) === want) matched = name;
    });
    sel.value = matched;
  }
  function fillStationSelects() {
    var kept = [];
    for (var i = 0; i < stationSelects.length; i++) {
      var sel = stationSelects[i];
      if (!sel || !sel.parentNode) continue;
      kept.push(sel);
      fillStationSelect(sel);
    }
    if (typeof document !== "undefined" && document.querySelectorAll) {
      var nodes = document.querySelectorAll("select[data-sv-station]");
      for (var j = 0; j < nodes.length; j++) {
        if (kept.indexOf(nodes[j]) >= 0) continue;
        if (!nodes[j].parentNode) continue;
        kept.push(nodes[j]);
        fillStationSelect(nodes[j]);
      }
    }
    stationSelects = kept;
  }
  function loadSuppliers() {
    if (SUPPLIERS) { fillStationSelects(); return; }
    if (SUPPLIERS_LOADING) return;
    SUPPLIERS_LOADING = true;
    req("GET", "?view=suppliers").then(function (b) {
      var data = b && Array.isArray(b.data) ? b.data : [];
      var names = [];
      data.forEach(function (n) {
        var name = stationName(n);
        if (name) names.push(name);
      });
      SUPPLIERS = names;
      SUPPLIERS_LOADING = false;
      fillStationSelects();
    }).catch(function () {
      SUPPLIERS = null;
      SUPPLIERS_LOADING = false;
    });
  }

  /* The request was saved: hold the site's lines for this VRF / RSV so no one decides them twice. */
  function held(site, no) {
    if (!site || !site.rows || !site.rows.length || !no) return Promise.resolve(null);
    return req("POST", "", { action: "hold", rows: site.rows, mpVrf: String(no) }).catch(function (e) {
      toast("The site's PSRF " + site.psrf + " was not marked in the web app: " + e.message);
    });
  }
  /* Jeffrey approved (or rejected): settle the site's lines with the route motorpool chose. */
  function settle(site, decision, vrfNo) {
    if (!site || !site.rows || !site.rows.length) return Promise.resolve(null);
    return req("POST", "", { action: "decide", rows: site.rows, decision: decision, qtys: site.qtys || [],
      route: decision === "Approved" ? site.route : null, mpVrf: decision === "Approved" ? String(vrfNo || "") : "" })
      .then(function (b) {
        var r = b.data || {}, msg = "PSRF " + site.psrf + " " + String(r.decision || decision).toLowerCase() + " in the web app";
        if (r.toPo && r.toPo.pofs && r.toPo.pofs.length) msg += " — P.O. form " + r.toPo.pofs.join(", ");
        if (r.slips && r.slips.length) msg += " — withdrawal slip " + r.slips.map(function (x) { return x.slip; }).join(", ");
        if (r.desk) msg += " — " + (r.desk === "GC" ? "GCash" : "Petty Cash") + " desk";
        toast(msg + ".");
        return r;
      })
      .catch(function (e) { toast("Approved here, but the site's PSRF " + site.psrf + " was not updated in the web app: " + e.message); });
  }

  window.SiteVrf = { init: init, card: card, held: held, settle: settle };
})();
