/**
 * Catalog → pi `Model` conversion for Tencent TokenHub.
 *
 * Three things pi cannot infer for this gateway:
 *
 *  1. Currency. TokenHub bills in CNY; pi's `ModelCost` is USD per million
 *     tokens. We convert at the shared house rate (`DEFAULT_CNY_PER_USD =
 *     6.7252`, dated 2026-09-15, adopted from pi-bigmodel so sibling cost
 *     reports stay comparable), overridable per session via
 *     `TOKENHUB_CNY_PER_USD`. A stale hardcoded rate is a silently wrong cost
 *     report, so the date lives in the constant's comment, not in a blog quote.
 *
 *  2. Region/base URL. Keys are region-bound (a CN key on the SG host answers
 *     401 `401002`, measured 2026-11-26), so the endpoint is selected by
 *     `TOKENHUB_REGION=cn|sg` with a `TOKENHUB_BASE_URL` escape hatch.
 *
 *  3. Request shape. `tokenhub.tencentmaas.com` matches none of pi's
 *     auto-detection branches, so the detected defaults are wrong in several
 *     places — every compat flag below is set deliberately (see CHAT_COMPAT).
 */

import type { Model, ModelCost, OpenAICompletionsCompat } from "@earendil-works/pi-ai";
import {
  CATALOG,
  NO_THINKING_RE,
  TOKENHUB_EFFORT,
  VISION_RE,
  type CatalogEntry,
  type GatewayApi,
} from "./catalog.ts";

export type { GatewayApi } from "./catalog.ts";

export const PROVIDER_ID = "tokenhub";

/** CN (Guangzhou) site — keys created with 地域=广州 bind here. OpenAI SDK base_url gets /v1. */
export const CN_BASE_URL = "https://tokenhub.tencentmaas.com/v1";
/** International (Singapore) site — keys created with 地域=新加坡 bind here. */
export const INTL_BASE_URL = "https://tokenhub-intl.tencentmaas.com/v1";
export const DEFAULT_BASE_URL = CN_BASE_URL;

export const API_KEY_ENV_VAR = "TOKENHUB_API_KEY";
export const BASE_URL_ENV_VAR = "TOKENHUB_BASE_URL";
export const REGION_ENV_VAR = "TOKENHUB_REGION";
export const FX_ENV_VAR = "TOKENHUB_CNY_PER_USD";

/**
 * Console pages named by the gateway's own error bodies (measured 2026-11-26):
 * 401002 points at the apikey page, 401008 at Online Inference Service
 * (postpaid enablement). One constant each — login prompt and error rewrites
 * must not drift apart.
 */
export const API_KEYS_URL = "https://console.cloud.tencent.com/tokenhub/apikey";
export const INFERENCE_URL = "https://console.cloud.tencent.com/tokenhub/inference";

/**
 * CNY per 1 USD — the shared house rate, dated 2026-09-15 (pi-bigmodel
 * models.ts). Adopted rather than a fresh quote so cost reports stay
 * comparable across the CNY-billed siblings; override with
 * `TOKENHUB_CNY_PER_USD`.
 */
export const DEFAULT_CNY_PER_USD = 6.7252;

/** Precision so a sub-cent CNY rate stays non-zero after conversion. */
const USD_DECIMALS = 1e6;

type EnvReader = (name: string) => string | undefined;

const processEnv: EnvReader = (name) =>
  typeof process !== "undefined" ? process.env?.[name] : undefined;

export function cnyPerUsd(env: EnvReader = processEnv): number {
  const parsed = Number.parseFloat(env(FX_ENV_VAR) ?? "");
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_CNY_PER_USD;
}

export function cnyToUsd(cny: number, rate: number): number {
  return Math.round((cny / rate) * USD_DECIMALS) / USD_DECIMALS;
}

function toCost(cny: CatalogEntry["cny"], rate: number): ModelCost {
  return {
    input: cnyToUsd(cny.input, rate),
    output: cnyToUsd(cny.output, rate),
    cacheRead: cnyToUsd(cny.cacheRead, rate),
    // TokenHub publishes no separate cache-write price.
    cacheWrite: 0,
  };
}

/**
 * Resolve the endpoint: `TOKENHUB_BASE_URL` wins (proxy/mirror escape hatch),
 * then `TOKENHUB_REGION=sg` selects the international site, everything else —
 * including an unrecognised switch value — fails open to the CN default.
 * Trailing slashes are stripped so `${baseUrl}/models` never double-slashes.
 */
export function resolveBaseUrl(env: EnvReader = processEnv): string {
  const override = env(BASE_URL_ENV_VAR)?.trim().replace(/\/+$/, "");
  if (override) return override;
  const region = env(REGION_ENV_VAR)?.trim().toLowerCase();
  return region === "sg" || region === "intl" ? INTL_BASE_URL : CN_BASE_URL;
}

