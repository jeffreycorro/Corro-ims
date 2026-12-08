"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  DEFAULT_MODEL,
  callAnthropic,
  coalesceMessages,
  extractText,
  extractToolCalls,
  mapAnthropicError,
  modelForTier,
  normalizeMessages,
  parseJsonText,
  sampleLimits,
  toAnthropicTools,
} = require("../netlify/lib/anthropic");

describe("anthropic contract", () => {
  it("keeps image attachments as Anthropic content blocks", () => {
    const out = normalizeMessages([
      {
        role: "user",
        content: "Why this leave?",
        attachments: [{ kind: "image", mediaType: "image/jpeg", data: "data:image/jpeg;base64,QQ==" }],
      },
    ]);
    assert.equal(out.length, 1);
    assert.equal(Array.isArray(out[0].content), true);
    assert.equal(out[0].content[0].type, "image");
    assert.equal(out[0].content[0].source.data, "QQ==");
    assert.equal(out[0].content[1].text, "Why this leave?");
  });

  it("normalizes a string prompt and merges consecutive user turns", () => {
    assert.deepEqual(normalizeMessages("Hello"), [{ role: "user", content: "Hello" }]);
    const merged = normalizeMessages([
      { role: "user", content: "Rules" },
      { role: "user", content: "Who is late?" },
    ]);
    assert.equal(merged.length, 1);
    assert.match(merged[0].content, /Rules/);
    assert.match(merged[0].content, /Who is late/);
  });

  it("inserts a user turn when the first message is assistant", () => {
    const out = coalesceMessages([{ role: "assistant", content: "hi" }]);
    assert.equal(out[0].role, "user");
    assert.equal(out[1].role, "assistant");
  });

  it("maps tool schemas from inputSchema and caps the list", () => {
    const tools = toAnthropicTools([
      { name: "find_employee", description: "find", inputSchema: { type: "object" } },
      { name: "" },
    ]);
    assert.equal(tools.length, 1);
    assert.equal(tools[0].input_schema.type, "object");
  });

  it("parses JSON even when wrapped in fences or prose", () => {
    assert.deepEqual(parseJsonText('{"a":1}'), { a: 1 });
    assert.deepEqual(parseJsonText('```json\n{"a":2}\n```'), { a: 2 });
    assert.deepEqual(parseJsonText('Here:\n{"a":3}\nThanks'), { a: 3 });
    assert.throws(() => parseJsonText("not json"), /valid JSON/);
  });

  it("extracts text and tool_use blocks from Anthropic content", () => {
    const content = [
      { type: "thinking", thinking: "" },
      { type: "text", text: "Looking up" },
      { type: "tool_use", id: "t1", name: "find_employee", input: { query: "ada" } },
    ];
    assert.equal(extractText(content), "Looking up");
    assert.deepEqual(extractToolCalls(content), [
      { id: "t1", name: "find_employee", input: { query: "ada" } },
    ]);
  });

  it("maps Anthropic HTTP errors to artifact codes", () => {
    assert.equal(mapAnthropicError(401, {}).code, "not_granted");
    assert.equal(mapAnthropicError(429, {}).code, "rate_limited");
    assert.equal(mapAnthropicError(413, {}).code, "prompt_too_large");
    assert.equal(mapAnthropicError(400, { error: { message: "prompt is too long" } }).code, "prompt_too_large");
    assert.equal(mapAnthropicError(500, {}).code, "upstream_error");
  });

  it("selects models by tier and advertises tool limits", () => {
    const prev = process.env.ANTHROPIC_MODEL;
    const prevC = process.env.ANTHROPIC_MODEL_COMPLEX;
    process.env.ANTHROPIC_MODEL = "claude-sonnet-test";
    process.env.ANTHROPIC_MODEL_COMPLEX = "claude-opus-test";
    try {
      assert.equal(modelForTier("default"), "claude-sonnet-test");
      assert.equal(modelForTier("complex"), "claude-opus-test");
    } finally {
      if (prev === undefined) delete process.env.ANTHROPIC_MODEL;
      else process.env.ANTHROPIC_MODEL = prev;
      if (prevC === undefined) delete process.env.ANTHROPIC_MODEL_COMPLEX;
      else process.env.ANTHROPIC_MODEL_COMPLEX = prevC;
    }
    const limits = sampleLimits();
    assert.equal(limits.tools.maxCount, 12);
  });

  it("uses Claude Sonnet 5.5 and ignores the retired Sonnet 4.5 id", () => {
    const prev = process.env.ANTHROPIC_MODEL;
    const prevC = process.env.ANTHROPIC_MODEL_COMPLEX;
    delete process.env.ANTHROPIC_MODEL;
    delete process.env.ANTHROPIC_MODEL_COMPLEX;
    try {
      assert.equal(DEFAULT_MODEL, "claude-sonnet-5-5");
      assert.equal(modelForTier("default"), "claude-sonnet-5-5");
      assert.equal(modelForTier("complex"), "claude-sonnet-5-5");
      process.env.ANTHROPIC_MODEL = "claude-sonnet-4-5";
      process.env.ANTHROPIC_MODEL_COMPLEX = "claude-sonnet-4-5-20250929";
      assert.equal(modelForTier("default"), "claude-sonnet-5-5");
      assert.equal(modelForTier("complex"), "claude-sonnet-5-5");
      process.env.ANTHROPIC_MODEL = "claude-sonnet-5";
      delete process.env.ANTHROPIC_MODEL_COMPLEX;
      assert.equal(modelForTier("default"), "claude-sonnet-5");
    } finally {
      if (prev === undefined) delete process.env.ANTHROPIC_MODEL;
      else process.env.ANTHROPIC_MODEL = prev;
      if (prevC === undefined) delete process.env.ANTHROPIC_MODEL_COMPLEX;
      else process.env.ANTHROPIC_MODEL_COMPLEX = prevC;
    }
  });

  it("retries an unknown retired model 404 on Claude Sonnet 5.5 and returns the text block", async () => {
    const prev = process.env.ANTHROPIC_API_KEY;
    const prevM = process.env.ANTHROPIC_MODEL;
    process.env.ANTHROPIC_API_KEY = "sk-test";
    process.env.ANTHROPIC_MODEL = "claude-retired-custom";
    const originalFetch = global.fetch;
    const sent = [];
    global.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      sent.push(body);
      if (body.model === "claude-retired-custom") {
        return {
          ok: false,
          status: 404,
          json: async () => ({
            error: { type: "not_found_error", message: "model: claude-retired-custom" },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          content: [
            { type: "thinking", thinking: "" },
            { type: "text", text: "Site reporting time is 7:00 AM." },
          ],
          stop_reason: "end_turn",
          model: body.model,
        }),
      };
    };
    try {
      const out = await callAnthropic({
        messages: [{ role: "user", content: "Draft a memo" }],
        modelTier: "default",
      });
      assert.equal(out.text, "Site reporting time is 7:00 AM.");
      assert.equal(out.model, "claude-sonnet-5-5");
      assert.equal(sent.length, 2);
      assert.equal(sent[0].model, "claude-retired-custom");
      assert.equal(sent[0].thinking, undefined);
      assert.equal(sent[1].model, "claude-sonnet-5-5");
      assert.deepEqual(sent[1].thinking, { type: "between_tools" });
    } finally {
      global.fetch = originalFetch;
      if (prev === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = prev;
      if (prevM === undefined) delete process.env.ANTHROPIC_MODEL;
      else process.env.ANTHROPIC_MODEL = prevM;
    }
  });
});
