"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

function decodeDataUrl(url) {
  const s = String(url || "");
  const comma = s.indexOf(",");
  if (s.slice(0, 5).toLowerCase() !== "data:" || comma < 0) return null;
  const meta = s.slice(5, comma);
  if (!/;base64/i.test(meta)) return null;
  return {
    mime: (meta.split(";")[0] || "").trim().toLowerCase(),
    bytes: Buffer.from(s.slice(comma + 1).replace(/\s/g, ""), "base64"),
  };
}

function htmlText(html) {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, "\n")
    .replace(/<script[\s\S]*?<\/script>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|h\d|li|section|header|footer)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x20b1;|&#8369;/gi, "\u20b1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u00A0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function fontFile(name) {
  const rel = path.join("netlify", "lib", "fonts", name);
  const candidates = [
    path.join(__dirname, "fonts", name),
    path.join(__dirname, rel),
    path.join(process.cwd(), rel),
    path.join(process.cwd(), "hr-artifact", rel),
  ];
  if (process.env.LAMBDA_TASK_ROOT) {
    candidates.push(path.join(process.env.LAMBDA_TASK_ROOT, rel));
    candidates.push(path.join(process.env.LAMBDA_TASK_ROOT, "fonts", name));
    candidates.push(path.join(process.env.LAMBDA_TASK_ROOT, "netlify", "lib", "fonts", name));
  }
  for (let i = 0; i < candidates.length; i++) {
    if (candidates[i] && fs.existsSync(candidates[i])) return candidates[i];
  }
  return "";
}

function fontCanDraw(font, codePoint) {
  const embedder = font && font.embedder;
  const face = embedder && embedder.font;
  if (face && typeof face.glyphForCodePoint === "function") {
    const glyph = face.glyphForCodePoint(codePoint);
    return !!(glyph && glyph.id);
  }
  try {
    font.encodeText(String.fromCodePoint(codePoint));
    return true;
  } catch (e) {
    return false;
  }
}

/* Last resort when the embedded face has no glyph. The peso sign becomes
   "PHP ". Anything else the face cannot draw is dropped, so drawText cannot
   throw WinAnsi cannot encode. */
function sanitizeForFont(text, font) {
  let out = "";
  const chars = Array.from(String(text || ""));
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const cp = ch.codePointAt(0);
    if (fontCanDraw(font, cp)) {
      out += ch;
      continue;
    }
    if (cp === 0x20B1) out += "PHP ";
    else if (cp === 0x00A0) out += " ";
    else if (cp >= 0x2018 && cp <= 0x201B) out += "'";
    else if (cp >= 0x201C && cp <= 0x201F) out += '"';
    else if (cp === 0x2013 || cp === 0x2014 || cp === 0x2212) out += "-";
    else if (cp === 0x2026) out += "...";
  }
  return out;
}

function signatureFromHtml(html) {
  const m = String(html || "").match(/class="pay-approval-sig"[^>]*src="([^"]+)"/i)
    || String(html || "").match(/src="(data:image\/(?:png|jpeg|jpg);base64,[^"]+)"/i);
  if (!m) return null;
  return decodeDataUrl(m[1]);
}

function findChrome() {
  const env = process.env.HR_PDF_CHROME || process.env.CHROME_PATH || "";
  const candidates = [
    env,
    "/usr/local/bin/google-chrome",
    "/usr/local/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  for (let i = 0; i < candidates.length; i++) {
    if (candidates[i] && fs.existsSync(candidates[i])) return candidates[i];
  }
  return "";
}

function pdfBytes(value) {
  if (!value) return null;
  const buf = Buffer.from(value);
  if (buf.length < 100 || buf.slice(0, 4).toString() !== "%PDF") return null;
  return buf;
}

/* Must match the installed @sparticuz/chromium. v158 is chrome-headless-shell.
   Puppeteer's headless:true adds --headless=new, which that binary does not
   implement, so the launch has to be headless:"shell". executablePath() with
   no directory uses import.meta.url, and esbuild does not leave that pointing
   at node_modules. chromium.br is 72 MB; if the function zip left it out, the
   release pack is the fallback. */
