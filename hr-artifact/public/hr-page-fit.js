/*
 * hr-page-fit.js — whole rows on every A4 page (2026-12-28b).
 *
 * Jeffrey, 28 Dec 2026, on the Daily Manpower Report: "it's not aligned and
 * proper on the edge of paper fix it in the portal so that this won't repeat".
 *
 * Save as PDF drew a form as one long picture and sliced it every 275mm, so
 * whatever sat at that height — a row, a site bar, a signature — was cut in
 * half. Two things here replace that:
 *
 *   pagedSheet(o)   Daily Manpower: builds real A4 pages. Column headings and
 *                   the control block are on every page, a site bar always has
 *                   a row under it, a site that runs over says "(continued)",
 *                   and the totals and signatures stay together.
 *   slices(el, h)   every other form: where to cut the picture so the cut
 *                   falls between rows, paragraphs and signature blocks.
 *
 * Layout only. Nothing here reads or writes a record.
 *
 * Browser: window.hrPageFit. Node: module.exports.
 */
(function (root) {
  "use strict";

  var PX_PER_MM = 703 / 186;      /* the sheet is 186mm wide, drawn at 703px */
  /* An A4 sheet is 297mm less 12mm top and bottom, 273mm. Rows are packed to
     257mm so the same pages also fit Letter paper, or a printer that sets its
     own margins, without spilling onto an extra sheet. */
  var FIT_MM = 257;
  var FOOT_PX = 46;               /* .pf-a4 padding-bottom, where the control block sits */

  /**
   * items: [{ h, bar }] in print order. bar is true for a site heading.
   * room: { first, next } px for rows on page one and on later pages.
   * barH: height of a "(continued)" bar. tailH: totals plus signatures.
   * Returns pages: [{ from, to, cont, tail }], rows from..to-1. cont is the
   * index of the bar to repeat at the top, or -1.
   */
  function packPages(items, room, barH, tailH) {
    var pages = [];
    var n = items.length;
    var i = 0;
    function barOf(k) {
      for (var j = k; j >= 0; j--) if (items[j].bar) return j;
      return -1;
    }
    function open(from) {
      var cont = from < n && !items[from].bar ? barOf(from) : -1;
      return { from: from, to: from, cont: cont, tail: false, used: cont >= 0 ? barH : 0 };
    }
    function cap() { return pages.length ? room.next : room.first; }
    var page = open(0);
    while (i < n) {
      /* A bar needs the row after it on the same page. */
      var need = items[i].h;
      if (items[i].bar && i + 1 < n && !items[i + 1].bar) need += items[i + 1].h;
      if (page.to > page.from && page.used + need > cap()) {
        pages.push(page);
        page = open(i);
      }
      page.used += items[i].h;
      page.to = ++i;
    }
    if (page.used + tailH > cap() && page.to > page.from) {
      /* The signatures do not go on a page alone: the last rows go with them,
         and a bar never stays behind without a row. */
      var from = page.to - 3;
      while (from > page.from && items[from - 1].bar) from--;
      if (from <= page.from) from = page.to;
      page.to = from;
      pages.push(page);
      page = open(from);
      page.to = n;
    }
    page.tail = true;
    pages.push(page);
    return pages.map(function (p) { return { from: p.from, to: p.to, cont: p.cont, tail: p.tail }; });
  }

  function tableHtml(o, rows) {
    return '<table class="pf-t pf-a4-t"><colgroup>'
      + o.widths.map(function (w) { return '<col style="width:' + w + 'px">'; }).join("")
      + '</colgroup><thead>' + o.heads + '</thead><tbody>' + rows + '</tbody></table>';
  }

  /**
   * o: { first, running, widths, heads, items:[{html, bar, cont}], totals, sign, foot(page, pages) }
   * Returns the HTML of every page, or "" when it cannot be measured here.
   */
  function pagedSheet(o, doc) {
    doc = doc || (typeof document !== "undefined" ? document : null);
    if (!doc || !doc.body) return "";
    var stage = doc.createElement("div");
    stage.setAttribute("style", "position:fixed;left:-10000px;top:0;width:703px;background:#fff;z-index:-1");
    stage.innerHTML = '<div class="pf" style="width:703px;max-width:703px;margin:0"><div class="pf-a4">'
      + '<div data-fit="first">' + o.first + '</div><div data-fit="running">' + o.running + '</div>'
      + tableHtml(o, o.items.map(function (it) { return it.html; }).join("") + o.totals)
      + '<div data-fit="sign">' + o.sign + '</div></div></div>';
    doc.body.appendChild(stage);
    var pages;
    try {
      var high = function (el) { return el ? el.getBoundingClientRect().height : 0; };
      var part = function (k) { return high(stage.querySelector('[data-fit="' + k + '"]')); };
      var rows = Array.prototype.map.call(stage.querySelectorAll(".pf-a4-t > tbody > tr"), high);
      if (rows.length < o.items.length || !rows[0]) return "";
      var room = Math.floor(FIT_MM * PX_PER_MM) - FOOT_PX - high(stage.querySelector(".pf-a4-t > thead")) - 2;
      var items = o.items.map(function (it, i) { return { h: rows[i], bar: !!it.bar }; });
      var bars = items.filter(function (it) { return it.bar; }).map(function (it) { return it.h; });
      var totals = rows.slice(o.items.length).reduce(function (a, b) { return a + b; }, 0);
      pages = packPages(items, { first: room - part("first"), next: room - part("running") },
        bars.length ? Math.max.apply(null, bars) : 0, totals + part("sign"));
    } catch (e) {
      return "";                  /* printDaily falls back to the one-piece sheet */
    } finally {
      stage.parentNode.removeChild(stage);
    }
    return pages.map(function (p, i) {
      var body = (p.cont >= 0 ? o.items[p.cont].cont : "")
        + o.items.slice(p.from, p.to).map(function (it) { return it.html; }).join("")
        + (p.tail ? o.totals : "");
      return '<div class="pf-a4">' + (i ? o.running : o.first) + tableHtml(o, body)
        + (p.tail ? o.sign : "")
        + '<div class="pf-a4-foot">' + o.foot(i + 1, pages.length) + '</div></div>';
    }).join("");
  }

  /**
   * Where to cut a tall sheet. blocks are { top, bottom } boxes that must stay
   * whole. Returns [{ top, bottom }], each no taller than limit.
   */
  function cutAt(total, limit, blocks) {
    var out = [];
    var top = 0;
    while (total - top > limit + 0.5) {
      var y = top + limit;
      for (var moved = true; moved;) {
        moved = false;
        for (var i = 0; i < blocks.length; i++) {
          var b = blocks[i];
          if (b.top < y - 0.5 && b.bottom > y + 0.5 && b.top > top + 0.5) { y = b.top; moved = true; }
        }
      }
      /* Better a cut inside something than a page left mostly empty. */
      if (y < top + limit * 0.35) y = top + limit;
      out.push({ top: top, bottom: y });
      top = y;
    }
    out.push({ top: top, bottom: total });
    return out;
  }

  var WHOLE = "tr,p,li,h1,h2,h3,h4,img,svg,canvas,.pf-head,.pf-title,.pf-sub,.pf-band,.pf-iso,.pf-ctl,.pf-rev,.pf-foot,.pf-sign,.pf-keep,.notes,.signoff";
  var WITH_NEXT = "h1,h2,h3,h4,.pf-title,.pf-sub,.pf-band,.pf-iso,tr.site";
  var NEXT_PX = 24;

  function hasOwnText(el) {
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3 && /\S/.test(n.nodeValue)) return true;
    }
    return false;
  }

  function blocksOf(el, limit) {
    var base = el.getBoundingClientRect().top;
    var out = [];
    Array.prototype.forEach.call(el.querySelectorAll("*"), function (node) {
      if (node.getAttribute("aria-hidden") === "true") return;   /* the DRAFT watermark */
      var text = hasOwnText(node);
      if (!text && !node.matches(WHOLE)) return;
      var r = node.getBoundingClientRect();
      if (!r.height) return;
      if (r.height <= limit * 0.6) {
        out.push({ top: r.top - base, bottom: r.bottom - base + (node.matches(WITH_NEXT) ? NEXT_PX : 0) });
        return;
      }
      /* Taller than most of a page: it may be split, but never through a line. */
      if (!text) return;
      var range = node.ownerDocument.createRange();
      range.selectNodeContents(node);
      Array.prototype.forEach.call(range.getClientRects(), function (l) {
        if (l.height && l.height < limit * 0.6) out.push({ top: l.top - base, bottom: l.bottom - base });
      });
    });
    return out;
  }

  /* Cuts for a drawn sheet, and the right page number in each control block. */
  function slices(el, limit) {
    var total = el.getBoundingClientRect().height;
    if (total <= limit + 0.5) return [{ top: 0, bottom: total }];
    var base = el.getBoundingClientRect().top;
    var cuts = cutAt(total, limit - 2, blocksOf(el, limit));
    Array.prototype.forEach.call(el.querySelectorAll(".pf-iso"), function (iso) {
      var y = iso.getBoundingClientRect().top - base + 1;
      var page = 0;
      cuts.forEach(function (c, i) { if (y >= c.top) page = i + 1; });
      Array.prototype.forEach.call(iso.querySelectorAll("td"), function (td) {
        var k = td.querySelector(".k");
        var v = td.querySelector(".v");
        if (k && v && k.textContent.trim() === "Page") v.textContent = page + " of " + cuts.length;
      });
    });
    return cuts;
  }

  var api = { FIT_MM: FIT_MM, packPages: packPages, pagedSheet: pagedSheet, cutAt: cutAt, slices: slices };
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrPageFit = api;
})(typeof globalThis !== "undefined" ? globalThis : typeof window !== "undefined" ? window : this);
