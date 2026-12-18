/**
 * Signed-notice PDF (A4) for the iPad page and the HR portal.
 *
 * Uses pdf-lib (window.PDFLib on the page, the pdf-lib package in tests).
 * Standard Helvetica covers the notice text; characters outside WinAnsi are
 * dropped so a name with a mark still produces a file.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrNoticePdf = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var COMPANY = "CORRO CONSTRUCTION DEVELOPMENT AND TRADE CORPORATION";
  var PAGE_W = 595.28;
  var PAGE_H = 841.89;
  var MARGIN = 48;

  function str(v) {
    return v == null ? "" : String(v);
  }

  function pdfSafe(v) {
    return str(v)
      .replace(/\u2013|\u2014/g, "-")
      .replace(/\u2018|\u2019/g, "'")
      .replace(/\u201c|\u201d/g, '"')
      .replace(/\u2022/g, "-")
      .replace(/\u00a0/g, " ")
      .replace(/[^\x09\x0a\x0d\x20-\x7e]/g, "");
  }

  function wrapLines(text, font, size, maxW) {
    var measure = function (t) { return font.widthOfTextAtSize(t, size); };
    var lines = [];
    String(pdfSafe(text)).split("\n").forEach(function (para) {
      var words = para.split(/\s+/).filter(Boolean);
      if (!words.length) { lines.push(""); return; }
      var line = "";
      words.forEach(function (word) {
        var candidate = line ? line + " " + word : word;
        if (measure(candidate) <= maxW) { line = candidate; return; }
        if (line) lines.push(line);
        if (measure(word) <= maxW) { line = word; return; }
        var chunk = "";
        for (var i = 0; i < word.length; i++) {
          var next = chunk + word.charAt(i);
          if (measure(next) <= maxW) chunk = next;
          else { if (chunk) lines.push(chunk); chunk = word.charAt(i); }
        }
        line = chunk;
      });
      if (line) lines.push(line);
    });
    return lines.length ? lines : [""];
  }

  function planBlocks(notice) {
    var n = notice || {};
    var blocks = [];
    blocks.push({ kind: "company", text: COMPANY });
    blocks.push({ kind: "title", text: n.title || "Notice" });
    [
      ["Date", n.notice_date],
      ["To", n.to_line],
      ["From", n.from_line],
      ["Subject", n.subject],
      ["Reference", n.reference_line],
    ].forEach(function (pair) {
      if (str(pair[1]).trim()) blocks.push({ kind: "meta", label: pair[0], text: pair[1] });
    });
    (n.sections || []).forEach(function (sec) {
      if (!sec) return;
      if (sec.type === "bullets") {
        (sec.items || []).forEach(function (item) { blocks.push({ kind: "bullet", text: item }); });
        return;
      }
      if (sec.type === "table") {
        blocks.push({
          kind: "table",
          title: sec.title || "",
          headers: sec.headers || [],
          rows: sec.rows || [],
          footer: sec.footer || [],
        });
        return;
      }
      if (sec.text) blocks.push({ kind: "paragraph", text: sec.text });
    });
    var prompts = n.prompts || [];
    if (prompts.length) {
      blocks.push({ kind: "heading", text: "Written response" });
      prompts.forEach(function (p) {
        var text = n.responses && p ? n.responses[p.key] : "";
        blocks.push({ kind: "response", label: (p && p.label) || "", text: text || "" });
      });
    }
    (n.signers || []).forEach(function (s) {
      if (!s) return;
      blocks.push({
        kind: "signature",
        name: s.name || "",
        role: s.role || "",
        signed_at: s.signed_at_manila || s.signed_at || "",
        png: s.signature_png || "",
      });
    });
    blocks.push({ kind: "issuer", name: n.issuer_name || "", title: n.issuer_title || "" });
    return blocks;
  }

  function libOf(explicit) {
    if (explicit) return explicit;
    if (typeof PDFLib !== "undefined") return PDFLib;
    if (typeof require === "function") {
      try { return require("pdf-lib"); } catch (e) { /* the page loads pdf-lib.min.js first */ }
    }
    return null;
  }

  function pngBytes(dataUrl) {
    var m = str(dataUrl).match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return null;
    var b64 = m[1];
    if (typeof Buffer !== "undefined") return Buffer.from(b64, "base64");
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function buildNoticePdf(notice, pdfLib) {
    var lib = libOf(pdfLib);
    if (!lib || !lib.PDFDocument) throw new Error("The PDF maker is not loaded.");
    var doc = await lib.PDFDocument.create();
    doc.setTitle(pdfSafe((notice && notice.title) || "Notice").slice(0, 180) || "Notice");
    doc.setAuthor(COMPANY);
    var font = await doc.embedFont(lib.StandardFonts.Helvetica);
    var bold = await doc.embedFont(lib.StandardFonts.HelveticaBold);
    var ink = lib.rgb(0.11, 0.14, 0.18);
    var muted = lib.rgb(0.35, 0.39, 0.45);
    var rule = lib.rgb(0.75, 0.78, 0.82);
    var page = doc.addPage([PAGE_W, PAGE_H]);
    var y = PAGE_H - MARGIN;
    var maxW = PAGE_W - MARGIN * 2;

    function newPage() {
      page = doc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - MARGIN;
    }
    function ensure(h) {
      if (y - h < MARGIN + 18) newPage();
    }
    function draw(text, opts) {
      opts = opts || {};
      var size = opts.size || 11;
      var face = opts.bold ? bold : font;
      var color = opts.color || ink;
      var lines = opts.wrap === false ? [pdfSafe(text)] : wrapLines(text, face, size, opts.maxW || maxW);
      var gap = opts.gap == null ? 3 : opts.gap;
      lines.forEach(function (row) {
        ensure(size + gap);
        var x = MARGIN;
        if (opts.align === "center" && row) {
          x = MARGIN + Math.max(0, (maxW - face.widthOfTextAtSize(row, size)) / 2);
        }
        if (row) page.drawText(row, { x: x, y: y - size, size: size, font: face, color: color });
        y -= size + gap;
      });
    }
    function hairline() {
      ensure(10);
      page.drawLine({
        start: { x: MARGIN, y: y - 2 },
        end: { x: PAGE_W - MARGIN, y: y - 2 },
        thickness: 0.6,
        color: rule,
      });
      y -= 12;
    }
    function colCount(block) {
      var n = (block.headers || []).length;
      (block.rows || []).forEach(function (r) { n = Math.max(n, (r || []).length); });
      n = Math.max(n, (block.footer || []).length);
      return Math.max(1, Math.min(n, 8));
    }
    function drawTable(block) {
      if (block.title) draw(block.title, { size: 11, bold: true, gap: 3 });
      var cols = colCount(block);
      var colW = maxW / cols;
      var size = cols > 5 ? 8 : 9;
      function paint(cells, face, fill) {
        var wrapped = [];
        var lines = 1;
        for (var c = 0; c < cols; c++) {
          var bits = wrapLines((cells && cells[c]) || "", face, size, colW - 8);
          wrapped.push(bits);
          lines = Math.max(lines, bits.length);
        }
        var h = lines * (size + 2) + 8;
        ensure(h);
        if (fill) {
          page.drawRectangle({ x: MARGIN, y: y - h, width: maxW, height: h, color: lib.rgb(0.94, 0.95, 0.96) });
        }
        page.drawRectangle({ x: MARGIN, y: y - h, width: maxW, height: h, borderColor: rule, borderWidth: 0.4 });
        for (var i = 0; i < cols; i++) {
          wrapped[i].forEach(function (bit, li) {
            if (!bit) return;
            page.drawText(bit, {
              x: MARGIN + i * colW + 4,
              y: y - 4 - size - li * (size + 2),
              size: size,
              font: face,
              color: ink,
            });
          });
        }
        y -= h;
      }
      if ((block.headers || []).length) paint(block.headers, bold, true);
      (block.rows || []).forEach(function (r) { paint(r || [], font, false); });
      if ((block.footer || []).some(function (c) { return str(c).trim(); })) paint(block.footer, bold, false);
      y -= 8;
    }

    var blocks = planBlocks(notice);
    for (var b = 0; b < blocks.length; b++) {
      var block = blocks[b];
      if (block.kind === "company") {
        draw(block.text, { size: 9, bold: true, align: "center", gap: 2 });
        draw("Human Resources", { size: 9, color: muted, align: "center", gap: 2 });
        hairline();
        continue;
      }
      if (block.kind === "title") {
        draw(block.text, { size: 16, bold: true, align: "center", gap: 8 });
        continue;
      }
      if (block.kind === "meta") {
        ensure(16);
        var label = pdfSafe(block.label);
        page.drawText(label, { x: MARGIN, y: y - 11, size: 11, font: bold, color: ink });
        var labelW = bold.widthOfTextAtSize(label, 11) + 10;
        var rest = wrapLines(block.text, font, 11, maxW - labelW);
        rest.forEach(function (row, i) {
          if (i) ensure(14);
          if (row) page.drawText(row, { x: MARGIN + labelW, y: y - 11, size: 11, font: font, color: ink });
          y -= 14;
        });
        if (!rest.length) y -= 14;
        continue;
      }
      if (block.kind === "heading") {
        y -= 6;
        draw(block.text, { size: 12, bold: true, gap: 4 });
        continue;
      }
      if (block.kind === "paragraph") {
        draw(block.text, { size: 11, gap: 3 });
        y -= 6;
        continue;
      }
      if (block.kind === "bullet") {
        var rows = wrapLines(block.text, font, 11, maxW - 16);
        rows.forEach(function (row, i) {
          ensure(14);
          if (i === 0) page.drawText("-", { x: MARGIN, y: y - 11, size: 11, font: font, color: ink });
          if (row) page.drawText(row, { x: MARGIN + 14, y: y - 11, size: 11, font: font, color: ink });
          y -= 14;
        });
        continue;
      }
      if (block.kind === "response") {
        draw(block.label, { size: 11, bold: true, gap: 2 });
        draw(str(block.text).trim() ? block.text : "-", { size: 11, gap: 3 });
        y -= 4;
        continue;
      }
      if (block.kind === "table") {
        drawTable(block);
        continue;
      }
      if (block.kind === "signature") {
        y -= 6;
        draw((block.role ? block.role + ": " : "") + (block.name || "Signer"), { size: 11, bold: true, gap: 2 });
        var bytes = pngBytes(block.png);
        if (bytes) {
          try {
            var img = await doc.embedPng(bytes);
            var w = Math.min(180, img.width);
            var h = Math.min(72, img.height * (w / Math.max(1, img.width)));
            ensure(h + 4);
            page.drawImage(img, { x: MARGIN, y: y - h, width: w, height: h });
            y -= h + 4;
          } catch (e) { /* a bad image does not drop the rest of the notice */ }
        }
        draw(block.signed_at ? "Signed " + block.signed_at : "Not signed yet", { size: 9, color: muted, gap: 2 });
        continue;
      }
      if (block.kind === "issuer") {
        y -= 8;
        draw("Issued & Reviewed By", { size: 12, bold: true, gap: 4 });
        ensure(36);
        page.drawLine({
          start: { x: MARGIN, y: y - 28 },
          end: { x: MARGIN + 220, y: y - 28 },
          thickness: 0.7,
          color: ink,
        });
        y -= 42;
        draw(block.name || " ", { size: 11, bold: true, gap: 1 });
        draw(block.title || " ", { size: 10, color: muted, gap: 2 });
      }
    }

    var pages = doc.getPages();
    pages.forEach(function (p, i) {
      var stamp = "Page " + (i + 1) + " of " + pages.length;
      p.drawText(stamp, {
        x: PAGE_W - MARGIN - font.widthOfTextAtSize(stamp, 8),
        y: 28,
        size: 8,
        font: font,
        color: muted,
      });
    });
    return doc.save();
  }

  return {
    COMPANY: COMPANY,
    PAGE_H: PAGE_H,
    PAGE_W: PAGE_W,
    buildNoticePdf: buildNoticePdf,
    pdfSafe: pdfSafe,
    planBlocks: planBlocks,
    wrapLines: wrapLines,
  };
});
