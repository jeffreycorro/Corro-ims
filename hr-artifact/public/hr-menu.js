/**
 * The short HR menu (30 Dec 2026, Jeffrey: "it's too many"): pages that do one
 * job share one menu item, and show each other as tabs above the page.
 *
 * It changes no page. The full list of buttons in #nav is still drawn by
 * index.html and by each companion, only hidden; this file reads it, and a
 * click here clicks the button there. So a page that comes, goes or is shown to
 * one person only (Staff Messages) does the same here, and a page this file
 * does not know gets a menu item of its own instead of vanishing.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.hrMenu = api; api.attach(root); }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  /* A group opens on its first page. */
  var GROUPS = [
    { n: "Dashboard", k: ["dash", "tasks", "insights", "assistant"] },
    { n: "Staff Messages", k: ["desk"] },
    { n: "Approver", k: ["approver"] },
    { n: "201 Files", k: ["employees", "dropbox", "evals", "gaps", "faces", "contracts"] },
    { n: "Attendance & OT", k: ["daily", "timeclock", "sitereports", "attendance", "otfile", "otplan", "otrep", "otreq"] },
    { n: "Payroll", k: ["payrun", "paymaker", "thirteenth", "salaries", "raises", "contrib", "payroll"] },
    { n: "Leave & Cash Advance", k: ["staffasks", "leave", "cashadv"] },
    { n: "Hiring", k: ["recruit", "hiring", "onboarding"] },
    { n: "Training", k: ["staffsite", "training"] },
    { n: "Discipline", k: ["nte", "notices", "writeups", "discipline", "reminders", "incidents"] },
    { n: "Documents", k: ["memos", "coe", "doccontrol", "filed", "compliance", "general"] },
  ];

  /* pages: what #nav holds now, [{k, n, on, count, alert, locked, icon}] */
  function group(pages) {
    var by = {}, used = {};
    pages.forEach(function (p) { by[p.k] = p; });
    var out = GROUPS.map(function (g) {
      return { n: g.n, pages: g.k.filter(function (k) { return by[k]; }).map(function (k) { used[k] = 1; return by[k]; }) };
    }).filter(function (g) { return g.pages.length; });
    pages.forEach(function (p) { if (!used[p.k]) { used[p.k] = 1; out.push({ n: p.n, pages: [p] }); } });
    out.forEach(function (g) {
      var red = g.pages.filter(function (p) { return p.count && p.alert; });
      g.alert = red.length > 0;
      /* red numbers are never mixed with the plain ones */
      g.count = (g.alert ? red : g.pages).reduce(function (t, p) { return t + p.count; }, 0);
      g.on = g.pages.some(function (p) { return p.on; });
      g.about = g.pages.filter(function (p) { return p.count; }).map(function (p) { return p.n + ": " + p.count; }).join(", ");
    });
    return out;
  }

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function badge(x) { return x.count ? '<span class="cnt' + (x.alert ? " alert" : "") + '">' + x.count + "</span>" : ""; }

  function menuHtml(groups) {
    return groups.map(function (g) {
      var p = g.pages[0], locked = g.pages.length === 1 && p.locked;
      var title = locked ? "Password required" : g.pages.length > 1 ? g.about : "";
      return '<button type="button" class="nav-i' + (g.on ? " on" : "") + (locked ? " locked" : "") + '" data-hm="' + esc(p.k) + '"' + (g.on ? ' aria-current="true"' : "")
        + (title ? ' title="' + esc(title) + '"' : "") + '><svg aria-hidden="true"><use href="' + esc(p.icon || "#i-folder") + '"/></svg><span>' + esc(g.n) + "</span>" + badge(g) + "</button>";
    }).join("");
  }
  function tabsHtml(groups) {
    var g = groups.filter(function (x) { return x.on; })[0];
    if (!g || g.pages.length < 2) return "";
    return g.pages.map(function (p) {
      return '<button type="button" data-hm="' + esc(p.k) + '"' + (p.on ? ' aria-current="page"' : "") + "><span>" + esc(p.n) + "</span>" + badge(p) + "</button>";
    }).join("");
  }

  var CSS = "#nav{display:none!important}"
    + "#hm-open{display:none}"
    + "#hm-tabs{display:flex;flex-wrap:wrap;column-gap:20px;margin:0 22px;padding-top:8px;border-bottom:1px solid var(--line)}"
    + "#hm-tabs:empty{display:none}"
    + "#hm-tabs button{display:inline-flex;align-items:center;gap:6px;padding:8px 2px;margin-bottom:-1px;border:0;border-bottom:3px solid transparent;background:none;color:var(--ink2);font-size:13.5px;white-space:nowrap;cursor:pointer}"
    + "#hm-tabs button:hover{color:var(--ink);border-bottom-color:var(--line2)}"
    + "#hm-tabs button[aria-current]{color:var(--ink);font-weight:600;border-bottom-color:var(--accent)}"
    + "#hm-tabs .cnt{font-family:var(--f-mono);font-size:10px;background:var(--surface3);color:var(--ink2);padding:1px 5px;border-radius:9px;font-weight:500}"
    + "#hm-tabs .cnt.alert{background:var(--crit-soft);color:var(--crit)}"
    + "@media (max-width:980px){"
    + "#hm-open{display:flex;align-items:center;gap:8px;min-height:44px;margin:8px 12px;padding:8px 14px;border:1px solid var(--line2);border-radius:6px;background:var(--surface);color:var(--ink);font-size:15px;font-weight:600;cursor:pointer}"
    + "#hm-menu{display:none;flex:0 0 100%;box-sizing:border-box}"
    + "#hm-menu.open{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));padding:0 8px 8px}"
    /* a line of its own, clear of the Sign out button that floats at the top right */
    + "#hm-menu~.rail-foot{flex:0 0 100%;box-sizing:border-box;flex-direction:row;align-items:center;justify-content:space-between;padding:0 12px 8px}"
    + "#hm-tabs{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;margin:0;padding-inline:16px}"
    + "#hm-tabs::-webkit-scrollbar{display:none}"
    + "#hm-tabs button{flex:none;min-height:44px;margin-bottom:0;font-size:15px}}"
    + "@media print{#hm-tabs,#hm-menu,#hm-open{display:none!important}}";

  function attach(win) {
    var doc = win.document;
    if (!doc || win.__hrMenuAttached) return;
    var nav = doc.getElementById("nav"), view = doc.getElementById("view");
    if (!nav || !view || typeof win.MutationObserver !== "function") return; /* the long menu stays */
    win.__hrMenuAttached = true;

    var css = doc.createElement("style"); css.textContent = CSS; doc.head.appendChild(css);
    var open = doc.createElement("button"); open.type = "button"; open.id = "hm-open"; open.setAttribute("aria-expanded", "false"); open.setAttribute("aria-controls", "hm-menu"); open.textContent = "Menu";
    var menu = doc.createElement("nav"); menu.id = "hm-menu"; menu.className = "nav"; menu.setAttribute("aria-label", "Menu");
    var tabs = doc.createElement("nav"); tabs.id = "hm-tabs"; tabs.setAttribute("aria-label", "Pages of this menu item");
    nav.parentNode.insertBefore(open, nav); nav.parentNode.insertBefore(menu, nav); view.parentNode.insertBefore(tabs, view);

    function read() {
      return Array.prototype.map.call(nav.querySelectorAll("[data-nav]"), function (b) {
        var c = b.querySelector(".cnt"), s = b.querySelector("span:not(.cnt)"), u = b.querySelector("use");
        return { k: b.getAttribute("data-nav"), n: (s || b).textContent, on: b.classList.contains("on"), count: c ? Number(c.textContent) || 0 : 0,
          alert: !!c && c.classList.contains("alert"), locked: b.classList.contains("locked"), icon: u ? u.getAttribute("href") : "" };
      });
    }
    var last = {};
    /* only when something changed, and the keyboard stays where it was */
    function put(box, html) {
      if (last[box.id] === html) return false;
      last[box.id] = html;
      var a = doc.activeElement, k = a && box.contains(a) ? a.getAttribute("data-hm") : null;
      box.innerHTML = html;
      if (k) { var b = box.querySelector('[data-hm="' + k + '"]'); if (b) b.focus({ preventScroll: true }); }
      return true;
    }
    var shown = "";
    function draw() {
      var g = group(read());
      put(menu, menuHtml(g));
      var x = tabs.scrollLeft, changed = put(tabs, tabsHtml(g)), on = tabs.querySelector("[aria-current]"), k = on ? on.getAttribute("data-hm") : "";
      if (changed) tabs.scrollLeft = x;
      if (on && k !== shown) tabs.scrollLeft = Math.max(0, on.offsetLeft - tabs.offsetLeft - 48);
      shown = k;
    }
    function fold(yes) { menu.classList.toggle("open", yes); open.setAttribute("aria-expanded", yes ? "true" : "false"); }
    open.addEventListener("click", function () { fold(!menu.classList.contains("open")); });
    function click(ev) {
      var t = ev.target.closest && ev.target.closest("[data-hm]");
      if (!t) return;
      var b = nav.querySelector('[data-nav="' + t.getAttribute("data-hm") + '"]');
      fold(false);
      if (b) b.click();
    }
    menu.addEventListener("click", click); tabs.addEventListener("click", click);
    new win.MutationObserver(draw).observe(nav, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class"] });
    draw();
  }

  return { GROUPS: GROUPS, group: group, menuHtml: menuHtml, tabsHtml: tabsHtml, attach: attach };
});
