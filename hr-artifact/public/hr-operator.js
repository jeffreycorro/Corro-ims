/**
 * Who is working on the shared HR login, and the Daily Manpower edit log.
 * The person is picked here. The server checks the PIN and writes the name.
 */
(function (root) {
  "use strict";

  var IDLE_MS = 30 * 60 * 1000;
  var SHARED = "hr@corroconstruction.com";
  var touchedAt = Date.now();
  var gatePromise = null;

  function manilaDate(d) {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Manila",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(d || new Date());
    } catch (e) {
      var x = d || new Date();
      return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");
    }
  }

  function due(state, now) {
    if (!state || !state.required) return false;
    if (!state.operator || !state.operator.name) return true;
    if (state.operator.day && state.operator.day !== manilaDate(now)) return true;
    var at = state.touchedAt || 0;
    if ((now ? now.getTime() : Date.now()) - at > IDLE_MS) return true;
    return false;
  }

  function post(body) {
    return fetch("/.netlify/functions/operator", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body || {}),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (json) {
        json.status = res.status;
        return json;
      });
    });
  }

  function remember(status) {
    if (status && status.operator && status.operator.name) {
      root.__hrOperator = {
        empId: status.operator.empId || "",
        name: status.operator.name,
        email: status.email || "",
        day: manilaDate(new Date()),
      };
      touchedAt = Date.now();
    } else if (status && status.required) {
      root.__hrOperator = null;
    } else if (status && !status.required) {
      root.__hrOperator = status.name || status.email
        ? { empId: "", name: status.name || status.email, email: status.email || "", personal: true, day: manilaDate(new Date()) }
        : null;
    }
    paintChip(status);
  }

  function paintChip(status) {
    var slot = root.document && root.document.getElementById("hr-operator-slot");
    if (!slot) return;
    var op = root.__hrOperator;
    if (!op || !op.name) {
      slot.innerHTML = "";
      return;
    }
    var shared = status ? status.required || status.shared : !op.personal;
    slot.innerHTML = '<span class="lbl" style="white-space:nowrap">Working as <b>' + esc(op.name) + "</b></span>"
      + (shared ? ' <button type="button" class="btn sm" id="hr-operator-switch">Switch person</button>' : "");
    var btn = root.document.getElementById("hr-operator-switch");
    if (btn) btn.onclick = function () { switchPerson(); };
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function closeGate() {
    var el = root.document && root.document.getElementById("hr-operator-gate");
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function showGate(status) {
    if (!root.document) return Promise.resolve(status);
    if (gatePromise) return gatePromise;
    gatePromise = new Promise(function (resolve) {
      function mount(people) {
        closeGate();
        var host = root.document.createElement("div");
        host.id = "hr-operator-gate";
        host.style.cssText = "position:fixed;inset:0;z-index:2147483646;background:rgba(12,18,20,.55);display:flex;align-items:center;justify-content:center;padding:20px;font-family:system-ui,sans-serif";
        var canReset = status && status.canReset;
        var options = (people || []).map(function (p) {
          return '<option value="' + esc(p.empId) + '">' + esc(p.name) + (p.hasPin ? "" : " — set a PIN") + "</option>";
        }).join("");
        host.innerHTML = '<form style="width:100%;max-width:420px;background:#fff;color:#2e2e2e;border-radius:8px;padding:22px 20px">'
          + "<h2 style=\"margin:0 0 8px;font-size:1.15rem\">Who is working?</h2>"
          + '<p style="margin:0 0 12px;color:#5b5e5e;font-size:.95rem">This desk uses one HR login. Pick your own name. The first time, choose a PIN of 4 to 8 digits. After that, enter the same PIN. It is checked on the server.</p>'
          + '<label style="display:block;font-size:.8rem;margin:8px 0 4px">Name</label>'
          + '<select id="hr-op-name" style="width:100%;min-height:40px">' + options + "</select>"
          + '<label style="display:block;font-size:.8rem;margin:8px 0 4px">PIN</label>'
          + '<input id="hr-op-pin" type="password" inputmode="numeric" autocomplete="off" style="width:100%;min-height:40px">'
          + '<label id="hr-op-again-label" style="display:none;font-size:.8rem;margin:8px 0 4px">PIN again</label>'
          + '<input id="hr-op-again" type="password" inputmode="numeric" autocomplete="off" style="display:none;width:100%;min-height:40px">'
          + '<div id="hr-op-err" style="color:#9c3131;min-height:1.2em;font-size:.85rem;margin-top:8px"></div>'
          + '<button type="submit" style="margin-top:12px;width:100%;min-height:40px">Confirm</button>'
          + (canReset ? '<button type="button" id="hr-op-reset" style="margin-top:8px;width:100%;min-height:36px">Reset this person\'s PIN</button>' : "")
          + "</form>";
        root.document.documentElement.appendChild(host);
        var form = host.querySelector("form");
        var err = host.querySelector("#hr-op-err");
        var sel = host.querySelector("#hr-op-name");
        var again = host.querySelector("#hr-op-again");
        var againLabel = host.querySelector("#hr-op-again-label");
        function selected() {
          var id = sel && sel.value;
          var hit = null;
          (people || []).forEach(function (p) { if (p.empId === id) hit = p; });
          return hit;
        }
        function syncAgain() {
          var p = selected();
          var show = p && !p.hasPin;
          again.style.display = show ? "block" : "none";
          againLabel.style.display = show ? "block" : "none";
        }
        if (sel) sel.onchange = syncAgain;
        syncAgain();
        if (!people || !people.length) {
          err.textContent = "No HR or admin names are on file yet.";
        }
        form.onsubmit = function (ev) {
          ev.preventDefault();
          var p = selected();
          if (!p) { err.textContent = "Pick your name."; return; }
          var pin = host.querySelector("#hr-op-pin").value;
          var body = { action: "confirm", empId: p.empId, pin: pin };
          if (!p.hasPin) body.pinAgain = again.value;
          err.textContent = "Checking…";
          post(body).then(function (out) {
            if (out.code === "set_pin" || out.needsPin) {
              p.hasPin = false;
              syncAgain();
              err.textContent = out.error || "Enter the PIN twice.";
              return;
            }
            if (!out.ok || !out.operator) {
              err.textContent = out.error || "That did not confirm.";
              return;
            }
            closeGate();
            gatePromise = null;
            remember(Object.assign({}, status || {}, { required: true, operator: out.operator, email: (status && status.email) || SHARED }));
            resolve(out);
          }).catch(function () {
            err.textContent = "Could not reach the server.";
          });
        };
        var reset = host.querySelector("#hr-op-reset");
        if (reset) reset.onclick = function () {
          var p = selected();
          if (!p) return;
          reset.disabled = true;
          post({ action: "reset", empId: p.empId }).then(function (out) {
            reset.disabled = false;
            if (!out.ok) { err.textContent = out.error || "The PIN was not reset."; return; }
            p.hasPin = false;
            syncAgain();
            err.textContent = "PIN cleared. They choose a new one the next time they confirm.";
          });
        };
      }
      post({ action: "list" }).then(function (out) {
        mount(out.people || []);
      }).catch(function () { mount([]); });
    });
    return gatePromise;
  }

  function switchPerson() {
    root.__hrOperator = null;
    touchedAt = 0;
    return post({ action: "switch" }).catch(function () { return {}; }).then(function () {
      return post({ action: "status" }).then(function (status) {
        remember(Object.assign({}, status, { operator: null }));
        if (status && status.required) return showGate(status);
        paintChip(status);
        return status;
      });
    });
  }

  function ensure(authStatus) {
    return post({ action: "status" }).then(function (status) {
      if (status.status === 401) {
        paintChip(null);
        return authStatus || status;
      }
      var state = {
        required: !!status.required,
        operator: status.operator ? Object.assign({ day: manilaDate(new Date()) }, status.operator) : null,
        touchedAt: touchedAt,
      };
      remember(status);
      if (due(state, new Date())) return showGate(status);
      return status;
    }).catch(function () {
      return authStatus || null;
    });
  }

  function watch() {
    if (!root.document || root.__hrOperatorWatch) return;
    root.__hrOperatorWatch = true;
    function bump() { touchedAt = Date.now(); }
    root.document.addEventListener("pointerdown", bump, true);
    root.document.addEventListener("keydown", bump, true);
    setInterval(function () {
      var op = root.__hrOperator;
      if (!op || op.personal) return;
      var state = { required: true, operator: op, touchedAt: touchedAt };
      if (!due(state, new Date())) {
        if (Date.now() - touchedAt < 60000) {
          post({ action: "touch" }).then(function (out) {
            if (out && out.code === "needs_operator") showGate({ required: true, email: op.email });
          }).catch(function () {});
        }
        return;
      }
      root.__hrOperator = null;
      showGate({ required: true, email: op.email, canReset: false });
    }, 20000);
    setTimeout(function () { ensure(null); }, 400);
  }

  var FIELD = {
    s: "status", r: "reason", site: "area", in: "time in", out: "time out",
    ot: "overtime hours", day: "day credit", hol: "holiday premium", rk: "reason type", ex: "excused",
    row: "row", save: "save",
  };

  function paintDailyLog(rec, offset) {
    if (!root.document) return;
    var card = root.document.getElementById("dm-audit");
    var body = root.document.getElementById("dm-audit-body");
    var count = root.document.getElementById("dm-audit-count");
    if (!card || !body) return;
    var date = (rec && rec.date) || card.getAttribute("data-date") || "";
    var start = offset || 0;
    fetch("/.netlify/functions/daily-log", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ date: date, offset: start, limit: 40 }),
    }).then(function (res) { return res.json(); }).then(function (page) {
      var rows = page && page.rows || [];
      if (!rows.length) {
        if (count && body.querySelector("tbody tr")) count.textContent = "Older record kept on this day";
        else if (count) count.textContent = "Nothing in the audit record for this day";
        return;
      }
      var employees = (rec && rec.employees) || {};
      var html = '<div class="tw" style="max-height:34vh;overflow:auto"><table><thead><tr>'
        + '<th style="width:150px">When</th><th style="width:180px">Who</th><th>What changed</th>'
        + "</tr></thead><tbody>";
      rows.forEach(function (r) {
        var when = r.at ? new Date(r.at).toLocaleString("en-PH", { timeZone: "Asia/Manila" }) : "";
        var who = (r.operator_name || "") + (r.login_email ? " · " + r.login_email : "");
        var emp = employees[r.emp_id];
        var name = emp && emp.name ? emp.name : (r.emp_id || "");
        var field = FIELD[r.field] || r.field || "";
        var what = (name ? name + " — " : "") + field
          + (r.field === "save" ? "" : " " + (r.from_value || "blank") + " → " + (r.to_value || "blank"));
        html += "<tr><td class=\"mono\" style=\"font-size:11.5px\">" + esc(when) + "</td><td>" + esc(who)
          + '<div class="lbl">' + esc(r.source || "") + "</div></td><td style=\"font-size:12px\">" + esc(what)
          + (r.reason ? '<div class="lbl" style="margin-top:2px">' + esc(r.reason) + "</div>" : "")
          + "</td></tr>";
      });
      html += "</tbody></table></div>";
      html += '<div class="card-b" style="display:flex;gap:8px">';
      if (start > 0) html += '<button type="button" class="btn sm" id="dm-audit-newer">Newer</button>';
      if (page.hasMore) html += '<button type="button" class="btn sm" id="dm-audit-more">Older</button>';
      html += "</div>";
      body.innerHTML = html;
      if (count) count.textContent = (start + 1) + "–" + (start + rows.length) + " in the audit record";
      var more = root.document.getElementById("dm-audit-more");
      var newer = root.document.getElementById("dm-audit-newer");
      if (more) more.onclick = function () { paintDailyLog(rec, start + rows.length); };
      if (newer) newer.onclick = function () { paintDailyLog(rec, Math.max(0, start - 40)); };
    }).catch(function () {
      if (count) count.textContent = "Showing the record kept on this day";
    });
  }

  var api = {
    IDLE_MS: IDLE_MS,
    SHARED: SHARED,
    due: due,
    ensure: ensure,
    manilaDate: manilaDate,
    paintChip: paintChip,
    paintDailyLog: paintDailyLog,
    switchPerson: switchPerson,
  };
  root.hrOperator = api;
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root.document && root.document.addEventListener) {
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", watch);
    else watch();
  }
})(typeof window !== "undefined" ? window : globalThis);
