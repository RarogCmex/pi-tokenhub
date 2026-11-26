/**
 * Tencent TokenHub provider for pi.
 *
 * Registers `tokenhub` as a first-class pi-ai provider: the curated 33-model
 * chat catalog (measured on the live CN gateway 2026-11-26), a region switch
 * (`TOKENHUB_REGION=cn|sg`, keys are region-bound), CNY-derived USD pricing,
 * the vendor-standard `reasoning_effort` thinking control, `/login` with a
 * zero-inference `GET /v1/models` key validation, a live listing overlay, and
 * a narrow error layer (overflow → auto-compaction, 401 auth incl. the
 * region-mismatch reading, 402/403 quota → postpaid console page).
 *
 * There is deliberately NO `before_provider_request` hook: every payload
 * shape pi 1.6.1 produces was probed against this gateway and accepted
 * (developer role 200, tool shapes, reasoning_content replay — pi's
 * completions adapter returns parsed `reasoning_content` on same-model
 * replay by itself, which is exactly what TokenHub asks for), so the
 * absence is asserted in test/entry.test.ts and a future hook is a
 * deliberate act.
 */

// NOTE on this import: pi's extension loader aliases the bare
// "@earendil-works/pi-ai" specifier to pi-ai's compat entrypoint, a strict
// superset of the core one that re-exports `openAICompletionsApi`. Subpaths
// other than /compat, /oauth and /providers/all are NOT aliased. tsconfig.json
// mirrors the loader's alias so `npm run typecheck` sees what pi sees. This is
// the only pi-runtime-only import in the package; everything else lives in
// modules plain Node can load, which is what makes them testable.
import { openAICompletionsApi } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  clarifyAuthError,
  clarifyQuotaError,
  normalizeOverflowError,
  shouldClarifyAuth,
  shouldClarifyQuota,
} from "./errors.ts";
import { API_KEYS_URL, INFERENCE_URL, PROVIDER_ID } from "./models.ts";
import { buildTokenHubProvider } from "./provider.ts";

export default function (pi: ExtensionAPI) {
  // Transient rewrite of the error bubble, guarded to this provider and to
  // error-stop assistant messages. Order matters: overflow first (so an
  // overflow that also looks auth-ish still triggers compaction), then the
  // more specific quota claim, then auth.
  pi.on("message_end", (event) => {
    const message = event.message;
    if (message.role !== "assistant") return;
    if (message.stopReason !== "error") return;
    if (message.provider !== PROVIDER_ID) return;

    const overflow = normalizeOverflowError(message.errorMessage ?? "");
    if (overflow) return { message: { ...message, errorMessage: overflow } };

    if (shouldClarifyQuota(message)) {
      const quota = clarifyQuotaError(message.errorMessage ?? "");
      if (quota) return { message: { ...message, errorMessage: quota } };
    }

    if (!shouldClarifyAuth(message)) return;
    const auth = clarifyAuthError(message.errorMessage ?? "");
    if (!auth) return;
    return { message: { ...message, errorMessage: auth } };
  });

  // Persistent helper entry in the TUI only, deduped via customType so
  // re-emits do not stack. The `ctx.hasUI` gate is load-bearing: an entry
  // appended after the errored assistant message makes `pi -p` print nothing
  // at all, so print mode keeps only the rewritten error bubble.
  pi.on("turn_end", (event, ctx) => {
    if (!ctx.hasUI) return;
    if (event.outcome !== "error") return;
    const msg = event.message as unknown as {
      role: string;
      stopReason?: string;
      provider?: string;
      errorMessage?: string;
    };
    const quota = shouldClarifyQuota(msg);
    if (!quota && !shouldClarifyAuth(msg)) return;
    const customType = quota ? "tokenhub-quota-help" : "tokenhub-auth-help";
    if (event.entries.some((e) => (e as { customType?: string }).customType === customType))
      return;
    const content = quota
      ? `Tencent TokenHub: the free-trial quota is exhausted or postpaid billing is off ` +
        `(HTTP 402/403, codes 401007/401008/403004). The key itself was accepted, so ` +
        `rotating it will not help. Enable postpaid at ${INFERENCE_URL}, or switch to a ` +
        `funded key with \`/login ${PROVIDER_ID}\` or \`TOKENHUB_API_KEY\`.`
      : `Tencent TokenHub: authentication failed (HTTP 401). This is either an invalid ` +
        `key or a key bound to the other region (same code \`401002\`). Check the key at ` +
        `${API_KEYS_URL} (地域 selector must match \`TOKENHUB_REGION=cn|sg\`), then run ` +
        `\`/login ${PROVIDER_ID}\` or update \`TOKENHUB_API_KEY\`.`;
    return {
      entries: [
        ...event.entries,
        {
          type: "custom_message",
          customType,
          content,
          display: true,
        },
      ],
    };
  });

  pi.registerProvider(buildTokenHubProvider(openAICompletionsApi()));
}