const CHROMIUM_VERSION = "158.0.0";
const CHROMIUM_BIN_FILES = ["chromium.br", "fonts.tar.br", "swiftshader.tar.br", "al2023.tar.br"];
/* Netlify's sync edge cuts the invocation at about 30s. The function
   timeout of 60 does not extend that. These caps keep the Chromium path
   inside the edge window: 15s to launch, 10s to lay out, 10s to print,
   15s to download the runtime pack, and 20s for the whole path. */
const LAUNCH_TIMEOUT_MS = 15000;
const PAGE_TIMEOUT_MS = 10000;
const PACK_DOWNLOAD_MS = 15000;
const CHROMIUM_DEADLINE_MS = 20000;

function chromiumModule(mod) {
  if (mod && typeof mod.executablePath === "function") return mod;
  if (mod && mod.default && typeof mod.default.executablePath === "function") return mod.default;
  return null;
}

/* puppeteer-core 25 and @sparticuz/chromium 158 are ES modules. Netlify's
   esbuild bundle is CommonJS, and Lambda's Node 22 does not accept
   require() of those files (ERR_REQUIRE_ESM). A visible import() is rewritten
   back into require() by esbuild, so the specifier stays inside a string. */
function esmImport(specifier) {
  return new Function("specifier", "return import(specifier)")(specifier);
}

async function loadEsm(specifier) {
  const imported = await esmImport(specifier);
  if (imported && imported.default && !imported.launch && !imported.executablePath && !imported.defaultArgs) {
    if (typeof imported.default.launch === "function" || typeof imported.default.executablePath === "function" || typeof imported.default.defaultArgs === "function") {
      return imported.default;
    }
  }
  return imported;
}

async function loadPuppeteer() {
  const mod = await loadEsm("puppeteer-core");
  if (mod && typeof mod.launch === "function") return mod;
  if (mod && mod.default && typeof mod.default.launch === "function") return mod.default;
  return mod;
}

async function loadChromium() {
  return chromiumModule(await loadEsm("@sparticuz/chromium"));
}

function serverChromiumBin() {
  const roots = [];
  try {
    roots.push(path.dirname(require.resolve("@sparticuz/chromium/package.json")));
  } catch (e) {}
  roots.push(path.join(__dirname, "../../node_modules/@sparticuz/chromium"));
  roots.push(path.join(process.cwd(), "node_modules/@sparticuz/chromium"));
  roots.push("/var/task/node_modules/@sparticuz/chromium");
  for (let i = 0; i < roots.length; i++) {
    const bin = path.join(roots[i], "bin");
    const packed = CHROMIUM_BIN_FILES.every(function (name) {
      return fs.existsSync(path.join(bin, name));
    });
    if (packed) return bin;
  }
  return "";
}

function chromiumPackUrl() {
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  return "https://github.com/Sparticuz/chromium/releases/download/v" + CHROMIUM_VERSION
    + "/chromium-v" + CHROMIUM_VERSION + "-pack." + arch + ".tar";
}

let lastLaunch = { name: "", message: "", executablePath: "" };

function safeExecutable(value) {
  const s = String(value || "");
  if (!s) return "";
  if (/^https?:/i.test(s)) {
    try {
      const url = new URL(s);
      return (url.origin + url.pathname).slice(0, 200);
    } catch (e) {
      return "https-url";
    }
  }
  return s.slice(0, 200);
}

function safeMessage(err) {
  const raw = String(err && (err.message || err) || "");
  const stripped = raw.replace(/https?:\/\/[^\s)]+/g, function (url) {
    try {
      const parsed = new URL(url);
      return parsed.origin + parsed.pathname;
    } catch (e) {
      return "https-url";
    }
  });
  return stripped.slice(0, 300);
}

function noteLaunch(err, executablePath) {
  lastLaunch = {
    name: err && err.name ? String(err.name).slice(0, 80) : "",
    message: safeMessage(err),
    executablePath: safeExecutable(executablePath || lastLaunch.executablePath),
  };
}

/* A failed extract can leave /tmp/chromium behind. The package treats any
   file at that path as the browser and never tries again. */
