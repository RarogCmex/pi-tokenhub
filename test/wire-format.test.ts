/**
 * Wire-format tests — drive pi's REAL `openai-completions` adapter (the same
 * `openAICompletionsApi()` `index.ts` registers) with a stub `fetch` and an
 * `onPayload` capture, and assert the exact outgoing bytes across the whole
 * catalog × every thinking level. Nothing touches the network.
 *
 * This is the test that catches a compat-flag lie: every flag in
 * models.ts CHAT_COMPAT exists to change these bytes, and a wrong guess fails
 * only at runtime against a paid API. It also pins the asserted ABSENCE of a
 * `before_provider_request` hook at the wire seam: pi's current shapes (parts
 * arrays, tool results, reasoning replay) were all probed against this
 * gateway and accepted, so the payload must pass through unchanged.
 */

import assert from "node:assert/strict";
import test, { describe, afterEach } from "node:test";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import type {
  AssistantMessage,
  Context,
  Model,
  ThinkingLevel,
  Tool,
  ToolResultMessage,
  TranscriptContext,
  Usage,
} from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai";
// pi 1.5.0+: pi-ai no longer re-exports TypeBox; the builder comes from the
// host's bundled `typebox` (linked by scripts/link-pi.mjs).
import { Type } from "typebox";
import { CATALOG, CATALOG_BY_ID } from "../catalog.ts";
import { CN_BASE_URL, DEFAULT_CNY_PER_USD, entryToModel } from "../models.ts";

const api = openAICompletionsApi();

const weatherTool: Tool = {
  name: "get_weather",
  description: "Look up the weather for a city.",
  parameters: Type.Object({ city: Type.String({ description: "City name" }) }),
};

function model(id: string): Model<"openai-completions"> {
  const entry = CATALOG_BY_ID.get(id);
  assert.ok(entry, `${id} missing from catalog`);
  return entryToModel(entry, CN_BASE_URL, DEFAULT_CNY_PER_USD) as Model<"openai-completions">;
}

function context(overrides: Partial<Context> = {}): TranscriptContext {
  return normalizeContext({
    systemPrompt: "You are pi, a coding agent.",
    messages: [{ role: "user", content: "Say hi.", timestamp: Date.now() }],
    ...overrides,
  });
}

let requestedUrl: string | undefined;

afterEach(() => {
  requestedUrl = undefined;
});

const ZERO_USAGE: Usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function toolTranscript(toolResultText: string, tools: Tool[]): TranscriptContext {
  const assistant: AssistantMessage = {
    role: "assistant",
    content: [
      { type: "toolCall", id: "call_1", name: "get_weather", arguments: { city: "Paris" } },
    ],
    api: "openai-completions",
    provider: "tokenhub",
    model: "hy3",
    usage: ZERO_USAGE,
    stopReason: "toolUse",
    timestamp: Date.now(),
  };
  const toolResult: ToolResultMessage = {
    role: "toolResult",
    toolCallId: "call_1",
    toolName: "get_weather",
    content: [{ type: "text", text: toolResultText }],
    isError: false,
    timestamp: Date.now(),
  };
  return normalizeContext({
    systemPrompt: "You are pi, a coding agent.",
    tools,
    messages: [
      { role: "user", content: "Weather in Paris?", timestamp: Date.now() },
      assistant,
      toolResult,
      { role: "user", content: "Continue.", timestamp: Date.now() },
    ],
  });
}

/** Transcript with an assistant thinking block — TokenHub asks for verbatim replay. */
function thinkingTranscript(): TranscriptContext {
  const assistant: AssistantMessage = {
    role: "assistant",
    content: [
      { type: "thinking", thinking: "Let me think about this.", thinkingSignature: "reasoning_content" },
      { type: "text", text: "Here is my answer." },
    ],
    api: "openai-completions",
    provider: "tokenhub",
    model: "hy3",
    usage: ZERO_USAGE,
    stopReason: "stop",
    timestamp: Date.now(),
  };
  return normalizeContext({
    systemPrompt: "You are pi, a coding agent.",
    messages: [
      { role: "user", content: "Hi", timestamp: Date.now() },
      assistant,
      { role: "user", content: "And now?", timestamp: Date.now() },
    ],
  });
}

