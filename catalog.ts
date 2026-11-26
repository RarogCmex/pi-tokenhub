/**
 * Curated Tencent TokenHub catalog — the CN gateway's chat-served language models.
 *
 * Data provenance — every number below was measured against the live gateway:
 *
 *   GET https://tokenhub.tencentmaas.com/v1/models  (KEY1, CN region,
 *   2026-11-26T17:35:17Z) → 145 ids: 139 online, 2 pre-offline, 4 discontinued.
 *   Raw body preserved verbatim in test/fixtures/models-listing.2026-11-26.json;
 *   research/providers/tokenhub/raw/probe-results.json carries the calls.
 *
 *   A listing entry is a *language model* (chat-served) exactly when
 *   status=="online" and both context_length and max_output_tokens are numeric —
 *   that predicate selects precisely the 33 ids registered here; embeddings,
 *   image/video/3D/ASR/TTS ids carry no max_output_tokens and are excluded.
 *   contextWindow/maxTokens below are the listing's own context_length /
 *   max_output_tokens — measured, not copied from marketing docs. The cap oracle
 *   (max_tokens=99999999 rejection) is DEAD on all four surfaces (probe
 *   e_chat_max_tokens_absurd etc., 2026-11-26), so the docs' "128k output" for hy3
 *   stays a hypothesis and the listing value is what we publish.
 *
 *   Prices: only hy3 has a verified price in this build — 模型价格 doc
 *   (cloud.tencent.com/document/product/1823/130055): input 1 ¥/M, output 4 ¥/M,
 *   cache hit 0.25 ¥/M; confirmed derivable from probe usage (ledger.json,
 *   2026-11-26). Every other id is UNPRICED: zeros + priceNote, never an invented
 *   number (promo discounts for hy4/hy4-flash exist with dates on the pricing
 *   page but were not transcribed here — see README).
 *
 * Deliberately NOT registered (SKIP_MODEL_IDS below): the 4 discontinued ids and
 * the 2 pre-offline ids (hy4-preview 下线 2026-12-07, minimax-m2.7 下线
 * 2026-11-17) from the live listing, plus every non-chat modality via
 * EXCLUDED_RE at discovery time.
 */

import type { ThinkingLevelMap } from "@earendil-works/pi-ai";

/** TokenHub speaks the OpenAI chat-completions shape on /v1 (only registered surface). */
export type GatewayApi = "openai-completions";

/** Chinese Yuan per 1M tokens (the currency TokenHub bills in). */
export interface CnyPrice {
  input: number;
  output: number;
  /** Cache-hit rate; 0 when unpriced (never a guess). */
  cacheRead: number;
}

/**
 * How the model exposes reasoning. TokenHub's vendor-standard control on chat is
 * a top-level `reasoning_effort` (hy3 measured 2026-11-26: `low`/`high` enable,
 * `no_think`/`none` disable, default ON) alongside `thinking:{type:…}`; pi's
 * default "openai" thinkingFormat sends exactly the top-level field, mapped
 * through this table.
 */
export type ThinkingControl = { kind: "none" } | { kind: "effort"; levels: ThinkingLevelMap };

export interface CatalogEntry {
  /** Exact TokenHub model id — a wrong id 400s with code 400004, not 404s. */
  id: string;
  name: string;
  /** Listing context_length (measured 2026-11-26). Shared by prompt + reasoning + answer. */
  contextWindow: number;
  /** Listing max_output_tokens — pi's clamp ceiling; reasoning shares this budget. */
  maxTokens: number;
  input: ("text" | "image")[];
  thinking: ThinkingControl;
  cny: CnyPrice;
  /** Free-text caveat surfaced in the README; pi's Model has no notes field. */
  priceNote?: string;
}

/**
 * pi's seven levels collapsed onto TokenHub's measured hy3 vocabulary
 * (`no_think`/`low`/`high` — both `no_think` and `none` were accepted and both
 * behaviourally disable thinking on hy3, probe d_effort_*, 2026-11-26; `none`
 * is the spelling models.dev/OpenRouter configs use, `no_think` the one the CN
 * docs use — we send `no_think`).
 *
 * `off` maps to a real disable (`no_think`), NOT null: `off: null` would clamp
 * UP to `low` and silently bill reasoning the user turned off. xhigh/max are
 * mapped (not omitted) so pi keeps them selectable and clamps them onto `high`
 * instead of leaking pi-internal names to the wire.
 */
export const TOKENHUB_EFFORT: ThinkingLevelMap = {
  off: "no_think",
  minimal: "low",
  low: "low",
  medium: "high",
  high: "high",
  xhigh: "high",
  max: "high",
};