function clearBrokenExtract() {
  const extracted = path.join(os.tmpdir(), "chromium");
  try {
    const st = fs.statSync(extracted);
    if (!st.isFile() || st.size < 20 * 1024 * 1024) fs.rmSync(extracted, { recursive: true, force: true });
  } catch (e) {}
}

function chromiumDiagnostic() {
  const bin = serverChromiumBin();
  const brPath = bin ? path.join(bin, "chromium.br") : "";
  let chromiumBr = false;
  let chromiumBrBytes = 0;
  if (brPath) {
    try {
      const st = fs.statSync(brPath);
      chromiumBr = st.isFile() && st.size > 0;
      chromiumBrBytes = st.size;
    } catch (e) {}
  }
  const extractedPath = path.join(os.tmpdir(), "chromium");
  let extracted = false;
  let extractedBytes = 0;
  try {
    const st = fs.statSync(extractedPath);
    extracted = st.isFile();
    extractedBytes = st.size;
  } catch (e) {}
  let chromiumVersion = CHROMIUM_VERSION;
  try {
    chromiumVersion = require("@sparticuz/chromium/package.json").version;
  } catch (e) {}
  const runtime = process.env.AWS_LAMBDA_JS_RUNTIME || process.env.AWS_EXECUTION_ENV || "";
  return {
    name: lastLaunch.name,
    message: lastLaunch.message,
    executablePath: lastLaunch.executablePath,
    binDir: !!bin,
    chromiumBr: chromiumBr,
    chromiumBrBytes: chromiumBrBytes,
    extracted: extracted,
    extractedBytes: extractedBytes,
    chromiumVersion: chromiumVersion,
    node: process.version,
    runtime: String(runtime || "local").slice(0, 80),
  };
}

function browserDidNotStart() {
  const err = new Error("The disbursement PDF could not be drawn. The browser did not start.");
  err.diagnostic = chromiumDiagnostic();
  return err;
}

/* The package unpacks Amazon Linux libraries only when AWS_EXECUTION_ENV or
   AWS_LAMBDA_JS_RUNTIME names a Node major like "22.x". That decision runs
   when the module is first loaded. */
function markAmazonLinux() {
  const onLambda = !!(process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.LAMBDA_TASK_ROOT);
  if (!onLambda) return;
  const named = (process.env.AWS_EXECUTION_ENV || "") + " " + (process.env.AWS_LAMBDA_JS_RUNTIME || "");
  if (/\d+\.x/.test(named)) return;
  const major = String(process.versions.node || "22").split(".")[0];
  process.env.AWS_LAMBDA_JS_RUNTIME = "nodejs" + major + ".x";
}

function isTimeoutFailure(err) {
  if (!err) return false;
  if (err.code === "pdf_timeout") return true;
  const name = String(err.name || "");
  if (name === "TimeoutError" || name === "AbortError") return true;
  return /timed out|timeout/i.test(String(err.message || ""));
}

/* Elapsed milliseconds for each Chromium stage, logged so a hung render
   shows up in the Netlify function log before the edge cuts the request. */
function stageClock() {
  const origin = Date.now();
  const elapsed = {};
  let current = "";
  let currentAt = origin;
  function closeCurrent(now) {
    if (!current) return;
    elapsed[current] = now - currentAt;
    console.log("HR PDF stage " + current + " " + elapsed[current] + "ms");
  }
  return {
    begin: function (name) {
      const now = Date.now();
      closeCurrent(now);
      current = name;
      currentAt = now;
    },
    current: function () {
      return current || "chromium";
    },
    snapshot: function (stage) {
      const now = Date.now();
      const copy = {};
      Object.keys(elapsed).forEach(function (key) { copy[key] = elapsed[key]; });
      if (current) copy[current] = now - currentAt;
      return {
        stage: stage || current || "chromium",
        elapsedMs: copy,
        totalMs: now - origin,
      };
    },
    logDone: function (stage) {
      const snap = this.snapshot(stage);
      console.log("HR PDF stage timings " + JSON.stringify({
        stage: snap.stage,
        totalMs: snap.totalMs,
        elapsedMs: snap.elapsedMs,
      }));
      return snap;
    },
  };
}

