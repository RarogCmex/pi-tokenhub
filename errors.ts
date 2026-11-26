/**
 * Error-message clarification for the TokenHub gateway.
 *
 * TokenHub's chat/responses envelope is OpenAI-shaped —
 * `{"error":{type, code, message, message_zh, source?, request_id}}` with a
 * 6-digit code whose first three digits are the HTTP status (measured
 * 2026-11-26) — so pi's flattening keeps the status and the vendor code in the
 * composed message (`401: {"error":{…"code":"401002"…}}`) and the nested
 * `request_id` survives the SDK unwrap (it sits *inside* `error`, pitfalls
 * S30). pi's own classifiers therefore already get 429 (retryable via the
 * status token) and 402 (non-retryable via "billing") right; the rewrites
 * below exist for the three cases pi cannot act on:
 *
 *  1. Overflow. Code `400003` (input too long) is documented but its exact
 *     wording was never captured — the cap oracle is dead on all four surfaces
 *     and the oversized-prompt probe was deliberately not run (it could be
 *     billed in full). So we match the code plus the generic overflow
 *     phrasings (incl. CJK) and prefix pi's `context_length_exceeded` marker,
 *     which is the only string `isContextOverflow` reliably fires on. A
 *     rate-limit veto runs FIRST so a 429 can never be laundered into a
 *     destructive compaction loop.
 *
 *  2. Auth. 401 with codes 401001–401005 is one gateway sentence for two
 *     different causes: a bad key AND a region mismatch (a CN-bound key on
 *     the SG host answers the same `401002`, measured 2026-11-26). The rewrite
 *     names both, points at the console apikey page, and says which env var /
 *     `/login` to use.
 *
 *  3. Quota. HTTP 402 with `401007`/`401008` (free trial exhausted, postpaid
 *     off) and 403 `403004` (insufficient balance) are billing states, not
 *     credential problems — the key WAS accepted (model lookup runs before
 *     the quota check, probe f_key2_chat_impossible → 400004). The rewrite
 *     says so explicitly so the user does not rotate a good key, and points at
 *     Online Inference Service where postpaid is enabled.
 *
 * Every rewrite appends the original message, keeping the substrings pi's
 * classifiers key on ("billing", the status token, the vendor code), so a
 * rewrite can change classification in neither direction — the negative-safety
 * tests in test/errors.test.ts assert exactly that against pi's real
 * `isRetryableAssistantError` / `isContextOverflow` on the recorded bodies.
 */

import { API_KEYS_URL, INFERENCE_URL, PROVIDER_ID } from "./models.ts";

/** pi's compaction marker — the literal `isContextOverflow` fires on. */
export const OVERFLOW_MARKER = "context_length_exceeded: ";

/**
 * TokenHub overflow signals: the documented code 400003 plus generic
 * phrasings. 413001 (body too large) already matches pi's own 413 pattern.
 */
