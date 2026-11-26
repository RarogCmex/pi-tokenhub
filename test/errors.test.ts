/**
 * errors.ts tests — Layer 3 (negative-safety against pi's REAL classifiers)
 * plus the recorded-body chain: recorded gateway body → pi-ai's real adapter
 * (stub fetch) → the exact `errorMessage` pi composes → our rewrites →
 * `isRetryableAssistantError` / `isContextOverflow` before and after.
 *
 * The bodies below are verbatim from research/providers/tokenhub/raw/
 * probe-results.json (2026-11-26); the 400003 overflow wording and the 429
 * body are DOCUMENTED but were never captured (cap oracle dead; 429 not
 * provoked) — they are clearly labelled synthetic-documented fixtures.
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import {
  getOverflowPatterns,
  isContextOverflow,
  isRetryableAssistantError,
  normalizeContext,
  type AssistantMessage,
  type Model,
} from "@earendil-works/pi-ai";
import { CATALOG_BY_ID } from "../catalog.ts";
import {
  clarifyAuthError,
  clarifyQuotaError,
  normalizeOverflowError,
  shouldClarifyAuth,
  shouldClarifyQuota,
} from "../errors.ts";
import { CN_BASE_URL, DEFAULT_CNY_PER_USD, PROVIDER_ID, entryToModel } from "../models.ts";

const api = openAICompletionsApi();

function model(): Model<"openai-completions"> {
  return entryToModel(CATALOG_BY_ID.get("hy3")!, CN_BASE_URL, DEFAULT_CNY_PER_USD);
}

function assistant(errorMessage: string): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    api: "openai-completions",
    provider: PROVIDER_ID,
    model: "hy3",
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: "error",
    errorMessage,
    timestamp: Date.now(),
  } as AssistantMessage;
}

/**
 * Drive pi's real adapter with a stub fetch returning the recorded body and
 * capture the exact errorMessage pi composes (the SDK unwrap + flattening).
 */
async function composedErrorMessage(status: number, body: unknown): Promise<string> {
  const fetchImpl = (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
  const stream = api.streamSimple(model(), normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] }), {
    apiKey: "sk_test",
    fetch: fetchImpl,
  });
  for await (const event of stream) {
    if (event.type === "error") return event.error.errorMessage ?? "";
    if (event.type === "done") return "";
  }
  return "";
}

// --- recorded bodies (verbatim envelopes, 2026-11-26) ----------------------

const RECORDED_401_CROSS_REGION = {
  error: {
    type: "authentication_error",
    code: "401002",
    message:
      "The API Key does not exist or signature verification failed. Please check whether the API Key is correct. See: https://console.cloud.tencent.com/tokenhub/apikey",
    message_zh: "API Key 不存在或签名校验失败",
    source: "gateway",
    request_id: "00000000-0000-4000-8000-000000000031",
  },
};

const RECORDED_401_NOAUTH = {
  error: {
    type: "authentication_error",
    code: "401001",
    message: "Authentication information is missing or the authentication method is not recognized.",
    source: "gateway",
    request_id: "00000000-0000-0000-0000-000000000001",
  },
};

const RECORDED_400_MODEL_NOT_FOUND = {
  error: {
    type: "invalid_request_error",
    code: "400004",
    message: "The model or service ID gpt-9-turbo-not-real does not exist. Please check whether the service ID is correct.",
    source: "client",
    request_id: "00000000-0000-0000-0000-000000000002",
  },
};

const RECORDED_402_QUOTA = {
  error: {
    type: "permission_error",
    code: "401008",
    message:
      "The free trial quota for the service has been exhausted and postpaid billing is not enabled, so the service cannot be accessed. Please go to Console > Online Inference Service to enable postpaid billing. See: https://console.cloud.tencent.com/tokenhub/inference",
    message_zh: "服务免费体验额度已耗尽，且未开启后付费",
    source: "gateway",
    request_id: "00000000-0000-4000-8000-000000000032",
  },
};

// Documented but never captured live (clearly labelled): the 400003 overflow
// wording (cap oracle dead) and a 429 rate-limit body (not provoked).
const SYNTHETIC_400003_OVERFLOW = {
  error: {
    type: "invalid_request_error",
    code: "400003",
    message: "The input is too long: input tokens exceed the model's maximum context length of 256000 tokens.",
    source: "client",
  },
};

const SYNTHETIC_429_RATE_LIMIT = {
  error: {
    type: "rate_limit_error",
    code: "429001",
    message: "Rate limit exceeded for rpm: current limit is 60.",
    source: "gateway",
  },
};

describe("pi composes the recorded bodies with status + vendor code intact", () => {
  test("a recorded 401 keeps its code and request_id through the adapter", async () => {
    const composed = await composedErrorMessage(401, RECORDED_401_CROSS_REGION);
    assert.match(composed, /^401/);
    assert.match(composed, /401002/);
    assert.match(composed, /00000000-0000-4000-8000-000000000031/, "nested request_id must survive");
  });

  test("a recorded 402 keeps its code through the adapter", async () => {
    const composed = await composedErrorMessage(402, RECORDED_402_QUOTA);
    assert.match(composed, /^402/);
    assert.match(composed, /401008/);
  });
});