function stageFailure(clock, stage, cause) {
  const timing = clock.snapshot(stage);
  const diag = Object.assign(chromiumDiagnostic(), timing);
  const timeout = isTimeoutFailure(cause);
  const err = new Error(timeout ? "PDF render timed out" : (safeMessage(cause) || "The PDF renderer failed."));
  err.code = timeout ? "pdf_timeout" : "pdf_failed";
  err.diagnostic = diag;
  return err;
}

/* The package downloads the v158 pack with its own 5 minute AbortSignal.
   Replace that with a 15s signal so a stuck GitHub download cannot outlive
   the edge cutoff. Local bin extracts do not use fetch. */
async function executablePathWithSignal(loaded, source) {
  const signal = AbortSignal.timeout(PACK_DOWNLOAD_MS);
  const prev = globalThis.fetch;
  globalThis.fetch = function (url, init) {
    const next = Object.assign({}, init || {}, { signal: signal });
    return prev(url, next);
  };
  try {
    return await loaded.executablePath(source);
  } finally {
    globalThis.fetch = prev;
  }
}

async function sparticuzLaunch(overrides) {
  overrides = overrides || {};
  let loaded = overrides.chromium || null;
  try {
    markAmazonLinux();
    if (!loaded) loaded = await loadChromium();
  } catch (e) {
    noteLaunch(e, "");
    console.error("HR payroll PDF renderer:", lastLaunch.message);
    return null;
  }
  if (!loaded) {
    noteLaunch(new Error("@sparticuz/chromium did not export executablePath."), "");
    return null;
  }
  const bin = overrides.bin != null ? overrides.bin : serverChromiumBin();
  const source = bin || chromiumPackUrl();
  const remote = /^https?:/i.test(String(source || ""));
  try {
    loaded.setGraphicsMode = false;
    if (!bin) console.log("HR PDF stage pack download " + safeExecutable(source));
    clearBrokenExtract();
    const executablePath = remote
      ? await executablePathWithSignal(loaded, source)
      : await loaded.executablePath(source);
    if (!executablePath || !fs.existsSync(executablePath)) {
      noteLaunch(new Error("Chromium did not extract."), source);
      if (remote) {
        const missing = new Error("Chromium did not extract.");
        missing.code = "pdf_failed";
        throw missing;
      }
      return null;
    }
    const puppeteer = overrides.puppeteer || await loadPuppeteer();
    const args = await puppeteer.defaultArgs({ args: loaded.args, headless: "shell" });
    noteLaunch(null, executablePath);
    lastLaunch.message = "";
    lastLaunch.name = "";
    return {
      executablePath: executablePath,
      args: args,
      headless: "shell",
      defaultViewport: loaded.defaultViewport || { width: 1400, height: 900 },
      timeout: LAUNCH_TIMEOUT_MS,
    };
  } catch (e) {
    noteLaunch(e, source);
    console.error("HR payroll PDF renderer:", lastLaunch.message);
    if (remote) throw e;
    return null;
  }
}

function documentHtml(html) {
  return "<!doctype html><html><head><meta charset=\"utf-8\"></head><body>" + String(html || "") + "</body></html>";
}

async function collectAttempts(opts, clock) {
  if (Array.isArray(opts.attempts)) return opts.attempts.slice();
  const local = findChrome();
  if (local) {
    return [{
      executablePath: local,
      args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--disable-setuid-sandbox"],
      headless: true,
      defaultViewport: { width: 1400, height: 900 },
      timeout: LAUNCH_TIMEOUT_MS,
      local: true,
    }];
  }
  clock.begin("pack");
  const packed = await sparticuzLaunch();
  return packed ? [packed] : [];
}

async function closeHeldBrowser(holder) {
  const current = holder.browser;
  holder.browser = null;
  if (!current || current.__hrClosed) return;
  current.__hrClosed = true;
  /* A stuck browser.close must not use the time the deadline just saved. */
  let timer = null;
  try {
    await Promise.race([
      Promise.resolve().then(function () { return current.close(); }),
      new Promise(function (resolve) { timer = setTimeout(resolve, 1000); }),
    ]);
  } catch (e) {}
  if (timer) clearTimeout(timer);
}

