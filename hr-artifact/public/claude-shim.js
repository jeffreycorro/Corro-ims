/**
 * Claude artifact capability shim for the CorConDev HR portal.
 * Load this file BEFORE the artifact's own scripts:
 *   <script src="/claude-shim.js"></script>
 *
 * window.claude.use(name) returns a Promise synchronously.
 * db is backed by Netlify Functions → Supabase (service role stays on the server).
 * sample (Anthropic), mcp (Google Drive), transcribe (OpenAI Whisper /
 * gpt-transcribe), and tts (ElevenLabs) are served the same way when
 * their keys are set. Secrets stay on the server.
 */
(function () {
  "use strict";

  if (window.claude && typeof window.claude.use === "function") {
    return;
  }

  var cache = Object.create(null);
  var authReady = null;
  var holderId = null;

  function randomHolder() {
    try {
      if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    } catch (e) {}
    return "hr-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function getHolder() {
    if (holderId) return holderId;
    try {
      holderId = sessionStorage.getItem("hr-shim-holder") || randomHolder();
      sessionStorage.setItem("hr-shim-holder", holderId);
    } catch (e) {
      holderId = randomHolder();
    }
    return holderId;
  }

  function api(fn, body, extra) {
    extra = extra || {};
    var opts = {
      method: extra.method || "POST",
      credentials: "include",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: extra.method === "GET" ? undefined : JSON.stringify(body || {}),
    };
    if (extra.signal) opts.signal = extra.signal;
    return fetch("/.netlify/functions/" + fn, opts).then(function (res) {
      return res.text().then(function (text) {
        var json = {};
        if (text) {
          try {
            json = JSON.parse(text);
          } catch (e) {
            json = { error: text };
          }
        }
        if (!res.ok) {
          var err = new Error(json.error || json.message || fn + " failed (" + res.status + ")");
          err.status = res.status;
          err.body = json;
          err.code = json.code;
          err.text = json.text;
          throw err;
        }
        return json;
      });
    }).catch(function (err) {
      if (err && (err.name === "AbortError" || (extra.signal && extra.signal.aborted))) {
        var cancelled = new Error("cancelled");
        cancelled.code = "cancelled";
        throw cancelled;
      }
      throw err;
    });
  }

  function authStatus() {
    return fetch("/.netlify/functions/auth", {
      method: "GET",
      credentials: "include",
      headers: { accept: "application/json" },
    }).then(function (res) {
      return res.json().catch(function () {
        return {};
      });
    });
  }

  function consumeHandoffToken() {
    try {
      var loc = window.location;
      if (!loc) return null;
      var hash = String(loc.hash || "").replace(/^#/, "");
      if (!hash) return null;
      var params = new URLSearchParams(hash);
      var token = params.get("access_token") || params.get("hr_access_token");
      if (!token) return null;
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, "", (loc.pathname || "/") + (loc.search || ""));
      }
      return token;
    } catch (e) {
      return null;
    }
  }

  function ensureGateStyles(shadow) {
    var style = document.createElement("style");
    style.textContent =
      ":host{all:initial;position:fixed;inset:0;z-index:2147483647;font-family:system-ui,sans-serif}" +
      "*{box-sizing:border-box}" +
      ".wrap{min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;" +
      "background:#1b2430;color:#f4f1ea;padding:max(24px,env(safe-area-inset-top,0px)) max(24px,env(safe-area-inset-right,0px)) max(24px,env(safe-area-inset-bottom,0px)) max(24px,env(safe-area-inset-left,0px))}" +
      ".card{width:100%;max-width:420px;background:#243044;border:1px solid #3a4a63;" +
      "border-radius:12px;padding:28px 24px}" +
      "h1{font-size:1.2rem;margin:0 0 6px;font-weight:650}" +
      "p{margin:0 0 16px;color:#c5c0b5;font-size:0.95rem;line-height:1.45}" +
      "label{display:block;font-size:0.8rem;margin:10px 0 4px;color:#ddd8cc}" +
      "input{width:100%;min-height:44px;padding:10px 12px;border-radius:8px;border:1px solid #4a5c78;" +
      "background:#1b2430;color:#f4f1ea;font-size:16px;-webkit-text-size-adjust:100%}" +
      "button{margin-top:16px;width:100%;min-height:44px;padding:10px 12px;border:0;border-radius:8px;" +
      "background:#c45c26;color:#fff;font-weight:650;cursor:pointer;font-size:16px}" +
      "button:disabled{opacity:0.6;cursor:not-allowed}" +
      ".err{color:#f0b4a8;min-height:1.2em;font-size:0.85rem;margin-top:10px}" +
      ".note{font-size:0.78rem;color:#9aa3b2;margin-top:14px}";
    shadow.appendChild(style);
  }

  function ensureOperator(status) {
    try {
      if (window.hrOperator && typeof window.hrOperator.ensure === "function") {
        return window.hrOperator.ensure(status);
      }
    } catch (e) {}
    return Promise.resolve(status);
  }

  function publishSession(status) {
    try {
      if (!status || !status.authenticated) {
        window.__hrSession = null;
        return;
      }
      window.__hrSession = {
        sub: status.sub || null,
        email: status.email || null,
        role: status.role || null,
        department: status.department || null,
        method: status.method || null,
      };
    } catch (e) {}
  }

  function showSessionChrome() {
    try {
      var existing = document.getElementById("hr-shim-session-host");
      if (existing) existing.remove();
      var host = document.createElement("div");
      host.id = "hr-shim-session-host";
      var shadow = host.attachShadow({ mode: "closed" });
      var style = document.createElement("style");
      style.textContent =
        ":host{all:initial;position:fixed;top:max(8px,env(safe-area-inset-top,0px));" +
        "right:max(8px,env(safe-area-inset-right,0px));z-index:2147483646;font-family:system-ui,sans-serif}" +
        "button{min-height:44px;min-width:44px;padding:8px 14px;border:1px solid #3a4a63;border-radius:8px;" +
        "background:#243044;color:#f4f1ea;font-size:14px;font-weight:650;cursor:pointer}" +
        "button:disabled{opacity:0.6}" +
        /* it sits outside <body>, so the print layer does not hide it */
        "@media print{:host{display:none!important}}";
      shadow.appendChild(style);
      var btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "Sign out";
      btn.addEventListener("click", function () {
        btn.disabled = true;
        api("operator", { action: "switch" })
          .catch(function () {})
          .then(function () { return api("auth", { action: "logout" }); })
          .catch(function () {})
          .then(function () {
            authReady = null;
            publishSession(null);
            try {
              sessionStorage.removeItem("hr-shim-holder");
            } catch (e) {}
            window.location.reload();
          });
      });
      shadow.appendChild(btn);
      (document.documentElement || document.body).appendChild(host);
    } catch (e) {}
  }

  function showLoginGate(methods, presetError) {
    return new Promise(function (resolve) {
      function mount() {
        var host = document.getElementById("hr-shim-gate-host");
        if (host) host.remove();
        host = document.createElement("div");
        host.id = "hr-shim-gate-host";
        var shadow = host.attachShadow({ mode: "closed" });
        ensureGateStyles(shadow);
        var wrap = document.createElement("div");
        wrap.className = "wrap";
        var useSupabase = !methods || methods.length === 0 || methods.indexOf("supabase") !== -1;
        var usePassword = methods && methods.indexOf("password") !== -1;
        wrap.innerHTML =
          '<form class="card" autocomplete="on">' +
          "<h1>CorConDev HR</h1>" +
          "<p>Sign in with the same email and password you use for the company portal. " +
          "HR is limited to HR and admin staff.</p>" +
          (useSupabase
            ? '<label for="hr-shim-email">Email</label>' +
              '<input id="hr-shim-email" name="email" type="email" inputmode="email" ' +
              'autocomplete="username" autocapitalize="none" autocorrect="off" ' +
              'spellcheck="false" enterkeyhint="next"' +
              (usePassword ? ">" : " required>")
            : "") +
          '<label for="hr-shim-password">Password</label>' +
          '<input id="hr-shim-password" name="password" type="password" ' +
          'autocomplete="current-password" enterkeyhint="go" required>' +
          '<button type="submit">Sign in</button>' +
          '<div class="err" id="hr-shim-err"></div>' +
          '<p class="note">Your session stays on this device until you sign out.</p>' +
          "</form>";
        shadow.appendChild(wrap);
        document.documentElement.appendChild(host);
        var form = shadow.querySelector("form");
        var errEl = shadow.getElementById("hr-shim-err");
        if (errEl && presetError) errEl.textContent = presetError;
        if (!form) return;
        form.addEventListener("submit", function (ev) {
          ev.preventDefault();
          var btn = form.querySelector("button");
          btn.disabled = true;
          errEl.textContent = "";
          var payload = { action: "login" };
          var pw = shadow.getElementById("hr-shim-password").value;
          payload.password = pw;
          if (useSupabase) {
            var emailEl = shadow.getElementById("hr-shim-email");
            var email = emailEl && emailEl.value ? String(emailEl.value).trim() : "";
            if (email) payload.email = email;
            else if (!usePassword) {
              errEl.textContent = "Enter your company portal email.";
              btn.disabled = false;
              return;
            }
          }
          api("auth", payload)
            .then(function (out) {
              if (!out.authenticated) throw new Error("Sign-in failed");
              publishSession(out);
              host.remove();
              showSessionChrome();
              ensureOperator(out).then(function () { resolve(out); });
            })
            .catch(function (err) {
              errEl.textContent = err.message || "Sign-in failed";
              btn.disabled = false;
            });
        });
      }
      if (document.documentElement) mount();
      else document.addEventListener("DOMContentLoaded", mount);
    });
  }

  /* The main portal's one-minute ticket (netlify/lib/site-ticket.js), out of the
     address at once. It goes before a sign-in already kept here: on a shared
     computer the person who pressed the tile is the one who works. */
  function takeTicket() {
    try {
      var loc = window.location;
      var m = /^#ticket=([A-Za-z0-9_-]{43})$/.exec(String((loc && loc.hash) || ""));
      if (!m) return "";
      window.history.replaceState(null, "", (loc.pathname || "/") + (loc.search || ""));
      return m[1];
    } catch (e) {
      return "";
    }
  }

  function firstStatus() {
    var ticket = takeTicket();
    if (!ticket) return authStatus();
    return api("auth", { action: "login", ticket: ticket }).then(function (out) {
      return out && out.authenticated ? out : authStatus();
    }, authStatus);
  }

  function waitForAuth() {
    if (authReady) return authReady;
    authReady = firstStatus()
      .then(function (status) {
        if (status && status.authenticated) {
          publishSession(status);
          showSessionChrome();
          return ensureOperator(status);
        }
        var token = consumeHandoffToken();
        if (token) {
          return api("auth", { action: "login", access_token: token })
            .then(function (out) {
              if (!out.authenticated) throw new Error("Sign-in failed");
              publishSession(out);
              showSessionChrome();
              return ensureOperator(out);
            })
            .catch(function (err) {
              return showLoginGate(status && status.methods, err && err.message);
            });
        }
        return showLoginGate(status && status.methods);
      })
      .catch(function () {
        return showLoginGate(["supabase"]);
      });
    return authReady;
  }

  function makeDocSnap(id, payload, exists) {
    var present = exists !== false && payload != null;
    return {
      id: id,
      exists: present,
      data: function () {
        return present ? payload : undefined;
      },
    };
  }

  function makeColSnap(docs) {
    var list = docs.slice();
    list.docs = list;
    list.empty = list.length === 0;
    list.size = list.length;
    list.forEach = Array.prototype.forEach;
    return list;
  }

  function gatedCall(fn, body, extra) {
    extra = extra || {};
    return waitForAuth().then(function () {
      return api(fn, body, extra).catch(function (err) {
        if (err.status === 401) {
          authReady = null;
          return waitForAuth().then(function () {
            return api(fn, body, extra);
          });
        }
        throw err;
      });
    });
  }

  function dbCall(op, extra) {
    return gatedCall("db", Object.assign({ op: op }, extra || {}));
  }

  function capabilityOn(status, name) {
    if (!status) return false;
    if (status[name] === true) return true;
    return Boolean(status.capabilities && status.capabilities[name]);
  }

  var CAPABILITY_KEYS = {
    sample: true,
    mcp: true,
    transcribe: true,
    tts: true,
    speak: true,
  };

  function rememberAuth(status) {
    if (status && status.authenticated) {
      authReady = Promise.resolve(status);
    }
    return status;
  }

  function withCapability(name, create) {
    return waitForAuth()
      .then(function (status) {
        if (capabilityOn(status, name)) return create();
        return authStatus()
          .then(function (fresh) {
            rememberAuth(fresh);
            if (!capabilityOn(fresh, name)) return null;
            return create();
          });
      })
      .catch(function () {
        return null;
      });
  }

  function createDb() {
    var db = {
      doc: function (path, maybeId) {
        var pathArg = maybeId != null ? String(path) + "/" + String(maybeId) : String(path);
        return {
          get: function () {
            return dbCall("get", { path: pathArg }).then(function (row) {
              return makeDocSnap(row.id || pathArg.split("/").slice(1).join("/"), row.data, row.exists);
            });
          },
          set: function (data, options) {
            return dbCall("set", {
              path: pathArg,
              data: data,
              merge: Boolean(options && options.merge),
            }).then(function (row) {
              var snap = makeDocSnap(row.id, row.data, true);
              if (row && row.conflicts) snap.conflicts = row.conflicts;
              if (row && row.updated_at) snap.updated_at = row.updated_at;
              if (row && row.printLockCreated) snap.printLockCreated = row.printLockCreated;
              return snap;
            });
          },
          update: function (data) {
            return dbCall("set", { path: pathArg, data: data, merge: true }).then(function (row) {
              return makeDocSnap(row.id, row.data, true);
            });
          },
          delete: function () {
            return dbCall("delete", { path: pathArg }).then(function () {
              return { ok: true };
            });
          },
          acquire: function (options) {
            var holder = (options && options.holder) || getHolder();
            return dbCall("acquire", { path: pathArg, holder: holder, ttlSeconds: options && options.ttlSeconds }).then(
              function (row) {
                return {
                  acquired: row.acquired === true,
                  holder: row.holder,
                  expiresAt: row.expires_at,
                  expires_at: row.expires_at,
                };
              }
            );
          },
        };
      },
      assignCa: function (advance, holder) {
        return dbCall("assignCa", {
          advance: advance,
          holder: holder || getHolder(),
        });
      },
      collection: function (name) {
        return {
          get: function () {
            return dbCall("list", { collection: name }).then(function (row) {
              var docs = (row.docs || []).map(function (d) {
                return makeDocSnap(d.id, d.data, d.exists);
              });
              return makeColSnap(docs);
            });
          },
          onSnapshot: function (observer) {
            var cancelled = false;
            var cb = typeof observer === "function" ? observer : observer && observer.next;
            this.get()
              .then(function (snap) {
                if (!cancelled && cb) cb(snap);
              })
              .catch(function (err) {
                if (!cancelled && observer && observer.error) observer.error(err);
              });
            return function unsubscribe() {
              cancelled = true;
            };
          },
        };
      },
    };
    return Object.freeze(db);
  }

  function createDownloads() {
    return Object.freeze({
      save: function (input) {
        var filename = (input && input.filename) || "download";
        var data = input && input.data;
        var blob;
        if (data instanceof Blob) blob = data;
        else if (typeof Blob !== "undefined" && data instanceof ArrayBuffer)
          blob = new Blob([data]);
        else if (typeof Uint8Array !== "undefined" && data instanceof Uint8Array)
          blob = new Blob([data]);
        else if (typeof data === "string")
          blob = new Blob([data], {
            type: (/\.csv$/i.test(filename) ? "text/csv" : "text/plain") + ";charset=utf-8",
          });
        else if (data && typeof data === "object" && data.content != null)
          blob = new Blob([data.content], {
            type: data.mimeType || data.type || "application/octet-stream",
          });
        else
          blob = new Blob([JSON.stringify(data, null, 2)], {
            type: "application/json;charset=utf-8",
          });
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
          if (a.parentNode) a.parentNode.removeChild(a);
          URL.revokeObjectURL(url);
        }, 1500);
        return Promise.resolve({ ok: true, filename: filename });
      },
    });
  }

  function normalizeClientMessages(promptOrMessages) {
    if (typeof promptOrMessages === "string") {
      return [{ role: "user", content: promptOrMessages }];
    }
    if (Array.isArray(promptOrMessages)) {
      return promptOrMessages.map(function (m) {
        if (typeof m === "string") return { role: "user", content: m };
        var out = {
          role: m && m.role === "assistant" ? "assistant" : "user",
          content: m && m.content != null ? m.content : "",
        };
        if (m && m.attachments && m.attachments.length) out.attachments = m.attachments;
        return out;
      });
    }
    if (promptOrMessages && promptOrMessages.role) {
      return [promptOrMessages];
    }
    return [{ role: "user", content: String(promptOrMessages || "") }];
  }

  function toolDefs(tools) {
    if (!tools || !tools.length) return [];
    return tools.map(function (t) {
      return {
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema || t.input_schema,
      };
    });
  }

  function runToolCalls(toolCalls, tools, signal) {
    var byName = Object.create(null);
    (tools || []).forEach(function (t) {
      if (t && t.name) byName[t.name] = t;
    });
    return Promise.all(
      (toolCalls || []).map(function (call) {
        var tool = byName[call.name];
        if (!tool || typeof tool.execute !== "function") {
          return Promise.resolve({
            type: "tool_result",
            tool_use_id: call.id,
            content: "Unknown tool: " + call.name,
            is_error: true,
          });
        }
        return Promise.resolve()
          .then(function () {
            return tool.execute(call.input || {}, { signal: signal });
          })
          .then(function (result) {
            return {
              type: "tool_result",
              tool_use_id: call.id,
              content: typeof result === "string" ? result : JSON.stringify(result),
            };
          })
          .catch(function (err) {
            return {
              type: "tool_result",
              tool_use_id: call.id,
              content: (err && err.message) || "tool failed",
              is_error: true,
            };
          });
      })
    );
  }

  function createSample() {
    function sample(promptOrMessages, options) {
      options = options || {};
      var messages = normalizeClientMessages(promptOrMessages);
      var tools = options.tools || [];
      var round = 0;

      function boundSignal(ms) {
        var parent = options.signal;
        var timeoutMs = Number(ms);
        if (!(timeoutMs > 0)) {
          return { signal: parent, clear: function () {}, timedOut: function () { return false; } };
        }
        var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        if (!ctrl) {
          return { signal: parent, clear: function () {}, timedOut: function () { return false; } };
        }
        var timedOut = false;
        function onParentAbort() {
          ctrl.abort();
        }
        if (parent) {
          if (parent.aborted) ctrl.abort();
          else if (parent.addEventListener) parent.addEventListener("abort", onParentAbort);
        }
        var timer = setTimeout(function () {
          timedOut = true;
          ctrl.abort();
        }, timeoutMs);
        return {
          signal: ctrl.signal,
          clear: function () {
            clearTimeout(timer);
            if (parent && parent.removeEventListener) parent.removeEventListener("abort", onParentAbort);
          },
          timedOut: function () {
            return timedOut;
          },
        };
      }

      function once(msgs) {
        if (options.signal && options.signal.aborted) {
          var cancelled = new Error("cancelled");
          cancelled.code = "cancelled";
          return Promise.reject(cancelled);
        }
        if (round++ > 8) {
          var loop = new Error("Too many tool rounds");
          loop.code = "tool_error";
          return Promise.reject(loop);
        }
        var bound = boundSignal(options.timeoutMs);
        return gatedCall(
          "sample",
          {
            messages: msgs,
            modelTier: options.modelTier || "default",
            tools: toolDefs(tools),
            cache: options.cache,
          },
          { signal: bound.signal }
        ).then(function (out) {
          bound.clear();
          if (out && out.toolCalls && out.toolCalls.length) {
            var next = msgs.slice();
            next.push({
              role: "assistant",
              content: out.assistantContent || out.toolCalls,
            });
            return runToolCalls(out.toolCalls, tools, options.signal).then(function (results) {
              next.push({ role: "user", content: results });
              return once(next);
            });
          }
          var text = (out && out.text) || "";
          if (typeof options.onText === "function") {
            try {
              options.onText({ text: text });
            } catch (e) {}
          }
          return { text: text, truncated: Boolean(out && out.truncated) };
        }, function (err) {
          bound.clear();
          if (bound.timedOut() && !(options.signal && options.signal.aborted)) {
            var timed = new Error("The lookup timed out.");
            timed.code = "timeout";
            throw timed;
          }
          throw err;
        });
      }

      return once(messages);
    }

    sample.json = function (prompt, options) {
      options = options || {};
      return gatedCall(
        "sample",
        {
          prompt: typeof prompt === "string" ? prompt : undefined,
          messages: typeof prompt === "string" ? undefined : normalizeClientMessages(prompt),
          modelTier: (options && options.modelTier) || "default",
          mode: "json",
        },
        { signal: options && options.signal }
      ).then(function (out) {
        if (out && out.json && typeof out.json === "object") return out.json;
        var err = new Error("The model did not return valid JSON");
        err.code = "tool_error";
        throw err;
      });
    };

    sample.limits = function () {
      return Promise.resolve({
        tools: { maxCount: 12 },
        modelTiers: ["default", "complex"],
        maxOutputTokens: 8192,
      });
    };

    return sample;
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      if (!blob) {
        reject(new Error("audio is required"));
        return;
      }
      if (typeof FileReader === "undefined") {
        reject(new Error("This browser cannot encode audio for dictation."));
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        var s = String(reader.result || "");
        var idx = s.indexOf(",");
        resolve(idx >= 0 ? s.slice(idx + 1) : s);
      };
      reader.onerror = function () {
        reject(new Error("Could not read the recording."));
      };
      reader.readAsDataURL(blob);
    });
  }

  function filenameForMime(mime) {
    var type = String(mime || "").toLowerCase();
    if (type.indexOf("mp4") !== -1 || type.indexOf("m4a") !== -1) return "dictation.m4a";
    if (type.indexOf("mpeg") !== -1 || type.indexOf("mp3") !== -1) return "dictation.mp3";
    if (type.indexOf("ogg") !== -1) return "dictation.ogg";
    if (type.indexOf("wav") !== -1) return "dictation.wav";
    return "dictation.webm";
  }

  function createTranscribe() {
    function transcribe(input, options) {
      options = options || {};
      var blob = input && input.audio ? input.audio : input;
      if (!blob) {
        return Promise.reject(Object.assign(new Error("audio is required"), { code: "bad_request" }));
      }
      var mime = (input && input.mimeType) || blob.type || "audio/webm";
      var filename = (input && input.filename) || filenameForMime(mime);
      var language = (input && input.language) || options.language;
      var signal = (input && input.signal) || options.signal;
      return blobToBase64(blob).then(function (audioBase64) {
        return gatedCall(
          "transcribe",
          {
            audioBase64: audioBase64,
            mimeType: mime,
            filename: filename,
            language: language,
          },
          { signal: signal }
        );
      }).then(function (out) {
        return {
          text: (out && out.text) || "",
          language: out && out.language,
          model: out && out.model,
        };
      });
    }

    transcribe.limits = function () {
      return Promise.resolve({
        maxSeconds: 90,
        maxBytes: 3.5 * 1024 * 1024,
      });
    };

    return transcribe;
  }

  function createTts() {
    function tts(text, options) {
      options = options || {};
      return gatedCall(
        "tts",
        {
          text: text == null ? "" : String(text),
          voiceId: options.voiceId || options.voice,
        },
        { signal: options.signal }
      ).then(function (out) {
        return {
          audioBase64: (out && out.audioBase64) || "",
          mimeType: (out && out.mimeType) || "audio/mpeg",
          voiceId: out && out.voiceId,
          text: (out && out.text) || String(text || ""),
        };
      });
    }

    tts.speak = function (text, options) {
      return tts(text, options);
    };

    tts.limits = function () {
      return gatedCall("tts", {}, { method: "GET" }).then(function (out) {
        return (out && out.limits) || { maxChars: 2500 };
      });
    };

    return tts;
  }

  var ONESHOT_B64 = 3.2 * 1024 * 1024;
  var CHUNK_B64 = 4 * Math.floor((256 * 1024) / 3);

  function base64DecodedLength(data) {
    var s = String(data || "").replace(/\s/g, "");
    if (!s) return 0;
    var pad = 0;
    if (s.slice(-2) === "==") pad = 2;
    else if (s.slice(-1) === "=") pad = 1;
    return Math.floor((s.length * 3) / 4) - pad;
  }

  function createMcp() {
    function driveCall(payload) {
      return gatedCall("drive", payload);
    }

    function createFileMaybeChunked(args) {
      args = args || {};
      var mime = args.contentMimeType || "";
      if (mime === "application/vnd.google-apps.folder" || !args.base64Content) {
        return driveCall({ tool: "create_file", server: "Google Drive", args: args });
      }
      var b64 = String(args.base64Content).replace(/\s/g, "");
      if (b64.length <= ONESHOT_B64) {
        return driveCall({ tool: "create_file", server: "Google Drive", args: args });
      }
      return driveCall({
        tool: "create_file_init",
        server: "Google Drive",
        args: {
          title: args.title,
          parentId: args.parentId,
          contentMimeType: mime,
          size: base64DecodedLength(b64),
          disableConversionToGoogleType: args.disableConversionToGoogleType,
        },
      }).then(function (init) {
        var token = init.uploadToken;
        function send(offset) {
          var slice = b64.slice(offset, offset + CHUNK_B64);
          var next = offset + slice.length;
          var last = next >= b64.length;
          return driveCall({
            tool: "create_file_chunk",
            server: "Google Drive",
            args: { uploadToken: token, data: slice, last: last },
          }).then(function (out) {
            if (out && out.payload) return out;
            if (out && out.uploadToken) token = out.uploadToken;
            if (last) return out;
            return send(next);
          });
        }
        return send(0);
      });
    }

    var DRIVE_SKIP_KEY = "hr-drive-upload-blocked";

    function driveUploadBlocked() {
      try {
        return sessionStorage.getItem(DRIVE_SKIP_KEY) === "1";
      } catch (e) {
        return false;
      }
    }

    function rememberDriveUploadBlocked() {
      try {
        sessionStorage.setItem(DRIVE_SKIP_KEY, "1");
      } catch (e) {}
    }

    function canFallbackFile(args) {
      args = args || {};
      if ((args.contentMimeType || "") === "application/vnd.google-apps.folder") return false;
      if (!args.base64Content) return false;
      return true;
    }

    function shouldFallback(err) {
      if (!err || err.code === "cancelled" || err.name === "AbortError") return false;
      var code = String(err.code || (err.body && err.body.code) || "");
      if (code === "quota_exceeded" || code === "unauthorized_client") return true;
      var msg = String(err.message || err.text || "");
      if (err.body && err.body.error) msg += " " + String(err.body.error);
      return /domain-wide delegation|storage quota|refused/i.test(msg);
    }

    function bytesFromBase64(b64) {
      var clean = String(b64 || "").replace(/\s/g, "");
      var table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
      var out = [];
      var buf = 0;
      var bits = 0;
      for (var i = 0; i < clean.length; i++) {
        var c = clean.charAt(i);
        if (c === "=") break;
        var v = table.indexOf(c);
        if (v < 0) continue;
        buf = (buf << 6) | v;
        bits += 6;
        if (bits >= 8) {
          bits -= 8;
          out.push((buf >> bits) & 255);
        }
      }
      return new Uint8Array(out);
    }

    function clipReason(err) {
      var msg = String((err && (err.message || err.text)) || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!msg) return "";
      var sentence = msg.split(". ")[0];
      if (sentence.length > 180) sentence = sentence.slice(0, 177) + "...";
      if (sentence && !/[.!?]$/.test(sentence)) sentence += ".";
      return sentence;
    }

    function combinedUploadMessage(driveErr, storageErr) {
      var reason = clipReason(storageErr) || clipReason(driveErr);
      if (!reason) return "The file could not be stored.";
      if (/^the file could not be stored/i.test(reason)) return reason;
      return "The file could not be stored. " + reason;
    }

    function uploadViaSupabase(args) {
      args = args || {};
      var bytes = bytesFromBase64(args.base64Content);
      return gatedCall("files", {
        op: "upload_url",
        title: args.title || "file",
        contentMimeType: args.contentMimeType || "application/octet-stream",
        size: bytes.length,
        parentId: args.parentId || "",
      }).then(function (signed) {
        var uploadUrl = signed && signed.uploadUrl;
        var path = signed && signed.path;
        if (!uploadUrl || !path) {
          var missing = new Error("Storage did not return an upload link.");
          missing.code = "upstream_error";
          throw missing;
        }
        return fetch(uploadUrl, {
          method: "PUT",
          credentials: "omit",
          headers: {
            "content-type": args.contentMimeType || "application/octet-stream",
            "x-upsert": "true",
          },
          body: bytes,
        }).then(function (res) {
          if (res.ok) {
            return {
              payload: {
                id: "",
                title: args.title || "file",
                mimeType: args.contentMimeType || "application/octet-stream",
                viewUrl: "/.netlify/functions/files?path=" + encodeURIComponent(path),
              },
            };
          }
          return res.text().then(function (text) {
            var msg = "";
            try {
              var parsed = JSON.parse(text || "");
              msg = (parsed && (parsed.message || parsed.error)) || "";
            } catch (e) {
              msg = String(text || "").replace(/\s+/g, " ").trim();
            }
            if (msg.length > 180) msg = msg.slice(0, 177) + "...";
            var failed = new Error(msg || "Storage upload failed (" + res.status + ").");
            failed.status = res.status;
            throw failed;
          });
        });
      });
    }

    function storageFailed(err, driveErr) {
      var both = new Error(combinedUploadMessage(driveErr, err));
      both.code = "upload_failed";
      return both;
    }

    function createFileWithFallback(args) {
      if (!canFallbackFile(args)) return createFileMaybeChunked(args);
      if (driveUploadBlocked()) {
        return uploadViaSupabase(args).catch(function (err) {
          throw storageFailed(err);
        });
      }
      return createFileMaybeChunked(args).then(
        function (out) {
          return out;
        },
        function (err) {
          if (!shouldFallback(err)) throw err;
          rememberDriveUploadBlocked();
          return uploadViaSupabase(args).catch(function (fallbackErr) {
            throw storageFailed(fallbackErr, err);
          });
        }
      );
    }

    return Object.freeze({
      callTool: function (server, toolName, args) {
        if (String(server) !== "Google Drive") {
          var missing = new Error("This portal is not set up to reach that connector.");
          missing.code = "server_not_found";
          return Promise.reject(missing);
        }
        if (toolName === "create_file") {
          return createFileWithFallback(args);
        }
        return driveCall({
          tool: toolName,
          server: "Google Drive",
          args: args || {},
        });
      },
    });
  }

  var dbSingleton = null;
  var downloadsSingleton = null;
  var sampleSingleton = null;
  var mcpSingleton = null;
  var transcribeSingleton = null;
  var ttsSingleton = null;

  function resolveName(name) {
    if (name === "db") {
      waitForAuth();
      if (!dbSingleton) dbSingleton = createDb();
      return Promise.resolve(dbSingleton);
    }
    if (name === "downloads") {
      if (!downloadsSingleton) downloadsSingleton = createDownloads();
      return Promise.resolve(downloadsSingleton);
    }
    if (name === "sample") {
      return withCapability("sample", function () {
        if (!sampleSingleton) sampleSingleton = createSample();
        return sampleSingleton;
      });
    }
    if (name === "mcp") {
      return withCapability("mcp", function () {
        if (!mcpSingleton) mcpSingleton = createMcp();
        return mcpSingleton;
      });
    }
    if (name === "transcribe") {
      return withCapability("transcribe", function () {
        if (!transcribeSingleton) transcribeSingleton = createTranscribe();
        return transcribeSingleton;
      });
    }
    if (name === "tts" || name === "speak") {
      return withCapability("tts", function () {
        if (!ttsSingleton) ttsSingleton = createTts();
        return ttsSingleton;
      });
    }
    return Promise.resolve(null);
  }

  function loadCompanion(src, flag) {
    try {
      if (typeof document === "undefined") return;
      if (document.querySelector && document.querySelector('script[' + flag + '="1"]')) return;
      var parent = document.head || document.documentElement;
      if (!parent || !document.createElement) return;
      var s = document.createElement("script");
      s.src = src;
      s.defer = true;
      if (s.setAttribute) s.setAttribute(flag, "1");
      parent.appendChild(s);
    } catch (e) {}
  }

  function loadDictationCompanion() {
    loadCompanion("/hr-dictation.js", "data-hr-dictation");
    loadCompanion("/hr-memo-numbers.js", "data-hr-memo-numbers");
    loadCompanion("/hr-memo-body.js", "data-hr-memo-body");
    loadCompanion("/hr-memo.js", "data-hr-memo");
    loadCompanion("/hr-tts.js", "data-hr-tts");
    loadCompanion("/hr-applicant-dedupe.js", "data-hr-applicant-dedupe");
    loadCompanion("/hr-applicants-export.js", "data-hr-applicants-export");
    loadCompanion("/hr-recruit.js", "data-hr-recruit");
    loadCompanion("/hr-reminder-numbers.js", "data-hr-reminder-numbers");
    loadCompanion("/hr-201-file.js", "data-hr-201-file");
    loadCompanion("/hr-201-checklist.js", "data-hr-201-checklist");
    loadCompanion("/hr-leave-numbers.js", "data-hr-leave-numbers");
    loadCompanion("/hr-forms-fix.js", "data-hr-forms-fix");
    loadCompanion("/hr-approver.js", "data-hr-approver");
    loadCompanion("/hr-disburse.js", "data-hr-disburse");
    /* after hr-disburse.js: the 13th month pay files its own request for approval (2026-12-15c) */
    loadCompanion("/hr-13th.js", "data-hr-13th");
    loadCompanion("/hr-email-applicants.js", "data-hr-email-applicants");
    /* after hr-email-applicants.js: takes the place of its button (2027-01-02) */
    loadCompanion("/hr-mynimo.js", "data-hr-mynimo");
    loadCompanion("/hr-form-drive-import.js", "data-hr-form-drive-import");
    loadCompanion("/hr-onboarding-links.js", "data-hr-onboarding-links");
    loadCompanion("/hr-ask-leave.js", "data-hr-ask-leave");
    loadCompanion("/hr-ask-attach.js", "data-hr-ask-attach");
    loadCompanion("/hr-ask-attendance.js", "data-hr-ask-attendance");
    loadCompanion("/hr-ca-numbers.js", "data-hr-ca-numbers");
    loadCompanion("/hr-discipline.js", "data-hr-discipline");
    loadCompanion("/hr-contract-files.js", "data-hr-contract-files");
    /* after hr-approver.js: COE, notices, memos and contracts wait for Jeffrey */
    loadCompanion("/hr-doc-approval.js", "data-hr-doc-approval");
    /* after hr-doc-approval.js: no print or PDF before Jeffrey signs (2027-01-02) */
    loadCompanion("/hr-sign-first.js", "data-hr-sign-first");
    /* QR codes: the Phone Time Clock poster (and the iPad signing panel, with hr-doc-sign.js) */
    loadCompanion("/hr-qr.js", "data-hr-qr");
    /* Send to screen: a paper opens by itself on the office tablet (2027-01-02) */
    loadCompanion("/hr-screen.js", "data-hr-screen");
    /* Daily Manpower: times from the phone clock stay locked; changing one needs a reason (2026-12-09f) */
    loadCompanion("/hr-dm-lock.js", "data-hr-dm-lock");
    /* Daily Manpower: the first print locks the day; later edits need a reason (2026-12-11d) */
    loadCompanion("/hr-print-lock.js", "data-hr-print-lock");
    /* Phone Time Clock: HR reviews punches from /clock before they reach Daily Manpower */
    loadCompanion("/hr-timeclock.js", "data-hr-timeclock");
    /* Site Reports: morning and afternoon reports from /report; HR accepts into Daily Manpower */
    loadCompanion("/hr-sitereport.js", "data-hr-sitereport");
    /* 201 Photos: find each person's face in their own 201 scans; the register shows it */
    loadCompanion("/hr-201-faces.js", "data-hr-201-faces");
    /* after hr-doc-approval.js: send approved documents to employees to sign */
    loadCompanion("/hr-doc-sign.js", "data-hr-doc-sign");
    /* after hr-doc-sign.js: contracts signed in order by the employee, the president and the witness */
    loadCompanion("/hr-contract-sign.js", "data-hr-contract-sign");
    /* after hr-contract-sign.js: renew an ending contract in one step (2027-01-02) */
    loadCompanion("/hr-renew.js", "data-hr-renew");
    /* Notices and written warnings: office iPad e-sign, QR in the portal */
    loadCompanion("/hr-notice-pdf.js", "data-hr-notice-pdf");
    loadCompanion("/hr-notice-admin.js", "data-hr-notice-admin");
    /* Paperless hiring: application form, exam, interview and onboarding links (2026-12-30) */
    loadCompanion("/hr-hire.js", "data-hr-hire");
    /* after hr-hire.js: drop many papers, pick whose and what, file them on the 201 (2027-01-02) */
    loadCompanion("/hr-dropbox.js", "data-hr-dropbox");
    /* Dashboard: HR's day above the 201 findings (2026-12-30) */
    loadCompanion("/hr-home.js", "data-hr-home");
    /* Staff Messages: requests, concerns, ideas and complaints from /desk (2026-12-30) */
    loadCompanion("/hr-desk.js", "data-hr-desk");
    /* after hr-hire.js: handbook, trainings and exams on the staff site (2026-12-30) */
    loadCompanion("/hr-staff.js", "data-hr-staff");
    /* after hr-staff.js: leave, cash advance and other requests from the staff site (2026-12-30) */
    loadCompanion("/hr-emp-sign.js", "data-hr-emp-sign");
    loadCompanion("/hr-asks.js", "data-hr-asks");
    /* after hr-emp-sign.js: reminders, clearances and resignations signed on the screen (2027-01-02) */
    loadCompanion("/hr-papers.js", "data-hr-papers");
    /* after hr-asks.js and hr-approver.js: salary increases and evaluation reports (2026-12-30) */
    loadCompanion("/hr-raise.js", "data-hr-raise");
    loadCompanion("/hr-evals.js", "data-hr-evals");
    /* the short menu: reads the buttons the others add to #nav (2026-12-30) */
    loadCompanion("/hr-menu.js", "data-hr-menu");
    /* "‹ Back" at the top left, and the phone's own back (2026-12-31) */
    loadCompanion("/hr-back.js", "data-hr-back");
  }

  var apiObj = {
    use: function (name) {
      var key = String(name || "");
      if (cache[key]) return cache[key];
      var pending = resolveName(key);
      cache[key] = pending;
      if (CAPABILITY_KEYS[key]) {
        pending.then(
          function (value) {
            if (value == null && cache[key] === pending) delete cache[key];
          },
          function () {
            if (cache[key] === pending) delete cache[key];
          }
        );
      }
      return pending;
    },
  };

  Object.freeze(apiObj);
  window.claude = apiObj;
  loadDictationCompanion();
})();
