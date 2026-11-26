/**
 * Live model discovery — the dynamic half of a semi-dynamic catalog.
 *
 * `GET {baseUrl}/models` is authenticated on TokenHub (no/invalid key → 401
 * `401001`/`401002`, measured 2026-11-26) and returns
 * `{object:"list", data:[{id, object, name, created, status, context_length,
 * max_output_tokens}]}` with `status` ∈ online|pre-offline|discontinued. It is
 * the zero-inference key oracle AND the catalog source: the same key×host pair
 * must match (region binding), and both supplied keys returned identical
 * 145-id sets, so no grant filtering is needed — the overlay is purely
 * additive.
 *
 * The overlay is **additive and unknowns-only**: known ids (registered ∪
 * deliberately excluded, alias-normalised via `isKnownId`) keep their curated
 * prices/caps, and a failed or empty listing returns `[]` so the baseline
 * survives. A candidate becomes a model only when the listing itself says it
 * is a chat-served language model: status `online` plus numeric
 * `context_length` AND `max_output_tokens` (embeddings/media ids carry no
 * max_output_tokens) and not matching EXCLUDED_RE / SKIP_MODEL_IDS.
 */

import type { RefreshModelsContext } from "@earendil-works/pi-ai";
import { EXCLUDED_RE, isKnownId, normalizeModelId } from "./catalog.ts";
import { API_KEY_ENV_VAR, unknownModelToModel, type TokenHubModel } from "./models.ts";

/** `GET /v1/models` entry shape (only the fields we read). */
export interface ModelListingEntry {
  id?: unknown;
  status?: unknown;
  context_length?: unknown;
  max_output_tokens?: unknown;
  name?: unknown;
}

interface ModelsResponse {
  object?: string;
  data?: ModelListingEntry[];
}

/**
 * Pull overlay candidates out of a `/v1/models` body. Pure and testable.
 * Returns the full candidate records (id + measured caps), deduped,
 * alias-normalised for the known-check but original-case for the model id
 * (TokenHub ids are case-sensitive on the wire).
 */
export function parseListing(payload: unknown): ModelListingEntry[] {
  if (typeof payload !== "object" || payload === null) return [];
  const data = (payload as ModelsResponse).data;
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const out: ModelListingEntry[] = [];
  for (const entry of data) {
    if (typeof entry !== "object" || entry === null) continue;
    const id = entry.id;
    if (typeof id !== "string") continue;
    const trimmed = id.trim();
    if (!trimmed) continue;
    // A chat-served language model per the listing itself: online + both caps
    // numeric. Embeddings (kinfra-*), media (video/image/3d/ASR/TTS) and
    // pre-offline/discontinued ids fail at least one of these.
    if (entry.status !== "online") continue;
    if (typeof entry.context_length !== "number" || typeof entry.max_output_tokens !== "number")
      continue;
    if (isKnownId(trimmed) || EXCLUDED_RE.test(normalizeModelId(trimmed))) continue;
    const key = normalizeModelId(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

/** Backwards-compatible id-only view. */
export function parseModelIds(payload: unknown): string[] {
  return parseListing(payload)
    .map((entry) => (typeof entry.id === "string" ? entry.id.trim() : ""))
    .filter(Boolean);
}

/**
 * Overlay for discovered ids the catalog does not know. Known and excluded ids
 * are skipped so a plugin update to curated prices/caps wins without waiting
 * for a refresh. Caps come from the listing (measured); cost stays zero.
 */
export function buildOverlay(
  entries: readonly ModelListingEntry[],
  baseUrl: string,
): TokenHubModel[] {
  return entries
    .filter((entry) => typeof entry.id === "string" && !isKnownId(entry.id))
    .map((entry) => {
      const id = (entry.id as string).trim();
      return unknownModelToModel(
        id,
        baseUrl,
        typeof entry.context_length === "number" ? entry.context_length : undefined,
        typeof entry.max_output_tokens === "number" ? entry.max_output_tokens : undefined,
      );
    });
}

/**
 * Resolve the key for the listing call. Prefers pi's effective credential;
 * falls back to `TOKENHUB_API_KEY` so a refresh triggered before `/login`
 * still works. Both paths are trimmed.
 */
export function resolveDiscoveryKey(
  context: RefreshModelsContext,
  env: (name: string) => string | undefined = (name) => process.env[name],
): string | undefined {
  const credential = context.credential;
  if (credential?.type === "api_key" && typeof credential.key === "string") {
    const key = credential.key.trim();
    if (key) return key;
  }
  const fromEnv = env(API_KEY_ENV_VAR)?.trim();
  return fromEnv || undefined;
}

/**
 * `fetchModels` implementation. Never throws: returning `[]` leaves the curated
 * baseline (and any previously persisted overlay) untouched, so an offline
 * start degrades to "static catalog", never "broken provider".
 */
export async function fetchTokenHubModels(
  baseUrl: string,
  context: RefreshModelsContext,
  timeoutMs = 8_000,
): Promise<TokenHubModel[]> {
  if (!context.allowNetwork || context.signal.aborted) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  context.signal.addEventListener("abort", onAbort, { once: true });

  try {
    const url = `${baseUrl.replace(/\/+$/, "")}/models`;
    const key = resolveDiscoveryKey(context);
    const headers: Record<string, string> = key ? { authorization: `Bearer ${key}` } : {};
    const response = await fetch(url, { headers, signal: controller.signal });
    if (!response.ok) return [];
    const entries = parseListing(await response.json());
    return buildOverlay(entries, baseUrl);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    context.signal.removeEventListener("abort", onAbort);
  }
}
