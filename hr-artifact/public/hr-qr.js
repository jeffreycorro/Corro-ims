/*
 * hr-qr.js — a small QR code maker for the HR portal (2026-12-08d).
 *
 * Draws a link as a QR code so an employee can scan it off Domingo's screen
 * with the office iPad (hr-doc-sign.js puts it in the document window).
 * Byte mode, error correction level M, versions 1–10 (links up to 213
 * bytes). No network, no library: the standard QR Code (ISO/IEC 18004)
 * steps, written out here.
 *
 *   hrQr.encode(text) → { size, modules }  modules[y][x] true = dark
 *   hrQr.svg(text, { px, border, title }) → "<svg …>" string
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrQr = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  /* Level M, index = version (1–10). */
  var ECC_PER_BLOCK = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
  var BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
  var MAX_VERSION = 10;
  var FORMAT_M = 0; /* the two format bits for level M */

  function utf8(text) {
    var s = unescape(encodeURIComponent(String(text)));
    var out = [];
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xff);
    return out;
  }

  function alignmentPositions(ver) {
    if (ver === 1) return [];
    var n = Math.floor(ver / 7) + 2;
    var size = ver * 4 + 17;
    var step = Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
    var out = [6];
    for (var pos = size - 7; out.length < n; pos -= step) out.splice(1, 0, pos);
    return out;
  }

  function rawDataModules(ver) {
    var r = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      var n = Math.floor(ver / 7) + 2;
      r -= (25 * n - 10) * n - 55;
      if (ver >= 7) r -= 36;
    }
    return r;
  }

  function dataCodewords(ver) {
    return Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[ver] * BLOCKS[ver];
  }

  /* ---- Reed–Solomon over GF(256), polynomial 0x11D ---- */
  function gfMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xff;
  }

  function rsDivisor(degree) {
    var res = [];
    for (var i = 0; i < degree - 1; i++) res.push(0);
    res.push(1);
    var root = 1;
    for (var k = 0; k < degree; k++) {
      for (var j = 0; j < res.length; j++) {
        res[j] = gfMul(res[j], root);
        if (j + 1 < res.length) res[j] ^= res[j + 1];
      }
      root = gfMul(root, 0x02);
    }
    return res;
  }

  function rsRemainder(data, divisor) {
    var res = divisor.map(function () { return 0; });
    data.forEach(function (b) {
      var factor = b ^ res.shift();
      res.push(0);
      divisor.forEach(function (coef, i) { res[i] ^= gfMul(coef, factor); });
    });
    return res;
  }

  /* ---- data: mode, length, bytes, terminator, padding ---- */
  function chooseVersion(len) {
    for (var v = 1; v <= MAX_VERSION; v++) {
      var countBits = v <= 9 ? 8 : 16;
      if (4 + countBits + len * 8 <= dataCodewords(v) * 8) return v;
    }
    return 0;
  }

  function dataBytes(bytes, ver) {
    var bits = [];
    function put(val, n) { for (var i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
    put(0x4, 4);
    put(bytes.length, ver <= 9 ? 8 : 16);
    bytes.forEach(function (b) { put(b, 8); });
    var cap = dataCodewords(ver) * 8;
    put(0, Math.min(4, cap - bits.length));
    put(0, (8 - (bits.length % 8)) % 8);
    for (var pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
    var out = [];
    for (var i = 0; i < bits.length; i += 8) {
      var b = 0;
      for (var j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      out.push(b);
    }
    return out;
  }

  function withEcc(data, ver) {
    var nBlocks = BLOCKS[ver];
    var eccLen = ECC_PER_BLOCK[ver];
    var raw = Math.floor(rawDataModules(ver) / 8);
    var nShort = nBlocks - (raw % nBlocks);
    var shortLen = Math.floor(raw / nBlocks);
    var div = rsDivisor(eccLen);
    var blocks = [];
    for (var i = 0, k = 0; i < nBlocks; i++) {
      var dat = data.slice(k, k + shortLen - eccLen + (i < nShort ? 0 : 1));
      k += dat.length;
      var ecc = rsRemainder(dat, div);
      if (i < nShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var out = [];
    for (var c = 0; c < blocks[0].length; c++) {
      for (var j = 0; j < blocks.length; j++) {
        if (c !== shortLen - eccLen || j >= nShort) out.push(blocks[j][c]);
      }
    }
    return out;
  }

  /* ---- the grid ---- */
  function Grid(ver) {
    this.ver = ver;
    this.size = ver * 4 + 17;
    this.m = [];
    this.fn = [];
    for (var y = 0; y < this.size; y++) {
      this.m.push(new Array(this.size).fill(false));
      this.fn.push(new Array(this.size).fill(false));
    }
  }
  Grid.prototype.setFn = function (x, y, dark) {
    this.m[y][x] = !!dark;
    this.fn[y][x] = true;
  };

  function getBit(x, i) { return ((x >>> i) & 1) !== 0; }

  function drawFormat(g, mask) {
    var data = (FORMAT_M << 3) | mask;
    var rem = data;
    for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    var bits = ((data << 10) | rem) ^ 0x5412;
    var size = g.size;
    for (i = 0; i <= 5; i++) g.setFn(8, i, getBit(bits, i));
    g.setFn(8, 7, getBit(bits, 6));
    g.setFn(8, 8, getBit(bits, 7));
    g.setFn(7, 8, getBit(bits, 8));
    for (i = 9; i < 15; i++) g.setFn(14 - i, 8, getBit(bits, i));
    for (i = 0; i < 8; i++) g.setFn(size - 1 - i, 8, getBit(bits, i));
    for (i = 8; i < 15; i++) g.setFn(8, size - 15 + i, getBit(bits, i));
    g.setFn(8, size - 8, true); /* the dark module */
  }

  function drawVersion(g) {
    if (g.ver < 7) return;
    var rem = g.ver;
    for (var i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    var bits = (g.ver << 12) | rem;
    for (i = 0; i < 18; i++) {
      var bit = getBit(bits, i);
      var a = g.size - 11 + (i % 3);
      var b = Math.floor(i / 3);
      g.setFn(a, b, bit);
      g.setFn(b, a, bit);
    }
  }

  function drawFinder(g, x, y) {
    for (var dy = -4; dy <= 4; dy++) {
      for (var dx = -4; dx <= 4; dx++) {
        var d = Math.max(Math.abs(dx), Math.abs(dy));
        var xx = x + dx, yy = y + dy;
        if (xx >= 0 && xx < g.size && yy >= 0 && yy < g.size) g.setFn(xx, yy, d !== 2 && d !== 4);
      }
    }
  }

  function drawAlignment(g, x, y) {
    for (var dy = -2; dy <= 2; dy++) {
      for (var dx = -2; dx <= 2; dx++) g.setFn(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }

  function drawFunctionPatterns(g) {
    for (var i = 0; i < g.size; i++) {
      g.setFn(6, i, i % 2 === 0);
      g.setFn(i, 6, i % 2 === 0);
    }
    drawFinder(g, 3, 3);
    drawFinder(g, g.size - 4, 3);
    drawFinder(g, 3, g.size - 4);
    var pos = alignmentPositions(g.ver);
    var n = pos.length;
    for (var a = 0; a < n; a++) {
      for (var b = 0; b < n; b++) {
        if ((a === 0 && b === 0) || (a === 0 && b === n - 1) || (a === n - 1 && b === 0)) continue;
        drawAlignment(g, pos[a], pos[b]);
      }
    }
    drawFormat(g, 0); /* reserves the cells; redrawn with the real mask */
    drawVersion(g);
  }

  function drawCodewords(g, data) {
    var i = 0;
    var size = g.size;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (var j = 0; j < 2; j++) {
          var x = right - j;
          var upward = ((right + 1) & 2) === 0;
          var y = upward ? size - 1 - vert : vert;
          if (!g.fn[y][x] && i < data.length * 8) {
            g.m[y][x] = getBit(data[i >>> 3], 7 - (i & 7));
            i++;
          }
        }
      }
    }
  }

  function maskHit(mask, x, y) {
    switch (mask) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
      case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    }
  }

  function applyMask(g, mask) {
    for (var y = 0; y < g.size; y++) {
      for (var x = 0; x < g.size; x++) {
        if (!g.fn[y][x] && maskHit(mask, x, y)) g.m[y][x] = !g.m[y][x];
      }
    }
  }

  /* The four standard penalty rules; the mask with the lowest score wins. */
  function penalty(g) {
    var size = g.size, m = g.m, score = 0, x, y;
    function lines(get) {
      for (var a = 0; a < size; a++) {
        var run = 1;
        for (var b = 1; b <= size; b++) {
          if (b < size && get(a, b) === get(a, b - 1)) { run++; continue; }
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
        var seq = [];
        for (b = 0; b < size; b++) seq.push(get(a, b) ? 1 : 0);
        var s = "0000" + seq.join("") + "0000";
        var re = /(?=(10111010000|00001011101))/g, hit;
        while ((hit = re.exec(s))) { score += 40; re.lastIndex = hit.index + 1; }
      }
    }
    lines(function (a, b) { return m[a][b]; });
    lines(function (a, b) { return m[b][a]; });
    for (y = 0; y < size - 1; y++) {
      for (x = 0; x < size - 1; x++) {
        var c = m[y][x];
        if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3;
      }
    }
    var dark = 0;
    for (y = 0; y < size; y++) for (x = 0; x < size; x++) if (m[y][x]) dark++;
    var total = size * size;
    var k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    return score + Math.max(0, k) * 10;
  }

  function encode(text) {
    var bytes = utf8(text);
    var ver = chooseVersion(bytes.length);
    if (!ver) throw new Error("Too long for a QR code here (" + bytes.length + " bytes).");
    var code = withEcc(dataBytes(bytes, ver), ver);
    var g = new Grid(ver);
    drawFunctionPatterns(g);
    drawCodewords(g, code);
    var best = -1, bestScore = Infinity;
    for (var mask = 0; mask < 8; mask++) {
      applyMask(g, mask);
      drawFormat(g, mask);
      var p = penalty(g);
      if (p < bestScore) { best = mask; bestScore = p; }
      applyMask(g, mask); /* undo */
    }
    applyMask(g, best);
    drawFormat(g, best);
    return { version: ver, size: g.size, mask: best, modules: g.m };
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function svg(text, opts) {
    opts = opts || {};
    var q = encode(text);
    var border = opts.border == null ? 4 : opts.border;
    var dim = q.size + border * 2;
    var px = opts.px || dim * 4;
    var d = [];
    for (var y = 0; y < q.size; y++) {
      for (var x = 0; x < q.size; x++) {
        if (q.modules[y][x]) d.push("M" + (x + border) + "," + (y + border) + "h1v1h-1z");
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + " " + dim + '" width="' + px + '" height="' + px
      + '" shape-rendering="crispEdges" role="img" aria-label="' + esc(opts.title || "QR code") + '">'
      + '<rect width="' + dim + '" height="' + dim + '" fill="#fff"/>'
      + '<path fill="#000" d="' + d.join("") + '"/></svg>';
  }

  return { encode: encode, svg: svg, MAX_VERSION: MAX_VERSION };
});
