/* Shows a PDF, a photo or a Word file inside a page, from its bytes.
   The browser's own PDF frame is not used: on an iPad it shows page 1 only.
   The bytes never leave the browser. pdf.js (Apache 2.0) and mammoth (BSD)
   are fetched from this site the first time they are needed. */
(function () {
  "use strict";
  var PDF = "/pdfjs-4.10.38.js", WORKER = "/pdfjs-worker-4.10.38.js", WORD = "/mammoth-1.13.1.js";

  /* What the file really is; old names and links often do not say. */
  function kindOf(b) {
    var head = String.fromCharCode.apply(null, b.subarray(0, 1024)), is = function (l) { return l.every(function (x, i) { return b[i] === x; }); };
    if (head.indexOf("%PDF-") >= 0) return "pdf";
    if (is([0xff, 0xd8, 0xff])) return "image/jpeg";
    if (is([0x89, 0x50, 0x4e, 0x47])) return "image/png";
    if (head.slice(0, 4) === "RIFF" && head.slice(8, 12) === "WEBP") return "image/webp";
    if (/^ftyp(heic|heix|mif1|hevc)/.test(head.slice(4, 12))) return "image/heic";
    if (is([0x50, 0x4b, 3, 4])) return "zip";
    return "";
  }
  function script(src) {
    return new Promise(function (ok, no) { var s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = function () { s.remove(); no(new Error("The viewer did not load. Check the internet connection and try again.")); }; document.head.appendChild(s); });
  }
  function picture(el, url, title) {
    return new Promise(function (ok, no) {
      var i = new Image(); i.alt = title; i.className = "sheet";
      i.onload = function () { el.textContent = ""; el.appendChild(i); ok(); };
      i.onerror = function () { no(new Error("This photo can't be shown here.")); };
      i.src = url;
    });
  }

  function pdf(el, bytes, title, on) {
    return import(PDF).then(function (lib) {
      lib.GlobalWorkerOptions.workerSrc = WORKER;
      var task = lib.getDocument({ data: bytes, isEvalSupported: false, verbosity: 0 });
      return task.promise.then(function (doc) {
        if (!on()) { task.destroy(); return; }
        return doc.getPage(1).then(function (first) {
          if (!on()) { task.destroy(); return; }
          var v = first.getViewport({ scale: 1 }), seen = new Map();
          el.textContent = "";
          /* Only the pages near the screen are drawn: an iPad gives canvases little memory. */
          var eye = new IntersectionObserver(function (list) { list.forEach(function (x) { seen.set(x.target, x.isIntersecting); if (x.isIntersecting) draw(x.target); else wipe(x.target); }); }, { root: el, rootMargin: "800px 0px" });
          var wipe = function (box) { if (box.job) { box.job.cancel(); box.job = null; } box.w = 0; box.textContent = ""; };
          var draw = function (box) {
            var w = Math.round(box.clientWidth);
            if (!w || box.w === w) return;
            box.w = w;
            doc.getPage(box.n).then(function (p) {
              if (!on() || !seen.get(box) || box.w !== w) return;
              var one = p.getViewport({ scale: 1 }), px = Math.min(w * Math.min(window.devicePixelRatio || 1, 2), 2600), view = p.getViewport({ scale: px / one.width }), c = document.createElement("canvas");
              c.width = Math.floor(view.width); c.height = Math.floor(view.height);
              c.setAttribute("role", "img"); c.setAttribute("aria-label", title + ", page " + box.n + " of " + doc.numPages);
              box.style.aspectRatio = one.width + " / " + one.height;
              if (box.job) box.job.cancel();
              var job = box.job = p.render({ canvasContext: c.getContext("2d"), viewport: view });
              return job.promise.then(function () { if (box.job === job) { box.job = null; box.replaceChildren(c); } });
            }).catch(function (e) { if (e && e.name !== "RenderingCancelledException" && on()) { box.w = 0; box.textContent = "Page " + box.n + " can't be shown."; } });
          };
          for (var n = 1; n <= doc.numPages; n += 1) { var box = document.createElement("div"); box.className = "sheet"; box.n = n; box.style.aspectRatio = v.width + " / " + v.height; el.appendChild(box); eye.observe(box); }
          var size = new ResizeObserver(function () { seen.forEach(function (yes, b) { if (yes) draw(b); }); });
          size.observe(el.firstChild);
          return function () { eye.disconnect(); size.disconnect(); seen.forEach(function (yes, b) { wipe(b); }); task.destroy(); };
        });
      }, function (e) { throw new Error(e && e.name === "PasswordException" ? "This PDF is locked with a password." : "This PDF can't be shown here."); });
    });
  }
  function word(el, bytes, title, on) {
    return (window.mammoth ? Promise.resolve() : script(WORD)).then(function () { return window.mammoth.convertToHtml({ arrayBuffer: bytes.buffer }); }).then(function (r) {
      if (!on()) return;
      var f = document.createElement("iframe"); f.setAttribute("sandbox", ""); f.title = title;
      f.srcdoc = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'"><style>body{font:16px/1.5 system-ui,sans-serif;margin:24px;color:#1a2333}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px;vertical-align:top}</style>' + r.value;
      el.textContent = ""; el.appendChild(f);
    }, function () { throw new Error("This Word file can't be shown here."); });
  }

  /* Draws into el. on() is false once the person has moved on. Gives back a
     function that frees the memory, or fails with words for the person. */
  function show(el, bytes, title, on) {
    var k = kindOf(bytes);
    if (k === "pdf") return pdf(el, bytes, title, on);
    if (k === "zip") return word(el, bytes, title, on);
    if (!k) return Promise.reject(new Error("This kind of file can't be shown here."));
    var url = URL.createObjectURL(new Blob([bytes], { type: k })), free = function () { URL.revokeObjectURL(url); };
    return picture(el, url, title).then(function () { return free; }, function (e) { free(); throw e; });
  }
  window.DocView = { show: show, kindOf: kindOf };
})();