/* Chromium on Netlify (the Sparticuz build) or a local Chrome, driven by
   puppeteer-core, so the approved PDF is the same HTML as the portal print.
   pdf-lib remains the fallback when neither browser can start. Once the
   Chromium path has started, a failure throws with diagnostic.stage and
   diagnostic.elapsedMs instead of hanging until the edge returns 504. */
async function browserPdf(html, opts) {
  opts = opts || {};
  let puppeteer = opts.puppeteer || null;
  if (!puppeteer) {
    try {
      puppeteer = await loadPuppeteer();
    } catch (e) {
      noteLaunch(e, "");
      console.error("HR payroll PDF renderer:", lastLaunch.message);
      return null;
    }
  }
  const clock = stageClock();
  const deadlineMs = opts.deadlineMs > 0 ? opts.deadlineMs : CHROMIUM_DEADLINE_MS;
  const pageTimeout = opts.pageTimeoutMs > 0 ? opts.pageTimeoutMs : PAGE_TIMEOUT_MS;
  const launchTimeout = opts.launchTimeoutMs > 0 ? opts.launchTimeoutMs : LAUNCH_TIMEOUT_MS;
  const holder = { browser: null };
  let stop = false;

  async function run() {
    const attempts = await collectAttempts(opts, clock);
    if (!attempts.length) return null;
    const doc = documentHtml(html);
    let lastErr = null;
    for (let i = 0; i < attempts.length; i++) {
      if (stop) break;
      const opt = attempts[i];
      clock.begin("launch");
      try {
        holder.browser = await puppeteer.launch({
          args: opt.args,
          defaultViewport: opt.defaultViewport,
          executablePath: opt.executablePath,
          headless: opt.headless,
          timeout: launchTimeout,
        });
        if (stop) break;
        const page = await holder.browser.newPage();
        clock.begin("setContent");
        await page.setContent(doc, { waitUntil: "load", timeout: pageTimeout });
        clock.begin("pdf");
        const bytes = await page.pdf({
          printBackground: true,
          preferCSSPageSize: true,
          displayHeaderFooter: false,
          width: "297mm",
          height: "210mm",
          margin: { top: "0", right: "0", bottom: "0", left: "0" },
          timeout: pageTimeout,
        });
        const buf = pdfBytes(bytes);
        if (buf) return buf;
        const empty = new Error("Chromium returned no PDF.");
        noteLaunch(empty, opt.executablePath);
        lastErr = stageFailure(clock, "pdf", empty);
      } catch (e) {
        if (e && e.code === "pdf_timeout" && e.diagnostic) throw e;
        noteLaunch(e, opt.executablePath);
        console.error("HR payroll PDF renderer:", lastLaunch.message);
        lastErr = stageFailure(clock, clock.current(), e);
        if (isTimeoutFailure(e) || stop) throw lastErr;
      } finally {
        await closeHeldBrowser(holder);
      }
      /* A local Chrome that fails quickly still gets one Sparticuz try.
         A timeout does not: that second launch would blow the edge cutoff. */
      if (i === 0 && opt.local && !opts.attempts && lastErr && !isTimeoutFailure(lastErr)) {
        clock.begin("pack");
        const packed = await sparticuzLaunch();
        if (packed) {
          attempts.push(packed);
          continue;
        }
      }
      if (lastErr) throw lastErr;
    }
    if (lastErr) throw lastErr;
    return null;
  }

  const work = run();
  work.catch(function () {});
  let timer = null;
  const deadline = new Promise(function (_, reject) {
    timer = setTimeout(function () {
      stop = true;
      const err = stageFailure(clock, clock.current(), new Error("PDF render timed out"));
      err.code = "pdf_timeout";
      reject(err);
    }, deadlineMs);
  });
  try {
    const result = await Promise.race([work, deadline]);
    clock.logDone(result ? "ok" : "none");
    return result;
  } catch (err) {
    const timing = clock.snapshot((err && err.diagnostic && err.diagnostic.stage) || clock.current());
    const diag = Object.assign(chromiumDiagnostic(), (err && err.diagnostic) || {}, timing);
    if (err) {
      err.diagnostic = diag;
      if (isTimeoutFailure(err)) {
        err.code = "pdf_timeout";
        err.message = "PDF render timed out";
      }
    }
    clock.logDone(diag.stage);
    throw err;
  } finally {
    stop = true;
    if (timer) clearTimeout(timer);
    await closeHeldBrowser(holder);
  }
}