/** Models whose thinking was never probed and whose docs show no reasoning switch. */
export const NO_THINKING_RE = /^(hy-mt|hy-role|hunyuan-role-latest|hy-vision-|hunyuan-t1-vision|hunyuan-turbos-vision)/i;

/** Vision-capable ids (documented multimodal; image input on chat). */
export const VISION_RE = /(vision)/i;

export const CATALOG: readonly CatalogEntry[] = [
  {
    id: "deepseek-v4-pro",
    name: "DeepSeek-V4-Pro",
    // live listing 2026-11-26: context_length=1000000, max_output_tokens=384000
    contextWindow: 1000000,
    maxTokens: 384000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "deepseek-v4-pro-0813",
    name: "DeepSeek-V4-Pro 0813 正式版",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=384000
    contextWindow: 1024000,
    maxTokens: 384000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "deepseek-v4-pro-202606",
    name: "DeepSeek-V4-Pro 0813 正式版",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=384000
    contextWindow: 1024000,
    maxTokens: 384000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "deepseek-v4.1-flash",
    name: "DeepSeek-V4.1-Flash",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=348000
    contextWindow: 1024000,
    maxTokens: 348000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "deepseek-v4.1-flash-1017",
    name: "DeepSeek-V4.1-Flash-1017",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=384000
    contextWindow: 1024000,
    maxTokens: 384000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "deepseek/deepseek-flash",
    name: "DeepSeek-V4.1-Flash-1017",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=384000
    contextWindow: 1024000,
    maxTokens: 384000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "glm-5.2",
    name: "GLM-5.2",
    // live listing 2026-11-26: context_length=1000000, max_output_tokens=128000
    contextWindow: 1000000,
    maxTokens: 128000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "glm-5.3",
    name: "GLM-5.3",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=128000
    contextWindow: 1024000,
    maxTokens: 128000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "glm-5.3-flash",
    name: "GLM-5.3-Flash",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=128000
    contextWindow: 1024000,
    maxTokens: 128000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "glm-5.3-flashx",
    name: "GLM-5.3-FlashX",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=128000
    contextWindow: 1024000,
    maxTokens: 128000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "hunyuan-role-latest",
    name: "Hy-Role-Latest",
    // live listing 2026-11-26: context_length=32000, max_output_tokens=4000
    contextWindow: 32000,
    maxTokens: 4000,
    input: ["text"],
    thinking: { kind: "none" },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "hunyuan-t1-vision-20250916",
    name: "HY-Vision-1.5-Thinking",
    // live listing 2026-11-26: context_length=40000, max_output_tokens=20000
    contextWindow: 40000,
    maxTokens: 20000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "hunyuan-turbos-vision-video-20250728",
    name: "HY-Vision-Video",
    // live listing 2026-11-26: context_length=32000, max_output_tokens=8000
    contextWindow: 32000,
    maxTokens: 8000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "hy-mt2-lite",
    name: "Hy-MT3-Lite",
    // live listing 2026-11-26: context_length=8000, max_output_tokens=4000
    contextWindow: 8000,
    maxTokens: 4000,
    input: ["text"],
    thinking: { kind: "none" },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "hy-mt2-plus",
    name: "Hy-MT3-Plus",
    // live listing 2026-11-26: context_length=8000, max_output_tokens=4000
    contextWindow: 8000,
    maxTokens: 4000,
    input: ["text"],
    thinking: { kind: "none" },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "hy-mt2-pro",
    name: "Hy-MT3-Pro",
    // live listing 2026-11-26: context_length=8000, max_output_tokens=4000
    contextWindow: 8000,
    maxTokens: 4000,
    input: ["text"],
    thinking: { kind: "none" },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "hy-role",
    name: "Hy-Role",
    // live listing 2026-11-26: context_length=32000, max_output_tokens=4000
    contextWindow: 32000,
    maxTokens: 4000,
    input: ["text"],
    thinking: { kind: "none" },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "hy-vision-2.0-instruct",
    name: "HY-Vision-2.0-Instruct",
    // live listing 2026-11-26: context_length=44000, max_output_tokens=16000
    contextWindow: 44000,
    maxTokens: 16000,
    input: ["text", "image"],
    thinking: { kind: "none" },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "hy3",
    name: "Hy3",
    // live listing 2026-11-26: context_length=256000, max_output_tokens=128000
    contextWindow: 256000,
    maxTokens: 128000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 1, output: 4, cacheRead: 0.25 },
  },
  {
    id: "hy4",
    name: "Hy4",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=64000
    contextWindow: 1024000,
    maxTokens: 64000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "hy4-flash",
    name: "Hy4 flash",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=64000
    contextWindow: 1024000,
    maxTokens: 64000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "kimi-k2.6",
    name: "Kimi K2.6",
    // live listing 2026-11-26: context_length=256000, max_output_tokens=256000
    contextWindow: 256000,
    maxTokens: 256000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "kimi-k2.7-code",
    name: "Kimi K2.7 Code",
    // live listing 2026-11-26: context_length=256000, max_output_tokens=256000
    contextWindow: 256000,
    maxTokens: 256000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "kimi-k2.7-code-highspeed",
    name: "Kimi K2.7 Code HighSpeed",
    // live listing 2026-11-26: context_length=256000, max_output_tokens=256000
    contextWindow: 256000,
    maxTokens: 256000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "kimi-k2.8-preview",
    name: "Kimi K2.8 Preview",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=1024000
    contextWindow: 1024000,
    maxTokens: 1024000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "kimi-k3",
    name: "Kimi K3",
    // live listing 2026-11-26: context_length=1000000, max_output_tokens=1024000
    contextWindow: 1000000,
    maxTokens: 1024000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "kimi-k3.1-pro",
    name: "Kimi K3.1 Pro",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=1024000
    contextWindow: 1024000,
    maxTokens: 1024000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "kimi-k3.1-pro-highspeed",
    name: "Kimi K3.1 Pro HighSpeed",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=1024000
    contextWindow: 1024000,
    maxTokens: 1024000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "mimo-v2.6-flash",
    name: "MiMo-V2.6-Flash",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=128000
    contextWindow: 1024000,
    maxTokens: 128000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "mimo-v2.6-pro",
    name: "MiMo-V2.6-Pro",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=128000
    contextWindow: 1024000,
    maxTokens: 128000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "minimax-m3",
    name: "MiniMax-M3",
    // live listing 2026-11-26: context_length=1000000, max_output_tokens=1000000
    contextWindow: 1000000,
    maxTokens: 1000000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "minimax-m3.1-flash",
    name: "MiniMax-M3.1-Flash",
    // live listing 2026-11-26: context_length=1024000, max_output_tokens=512000
    contextWindow: 1024000,
    maxTokens: 512000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
  {
    id: "step-5-preview",
    name: "Step 5 Preview",
    // live listing 2026-11-26: context_length=1000000, max_output_tokens=64000
    contextWindow: 1000000,
    maxTokens: 64000,
    input: ["text"],
    thinking: { kind: "effort", levels: TOKENHUB_EFFORT },
    cny: { input: 0, output: 0, cacheRead: 0 },
    priceNote: "unpriced in this build — see cloud.tencent.com/document/product/1823/130055",
  },
];