/**
 * Compatibility flags for the TokenHub /v1 chat-completions gateway.
 * Auto-detection classifies the host as a vanilla OpenAI endpoint; each line
 * below either restores a documented field or suppresses one that would break
 * or mislead:
 *
 *  - maxTokensField        the documented chat field is `max_tokens`; the docs
 *                          say `max_completion_tokens` has priority but the
 *                          cap oracle is dead (2026-11-26), so that priority is
 *                          UNMEASURED — we send the documented field.
 *  - thinkingFormat "openai" + supportsReasoningEffort
 *                          pi sends a top-level `reasoning_effort` mapped
 *                          through thinkingLevelMap — exactly TokenHub's
 *                          vendor-standard knob (measured on hy3).
 *  - supportsDeveloperRole the `developer` role was ACCEPTED (200, probe
 *                          c_chat_developer_hy3) but its effect was not
 *                          measured, so we do not claim support: pi sends
 *                          `system`, which every model accepts.
 *  - supportsStore         `store` is accepted but not honored (Responses);
 *                          do not send it.
 *  - supportsStrictMode    json_schema tools require additionalProperties:false;
 *                          keep `strict` off the tool defs.
 *  - supportsLongCacheRetention  `prompt_cache_retention` is not honored — off.
 *  - supportsUsageInStreaming / supportsFinishReason
 *                          both measured live (usage + finish_reason arrive in
 *                          the SSE stream, probes c_chat_hy3) — left on so
 *                          token accounting and stop reasons work.
 */
export const CHAT_COMPAT: OpenAICompletionsCompat = {
  maxTokensField: "max_tokens",
  thinkingFormat: "openai",
  supportsReasoningEffort: true,
  supportsDeveloperRole: false,
  supportsStore: false,
  supportsLongCacheRetention: false,
  supportsStrictMode: false,
  supportsUsageInStreaming: true,
  supportsFinishReason: true,
  requiresToolResultName: false,
  requiresAssistantAfterToolResult: false,
  requiresThinkingAsText: false,
  supportsOpenAIGrammarTools: false,
};

const ZERO_COST: ModelCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

export type TokenHubModel = Model<GatewayApi>;

export function entryToModel(
  entry: CatalogEntry,
  baseUrl: string,
  rate: number,
): TokenHubModel {
  const effort = entry.thinking.kind === "effort" ? entry.thinking : undefined;
  const model: Model<"openai-completions"> = {
    id: entry.id,
    name: entry.name,
    api: "openai-completions",
    provider: PROVIDER_ID,
    baseUrl,
    // A thinking map shipped next to `reasoning: false` contradicts itself;
    // gate it so only effort-kind entries carry one.
    reasoning: effort !== undefined,
    thinkingLevelMap: effort?.levels,
    input: entry.input,
    cost: toCost(entry.cny, rate),
    contextWindow: entry.contextWindow,
    maxTokens: entry.maxTokens,
    compat: { ...CHAT_COMPAT },
  };
  return model;
}

export function buildModels(baseUrl: string, rate: number = cnyPerUsd()): TokenHubModel[] {
  return CATALOG.map((entry) => entryToModel(entry, baseUrl, rate));
}

/**
 * Conservative shape for a model id this build has never seen (a future id
 * surfaced by `GET /v1/models`). Cost stays zero so pi reports $0.00 rather
 * than an invented number; the window is small enough that compaction fires
 * early. Family heuristics: vision ids accept images, the hy-mt and role ids
 * have no thinking control, everything else inherits the vendor-standard
 * effort map.
 */
export const UNKNOWN_MODEL_DEFAULTS = {
  contextWindow: 32_768,
  maxTokens: 4_096,
} as const;

export function guessThinking(id: string): CatalogEntry["thinking"] {
  if (NO_THINKING_RE.test(id)) return { kind: "none" };
  return { kind: "effort", levels: TOKENHUB_EFFORT };
}

export function guessInput(id: string): ("text" | "image")[] {
  return VISION_RE.test(id) ? ["text", "image"] : ["text"];
}

export function unknownModelToModel(
  id: string,
  baseUrl: string,
  contextWindow: number = UNKNOWN_MODEL_DEFAULTS.contextWindow,
  maxTokens: number = UNKNOWN_MODEL_DEFAULTS.maxTokens,
): TokenHubModel {
  const entry: CatalogEntry = {
    id,
    name: id,
    contextWindow,
    maxTokens,
    input: guessInput(id),
    thinking: guessThinking(id),
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "discovered live; unpriced in this build",
  };
  const model = entryToModel(entry, baseUrl, DEFAULT_CNY_PER_USD);
  // Unknown ids must not invent a price: pin the object so tests can
  // identity-compare against ZERO_COST.
  model.cost = { ...ZERO_COST };
  return model;
}