async function embedFaces(pdf) {
  const regularPath = fontFile("DejaVuSans-subset.ttf");
  const boldPath = fontFile("DejaVuSans-Bold-subset.ttf");
  if (!regularPath || !boldPath) return null;
  const fontkit = require("@pdf-lib/fontkit");
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(fs.readFileSync(regularPath), { subset: true });
  const bold = await pdf.embedFont(fs.readFileSync(boldPath), { subset: true });
  return { font: regular, bold: bold };
}

async function mergePdfBuffers(buffers) {
  const { PDFDocument } = require("pdf-lib");
  const out = await PDFDocument.create();
  for (let i = 0; i < buffers.length; i++) {
    const src = await PDFDocument.load(buffers[i]);
    const copied = await out.copyPages(src, src.getPageIndices());
    copied.forEach(function (page) { out.addPage(page); });
  }
  return Buffer.from(await out.save());
}

/* Word widths are cached. A line that is wider than the page is cut with a
   binary search, not by shrinking one character at a time. The old loop was
   quadratic and blocked the event loop for tens of seconds on a payrun. */
function wrapWords(text, face, size, maxWidth) {
  const cache = new Map();
  function width(value) {
    const key = value + "\n" + size;
    if (cache.has(key)) return cache.get(key);
    const measured = face.widthOfTextAtSize(value, size);
    cache.set(key, measured);
    return measured;
  }
  const words = String(text || "").split(" ");
  const out = [];
  let i = 0;
  while (i < words.length) {
    if (!words[i]) { i += 1; continue; }
    let lo = i + 1;
    let hi = words.length;
    let best = i;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const slice = words.slice(i, mid).join(" ");
      if (width(slice) <= maxWidth) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (best === i) {
      const word = words[i];
      let a = 1;
      let b = word.length;
      let fit = 1;
      while (a <= b) {
        const mid = (a + b) >> 1;
        if (width(word.slice(0, mid)) <= maxWidth) {
          fit = mid;
          a = mid + 1;
        } else {
          b = mid - 1;
        }
      }
      out.push(word.slice(0, fit));
      const rest = word.slice(fit);
      if (rest) words[i] = rest;
      else i += 1;
      continue;
    }
    out.push(words.slice(i, best).join(" "));
    i = best;
  }
  return out.length ? out : [""];
}