/**
 * Run a stream to its (expected) failure and return the JSON-round-tripped
 * body pi would have sent. The round-trip is deliberate: pi assigns several
 * fields the literal value `undefined`, so a `key in body` check would lie
 * about the wire bytes.
 */
async function capture(
  target: Model<"openai-completions">,
  options: {
    reasoning?: ThinkingLevel;
    maxTokens?: number;
    tools?: Tool[];
    transcript?: TranscriptContext;
  } = {},
): Promise<Record<string, any>> {
  let payload: Record<string, any> | undefined;
  const transcript = options.transcript ?? context({ tools: options.tools });
  const stream = api.streamSimple(target, transcript, {
    apiKey: "sk_test",
    reasoning: options.reasoning,
    maxTokens: options.maxTokens ?? 2048,
    onPayload: (body) => {
      payload = body as Record<string, any>;
    },
    fetch: ((url: any) => {
      requestedUrl = String(url);
      throw new Error("network blocked by test");
    }) as unknown as typeof fetch,
  });

  for await (const event of stream) {
    if (event.type === "error" || event.type === "done") break;
  }

  assert.ok(payload, "adapter never built a request payload");
  return JSON.parse(JSON.stringify(payload));
}

describe("request shape common to every TokenHub model", () => {
  test("posts to the /v1 chat completions endpoint", async () => {
    await capture(model("hy3"));
    assert.equal(requestedUrl, "https://tokenhub.tencentmaas.com/v1/chat/completions");
  });

  test("uses max_tokens, not max_completion_tokens", async () => {
    const body = await capture(model("hy3"), { maxTokens: 4096 });
    assert.equal(body.max_tokens, 4096);
    assert.equal("max_completion_tokens" in body, false);
  });

  test("never sends fields the gateway ignores or rejects", async () => {
    const body = await capture(model("hy3"), { tools: [weatherTool] });
    for (const field of ["store", "prompt_cache_retention", "prompt_cache_key", "priority", "n", "presence_penalty", "frequency_penalty"]) {
      assert.equal(field in body, false, `${field} should not be sent`);
    }
  });

  test("asks for streaming usage so token accounting works", async () => {
    const body = await capture(model("hy3"));
    assert.equal(body.stream, true);
    assert.deepEqual(body.stream_options, { include_usage: true });
  });

  test("uses the system role, never developer", async () => {
    const body = await capture(model("hy3"));
    assert.equal(body.messages[0].role, "system");
    assert.equal(body.messages[0].content, "You are pi, a coding agent.");
    assert.equal(body.messages.some((m: any) => m.role === "developer"), false);
  });

  test("sends plain function tools without the strict flag", async () => {
    const body = await capture(model("hy3"), { tools: [weatherTool] });
    assert.equal(body.tools.length, 1);
    const fn = body.tools[0].function;
    assert.equal(fn.name, "get_weather");
    assert.deepEqual(fn.parameters.properties.city, { type: "string", description: "City name" });
    assert.equal("strict" in fn, false, "strict JSON-schema tools are not documented (json_schema needs additionalProperties:false)");
  });

  test("tool results keep their wiring and real output byte for byte", async () => {
    const text = "Paris: 12°C, rain\n";
    const body = await capture(model("hy3"), { transcript: toolTranscript(text, [weatherTool]) });
    const tool = body.messages.find((m: any) => m.role === "tool");
    assert.ok(tool, "adapter sent no tool message");
    assert.equal(tool.tool_call_id, "call_1");
    assert.equal(tool.content, text);
  });

  test("reasoning_content from a thinking block is replayed verbatim (no payload hook needed)", async () => {
    const body = await capture(model("hy3"), { transcript: thinkingTranscript() });
    const assistant = body.messages.find((m: any) => m.role === "assistant");
    assert.ok(assistant, "no assistant message on the wire");
    assert.equal(assistant.reasoning_content, "Let me think about this.", "TokenHub requires verbatim reasoning_content each round");
    assert.equal(assistant.content, "Here is my answer.");
  });
});

