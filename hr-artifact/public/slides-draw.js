/**
 * Draws one slide (2026-12-30). Used by present.html, which staff see, and by
 * the editor in hr-slides.js, so HR sees the same slide they will show.
 * A slide is 1600 x 900 and is scaled to fit; text is as big as fits, long text gets smaller, never cut.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && window && window.document) window.slidesDraw = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var CSS = [
    ".sld{position:relative;width:1600px;height:900px;overflow:hidden;background:#F4F6F7;color:#26343A;font-family:'Archivo','Helvetica Neue',Arial,sans-serif;text-align:left;line-height:1.3;transform-origin:0 0}",
    ".sld *{box-sizing:border-box;margin:0;padding:0}",
    ".sld h2{font-family:'Archivo Narrow','Arial Narrow','Helvetica Neue',Arial,sans-serif;font-weight:700;letter-spacing:-.01em;line-height:1.06;color:#0D3947;font-size:76px;text-wrap:balance}",
    ".sld .in{position:absolute;left:100px;right:100px;top:84px;bottom:96px;display:flex;flex-direction:column;gap:44px}",
    ".sld.pic .in{right:760px}",
    ".sld .bd{flex:1;min-height:0;font-size:40px;overflow:hidden}",
    ".sld .tx{white-space:pre-line;font-size:.95em;color:#46565D;margin-bottom:.7em}",
    ".sld .img{position:absolute;right:0;top:0;width:680px;height:900px;object-fit:cover}",
    ".sld.big .img{position:static;width:100%;height:100%;object-fit:contain}",
    ".sld .r{display:grid;grid-template-columns:36% 1fr;gap:1em;align-items:baseline;padding:.52em 0;border-top:2px solid #C9D5D9}",
    ".sld .r:last-child{border-bottom:2px solid #C9D5D9}",
    ".sld .r b{font-weight:600;color:#0D3947}",
    ".sld.pic .r{grid-template-columns:1fr;gap:.1em}",
    ".sld .one{grid-template-columns:1fr}",
    ".sld .pl{display:grid;gap:.62em 1.6em;font-size:1.12em}",
    ".sld .pl.c2{grid-template-columns:1fr 1fr;grid-auto-flow:column}",
    ".sld .pl>div{padding-left:.95em;position:relative}",
    ".sld .pl>div::before{content:'';position:absolute;left:0;top:.42em;width:.42em;height:.42em;background:#2AA0C0}",
    ".sld .st{display:grid;grid-template-columns:1.5em 1fr;align-items:baseline;padding:.36em 0;font-size:1.08em}",
    ".sld .st i{font-style:normal;font-family:'Archivo Narrow',Arial,sans-serif;font-weight:700;color:#C2410C;font-size:1.25em;line-height:1}",
    ".sld .st b{font-weight:600;color:#0D3947}",
    ".sld .qz{display:grid;gap:.5em}",
    ".sld .qz>div{display:grid;grid-template-columns:1.6em 1fr;padding:.62em .8em;border-radius:10px;background:#fff;border:3px solid #C9D5D9}",
    ".sld .qz i{font-style:normal;font-weight:600;color:#5B6A70}",
    ".sld.told .qz>div{opacity:.45}",
    ".sld.told .qz>.yes{opacity:1;background:#0D3947;border-color:#0D3947;color:#F4FAFB}",
    ".sld.told .qz>.yes i{color:#A5DFEC}",
    ".sld .ft{position:absolute;left:100px;right:100px;bottom:38px;display:flex;justify-content:space-between;font-size:22px;color:#5B6A70}",
    ".sld.pic .ft{right:760px}",
    ".sld.dk{background:#0D3947;color:#CDEEF5}",
    ".sld.dk .in{justify-content:center;gap:34px;top:90px;bottom:90px}",
    ".sld.dk h2{color:#F4FAFB;font-size:128px;max-width:1300px}",
    ".sld.dk .tx{font-size:44px;color:#CDEEF5;margin:0;max-width:1200px;flex:none}",
    ".sld.dk .lg{width:112px;height:155px;object-fit:contain}",
    ".sld.sec{background:#1B7690}",
    ".sld.sec .tx{color:#ECF8FB}",
    ".sld .gap{background:#FFE08A;color:#3B2A00;border-radius:6px;padding:.05em .3em;box-decoration-break:clone;-webkit-box-decoration-break:clone}",
  ].join("\n");

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }
  /* [[...]] is shown in the editor only; the server leaves it out for staff. */
  function rich(s) { return esc(s).replace(/\[\[([\s\S]*?)\]\]/g, '<span class="gap">HR to fill: $1</span>'); }

  /* "Head: the rest". A time such as 8:00 is not a head. */
  function split(l) {
    var m = /^([^:[]{2,48}):\s+(\S[\s\S]*)$/.exec(str(l));
    return m ? [m[1], m[2]] : [str(l), ""];
  }

  function listHtml(lines) {
    var pairs = lines.map(split);
    var heads = pairs.filter(function (p) { return p[1]; }).length;
    if (heads && heads * 2 >= lines.length) {
      return pairs.map(function (p) { return p[1] ? '<div class="r"><b>' + rich(p[0]) + "</b><span>" + rich(p[1]) + "</span></div>" : '<div class="r one"><b>' + rich(p[0]) + "</b></div>"; }).join("");
    }
    var two = lines.length > 5;
    return '<div class="pl' + (two ? " c2" : "") + '"' + (two ? ' style="grid-template-rows:repeat(' + Math.ceil(lines.length / 2) + ',auto)"' : "") + ">" + lines.map(function (l) { return "<div>" + rich(l) + "</div>"; }).join("") + "</div>";
  }
  function stepsHtml(lines) {
    return lines.map(function (l, i) {
      var p = split(l);
      return '<div class="st"><i>' + (i + 1) + "</i><span>" + (p[1] ? "<b>" + rich(p[0]) + ":</b> " + rich(p[1]) : rich(p[0])) + "</span></div>";
    }).join("");
  }
  function tableHtml(lines) {
    return lines.map(function (l) {
      var i = l.indexOf("|");
      if (i < 0 || /^\s*\[\[/.test(l)) return '<div class="r one"><span>' + rich(l) + "</span></div>";
      return '<div class="r"><b>' + rich(l.slice(0, i).trim()) + "</b><span>" + rich(l.slice(i + 1).trim()) + "</span></div>";
    }).join("");
  }
  function quizHtml(s) {
    return '<div class="qz">' + s.lines.map(function (l, i) { return '<div class="' + (i === s.answer ? "yes" : "") + '"><i>' + String.fromCharCode(65 + i) + "</i><span>" + rich(l) + "</span></div>"; }).join("") + "</div>";
  }

  /* o: { n, told } */
  function html(s, o) {
    o = o || {};
    var lines = s.lines || [];
    var title = s.title ? "<h2>" + rich(s.title) + "</h2>" : "";
    var text = s.text ? '<div class="tx">' + rich(s.text) + "</div>" : "";
    var img = s.picture ? '<img class="img" src="' + esc(s.picture) + '" alt="' + esc(s.alt) + '">' : "";
    if (s.kind === "cover" || s.kind === "section") {
      return '<section class="sld dk' + (s.kind === "section" ? " sec" : "") + (img ? " pic" : "") + '"><div class="in">' + (s.kind === "cover" ? '<img class="lg" src="/slides-mark.png" alt="Corro logo">' : "") + title + text + "</div>" + img + "</section>";
    }
    var body = s.kind === "steps" ? stepsHtml(lines) : s.kind === "table" ? tableHtml(lines) : s.kind === "quiz" ? quizHtml(s) : lines.length ? listHtml(lines) : "";
    var big = img && !lines.length && !s.text;
    return '<section class="sld' + (img ? (big ? " big" : " pic") : "") + (o.told ? " told" : "") + '"><div class="in">' + title + '<div class="bd">' + text + body + (big ? img : "") + "</div></div>" + (big ? "" : img)
      + '<div class="ft"><span>Corro Const. Development &amp; Trade Corporation</span><span>' + (o.n || "") + "</span></div></section>";
  }

  function style(doc) {
    if (doc.getElementById("slides-draw-css")) return;
    var s = doc.createElement("style");
    s.id = "slides-draw-css";
    s.textContent = CSS;
    doc.head.appendChild(s);
  }

  /* Puts the slide in `box` at `width` pixels wide, with the text as big as fits. */
  function draw(box, slide, o, width) {
    style(box.ownerDocument);
    box.innerHTML = html(slide, o);
    var el = box.firstChild;
    el.style.transform = "scale(" + width / 1600 + ")";
    var shrink = function (node, over, from, to) {
      for (var px = from; px >= to; px -= 2) { node.style.fontSize = px + "px"; if (!over()) return; }
    };
    var h = el.querySelector("h2"), inn = el.querySelector(".in"), bd = el.querySelector(".bd");
    if (h) shrink(h, function () { return h.scrollWidth > h.clientWidth + 1 || (bd ? h.offsetHeight > 250 : inn.scrollHeight > inn.clientHeight + 1); }, bd ? 76 : 128, 40);
    if (bd) shrink(bd, function () { return bd.scrollHeight > bd.clientHeight + 1 || bd.scrollWidth > bd.clientWidth + 1; }, 52, 18);
    return el;
  }

  return { draw: draw, html: html, split: split, style: style };
});
