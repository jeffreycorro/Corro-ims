"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadShim(windowLike) {
  const src = fs.readFileSync(
    path.join(__dirname, "../public/claude-shim.js"),
    "utf8"
  );
  vm.runInNewContext(src, windowLike);
}

function fakeWindow() {
  const clicks = [];
  const created = [];
  const window = {
    sessionStorage: {
      _d: {},
      getItem(k) {
        return this._d[k] || null;
      },
      setItem(k, v) {
        this._d[k] = String(v);
      },
    },
    document: {
      documentElement: { appendChild() {} },
      body: {
        appendChild(el) {
          created.push(el);
        },
      },
      createElement(tag) {
        const el = {
          tagName: tag,
          style: { cssText: "" },
          click() {
            clicks.push(el);
          },
          remove() {},
          setAttribute() {},
          attachShadow() {
            const nodes = [];
            return {
              appendChild(child) {
                nodes.push(child);
              },
              querySelector(sel) {
                if (sel === "form") {
                  return {
                    addEventListener() {},
                    querySelector() {
                      return { disabled: false };
                    },
                  };
                }
                return null;
              },
              getElementById() {
                return { value: "", textContent: "" };
              },
            };
          },
        };
        return el;
      },
      getElementById() {
        return null;
      },
      addEventListener() {},
    },
    URL: {
      createObjectURL() {
        return "blob:test";
      },
      revokeObjectURL() {},
    },
    URLSearchParams,
    Blob: class FakeBlob {
      constructor(parts, opts) {
        this.parts = parts;
        this.type = (opts && opts.type) || "";
      }
    },
    fetch() {
      return Promise.resolve({
        ok: true,
        json: async () => ({ authenticated: true, methods: ["password"] }),
        text: async () =>
          JSON.stringify({ authenticated: true, methods: ["password"] }),
      });
    },
    FileReader: class {
      readAsDataURL() {
        this.result = "data:audio/webm;base64,ZmFrZQ==";
        if (this.onload) this.onload();
      }
    },
    setTimeout,
    console,
  };
  window.window = window;
  window.clicks = clicks;
  return window;
}