describe("reasoning_effort: the measured hy3 vocabulary across the whole catalog", () => {
  const expected: Record<string, string> = {
    off: "no_think",
    minimal: "low",
    low: "low",
    medium: "high",
    high: "high",
    xhigh: "high",
    max: "high",
  };

  test("every reasoning model × every level maps onto no_think/low/high only", async () => {
    const legal = new Set(["no_think", "low", "high"]);
    for (const entry of CATALOG) {
      if (entry.thinking.kind !== "effort") continue;
      for (const [level, value] of Object.entries(expected)) {
        const body = await capture(model(entry.id), { reasoning: level as ThinkingLevel });
        assert.equal(body.reasoning_effort, value, `${entry.id} at ${level}`);
        assert.ok(legal.has(body.reasoning_effort), `${entry.id} at ${level} sent illegal ${body.reasoning_effort}`);
      }
    }
  });

  test("off sends the explicit disable token, never an omitted field", async () => {
    const body = await capture(model("hy3"), { reasoning: "off" as ThinkingLevel });
    assert.equal("reasoning_effort" in body, true);
    assert.equal(body.reasoning_effort, "no_think");
  });

  test("no pi-internal level name ever leaks to the wire", async () => {
    for (const level of Object.keys(expected) as ThinkingLevel[]) {
      const body = await capture(model("hy3"), { reasoning: level });
      for (const internal of ["minimal", "medium", "xhigh", "max", "off"]) {
        assert.notEqual(body.reasoning_effort, internal, `level name ${internal} leaked`);
      }
    }
  });

  test("non-reasoning models (mt/role/vision) send no thinking field at all", async () => {
    for (const id of ["hy-mt2-pro", "hy-role", "hunyuan-role-latest", "hy-vision-2.0-instruct"]) {
      for (const level of ["off", "high", "max"] as ThinkingLevel[]) {
        const body = await capture(model(id), { reasoning: level });
        assert.equal("reasoning_effort" in body, false, `${id} at ${level} must not send reasoning_effort`);
        assert.equal("thinking" in body, false, `${id} must not send a thinking object`);
      }
    }
  });

  test("thinking levels do not change anything else in the body", async () => {
    const base = await capture(model("hy3"), { reasoning: "low" as ThinkingLevel });
    const high = await capture(model("hy3"), { reasoning: "high" as ThinkingLevel });
    const off = await capture(model("hy3"), { reasoning: "off" as ThinkingLevel });
    for (const other of [high, off]) {
      const a = { ...base, reasoning_effort: undefined };
      const b = { ...other, reasoning_effort: undefined };
      assert.deepEqual(b, a, "only reasoning_effort may differ between levels");
    }
  });
});

describe("asserted absence: no payload hook rewrites the measured-accepted shapes", () => {
  test("a text-only parts array user turn goes out as pi built it", async () => {
    const body = await capture(model("hy3"), {
      transcript: normalizeContext({
        systemPrompt: "You are pi, a coding agent.",
        messages: [{ role: "user", content: [{ type: "text", text: "Say hi." }] as any, timestamp: Date.now() }],
      }),
    });
    const user = body.messages.find((m: any) => m.role === "user");
    // pi's adapter serialises the parts array itself; the gateway accepted
    // every pi 1.6.1 shape in the 2026-11-26 probes, so nothing may flatten it.
    assert.deepEqual(user.content, [{ type: "text", text: "Say hi." }]);
  });
});