const OVERFLOW_RE =
  /"code"\s*:\s*"?400003"?|input (?:is |tokens? )?too long|exceeds? (?:the )?(?:model'?s )?(?:maximum )?context (?:window|length)|too many tokens|token limit exceeded|context[_ ]length[_ ]exceeded|输入.{0,12}超|超过.{0,12}长度|超出.{0,12}长度/i;

/**
 * Never treat a throttle as an overflow (a 429 "too many tokens" would
 * otherwise match). Quota/billing wording is deliberately NOT vetoed here:
 * those bodies never match OVERFLOW_RE, and vetoing them would let a genuine
 * overflow that happens to mention a quota slip through unmarked.
 */
const RATE_LIMIT_VETO_RE =
  /rate.?limit|too many requests|\b429\b|\bRPM\b|\bTPM\b|\bRPD\b|\bTPD\b|concurrency/i;

/** 401 auth family: missing/bad key (401001–401005). Matches code or status. */
const AUTH_RE = /\b401\b|"code"\s*:\s*"?40100[1-5]"?|signature verification failed|authentication information is missing/i;

/** Billing/quota family: 402 401007/401008, 403 403004. Matches code or wording. */
const QUOTA_RE =
  /\b402\b|"code"\s*:\s*"?(?:401007|401008|403004)"?|free trial quota|postpaid billing|insufficient balance/i;

/**
 * Map a TokenHub overflow onto pi's `context_length_exceeded` marker so
 * auto-compaction runs. Returns the rewritten text, or null when the error is
 * not a genuine overflow (or already rewritten — idempotent).
 */
export function normalizeOverflowError(errorMessage: string): string | null {
  if (!errorMessage) return null;
  if (errorMessage.startsWith(OVERFLOW_MARKER)) return null;
  if (RATE_LIMIT_VETO_RE.test(errorMessage)) return null;
  if (!OVERFLOW_RE.test(errorMessage)) return null;
  return `${OVERFLOW_MARKER}${errorMessage}`;
}

/**
 * A readable auth failure, or undefined when the message is not that case.
 * Names both causes of a 401 (invalid key; key bound to the other region —
 * `401002` answers identically for both, measured 2026-11-26) and keeps the
 * original text for the request_id.
 */
export function clarifyAuthError(errorMessage: string): string | undefined {
  const trimmed = errorMessage.trim();
  if (!AUTH_RE.test(trimmed)) return undefined;
  return (
    `${PROVIDER_ID}: authentication failed (HTTP 401). TokenHub answers 401 ` +
    "both for an invalid/revoked key and for a key bound to the *other* region " +
    "(a CN key on the SG host returns the same code `401002`), so check both: " +
    `the key at ${API_KEYS_URL} (create it with the matching 地域 selector), and ` +
    `\`${PROVIDER_ID.toUpperCase()}_REGION\` (cn|sg) if the key was made for the other site. ` +
    `Then run /login ${PROVIDER_ID} or update TOKENHUB_API_KEY. ` +
    `Original message: ${errorMessage}`
  );
}

/**
 * A readable billing/quota failure, or undefined when the message is not that
 * case. Says plainly that the key was accepted (model lookup precedes the
 * quota check) so rotating it will not help, and points at the console page
 * where postpaid is enabled.
 */
export function clarifyQuotaError(errorMessage: string): string | undefined {
  const trimmed = errorMessage.trim();
  if (!QUOTA_RE.test(trimmed)) return undefined;
  return (
    `${PROVIDER_ID}: billing/quota exhausted (HTTP 402 or 403, codes 401007/401008/403004). ` +
    "The key itself was accepted — TokenHub looks the model up before the quota check — " +
    "so rotating the key will not help. Enable postpaid billing at " +
    `${INFERENCE_URL} (Console > Online Inference Service), or switch to a funded key ` +
    `with /login ${PROVIDER_ID} or TOKENHUB_API_KEY. ` +
    `Original message: ${errorMessage}`
  );
}

/** True when an assistant message is a TokenHub auth failure worth clarifying. */
export function shouldClarifyAuth(message: {
  role: string;
  stopReason?: string;
  provider?: string;
  errorMessage?: string;
}): boolean {
  return (
    message.role === "assistant" &&
    message.stopReason === "error" &&
    message.provider === PROVIDER_ID &&
    typeof message.errorMessage === "string" &&
    AUTH_RE.test(message.errorMessage.trim())
  );
}

/** True when an assistant message is a TokenHub billing/quota failure. */
export function shouldClarifyQuota(message: {
  role: string;
  stopReason?: string;
  provider?: string;
  errorMessage?: string;
}): boolean {
  return (
    message.role === "assistant" &&
    message.stopReason === "error" &&
    message.provider === PROVIDER_ID &&
    typeof message.errorMessage === "string" &&
    QUOTA_RE.test(message.errorMessage.trim())
  );
}