async function pdfLibPdf(html, opts) {
  opts = opts || {};
  if (!opts.singlePage && /data-rfd-report="1"/.test(String(html || "")) && /<section class="rfd-page"/.test(String(html || ""))) {
    const parts = String(html).split(/<section class="rfd-page"/);
    const buffers = [];
    for (let i = 1; i < parts.length; i++) {
      const body = parts[i].split("</section>")[0];
      buffers.push(await pdfLibPdf(
        '<div data-rfd-report="1"><section class="rfd-page"' + body + "</section></div>",
        Object.assign({}, opts, { singlePage: true })
      ));
    }
    if (buffers.length) return mergePdfBuffers(buffers);
  }
  const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
  const pdf = await PDFDocument.create();
  let faces = null;
  try {
    faces = await embedFaces(pdf);
  } catch (e) {
    faces = null;
  }
  const font = faces ? faces.font : await pdf.embedFont(StandardFonts.Helvetica);
  const bold = faces ? faces.bold : await pdf.embedFont(StandardFonts.HelveticaBold);
  const text = htmlText(html);
  const sig = signatureFromHtml(html);
  let image = null;
  if (sig && sig.bytes && sig.bytes.length) {
    try {
      if (sig.mime.indexOf("png") >= 0) image = await pdf.embedPng(sig.bytes);
      else if (sig.mime.indexOf("jpeg") >= 0 || sig.mime.indexOf("jpg") >= 0) image = await pdf.embedJpg(sig.bytes);
    } catch (e) {
      image = null;
    }
  }
  const pageWidth = 841.89;
  const pageHeight = 595.28;
  const margin = 36;
  const size = 8;
  const lineHeight = 10;
  /* An RFD report keeps the e-signature with the Approved-by line. Drawing it
     first puts the image on top of REQUEST FOR DISBURSEMENT. Payrun HTML is
     unchanged and still draws the image at the top of the fallback. */
  const deferSig = /data-rfd-report="1"/.test(String(html || ""));
  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;
  let sigDrawn = false;
  function nextPage() {
    if (opts.singlePage) {
      if (y < margin) y = margin;
      return;
    }
    page = pdf.addPage([pageWidth, pageHeight]);
    y = pageHeight - margin;
  }
  function drawSigHere() {
    if (!image || sigDrawn) return;
    sigDrawn = true;
    const scale = Math.min(140 / image.width, 36 / image.height, 1);
    const w = image.width * scale;
    const h = image.height * scale;
    if (y - h < margin) y = margin + h;
    page.drawImage(image, { x: margin, y: y - h, width: w, height: h });
    y -= h + 8;
  }
  if (image && !deferSig) drawSigHere();
  const paragraphs = text.split(/\n/);
  const maxWidth = pageWidth - margin * 2;
  const deadlineAt = opts.deadlineAt || (Date.now() + (opts.deadlineMs > 0 ? opts.deadlineMs : 8000));
  opts.deadlineAt = deadlineAt;
  let drawnLines = 0;
  for (let pi = 0; pi < paragraphs.length; pi++) {
    if (Date.now() > deadlineAt) {
      const err = new Error("PDF render timed out");
      err.code = "pdf_timeout";
      throw err;
    }
    if (drawnLines > 0 && drawnLines % 50 === 0) {
      await new Promise(function (resolve) { setImmediate(resolve); });
    }
    const line = paragraphs[pi].trim();
    if (!line) {
      y -= lineHeight;
      if (y < margin) nextPage();
      drawnLines += 1;
      continue;
    }
    const face = /APPROVED by Jeffrey James Corro|APPROVED BY JEFFREY JAMES CORRO/.test(line) ? bold : font;
    const stampHere = deferSig && /^approved by$/i.test(line);
    const chunks = wrapWords(sanitizeForFont(line, face), face, size, maxWidth);
    for (let ci = 0; ci < chunks.length; ci++) {
      if (y < margin) nextPage();
      const drawn = sanitizeForFont(chunks[ci], face);
      if (drawn) {
        try {
          page.drawText(drawn, { x: margin, y: y, size: size, font: face, color: rgb(0.1, 0.12, 0.16) });
        } catch (e) {
          const ascii = drawn.replace(/[^\x20-\x7E]/g, "");
          if (ascii) page.drawText(ascii, { x: margin, y: y, size: size, font: face, color: rgb(0.1, 0.12, 0.16) });
        }
      }
      y -= lineHeight;
      drawnLines += 1;
    }
    if (stampHere) drawSigHere();
  }
  if (deferSig && image && !sigDrawn) drawSigHere();
  return Buffer.from(await pdf.save());
}

/**
 * The Print button and hr-approve share hrPaySheet.printHTML. Chromium prints
 * that HTML. pdf-lib is only the fallback when no browser can start and the
 * caller did not require Chromium. A payroll or RFD passes requireChromium
 * so a missing browser throws instead of blocking the event loop on pdf-lib.
 */
async function renderPrintPdf(html, opts) {
  opts = opts || {};
  if (typeof opts.render === "function") return Buffer.from(await opts.render(html));
  if (opts.preferChrome !== false) {
    const styled = await browserPdf(html, opts);
    if (styled) return styled;
    if (opts.requireChromium || /data-rfd-print="portal"/.test(String(html || ""))) {
      throw browserDidNotStart();
    }
  } else if (opts.requireChromium) {
    throw browserDidNotStart();
  }
  return pdfLibPdf(html, opts);
}

module.exports = {
  CHROMIUM_BIN_FILES,
  CHROMIUM_VERSION,
  decodeDataUrl,
  htmlText,
  sanitizeForFont,
  browserDidNotStart,
  chromiumDiagnostic,
  serverChromiumBin,
  sparticuzLaunch,
  renderPrintPdf,
  loadEsm,
};
