/**
 * "‹ Back" at the top left (31 Dec 2026, Jeffrey: "the whole portal has no back button").
 *
 * The portal is one page, so the browser had nothing to go back to: a phone's back swipe left the portal. This file makes a
 * step in the browser's history each time another view opens. The button and the phone's own back then do the same thing.
 * A tab, a filter or another person on the same view is not a step; going back opens the view as it was left.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.hrBack = api; api.attach(root); }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  /* what a view needs to open as it was left */
  var KEEP = ["view", "emp", "tab", "rmode", "omode", "tmode", "cmode", "otMode"];
  function placeOf(ui) { var p = {}; KEEP.forEach(function (k) { if (typeof ui[k] === "string") p[k] = ui[k]; }); return p; }
  /* "push": another view opened. "keep": the same view changed. "": nothing changed */
  function step(was, now) {
    if (was.view !== now.view) return "push";
    return JSON.stringify(was) === JSON.stringify(now) ? "" : "keep";
  }

  var CSS = "#hr-back{display:inline-flex;align-items:center;gap:7px;flex:none;min-height:44px;margin:-6px 0 -6px -8px;padding:0 8px;border:0;border-radius:4px;background:none;color:var(--accent-ink);font:inherit;font-size:16px;font-weight:600;line-height:1;white-space:nowrap;cursor:pointer;-webkit-tap-highlight-color:transparent}"
    + "#hr-back[hidden]{display:none}#hr-back:hover{text-decoration:underline}#hr-back:active{background:var(--accent-soft)}"
    + "@media print{#hr-back{display:none!important}}";

  function attach(win) {
    var doc = win.document;
    if (!doc || win.__hrBackAttached) return;
    var bar = doc.querySelector(".topbar"), view = doc.getElementById("view"), nav = doc.getElementById("nav");
    if (!bar || !view || !nav || !win.history || typeof win.MutationObserver !== "function") return;
    win.__hrBackAttached = true;

    var css = doc.createElement("style"); css.textContent = CSS; doc.head.appendChild(css);
    var btn = doc.createElement("button"); btn.type = "button"; btn.id = "hr-back"; btn.hidden = true;
    btn.innerHTML = '<svg viewBox="0 0 12 20" width="9" height="15" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2 2 10l8 8"/></svg>Back';
    btn.onclick = function () { win.history.back(); };
    bar.insertBefore(btn, bar.firstChild);

    var was = null, n = 0, going = false;
    function ui() { return typeof S !== "undefined" && S.ready && S.ui && S.ui.view ? S.ui : null; }
    function save(how) {
      /* the third argument is left out: the address stays the same */
      try { win.history[how]({ hrBack: n, place: was }, ""); } catch (e) { /* iPhones allow 100 in 30 seconds */ }
      btn.hidden = n < 1;
    }
    function look() {
      var u = ui(); if (!u || going) return;
      var now = placeOf(u);
      if (!was) { was = now; n = (win.history.state && win.history.state.hrBack) || 0; save("replaceState"); return; }
      var s = step(was, now); if (!s) return;
      was = now;
      if (s === "push") { n++; save("pushState"); } else save("replaceState");
    }

    win.addEventListener("popstate", function (e) {
      var st = e.state, u = ui();
      if (!st || !st.place || !u || !was) return;
      /* an open form is not thrown away by a swipe: stay, and close it with its own button */
      if (doc.querySelector("#modal-root .modal")) { save("pushState"); return; }
      n = st.hrBack || 0;
      var lock = nav.querySelector('[data-nav="' + st.place.view + '"].locked');
      if (lock) { was = placeOf(u); save("replaceState"); lock.click(); return; } /* it asks for the password again */
      going = true;
      try { KEEP.forEach(function (k) { if (k in st.place) u[k] = st.place[k]; }); win.go(st.place.view); }
      finally { going = false; }
      was = st.place; btn.hidden = n < 1;
    });
    /* every page of the portal, the companions' too, is drawn into #view */
    new win.MutationObserver(look).observe(view, { childList: true });
    look();
  }

  return { placeOf: placeOf, step: step, attach: attach };
});
