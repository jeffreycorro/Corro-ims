/**
 * Send to screen, the button (2027-01-02). See netlify/lib/screen.js.
 *
 *   hrScreen.slot({ ref, url, person, what })   HTML to put beside a QR code
 *   hrScreen.slot({ link, person })             the same for a hiring link's id
 *   hrScreen.slot({ ..., onSigned: fn })        fn() once, when it is signed there
 *   hrScreen.manage()                           the Screens window (HR portal only)
 *
 * The slot fills itself once it is on the page, also in a window filled later,
 * and looks again every 3 seconds while it is there. The committee's page sets
 * hrScreen.via to send the same calls with its pass.
 */
(function () {
  "use strict";
  var jobs = {}, n = 0, timer = null, views = null, problem = "", empty = 0, asking = false;
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  function post(body) {
    return fetch("/.netlify/functions/screen", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || !j.ok) throw new Error(j.error || "The screen did not answer. Try again."); return j; });
    });
  }
  function via(what, job, screen, no) {
    if (api.via) return api.via(what, job, screen);
    return what === "send" ? post(Object.assign({ action: "send", id: screen }, job.link ? { link: job.link } : { ref: job.ref, url: job.url, person: job.person, what: job.what })) : what === "back" ? post({ action: "back", id: screen, n: no }) : post({ action: "views" });
  }
  function refOf(job) { return job.link ? "hire:" + job.link : job.ref; }
  function remembered() { try { return localStorage.getItem("hr-screen") || ""; } catch (e) { return ""; } }

  function slot(job) {
    var k = "s" + (++n);
    jobs[k] = Object.assign({}, job);
    empty = 0;
    if (!timer) timer = setInterval(tick, 3000);
    setTimeout(tick, 30);
    return '<div data-hr-screen="' + k + '" aria-live="polite" style="margin-top:10px"></div>';
  }
  function html(k, job) {
    var ref = refOf(job), b = function (act, label, more) { return '<button type="button" class="btn" data-screen-act="' + act + '"' + (more || "") + ">" + label + "</button>"; };
    if (!views) return problem ? '<span class="hint">' + esc(problem) + "</span>" : "";
    var list = views.filter(function (s) { return s.paired; }), here = list.filter(function (s) { return s.now && s.now.ref === ref; })[0], was = list.filter(function (s) { return s.last && s.last.ref === ref; })[0];
    if (here) return "<b>" + esc(here.now.opened ? "Open on the " + here.name + " screen" : here.on ? "Opening on the " + here.name + " screen…" : "Waiting for the " + here.name + " screen. Wake the tablet.") + "</b> " + b("back", "Take back", ' data-screen="' + here.id + '"');
    if (was && was.last.how === "signed") return "<b>Done on the " + esc(was.name) + " screen ✓</b>";
    if (!list.length) return api.via ? "" : '<button type="button" class="btn" data-screen-act="manage">Set up Send to screen</button><div class="hint">An office iPad can open this by itself, with no scanning.</div>';
    var pick = list.filter(function (s) { return s.id === job.pick; })[0] || list.filter(function (s) { return s.id === remembered(); })[0] || list.filter(function (s) { return s.on; })[0] || list[0];
    var said = job.error || (was ? { left: "It was closed on the screen without finishing.", missed: "The tablet did not open it in 10 minutes." }[was.last.how] || "" : "");
    return (list.length > 1 ? '<select data-screen-pick aria-label="Which screen" style="width:auto;margin-right:6px">' + list.map(function (s) { return '<option value="' + s.id + '"' + (s === pick ? " selected" : "") + ">" + esc(s.name) + (s.now ? " (in use)" : s.on ? "" : " (asleep)") + "</option>"; }).join("") + "</select>" : "")
      + b("send", "Send to screen", ' data-screen="' + pick.id + '"' + (job.busy ? " disabled" : "")) + '<div class="hint">' + esc(said || (pick.now ? "The " + pick.name + " screen is in use." : "Opens by itself on " + pick.name + (pick.on ? "." : ". Wake the tablet first."))) + "</div>";
  }
  function draw() {
    document.querySelectorAll("[data-hr-screen]").forEach(function (box) {
      var k = box.getAttribute("data-hr-screen"), job = jobs[k];
      if (!job) return;
      var h = html(k, job);
      if (job.html === h && box.innerHTML) return;
      if (document.activeElement && document.activeElement.matches("[data-screen-pick]") && box.contains(document.activeElement)) return;
      job.html = h; box.innerHTML = h;
      var done = views && views.some(function (s) { return s.last && s.last.ref === refOf(job) && s.last.how === "signed"; });
      if (done && job.sent && job.onSigned) { var f = job.onSigned; job.onSigned = null; f(); }
    });
  }
  function tick() {
    var boxes = document.querySelectorAll("[data-hr-screen]");
    if (!boxes.length) { if (++empty > 20) { clearInterval(timer); timer = null; jobs = {}; } return; }
    empty = 0;
    if (asking || document.hidden) return;
    asking = true;
    return via("views", jobs[boxes[0].getAttribute("data-hr-screen")] || {}).then(function (j) { views = j.screens; problem = ""; }, function (e) { if (!views) problem = e.message; }).then(function () { asking = false; draw(); });
  }
  document.addEventListener("change", function (e) {
    var p = e.target.closest && e.target.closest("[data-screen-pick]"), box = p && p.closest("[data-hr-screen]");
    if (!box) return;
    jobs[box.getAttribute("data-hr-screen")].pick = p.value;
    try { localStorage.setItem("hr-screen", p.value); } catch (x) { /* asked again next time */ }
    p.blur(); draw();
  });
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-screen-act]"), box = b && b.closest("[data-hr-screen]"), act = b && b.getAttribute("data-screen-act");
    if (!box) return;
    e.preventDefault();
    if (act === "manage") return api.manage();
    var job = jobs[box.getAttribute("data-hr-screen")], id = b.getAttribute("data-screen"), s = (views || []).filter(function (x) { return x.id === id; })[0];
    b.disabled = true; job.busy = true; job.error = "";
    if (act === "send") job.sent = true;
    via(act, job, id, s && s.now && s.now.n).then(null, function (err) { job.error = err.message; }).then(function () { job.busy = false; job.html = ""; return tick(); });
  });

  /* ---- the Screens window, in the HR portal ---- */
  var code = null, adding = "";
  function manage() {
    window.openModal({ title: "Screens", body: '<div id="scr-list"><p class="hint">Opening…</p></div>', foot: '<button type="button" class="btn pri" id="scr-x">Close</button>' });
    document.getElementById("scr-x").onclick = function () { code = null; window.closeModal(); };
    return reload();
  }
  function reload(err) {
    return post({ action: "views" }).then(function (j) { views = j.screens; listWin(err); }, function (e) { listWin(e.message); });
  }
  function listWin(err) {
    var at = document.getElementById("scr-list"), busy = document.activeElement && document.activeElement.id === "scr-name";
    if (!at || (busy && !err && !code)) return;
    at.innerHTML = (err ? '<div class="note" role="alert">' + esc(err) + "</div>" : "")
      + '<p class="hint">A screen is an office iPad or tablet. HR presses Send to screen and the form opens there by itself. Nobody has to scan.</p>'
      + (code ? '<div class="note"><b>On the tablet,</b> open <b>' + esc(location.host) + '/screen</b> and type this code:<div style="font-size:34px;font-weight:700;letter-spacing:.08em;margin:6px 0">' + code.code.slice(0, 4) + " " + code.code.slice(4) + "</div>It works for 10 minutes, once. Do not sign in to the HR portal on that tablet.</div>" : "")
      + ((views || []).length ? '<div class="tw"><table><thead><tr><th>Screen</th><th>Now</th><th></th></tr></thead><tbody>' + views.map(function (s) {
        return "<tr><td><b>" + esc(s.name) + "</b></td><td>" + esc(!s.paired ? "Not paired yet" : s.now ? (s.now.what ? s.now.what + ", " : "") + s.now.person : s.on ? "On, waiting" : "Asleep or off") + '</td><td><button type="button" class="btn sm" data-scr="back" data-id="' + s.id + '"' + (s.now ? "" : " hidden") + '>Take back</button> <button type="button" class="btn sm" data-scr="code" data-id="' + s.id + '">New code</button> <button type="button" class="btn sm" data-scr="remove" data-id="' + s.id + '">' + (adding === s.id ? "Yes, remove it" : "Remove") + "</button></td></tr>";
      }).join("") + "</tbody></table></div>" : "")
      + '<div style="margin-top:14px"><label for="scr-name">Add a screen</label><div class="row"><input id="scr-name" maxlength="40" placeholder="HR iPad" style="max-width:240px"><button type="button" class="btn pri" data-scr="add">Get the code</button></div></div>';
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-scr]"), act = b && b.getAttribute("data-scr"), id = b && b.getAttribute("data-id");
    if (!b || !b.closest("#scr-list")) return;
    if (act === "remove" && adding !== id) { adding = id; b.textContent = "Yes, remove it"; return; }
    adding = ""; b.disabled = true;
    var s = (views || []).filter(function (x) { return x.id === id; })[0];
    post(act === "add" ? { action: "add", name: document.getElementById("scr-name").value } : act === "back" ? { action: "back", id: id, n: s.now.n } : { action: act, id: id }).then(function (j) {
      if (j.code) { code = { id: j.id, code: j.code }; watch(j.id); } else if (code && code.id === id && act === "remove") code = null;
      if (document.activeElement) document.activeElement.blur();
      return reload();
    }, function (err) { b.disabled = false; if (document.activeElement) document.activeElement.blur(); return reload(err.message); });
  });
  /* the code goes away by itself when the tablet has taken it */
  function watch(id) {
    var t = setInterval(function () {
      if (!document.getElementById("scr-list") || !code || code.id !== id) { clearInterval(t); return; }
      post({ action: "views" }).then(function (j) {
        views = j.screens;
        var s = views.filter(function (x) { return x.id === id; })[0];
        if (s && s.paired && !s.code) { code = null; clearInterval(t); listWin(); }
      }, function () {});
    }, 3000);
  }

  var api = { slot: slot, manage: manage, via: null };
  window.hrScreen = api;
})();