describe("claude shim", () => {
  it("installs use() that returns a Promise synchronously", () => {
    const w = fakeWindow();
    loadShim(w);
    const p = w.claude.use("db");
    assert.equal(typeof w.claude.use, "function");
    assert.equal(typeof p.then, "function");
    const again = w.claude.use("db");
    assert.equal(p, again);
  });

  it("shares one in-flight transcribe use() until auth settles", async () => {
    const w = fakeWindow();
    let releaseAuth;
    const firstAuth = new Promise((resolve) => {
      releaseAuth = resolve;
    });
    let authGets = 0;
    w.fetch = (url) => {
      if (String(url).includes("/auth")) {
        authGets += 1;
        const payload = {
          authenticated: true,
          methods: ["password"],
          capabilities: { transcribe: true },
          transcribe: true,
        };
        const wait = authGets === 1 ? firstAuth : Promise.resolve();
        return wait.then(() => ({
          ok: true,
          json: async () => payload,
          text: async () => JSON.stringify(payload),
        }));
      }
      return Promise.resolve({ ok: true, json: async () => ({}), text: async () => "{}" });
    };
    loadShim(w);
    const first = w.claude.use("transcribe");
    const second = w.claude.use("transcribe");
    assert.equal(first, second);
    releaseAuth();
    const fn = await first;
    assert.equal(typeof fn, "function");
    assert.equal(await second, fn);
  });

  it("retries transcribe after a null capability once a later auth status grants it", async () => {
    const w = fakeWindow();
    let caps = {};
    w.fetch = (url) => {
      if (String(url).includes("/auth")) {
        const payload = {
          authenticated: true,
          methods: ["password"],
          capabilities: { ...caps },
          ...caps,
        };
        return Promise.resolve({
          ok: true,
          json: async () => payload,
          text: async () => JSON.stringify(payload),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}), text: async () => "{}" });
    };
    loadShim(w);
    assert.equal(await w.claude.use("transcribe"), null);
    caps = { transcribe: true };
    const fn = await w.claude.use("transcribe");
    assert.equal(typeof fn, "function");
    assert.equal(await w.claude.use("transcribe"), fn);
  });

  it("returns null for sample, mcp, transcribe, and tts when auth does not advertise them", async () => {
    const w = fakeWindow();
    loadShim(w);
    assert.equal(await w.claude.use("sample"), null);
    assert.equal(await w.claude.use("mcp"), null);
    assert.equal(await w.claude.use("transcribe"), null);
    assert.equal(await w.claude.use("tts"), null);
    assert.equal(await w.claude.use("nope"), null);
  });

  it("exposes mcp when auth reports a top-level mcp flag", async () => {
    const w = fakeWindow();
    w.fetch = (url) => {
      if (String(url).includes("/auth")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ authenticated: true, methods: ["password"], mcp: true }),
          text: async () => JSON.stringify({ authenticated: true, mcp: true }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}), text: async () => "{}" });
    };
    loadShim(w);
    const mcp = await w.claude.use("mcp");
    assert.equal(typeof mcp.callTool, "function");
  });

  it("exposes sample and mcp when auth reports those capabilities", async () => {
    const w = fakeWindow();
    const calls = [];
    w.fetch = (url, opts) => {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      calls.push({ url, body });
      if (String(url).includes("/auth")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            authenticated: true,
            methods: ["password"],
            capabilities: { sample: true, mcp: true, transcribe: true, tts: true },
          }),
          text: async () =>
            JSON.stringify({
              authenticated: true,
              capabilities: { sample: true, mcp: true, transcribe: true, tts: true },
            }),
        });
      }
      if (String(url).includes("/sample")) {
        if (body.mode === "json") {
          return Promise.resolve({
            ok: true,
            text: async () => JSON.stringify({ json: { ok: true }, text: '{"ok":true}' }),
          });
        }
        if (body.tools && body.tools.length && !(body.messages || []).some((m) => Array.isArray(m.content))) {
          return Promise.resolve({
            ok: true,
            text: async () =>
              JSON.stringify({
                toolCalls: [{ id: "t1", name: "find_employee", input: { query: "ada" } }],
                assistantContent: [
                  { type: "tool_use", id: "t1", name: "find_employee", input: { query: "ada" } },
                ],
                text: "",
              }),
          });
        }
        return Promise.resolve({
          ok: true,
          text: async () => JSON.stringify({ text: "Draft body", truncated: false }),
        });
      }
      if (String(url).includes("/tts")) {
        return Promise.resolve({
          ok: true,
          text: async () =>
            JSON.stringify({
              audioBase64: Buffer.from("fake-mp3").toString("base64"),
              mimeType: "audio/mpeg",
              voiceId: "voice-1",
            }),
        });
      }
      if (String(url).includes("/transcribe")) {
        return Promise.resolve({
          ok: true,
          text: async () => JSON.stringify({ text: "Glory Mae was late.", model: "gpt-transcribe" }),
        });
      }
      if (String(url).includes("/drive")) {
        return Promise.resolve({
          ok: true,
          text: async () =>
            JSON.stringify({
              payload: {
                files: [
                  {
                    id: "f1",
                    title: "Resume.pdf",
                    mimeType: "application/pdf",
                    viewUrl: "https://drive.google.com/file/d/f1/view",
                  },
                ],
              },
            }),
        });
      }
      return Promise.resolve({ ok: true, text: async () => "{}" });
    };
    loadShim(w);
    const sample = await w.claude.use("sample");
    assert.equal(typeof sample, "function");
    assert.equal(typeof sample.json, "function");
    const limits = await sample.limits();
    assert.equal(limits.tools.maxCount, 12);
    const seen = [];
    const drafted = await sample("Write a memo", {
      modelTier: "default",
      onText({ text }) {
        seen.push(text);
      },
    });
    assert.equal(drafted.text, "Draft body");
    assert.deepEqual(seen, ["Draft body"]);
    const parsed = await sample.json("return json");
    assert.equal(parsed.ok, true);

    let executed = 0;
    const asked = await sample([{ role: "user", content: "Who is Ada?" }], {
      tools: [
        {
          name: "find_employee",
          description: "find",
          inputSchema: { type: "object", properties: { query: { type: "string" } } },
          execute() {
            executed += 1;
            return { matches: [{ name: "Ada" }] };
          },
        },
      ],
    });
    assert.equal(executed, 1);
    assert.equal(asked.text, "Draft body");

    const mcp = await w.claude.use("mcp");
    const listed = await mcp.callTool("Google Drive", "search_files", {
      query: "parentId = 'abc'",
      pageSize: 10,
    });
    assert.equal(listed.payload.files[0].id, "f1");
    const unknown = await mcp.callTool("Other", "search_files", {}).then(
      () => null,
      (err) => err
    );
    assert.equal(unknown.code, "server_not_found");

    w.FileReader = class {
      readAsDataURL() {
        this.result = "data:audio/webm;base64,ZmFrZQ==";
        this.onload();
      }
    };
    const transcribe = await w.claude.use("transcribe");
    const spoken = await transcribe({
      audio: { type: "audio/webm" },
      mimeType: "audio/webm",
    });
    assert.equal(spoken.text, "Glory Mae was late.");
    const transcribeCalls = calls.filter((c) => String(c.url).includes("/transcribe"));
    assert.equal(transcribeCalls[0].body.mimeType, "audio/webm");
    assert.ok(transcribeCalls[0].body.audioBase64);
    const tts = await w.claude.use("tts");
    const spokenTts = await tts("Glory Mae was late.");
    assert.equal(spokenTts.mimeType, "audio/mpeg");
    assert.ok(spokenTts.audioBase64);
    const ttsCalls = calls.filter((c) => String(c.url).includes("/tts"));
    assert.equal(ttsCalls[0].body.text, "Glory Mae was late.");
    const driveCalls = calls.filter((c) => String(c.url).includes("/drive"));
    assert.equal(driveCalls[0].body.tool, "search_files");
  });

  it("attaches server error codes so the artifact can map them", async () => {
    const w = fakeWindow();
    w.fetch = (url) => {
      if (String(url).includes("/auth")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            authenticated: true,
            capabilities: { sample: true, mcp: true },
          }),
          text: async () =>
            JSON.stringify({ authenticated: true, capabilities: { sample: true, mcp: true } }),
        });
      }
      return Promise.resolve({
        ok: false,
        status: 429,
        text: async () => JSON.stringify({ error: "slow down", code: "rate_limited" }),
      });
    };
    loadShim(w);
    const sample = await w.claude.use("sample");
    await assert.rejects(() => sample("hi"), (err) => {
      assert.equal(err.code, "rate_limited");
      return true;
    });
  });

  it("exposes doc get/set/delete/acquire and collection get/onSnapshot", async () => {
    const w = fakeWindow();
    const calls = [];
    w.fetch = (url, opts) => {
      calls.push({ url, body: JSON.parse(opts.body || "{}") });
      if (String(url).includes("/auth")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ authenticated: true, methods: ["password"] }),
          text: async () => JSON.stringify({ authenticated: true }),
        });
      }
      const body = JSON.parse(opts.body || "{}");
      if (body.op === "get") {
        return Promise.resolve({
          ok: true,
          text: async () =>
            JSON.stringify({ id: "settings", exists: true, data: { theme: "dark" } }),
        });
      }
      if (body.op === "list") {
        return Promise.resolve({
          ok: true,
          text: async () =>
            JSON.stringify({
              docs: [{ id: "1", exists: true, data: { name: "x" } }],
            }),
        });
      }
      if (body.op === "acquire") {
        return Promise.resolve({
          ok: true,
          text: async () =>
            JSON.stringify({ acquired: true, holder: body.holder, expires_at: "t" }),
        });
      }
      return Promise.resolve({
        ok: true,
        text: async () => JSON.stringify({ id: "1", exists: true, data: body.data || {} }),
      });
    };
    loadShim(w);
    const db = await w.claude.use("db");
    const snap = await db.doc("meta/settings").get();
    assert.equal(snap.exists, true);
    assert.equal(snap.data().theme, "dark");
    await db.doc("employees/1").set({ name: "Ada" });
    await db.doc("employees/1").delete();
    const lock = await db.doc("employees/1").acquire({ holder: "h1" });
    assert.equal(lock.acquired, true);
    const col = await db.collection("employees").get();
    assert.equal(col.docs.length, 1);
    assert.equal(col.docs[0].data().name, "x");
    const unsub = db.collection("employees").onSnapshot(function () {});
    assert.equal(typeof unsub, "function");
    unsub();
    const ops = calls.filter((c) => c.url.includes("/db")).map((c) => c.body.op);
    assert.deepEqual(ops.slice(0, 5), ["get", "set", "delete", "acquire", "list"]);
  });

  it("downloads.save uses an object URL and anchor click", async () => {
    const w = fakeWindow();
    loadShim(w);
    const downloads = await w.claude.use("downloads");
    await downloads.save({ filename: "note.txt", data: "hello" });
    assert.equal(w.clicks.length, 1);
    assert.equal(w.clicks[0].download, "note.txt");
    assert.equal(w.clicks[0].href, "blob:test");
  });

  it("ships an email+password staff form for iOS autocomplete and tap targets", () => {
    const src = fs.readFileSync(path.join(__dirname, "../public/claude-shim.js"), "utf8");
    assert.match(src, /autocomplete="username"/);
    assert.match(src, /autocomplete="current-password"/);
    assert.match(src, /inputmode="email"/);
    assert.match(src, /min-height:44px/);
    assert.match(src, /font-size:16px/);
    assert.match(src, /company portal/);
    assert.doesNotMatch(src, /HR_GATE_SECRET/);
    assert.match(src, /access_token/);
    assert.match(src, /Sign out/);
  });

  it("hands off a hash access_token to auth and strips it from the URL", async () => {
    const w = fakeWindow();
    const calls = [];
    w.location = { hash: "#access_token=portal-jwt", pathname: "/", search: "" };
    w.history = {
      replaceState(_a, _b, url) {
        w.location.hash = "";
        w.replaced = url;
      },
    };
    w.fetch = (url, opts) => {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      calls.push({ url: String(url), method: opts && opts.method, body });
      if (String(url).includes("/auth") && (!opts || opts.method === "GET")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ authenticated: false, methods: ["supabase"] }),
          text: async () => JSON.stringify({ authenticated: false, methods: ["supabase"] }),
        });
      }
      if (body.action === "login" && body.access_token === "portal-jwt") {
        return Promise.resolve({
          ok: true,
          text: async () =>
            JSON.stringify({
              authenticated: true,
              method: "supabase",
              capabilities: { sample: false, mcp: false, transcribe: false },
            }),
        });
      }
      return Promise.resolve({ ok: true, text: async () => "{}" });
    };
    loadShim(w);
    const db = await w.claude.use("db");
    await db.doc("meta/settings").get();
    const login = calls.find((c) => c.body && c.body.access_token === "portal-jwt");
    assert.ok(login);
    assert.equal(w.location.hash, "");
  });

  it("stops a sample round that never returns and says it timed out", async () => {
    const w = fakeWindow();
    w.AbortController = AbortController;
    w.setTimeout = (fn) => {
      fn();
      return 1;
    };
    w.clearTimeout = () => {};
    w.fetch = (url, opts) => {
      if (String(url).includes("/auth")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ authenticated: true, capabilities: { sample: true } }),
          text: async () => JSON.stringify({ authenticated: true, capabilities: { sample: true } }),
        });
      }
      return new Promise((_resolve, reject) => {
        const signal = opts && opts.signal;
        const abort = () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        };
        if (signal && signal.aborted) {
          abort();
          return;
        }
        if (signal && signal.addEventListener) signal.addEventListener("abort", abort);
      });
    };
    loadShim(w);
    const sample = await w.claude.use("sample");
    await assert.rejects(() => sample("Who has the most days present?", { timeoutMs: 32000 }), (err) => {
      assert.equal(err.code, "timeout");
      assert.match(err.message, /timed out/);
      return true;
    });
  });

  it("clears the sample round timer when the model answers", async () => {
    const w = fakeWindow();
    w.AbortController = AbortController;
    let cleared = false;
    w.setTimeout = () => 41;
    w.clearTimeout = (id) => {
      cleared = id === 41;
    };
    w.fetch = (url) => {
      if (String(url).includes("/auth")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ authenticated: true, capabilities: { sample: true } }),
          text: async () => JSON.stringify({ authenticated: true, capabilities: { sample: true } }),
        });
      }
      return Promise.resolve({
        ok: true,
        text: async () => JSON.stringify({ text: "Employee 1242 leads.", truncated: false }),
      });
    };
    loadShim(w);
    const sample = await w.claude.use("sample");
    const out = await sample("Who has the least absence?", { timeoutMs: 32000 });
    assert.equal(out.text, "Employee 1242 leads.");
    assert.equal(cleared, true);
  });
});