describe("negative safety: rewrites never change pi's classification the wrong way", () => {
  test("401 auth: non-retryable and non-overflow before AND after the rewrite", async () => {
    const raw = await composedErrorMessage(401, RECORDED_401_CROSS_REGION);
    assert.equal(isRetryableAssistantError(assistant(raw)), false, "raw 401 must not be retryable");
    assert.equal(isContextOverflow(assistant(raw), 256_000), false, "raw 401 must not compact");
    const rewritten = clarifyAuthError(raw);
    assert.ok(rewritten, "401 must be clarified");
    assert.equal(isRetryableAssistantError(assistant(rewritten!)), false, "rewrite must stay non-retryable");
    for (const pattern of getOverflowPatterns()) {
      assert.equal(pattern.test(rewritten!), false, "auth rewrite must not trip any overflow pattern");
    }
    assert.match(rewritten!, /console\.cloud\.tencent\.com\/tokenhub\/apikey/);
    assert.match(rewritten!, /401002/, "region-mismatch code kept");
    assert.match(rewritten!, /TOKENHUB_REGION/, "region hint present");
    assert.match(rewritten!, /Original message:/, "original kept (request_id survives)");
  });

  test("401 missing-auth (401001) is clarified too", async () => {
    const raw = await composedErrorMessage(401, RECORDED_401_NOAUTH);
    const rewritten = clarifyAuthError(raw);
    assert.ok(rewritten);
    assert.equal(isRetryableAssistantError(assistant(rewritten!)), false);
  });

  test("402 quota: non-retryable (billing token) before AND after; not an overflow", async () => {
    const raw = await composedErrorMessage(402, RECORDED_402_QUOTA);
    assert.equal(isRetryableAssistantError(assistant(raw)), false, "402 contains 'billing' → non-retryable raw");
    const rewritten = clarifyQuotaError(raw);
    assert.ok(rewritten, "402 must be clarified as quota");
    assert.equal(isRetryableAssistantError(assistant(rewritten!)), false, "quota rewrite must stay non-retryable");
    assert.equal(isContextOverflow(assistant(rewritten!), 256_000), false);
    assert.match(rewritten!, /postpaid/i);
    assert.match(rewritten!, /rotating the key will not help/i);
    assert.match(rewritten!, /tokenhub\/inference/);
  });

  test("400 model-not-found: untouched by every rewrite, non-retryable", async () => {
    const raw = await composedErrorMessage(400, RECORDED_400_MODEL_NOT_FOUND);
    assert.equal(normalizeOverflowError(raw), null, "400004 is not an overflow");
    assert.equal(clarifyAuthError(raw), undefined);
    assert.equal(clarifyQuotaError(raw), undefined);
    assert.equal(isRetryableAssistantError(assistant(raw)), false);
  });

  test("429 rate limit stays retryable and is never laundered into compaction", async () => {
    const raw = await composedErrorMessage(429, SYNTHETIC_429_RATE_LIMIT);
    assert.equal(isRetryableAssistantError(assistant(raw)), true, "429 must stay retryable");
    assert.equal(normalizeOverflowError(raw), null, "rate-limit veto fires");
    assert.equal(clarifyAuthError(raw), undefined);
    assert.equal(clarifyQuotaError(raw), undefined, "429 is not a billing state");
  });

  test("400003 overflow: marked after rewrite, compaction fires only then", async () => {
    const raw = await composedErrorMessage(400, SYNTHETIC_400003_OVERFLOW);
    const before = isContextOverflow(assistant(raw), 256_000);
    const rewritten = normalizeOverflowError(raw);
    assert.ok(rewritten, "400003 must be normalized");
    assert.ok(rewritten!.startsWith("context_length_exceeded: "));
    assert.equal(isContextOverflow(assistant(rewritten!), 256_000), true, "marker makes pi compact");
    assert.equal(isRetryableAssistantError(assistant(rewritten!)), false, "overflow is not retried");
    // idempotent
    assert.equal(normalizeOverflowError(rewritten!), null);
    // suppress the unused-var lint for `before` (asserted implicitly: pi's
    // own patterns do not match the synthetic wording, which is why the
    // marker exists)
    assert.equal(before, false);
  });

  test("a quota-looking message is never treated as overflow (veto first)", () => {
    const msg = '402: {"error":{"code":"401008","message":"free trial quota … postpaid billing …"}}';
    assert.equal(normalizeOverflowError(msg), null);
  });
});

describe("shouldClarify* guards", () => {
  const base = { role: "assistant", stopReason: "error", provider: PROVIDER_ID };

  test("auth guard matches only this provider's 401 errors", () => {
    assert.equal(shouldClarifyAuth({ ...base, errorMessage: '401: {"error":{"code":"401002"}}' }), true);
    assert.equal(shouldClarifyAuth({ ...base, provider: "openai", errorMessage: '401: {"error":{"code":"401002"}}' }), false);
    assert.equal(shouldClarifyAuth({ ...base, stopReason: "stop", errorMessage: '401: …' }), false);
    assert.equal(shouldClarifyAuth({ ...base, errorMessage: "429 rate limit" }), false);
  });

  test("quota guard matches only this provider's billing errors", () => {
    assert.equal(shouldClarifyQuota({ ...base, errorMessage: '402: {"error":{"code":"401008"}}' }), true);
    assert.equal(shouldClarifyQuota({ ...base, errorMessage: '401: {"error":{"code":"401002"}}' }), false);
    assert.equal(shouldClarifyQuota({ ...base, provider: "anthropic", errorMessage: '402: …' }), false);
  });
});