export const CATALOG_BY_ID: ReadonlyMap<string, CatalogEntry> = new Map(
  CATALOG.map((entry) => [entry.id, entry]),
);

/** Alias-normalisation used by the known/excluded predicate. */
export function normalizeModelId(id: string): string {
  return id.trim().toLowerCase();
}

/**
 * Exact ids decided against for a reason no regex can express — the 4
 * `discontinued` and 2 `pre-offline` ids of the live listing (2026-11-26).
 * Kept as a set so a discovery refresh can never re-add them.
 */
export const SKIP_MODEL_IDS: ReadonlySet<string> = new Set(
  [
    // discontinued in GET /v1/models, 2026-11-26 — do not register.
    "deepseek/deepseek-v4-flash-vision-exp",
    "deepseek-v4-flash-0731",
    "deepseek-v4-flash-202605",
    "glm-5v-turbo",
    // pre-offline (下线 announced): hy4-preview 2026-12-07, minimax-m2.7 2026-11-17.
    "hy4-preview",
    "minimax-m2.7",
  ].map(normalizeModelId),
);

/**
 * Non-chat modalities that must never reach a coding agent's picker: embeddings,
 * image/video/3D generation, ASR/TTS/dubbing, world/scene. Applied to discovery
 * candidates only — curated ids pass through `REGISTERED` first.
 */
export const EXCLUDED_RE =
  /(embed|rerank|kinfra|video|image|kling|vidu|pixverse|seedream|wand|hidream|minimax-image|3d|tripo|hi3d|miora|rodin|asr|tts|speech|voice|music|dubbing|world|nomas|previs|tenlai|indextts)/i;

const REGISTERED: ReadonlySet<string> = new Set([...CATALOG_BY_ID.keys()].map(normalizeModelId));

/**
 * True when an id has already been decided about — registered (curated, keeps
 * its own metadata) or deliberately excluded. One predicate behind the
 * "known = registered ∪ excluded" rule, so a refresh can neither re-add a
 * decided-against id nor slip a retired id back in when it stops matching the
 * regex.
 */
export function isKnownId(id: string): boolean {
  const normalized = normalizeModelId(id);
  return REGISTERED.has(normalized) || SKIP_MODEL_IDS.has(normalized) || EXCLUDED_RE.test(normalized);
}
