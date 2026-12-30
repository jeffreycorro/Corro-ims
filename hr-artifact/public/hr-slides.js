/**
 * Presentations, HR's side (2026-12-30).
 *
 * HR makes and edits slides here. Staff see them at /present#t=<token>, a page
 * with nothing of the portal on it. Changes save by themselves; the open page
 * shows them after a refresh.
 *
 * Needs public.hr_slides (supabase/migrations/20261230000020_hr_slides.sql).
 * Loaded by claude-shim.js, after slides-draw.js.
 */
/* global S, openModal, closeModal, askConfirm, slidesDraw */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && window && window.document) {
    window.hrSlides = api;
    var go = function () { try { api.attach(window); } catch (e) { /* the portal keeps working without it */ } };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var VIEW = "slides";
  var API = "/.netlify/functions/slides";
  var FILES = "/.netlify/functions/files";
  var KIND = { list: "List", steps: "Numbered steps", table: "Table", quiz: "Question", section: "Chapter title", cover: "First or last slide" };
  var HELP = {
    list: "One point per line. For a bold start, type Name: the rest.",
    steps: "One step per line. The numbers are added for you.",
    table: "One row per line, with | between the two columns.",
    quiz: "One answer per line. When you present, the first press shows the right one.",
  };
  var st = { decks: [], loaded: false, error: "", deck: null, at: 0, note: "", timer: null, saving: null, dirty: false, stuck: false, pics: {} };

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) { return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function el(id) { return document.getElementById(id); }
  function toast(m, k) { if (typeof window.toast === "function") window.toast(m, k); }
  function when(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? "" : d.toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }
  function post(url, body) {
    return fetch(url, { method: "POST", credentials: "include", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) { var e = new Error(str(j.error) || "The HR server said no (" + res.status + ")."); e.code = j.code; throw e; }
        return j;
      });
    });
  }
  function call(body) { return post(API, body); }

  function blank(kind) { return { kind: kind || "list", title: "", text: "", lines: [], answer: 0, img: "", alt: "", notes: "", hidden: false }; }
  function hasGap(v) { return /\[\[[\s\S]*?\]\]/.test(str(v)); }
  function gaps(s) { return s.hidden ? 0 : [s.title, s.text].concat(s.lines || []).filter(hasGap).length; }
  function total(list) { return list.reduce(function (n, s) { return n + gaps(s); }, 0); }

  /* Typed or pasted words into slides: an empty line starts a new slide, the
     first line is its title. Bullets and numbers in front are taken off. */
  function fromText(text) {
    return str(text).replace(/\r\n?/g, "\n").split(/\n\s*\n+/).map(function (part) {
      var rows = part.split("\n").map(function (l) { return l.trim(); }).filter(Boolean);
      if (!rows.length) return null;
      var s = blank("list");
      s.title = rows.shift().slice(0, 200);
      var numbered = rows.length > 1 && rows.every(function (l) { return /^\d{1,2}[.)]\s+/.test(l); });
      if (numbered) s.kind = "steps";
      s.lines = rows.map(function (l) { return l.replace(/^(?:[-*•–]|\d{1,2}[.)])\s+/, ""); });
      if (!s.lines.length) s.kind = "section";
      return s;
    }).filter(Boolean).reduce(function (out, s) {
      /* more than 8 points do not read well on one slide */
      if (s.lines.length <= 8) return out.concat([s]);
      for (var i = 0; i < s.lines.length; i += 6) out.push(Object.assign({}, s, { title: s.title + (i ? " (continued)" : ""), lines: s.lines.slice(i, i + 6), kind: "list" }));
      return out;
    }, []);
  }

  /* ---- the list ---- */

  function load() {
    return call({ action: "list" }).then(function (out) { st.decks = out.decks || []; st.error = ""; }, function (err) { st.error = err.message; }).then(function () { st.loaded = true; redraw(); });
  }
  function listHtml() {
    var h = st.error ? '<div class="note" style="border-left-color:var(--crit)">' + esc(st.error) + "</div>" : "";
    h += '<div class="row" style="margin-bottom:14px"><button type="button" class="btn pri" data-sl="new">New presentation</button></div>'
      + '<div class="note" style="margin-bottom:14px">Prepare the slides here. When you present, press Present: it opens a page with only the slides, so nobody sees the portal. On the TV or projector computer, open the presentation’s link instead of signing in.</div>';
    if (!st.loaded) return h + '<div class="card"><div class="empty">Loading…</div></div>';
    if (!st.decks.length) return h + '<div class="card"><div class="empty">No presentations yet. Press New presentation and start from Onboarding for new hires.</div></div>';
    return h + '<div class="card"><div class="tw"><table><thead><tr><th>Presentation</th><th>Slides</th><th>Link</th><th>Last change</th><th></th></tr></thead><tbody>' + st.decks.map(function (d) {
      var b = function (a, t, pri) { return '<button type="button" class="btn sm' + (pri ? " pri" : "") + '" data-sl="' + a + '" data-id="' + esc(d.id) + '">' + t + "</button> "; };
      return '<tr><td class="nm">' + esc(d.title) + (d.gaps ? '<div style="margin-top:3px"><span class="pill warn">' + d.gaps + " to fill in</span></div>" : "") + '</td><td class="mono">' + d.count + "</td><td>" + (d.url ? '<span class="pill ok">On</span>' : '<span class="pill mut">Off</span>')
        + "</td><td>" + esc(when(d.updatedAt)) + '</td><td style="white-space:nowrap">' + b("present", "Present", 1) + b("open", "Edit") + b("share", "Link and QR") + b("copy", "Copy") + b("remove", "Delete") + "</td></tr>";
    }).join("") + "</tbody></table></div></div>";
  }

  /* ---- saving ---- */

  function note(t) { st.note = t; var n = el("sl-saved"); if (n) n.textContent = t; }
  function changed() {
    st.dirty = true;
    if (st.stuck) return;
    clearTimeout(st.timer);
    st.timer = setTimeout(function () { flush().catch(function () {}); }, 1200);
  }
  function flush() {
    clearTimeout(st.timer);
    if (st.saving) return st.saving.then(flush);
    var d = st.deck;
    if (!st.dirty || !d) return Promise.resolve();
    if (st.stuck) return Promise.reject(new Error(st.note));
    st.dirty = false;
    note("Saving…");
    var bad = null;
    st.saving = call({ action: "save", id: d.id, rev: d.rev, title: d.title, slides: d.slides }).then(function (out) {
      d.rev = out.deck.rev;
      note("Saved " + when(out.deck.updatedAt));
    }, function (err) {
      bad = err;
      st.dirty = true;
      if (err.code === "conflict") { st.stuck = true; note(err.message + " Copy anything you need first."); } else {
        note("Not saved yet. " + err.message);
        st.timer = setTimeout(function () { flush().catch(function () {}); }, 6000);
      }
    }).then(function () { st.saving = null; if (bad) throw bad; });
    return st.saving;
  }

  /* ---- the editor ---- */

  function picUrl(p) { return p ? st.pics[p] || FILES + "?path=" + encodeURIComponent(p) : ""; }
  function railHtml() {
    return st.deck.slides.map(function (s, i) {
      return '<button type="button" class="sl-i' + (i === st.at ? " on" : "") + (s.hidden ? " off" : "") + (s.kind === "section" || s.kind === "cover" ? " ch" : "") + '" data-sl="pick" data-i="' + i + '"' + (i === st.at ? ' aria-current="true"' : "") + "><i>" + (i + 1) + "</i><span>" + esc(s.title || "No title yet") + "</span>"
        + (s.hidden ? '<span class="pill mut">Hidden</span>' : gaps(s) ? '<span class="pill warn">Fill in</span>' : "") + "</button>";
    }).join("");
  }
  function gapNote() {
    var n = total(st.deck.slides);
    return n ? '<div class="note" style="border-left-color:var(--warn)">' + n + (n === 1 ? " thing" : " things") + " still to fill in, marked yellow. Staff do not see a yellow line; it stays out of the slides until you replace it, brackets included.</div>" : "";
  }
  function formHtml() {
    var s = st.deck.slides[st.at];
    var b = function (a, t, off) { return '<button type="button" class="btn sm" data-sl="' + a + '"' + (off ? " disabled" : "") + ">" + t + "</button> "; };
    return '<div class="row" style="justify-content:space-between"><div class="row">' + b("up", "Move up", st.at === 0) + b("down", "Move down", st.at === st.deck.slides.length - 1) + b("dup", "Duplicate") + b("hide", s.hidden ? "Show this slide" : "Hide this slide") + b("del", "Delete slide", st.deck.slides.length === 1) + "</div></div>"
      + '<div class="sl-2"><div class="f"><label for="sl-title">Title</label><input id="sl-title" maxlength="200" value="' + esc(s.title) + '"></div>'
      + '<div class="f"><label for="sl-kind">Kind of slide</label><select id="sl-kind">' + Object.keys(KIND).map(function (k) { return '<option value="' + k + '"' + (k === s.kind ? " selected" : "") + ">" + KIND[k] + "</option>"; }).join("") + "</select></div></div>"
      + (HELP[s.kind] ? '<div class="f"><label for="sl-lines">Points</label><textarea id="sl-lines" rows="7">' + esc((s.lines || []).join("\n")) + '</textarea><div class="hint">' + HELP[s.kind] + "</div></div>" : "")
      + (s.kind === "quiz" ? '<div class="f"><label for="sl-answer">Right answer</label><select id="sl-answer">' + answers(s) + "</select></div>" : "")
      + '<div class="f"><label for="sl-text">' + (HELP[s.kind] ? "Sentence above the points (optional)" : "Words under the title") + '</label><textarea id="sl-text" rows="2">' + esc(s.text) + "</textarea></div>"
      + '<div class="row"><button type="button" class="btn sm" data-sl="pic">' + (s.img ? "Change picture" : "Add picture") + "</button>" + (s.img ? b("nopic", "Remove picture") : "") + '<span class="hint">Do not use a picture that shows staff records, prices or IDs.</span></div>'
      + (s.img ? '<div class="f"><label for="sl-alt">What the picture shows</label><input id="sl-alt" maxlength="200" value="' + esc(s.alt) + '"></div>' : "")
      + '<div class="f"><label for="sl-notes">Your notes (staff never see these)</label><textarea id="sl-notes" rows="4">' + esc(s.notes) + "</textarea></div>";
  }
  function answers(s) { return (s.lines || []).map(function (l, i) { return '<option value="' + i + '"' + (i === s.answer ? " selected" : "") + ">" + String.fromCharCode(65 + i) + ". " + esc(l.slice(0, 70)) + "</option>"; }).join(""); }
  function editorHtml() {
    return '<div id="sl-root"><div class="row" style="justify-content:space-between;margin-bottom:12px"><div class="row" style="flex:1;min-width:260px"><button type="button" class="btn" data-sl="back">All presentations</button><div class="f" style="flex:1;max-width:420px"><input id="sl-name" aria-label="Name of the presentation" maxlength="120" value="' + esc(st.deck.title) + '" style="font-weight:600"></div><span class="hint" id="sl-saved" role="status">' + esc(st.note) + "</span></div>"
      + '<div class="row"><button type="button" class="btn" data-sl="share" data-id="' + esc(st.deck.id) + '">Link and QR</button><button type="button" class="btn pri" data-sl="present" data-id="' + esc(st.deck.id) + '">Present</button></div></div>'
      + '<div id="sl-gaps">' + gapNote() + '</div><div class="sl-g"><div class="card sl-rail"><div id="sl-rail">' + railHtml() + '</div><button type="button" class="btn" data-sl="add" style="margin:10px;justify-content:center">Add a slide after this</button></div>'
      + '<div class="sl-main"><div id="sl-prev" aria-label="How the slide looks"></div><div class="card stack" style="padding:14px" id="sl-form">' + formHtml() + "</div></div></div></div>";
  }
  function css() {
    if (el("sl-css")) return;
    var s = document.createElement("style");
    s.id = "sl-css";
    s.textContent = ".sl-g{display:grid;grid-template-columns:280px minmax(0,1fr);gap:16px;margin-top:12px;align-items:start}.sl-rail{display:flex;flex-direction:column;position:sticky;top:64px;max-height:calc(100vh - 90px)}#sl-rail{overflow:auto;padding:6px}"
      + ".sl-i{display:flex;gap:8px;align-items:baseline;width:100%;text-align:left;border:0;background:none;padding:7px 8px;border-radius:5px;cursor:pointer;font-size:13px;line-height:1.35}.sl-i i{font-style:normal;color:var(--ink3);min-width:20px;font-variant-numeric:tabular-nums}.sl-i span:nth-child(2){flex:1}.sl-i.ch{font-weight:600}.sl-i:hover{background:var(--surface2)}.sl-i.on{background:var(--accent-soft);color:var(--accent-ink)}.sl-i.off{opacity:.6}"
      + "#sl-prev{position:relative;overflow:hidden;border:1px solid var(--line);border-radius:4px;margin-bottom:12px;width:100%;max-width:820px;aspect-ratio:16/9;background:#fff}.sl-main{min-width:0}.sl-2{display:grid;grid-template-columns:minmax(0,1fr) 190px;gap:10px}#sl-form textarea{resize:vertical;line-height:1.5}"
      + "@media(max-width:900px){.sl-g{grid-template-columns:minmax(0,1fr)}.sl-rail{position:static;max-height:260px}}@media(max-width:560px){.sl-2{grid-template-columns:minmax(0,1fr)}}";
    document.head.appendChild(s);
  }
  function preview() {
    var box = el("sl-prev");
    if (!box || typeof slidesDraw === "undefined") return;
    var s = st.deck.slides[st.at];
    slidesDraw.draw(box, Object.assign({}, s, { picture: picUrl(s.img) }), { n: st.at + 1, told: s.kind === "quiz" }, box.clientWidth || 640);
  }
  function paint(form) {
    el("sl-rail").innerHTML = railHtml();
    el("sl-gaps").innerHTML = gapNote();
    if (form) {
      el("sl-form").innerHTML = formHtml();
      var on = el("sl-rail").querySelector(".on");
      if (on) on.scrollIntoView({ block: "nearest" });
    }
    preview();
  }
  function typed(t) {
    var d = st.deck, s = d.slides[st.at];
    if (t.id === "sl-name") { d.title = t.value; changed(); return; }
    if (t.id === "sl-title") s.title = t.value;
    else if (t.id === "sl-lines") {
      s.lines = t.value.split("\n").map(function (l) { return l.trim(); }).filter(Boolean).slice(0, 14);
      if (s.answer >= s.lines.length) s.answer = 0;
      if (el("sl-answer")) el("sl-answer").innerHTML = answers(s);
    } else if (t.id === "sl-text") s.text = t.value;
    else if (t.id === "sl-notes") s.notes = t.value;
    else if (t.id === "sl-alt") s.alt = t.value;
    else if (t.id === "sl-answer") s.answer = Number(t.value);
    else if (t.id === "sl-kind") { s.kind = t.value; changed(); paint(true); el("sl-kind").focus(); return; } else return;
    changed();
    if (t.id !== "sl-notes") paint(false);
  }

  function open(id) {
    return call({ action: "get", id: id }).then(function (out) { edit(out.deck); }).catch(function (err) { toast(err.message, "err"); });
  }
  function edit(deck) {
    st.deck = deck;
    if (!deck.slides.length) deck.slides.push(blank("cover"));
    st.at = 0; st.note = ""; st.dirty = false; st.stuck = false;
    window.scrollTo(0, 0);
    redraw(true);
  }

  /* ---- windows ---- */

  function newModal() {
    var way = function (v, t, h, on) { return '<label style="display:flex;gap:10px;padding:9px 0;align-items:flex-start"><input type="radio" name="sl-way" value="' + v + '"' + (on ? " checked" : "") + ' style="margin-top:3px"><span><b>' + t + '</b><br><span class="hint">' + h + "</span></span></label>"; };
    openModal({
      title: "New presentation",
      body: way("onboarding", "Onboarding for new hires", "Ready made from the company orientation and handbook. You fill in the yellow parts.", 1) + way("safety", "Site safety orientation", "A short version for site workers, subcon workers and visitors.")
        + way("text", "From my own words", "Paste a memo or a list. An empty line starts a new slide; its first line becomes the title.") + way("blank", "Start empty", "One empty slide.")
        + '<div class="f" id="sl-paste" hidden><label for="sl-words">Your words</label><textarea id="sl-words" rows="9" placeholder="New uniform rule&#10;Starts February 1&#10;Wear it on client days&#10;&#10;Who to ask&#10;HR"></textarea></div>',
      foot: '<button type="button" class="btn" id="sl-no">Cancel</button><button type="button" class="btn pri" id="sl-yes">Make it</button>',
    });
    var way0 = function () { return document.querySelector('[name="sl-way"]:checked').value; };
    document.querySelectorAll('[name="sl-way"]').forEach(function (r) { r.onchange = function () { el("sl-paste").hidden = way0() !== "text"; if (way0() === "text") el("sl-words").focus(); }; });
    el("sl-no").onclick = closeModal;
    el("sl-yes").onclick = function () {
      var b = this, w = way0(), start;
      if (w === "text") {
        var slides = fromText(el("sl-words").value);
        if (!slides.length) { toast("Paste or type your words first.", "err"); return; }
        start = Promise.resolve({ title: slides[0].title, slides: slides });
      } else if (w === "blank") start = Promise.resolve({ title: "New presentation", slides: [Object.assign(blank("cover"), { title: "New presentation" })] });
      else start = call({ action: "starter", name: w });
      b.disabled = true;
      start.then(function (d) { return call({ action: "save", title: d.title, slides: d.slides }); }).then(function (out) { closeModal(); edit(out.deck); load(); }).catch(function (err) { b.disabled = false; toast(err.message, "err"); });
    };
  }

  /* The link of a presentation, turned on when it has none. */
  function linkFor(id, set) {
    return (st.deck && st.deck.id === id ? flush() : Promise.resolve()).then(function () { return call({ action: "link", id: id, set: set || "on" }); }).then(function (out) {
      if (st.deck && st.deck.id === id) st.deck.rev = out.deck.rev;
      st.decks = st.decks.map(function (d) { return d.id === id ? out.deck : d; });
      return out.deck;
    });
  }
  function present(id) {
    /* opened inside the press, or the browser blocks it as a pop-up */
    var w = window.open("", "_blank");
    linkFor(id).then(function (d) {
      if (w) { w.opener = null; w.location.replace(d.url); } else share(id);
    }).catch(function (err) { if (w) w.close(); toast(err.message, "err"); });
  }
  function share(id) {
    linkFor(id).then(function (d) {
      var qr = "", notesQr = "", mine = d.url.replace("#t=", "#n=1&t=");
      try { qr = window.hrQr.svg(d.url, { px: 190, title: "QR code of the slides" }); notesQr = window.hrQr.svg(mine, { px: 190, title: "QR code of your notes" }); } catch (e) { qr = ""; }
      var box = function (q) { return q ? '<div style="background:#fff;padding:6px;border:1px solid var(--line2);border-radius:6px;line-height:0;width:max-content;margin:8px 0">' + q + "</div>" : ""; };
      openModal({
        title: "Link: " + d.title,
        body: '<div style="display:flex;gap:26px;flex-wrap:wrap"><div style="flex:1;min-width:230px"><b>The slides</b><div class="hint">For the TV or projector computer. No sign-in, slides only.</div>' + box(qr) + '<a class="btn sm" href="' + esc(d.url) + '" target="_blank" rel="noopener">Open the slides</a></div>'
          + '<div style="flex:1;min-width:230px"><b>Your notes, on your phone</b><div class="hint">Only opens where you are signed in to this portal.</div>' + box(notesQr) + '<a class="btn sm" href="' + esc(mine) + '" target="_blank" rel="noopener">Open my notes</a></div></div>'
          + '<div class="f" style="margin-top:14px"><label for="sl-url">Link of the slides</label><input id="sl-url" readonly value="' + esc(d.url) + '" style="font-family:var(--f-mono);font-size:12px"></div>'
          + '<div class="hint" style="margin-top:6px">Anyone with this link can see the slides, so keep names, pay and private matters out of them. If the link reached the wrong person, make a new one: the old one stops working.</div>',
        foot: '<button type="button" class="btn" id="sl-off">Turn off the link</button><button type="button" class="btn" id="sl-new">Make a new link</button><button type="button" class="btn pri" id="sl-cp">Copy the link</button>',
      });
      el("sl-cp").onclick = function () { navigator.clipboard.writeText(d.url).then(function () { toast("Copied.", "ok"); }, function () { el("sl-url").select(); }); };
      el("sl-new").onclick = function () { linkFor(id, "new").then(function () { toast("New link made. The old one no longer works.", "ok"); share(id); }).catch(function (err) { toast(err.message, "err"); }); };
      el("sl-off").onclick = function () { linkFor(id, "off").then(function () { closeModal(); toast("The link is off.", "ok"); redraw(); }).catch(function (err) { toast(err.message, "err"); }); };
      redraw();
    }).catch(function (err) { toast(err.message, "err"); });
  }

  /* Drawn again as a JPEG, at most 1920 wide: smaller, and without the place
     and time a phone hides inside a photo. */
  function shrink(file) {
    return new Promise(function (ok, no) {
      var i = new Image(), u = URL.createObjectURL(file);
      i.onload = function () {
        var k = Math.min(1, 1920 / Math.max(i.naturalWidth, i.naturalHeight)), c = document.createElement("canvas");
        c.width = Math.round(i.naturalWidth * k); c.height = Math.round(i.naturalHeight * k);
        var g = c.getContext("2d");
        g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(i, 0, 0, c.width, c.height);
        URL.revokeObjectURL(u);
        c.toBlob(function (b) { if (b) ok(b); else no(new Error("That picture could not be read.")); }, "image/jpeg", 0.86);
      };
      i.onerror = function () { URL.revokeObjectURL(u); no(new Error("That picture could not be read. Use a JPG or PNG.")); };
      i.src = u;
    });
  }
  function picture() {
    var s = st.deck.slides[st.at], i = document.createElement("input");
    i.type = "file"; i.accept = "image/*";
    i.onchange = function () {
      var f = i.files && i.files[0];
      if (!f) return;
      toast("Uploading the picture…");
      shrink(f).then(function (b) {
        return post(FILES, { op: "upload_url", title: "slide.jpg", contentMimeType: "image/jpeg", size: b.size, parentId: "slides" }).then(function (u) {
          return fetch(u.uploadUrl, { method: "PUT", credentials: "omit", headers: { "content-type": "image/jpeg", "x-upsert": "true" }, body: b }).then(function (res) {
            if (!res.ok) throw new Error("The picture did not upload (" + res.status + "). Try again.");
            st.pics[u.path] = URL.createObjectURL(b);
            s.img = u.path; s.alt = "";
            changed();
            if (el("sl-form")) paint(true);
          });
        });
      }).catch(function (err) { toast(err.message, "err"); });
    };
    i.click();
  }

  function onClick(t) {
    var a = t.getAttribute("data-sl"), id = t.getAttribute("data-id"), d = st.deck, s = d && d.slides[st.at];
    if (a === "new") return newModal();
    if (a === "open") return open(id);
    if (a === "present") return present(id);
    if (a === "share") return share(id);
    if (a === "copy") return call({ action: "get", id: id }).then(function (out) { return call({ action: "save", title: "Copy of " + out.deck.title, slides: out.deck.slides }); }).then(function (out) { edit(out.deck); load(); }).catch(function (err) { toast(err.message, "err"); });
    if (a === "remove") {
      var one = st.decks.filter(function (x) { return x.id === id; })[0] || {};
      return askConfirm("Delete “" + str(one.title) + "”? Its link stops working.").then(function (yes) {
        if (yes) return call({ action: "remove", id: id }).then(load);
      }).catch(function (err) { toast(err.message, "err"); });
    }
    if (!d) return null;
    if (a === "back") {
      return flush().catch(function (err) {
        return askConfirm("Your last changes are not saved: " + err.message + " Leave anyway?").then(function (yes) { if (!yes) throw new Error("stay"); });
      }).then(function () { clearTimeout(st.timer); st.dirty = false; st.deck = null; redraw(true); load(); }, function () {});
    }
    if (a === "pick") { st.at = Number(t.getAttribute("data-i")); return paint(true); }
    if (a === "pic") return picture();
    if (a === "nopic") { s.img = ""; s.alt = ""; } else if (a === "hide") s.hidden = !s.hidden;
    else if (a === "add") { d.slides.splice(st.at + 1, 0, blank("list")); st.at += 1; } else if (a === "dup") { d.slides.splice(st.at + 1, 0, JSON.parse(JSON.stringify(s))); st.at += 1; } else if (a === "up" || a === "down") {
      var to = st.at + (a === "up" ? -1 : 1);
      if (to < 0 || to >= d.slides.length) return null;
      d.slides.splice(st.at, 1); d.slides.splice(to, 0, s); st.at = to;
    } else if (a === "del") {
      return askConfirm("Delete the slide “" + str(s.title || "No title yet") + "”?").then(function (yes) {
        if (!yes) return;
        d.slides.splice(st.at, 1);
        st.at = Math.max(0, Math.min(st.at, d.slides.length - 1));
        changed(); paint(true);
      });
    } else return null;
    changed();
    paint(true);
    if (a === "add") el("sl-title").focus();
    return null;
  }

  /* ---- putting it in the portal ---- */

  function redraw(force) {
    if (S.ui.view !== VIEW) return;
    if (force) el("view").innerHTML = "";
    window.render();
  }
  function ensureNav() {
    var nav = el("nav");
    if (!nav || typeof S === "undefined") return;
    var btn = nav.querySelector('[data-nav="' + VIEW + '"]');
    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-nav", VIEW);
      var after = nav.querySelector('[data-nav="onboarding"]');
      if (after) after.parentNode.insertBefore(btn, after.nextSibling);
      else nav.appendChild(btn);
      btn.onclick = function () { window.go(VIEW); };
    }
    btn.className = "nav-i" + (S.ui.view === VIEW ? " on" : "");
    btn.innerHTML = '<svg><use href="#i-doc"/></svg><span>Presentations</span>';
  }
  function attach(host) {
    if (host.__hrSlidesAttached) return;
    host.__hrSlidesAttached = true;
    css();
    var nav = host.renderNav;
    if (typeof nav === "function") host.renderNav = function () { var out = nav.apply(this, arguments); ensureNav(); return out; };
    var draw = host.render;
    if (typeof draw === "function") host.render = function () {
      if (typeof S !== "undefined" && S.ready && S.ui.view === VIEW) {
        host.renderNav();
        if (typeof host.setCrumb === "function") host.setCrumb("Presentations", "Slides for onboarding, safety and new rules");
        /* the portal draws again whenever data arrives: never over a slide being typed */
        if (st.deck && el("sl-root")) return;
        el("view").innerHTML = st.deck ? editorHtml() : listHtml();
        if (st.deck) preview();
        else if (!st.loaded && !st.asked) { st.asked = true; load(); }
        return;
      }
      return draw.apply(this, arguments);
    };
    document.addEventListener("click", function (ev) {
      var t = ev.target.closest && ev.target.closest("[data-sl]");
      if (t) { ev.preventDefault(); onClick(t); }
    });
    document.addEventListener("input", function (ev) { if (st.deck && ev.target.closest && ev.target.closest("#sl-root")) typed(ev.target); });
    window.addEventListener("resize", function () { if (st.deck && el("sl-prev")) preview(); });
    window.addEventListener("beforeunload", function (ev) { if (st.dirty || st.saving) { flush().catch(function () {}); ev.preventDefault(); ev.returnValue = ""; } });
    if (typeof S !== "undefined" && S.ready) ensureNav();
  }

  return { VIEW: VIEW, attach: attach, fromText: fromText, gaps: gaps, state: st };
});
