/**
 * Provider assembly.
 *
 * Split out from `index.ts` so it loads under plain Node (and `node --test`):
 * everything here resolves through pi-ai's core entrypoint. The one symbol
 * that does not — `openAICompletionsApi`, which pi's loader serves from the
 * compat entrypoint — is injected by `index.ts` instead of imported here.
 */

import {
  createProvider,
  envApiKeyAuth,
  type ApiKeyAuth,
  type Provider,
  type ProviderStreams,
} from "@earendil-works/pi-ai";
import { fetchTokenHubModels } from "./discovery.ts";
import {
  API_KEY_ENV_VAR,
  API_KEYS_URL,
  BASE_URL_ENV_VAR,
  DEFAULT_BASE_URL,
  PROVIDER_ID,
  REGION_ENV_VAR,
  buildModels,
  resolveBaseUrl,
  type GatewayApi,
} from "./models.ts";

// Re-exported so existing importers (`index.ts`, `test/provider.test.ts`) keep
// resolving it from here. The single definition lives in `models.ts`.
export { API_KEYS_URL };
export const API_KEY_AUTH_NAME = "Tencent TokenHub API key";

type EnvReader = (name: string) => string | undefined;

const processEnv: EnvReader = (name) =>
  typeof process !== "undefined" ? process.env?.[name] : undefined;

/** Endpoint override for a proxy or a mirror; wins over the region switch. */
export function resolveTokenHubBaseUrl(env: EnvReader = processEnv): string {
  return resolveBaseUrl(env);
}

/**
 * Zero-inference key validation for `/login`: `GET {base}/models` with the
 * entered key. Measured 2026-11-26: 200 = key valid (and region-matched),
 * 401 `401001` = missing, 401 `401002` = invalid OR bound to the other region
 * (a CN key on the SG host answers the same code). Rejections are not billed.
 *
 * `fetchImpl` is injectable so the offline suite can stub it; production uses
 * the global fetch. A network-level failure (offline login) is NOT a rejection:
 * the key is saved with a warning and the first real request confirms it.
 */
export async function validateKeyZeroInference(
  key: string,
  baseUrl: string,
  fetchImpl: typeof fetch = globalThis.fetch,
  timeoutMs = 8_000,
): Promise<{ ok: true } | { ok: false; status: number; body: string } | { ok: "unverifiable"; reason: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `${baseUrl.replace(/\/+$/, "")}/models`;
    const response = await fetchImpl(url, {
      headers: { authorization: `Bearer ${key}` },
      signal: controller.signal,
    });
    if (response.ok) return { ok: true };
    const body = await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) {
      return { ok: false, status: response.status, body };
    }
    return { ok: "unverifiable", reason: `HTTP ${response.status}` };
  } catch (error) {
    return { ok: "unverifiable", reason: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Standard stored-key-then-env resolution with TokenHub touches: the console
 * link (and a region warning — keys are region-bound) during `/login`,
 * whitespace trimming on both paths (a pasted trailing newline answers the
 * same opaque 401 as a revoked key), and a zero-inference validation that
 * rejects a bad/wrong-region key before saving.
 */
export function tokenhubApiKeyAuth(): ApiKeyAuth {
  const base = envApiKeyAuth(API_KEY_AUTH_NAME, [API_KEY_ENV_VAR]);
  return {
    ...base,

    async login(interaction) {
      interaction.signal.throwIfAborted();
      interaction.notify({
        type: "info",
        message:
          "Create a TokenHub API key (sk-…) in the console, with the 地域 (region) " +
          "selector matching your `TOKENHUB_REGION` — keys do not cross regions:",
        links: [{ url: API_KEYS_URL, label: "TokenHub API keys console" }],
      });
      const entered = await interaction.prompt({
        type: "secret",
        message: API_KEY_AUTH_NAME,
        placeholder: "sk-...",
      });
      interaction.signal.throwIfAborted();
      const key = entered.trim();
      if (!key) throw new Error("No API key entered.");
      if (!key.startsWith("sk-")) {
        // Accept it anyway — rejecting on shape would lock users out the moment
        // TokenHub changes its key format.
        interaction.notify({
          type: "info",
          message: "That does not look like a TokenHub key (expected sk-…). Saving it regardless.",
        });
      }
      const baseUrl = resolveBaseUrl();
      const verdict = await validateKeyZeroInference(key, baseUrl);
      if (verdict.ok === false) {
        throw new Error(
          `TokenHub rejected the key (HTTP ${verdict.status}, GET /v1/models): ` +
            "the key is invalid/revoked OR it was created for the other region " +
            "(a CN key on the SG host answers the same 401 `401002`). " +
            `Check the key at ${API_KEYS_URL} and the region switch ${REGION_ENV_VAR}=cn|sg.`,
        );
      }
      if (verdict.ok === "unverifiable") {
        interaction.notify({
          type: "info",
          message: `Could not reach TokenHub to verify the key (${verdict.reason}); saving it — the first request will confirm.`,
        });
      }
      return { type: "api_key", key };
    },

    async resolve(input) {
      const resolved = await base.resolve(input);
      const key = resolved?.auth.apiKey?.trim();
      if (!resolved || !key) return undefined;
      return { ...resolved, auth: { ...resolved.auth, apiKey: key } };
    },
  };
}

/**
 * Build the `tokenhub` provider.
 *
 * `models` is the curated baseline (33 chat-served language models measured on
 * 2026-11-26), always present and never network-dependent. `fetchModels` layers
 * live discovery on top: pi merges the overlay per id, persists it through its
 * own ModelsStore and restores it offline, so a new upstream id shows up
 * without a catalog edit while a failed listing degrades to the baseline.
 *
 * Only the `openai-completions` surface is registered: chat is the only
 * surface that covers 100% of the catalog (measured priority deviation from
 * the Responses-first house rule — ~8 ids reject `/v1/responses`, none reject
 * chat), and `previous_response_id` is unsupported for hy3 on Responses
 * anyway. The Anthropic Messages surface (x-api-key + root-host baseUrl) is
 * deliberately not added — see README "three states".
 */
export function buildTokenHubProvider(
  api: ProviderStreams,
  baseUrl: string = resolveTokenHubBaseUrl(),
): Provider<GatewayApi> {
  return createProvider<GatewayApi>({
    id: PROVIDER_ID,
    name: "Tencent TokenHub",
    baseUrl,
    auth: { apiKey: tokenhubApiKeyAuth() },
    models: buildModels(baseUrl),
    fetchModels: (context) => fetchTokenHubModels(baseUrl, context),
    api: { "openai-completions": api },
  });
}

export { BASE_URL_ENV_VAR };
