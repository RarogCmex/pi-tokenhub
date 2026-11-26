# pi-tokenhub

A provider plugin for [pi](https://github.com/earendil-works/pi)
(`@earendil-works/pi-coding-agent`) targeting **Tencent TokenHub (大模型服务平台
TokenHub)** — the multi-model gateway at `https://tokenhub.tencentmaas.com`
(CN / Guangzhou) and `https://tokenhub-intl.tencentmaas.com` (international /
Singapore). Registers the `tokenhub` provider with a curated 33-model chat
catalog measured on the live gateway, a region switch, CNY-derived USD
pricing, the vendor-standard `reasoning_effort` thinking control, `/login`
with zero-inference key validation, a live `/v1/models` overlay, and a narrow
overflow/auth/quota error layer.

Everything below rests on measured facts: the live probe of 2026-11-26 (33
calls, spend $0 — `research/providers/tokenhub/raw/probe-results.json`,
`ledger.json`, and this build's `raw/build-ledger.json`), the verbatim
`GET /v1/models` body in `test/fixtures/models-listing.2026-11-26.json`, and
the offline suite. Vendor docs were treated as hypotheses; where docs and the
gateway disagreed, the gateway won and the disagreement is recorded.

## Install / use

```
pi install /path/to/pi-tokenhub          # or git:/npm: once published
# or one-shot:  pi -e /path/to/pi-tokenhub/index.ts
/login tokenhub                          # or export TOKENHUB_API_KEY=sk-...
pi --provider tokenhub --model tokenhub/hy3 -p "hello"
```

Environment:

| Variable | Meaning |
|---|---|
| `TOKENHUB_API_KEY` | API key (`sk-…`). The stored credential from `/login` wins over it. |
| `TOKENHUB_REGION` | `cn` (default) or `sg`/`intl` — selects the host. **Keys are region-bound**: a CN key on the SG host answers 401 `401002` (measured 2026-11-26), so the region switch must match the 地域 selector the key was created with. |
| `TOKENHUB_BASE_URL` | Endpoint override (proxy/mirror); wins over the region switch. Trailing slashes stripped. |
| `TOKENHUB_CNY_PER_USD` | FX rate for cost conversion (default `6.7252`, the shared house rate dated 2026-09-15 — adopted from pi-bigmodel so sibling cost reports stay comparable). |

`/login tokenhub` validates the entered key with a zero-inference
`GET /v1/models` (200 = valid, 401 = invalid **or wrong region**) before
saving — rejections are not billed.

## The catalog

`GET https://tokenhub.tencentmaas.com/v1/models` (KEY1, CN, 2026-11-26) returns
145 ids: 139 online, 2 pre-offline, 4 discontinued. A listing entry is a
chat-served **language model** exactly when `status=="online"` and both
`context_length` and `max_output_tokens` are numeric — that predicate selects
precisely the 33 ids below (embeddings and image/video/3D/ASR/TTS ids carry no
`max_output_tokens`). Context and `max_tokens` below are the listing's own
`context_length` / `max_output_tokens` — **measured**, not marketing docs. The
cap oracle (`max_tokens=99999999` rejection) is dead on all four surfaces
(probe `e_chat_max_tokens_absurd`, 2026-11-26), so the docs' prose caps stay
hypotheses and the listing values are what we publish.

Prices are **¥ per 1M tokens** (input / output / cache-hit), converted to USD
at the dated house rate. Only `hy3` has a verified price in this build
(模型价格 doc: 1 / 4 / 0.25 ¥ per 1M, confirmed derivable from probe usage).

<!-- model-table generated from catalog.ts on 2026-11-26; the catalog test
     pins these ids/caps against test/fixtures/models-listing.2026-11-26.json,
     so a stale table fails `npm test`. -->

| Model id | Name | Context | max output | Input | Thinking | ¥/1M in / out / cache † |
|---|---|---|---|---|---|---|
| `deepseek-v4-pro` | DeepSeek-V4-Pro | 1,000,000 | 384,000 | text | no_think/low/high | unpriced† |
| `deepseek-v4-pro-0813` | DeepSeek-V4-Pro 0813 正式版 | 1,024,000 | 384,000 | text | no_think/low/high | unpriced† |
| `deepseek-v4-pro-202606` | DeepSeek-V4-Pro 0813 正式版 | 1,024,000 | 384,000 | text | no_think/low/high | unpriced† |
| `deepseek-v4.1-flash` | DeepSeek-V4.1-Flash | 1,024,000 | 348,000 | text | no_think/low/high | unpriced† |
| `deepseek-v4.1-flash-1017` | DeepSeek-V4.1-Flash-1017 | 1,024,000 | 384,000 | text | no_think/low/high | unpriced† |
| `deepseek/deepseek-flash` | DeepSeek-V4.1-Flash-1017 | 1,024,000 | 384,000 | text | no_think/low/high | unpriced† |
| `glm-5.2` | GLM-5.2 | 1,000,000 | 128,000 | text | no_think/low/high | unpriced† |
| `glm-5.3` | GLM-5.3 | 1,024,000 | 128,000 | text | no_think/low/high | unpriced† |
| `glm-5.3-flash` | GLM-5.3-Flash | 1,024,000 | 128,000 | text | no_think/low/high | unpriced† |
| `glm-5.3-flashx` | GLM-5.3-FlashX | 1,024,000 | 128,000 | text | no_think/low/high | unpriced† |
| `hunyuan-role-latest` | Hy-Role-Latest | 32,000 | 4,000 | text | — | unpriced† |
| `hunyuan-t1-vision-20250916` | HY-Vision-1.5-Thinking | 40,000 | 20,000 | text+image | — | unpriced† |
| `hunyuan-turbos-vision-video-20250728` | HY-Vision-Video | 32,000 | 8,000 | text+image | — | unpriced† |
| `hy-mt2-lite` | Hy-MT3-Lite | 8,000 | 4,000 | text | — | unpriced† |
| `hy-mt2-plus` | Hy-MT3-Plus | 8,000 | 4,000 | text | — | unpriced† |
| `hy-mt2-pro` | Hy-MT3-Pro | 8,000 | 4,000 | text | — | unpriced† |
| `hy-role` | Hy-Role | 32,000 | 4,000 | text | — | unpriced† |
| `hy-vision-2.0-instruct` | HY-Vision-2.0-Instruct | 44,000 | 16,000 | text+image | — | unpriced† |
| `hy3` | Hy3 | 256,000 | 128,000 | text | no_think/low/high | 1 / 4 / 0.25 |
| `hy4` | Hy4 | 1,024,000 | 64,000 | text | no_think/low/high | unpriced† |
| `hy4-flash` | Hy4 flash | 1,024,000 | 64,000 | text | no_think/low/high | unpriced† |
| `kimi-k2.6` | Kimi K2.6 | 256,000 | 256,000 | text | no_think/low/high | unpriced† |
| `kimi-k2.7-code` | Kimi K2.7 Code | 256,000 | 256,000 | text | no_think/low/high | unpriced† |
| `kimi-k2.7-code-highspeed` | Kimi K2.7 Code HighSpeed | 256,000 | 256,000 | text | no_think/low/high | unpriced† |
| `kimi-k2.8-preview` | Kimi K2.8 Preview | 1,024,000 | 1,024,000 | text | no_think/low/high | unpriced† |
| `kimi-k3` | Kimi K3 | 1,000,000 | 1,024,000 | text | no_think/low/high | unpriced† |
| `kimi-k3.1-pro` | Kimi K3.1 Pro | 1,024,000 | 1,024,000 | text | no_think/low/high | unpriced† |
| `kimi-k3.1-pro-highspeed` | Kimi K3.1 Pro HighSpeed | 1,024,000 | 1,024,000 | text | no_think/low/high | unpriced† |
| `mimo-v2.6-flash` | MiMo-V2.6-Flash | 1,024,000 | 128,000 | text | no_think/low/high | unpriced† |
| `mimo-v2.6-pro` | MiMo-V2.6-Pro | 1,024,000 | 128,000 | text | no_think/low/high | unpriced† |
| `minimax-m3` | MiniMax-M3 | 1,000,000 | 1,000,000 | text | no_think/low/high | unpriced† |
| `minimax-m3.1-flash` | MiniMax-M3.1-Flash | 1,024,000 | 512,000 | text | no_think/low/high | unpriced† |
| `step-5-preview` | Step 5 Preview | 1,000,000 | 64,000 | text | no_think/low/high | unpriced† |

† `unpriced` means **zero + a note, not free**: the price was not transcribed
into this build (the pricing page cloud.tencent.com/document/product/1823/130055
lists per-model prices and dated promo discounts — e.g. hy4/hy4-flash 50% —
that were deliberately not copied). pi shows $0.00 for these; the README table
is the place to look up the real number. Only `hy3` is priced here.

One measured exception to the usual "output cap ≤ context window" rule:
`kimi-k3` lists `max_output_tokens` 1,024,000 against `context_length`
1,000,000 — the gateway publishes the two limits independently.

### Not registered (with reasons)

- **discontinued** (live listing 2026-11-26, `SKIP_MODEL_IDS`):
  `deepseek/deepseek-v4-flash-vision-exp`, `deepseek-v4-flash-0731`,
  `deepseek-v4-flash-202605`, `glm-5v-turbo` — retired ids, do not register.
- **pre-offline**: `hy4-preview` (下线 2026-12-07), `minimax-m2.7` (下线
  2026-11-17) — retiring; kept in `SKIP_MODEL_IDS` so a discovery refresh can
  never re-add them.
- **embeddings** (`kinfra-text-embedding-*`, `kinfra-vl-embedding-*`) and all
  **image/video/3D/ASR/TTS/world** ids (~106 of the 145) — not chat-completions
  models; excluded by the `online + numeric caps` predicate plus `EXCLUDED_RE`
  at discovery time.

## Design decisions

### Wire protocol — three states, dated

1. **`/v1/chat/completions` — registered** (the only adapter). Chat is the
   only surface that covers 100% of the language catalog (语言模型调用概览
   2026-11-26; hy3 probed 200 on all three surfaces, `c_chat_hy3_KEY1_cn`).
   This is a deliberate, measured deviation from the house Responses-first
   rule: ~8 ids reject `/v1/responses` (hy-mt*, hy-role*, glm-5v-turbo,
   kimi-k2.8/k2.7-*, step-5-preview) and none reject chat.
2. **`/v1/responses` — exists but deliberately not added** (docs 2026-11-26;
   probed 200 for hy3, `c_responses_hy3_KEY1_cn`). Reasons: partial model
   coverage, and `previous_response_id` is **not supported** for hy3 (400) —
   history must be carried in `input`, which pi does not do on this surface.
3. **`/v1/messages` (Anthropic) — exists but deliberately not added** (probed
   200 for hy3 with `x-api-key` + root-host baseUrl, `c_messages_hy3_KEY1_cn`;
   `/v1/v1/messages` 404s — the base URL for that adapter would be the bare
   host). No scenario needs it while chat covers the catalog.

Non-chat modalities (embeddings, image/video/3D/ASR/TTS): **exist, deliberately
not investigated** for an agent picker — state 3, grounded in the listing's own
id set (2026-11-26).

### Auth and regions

Bearer `Authorization: Bearer sk-…` on the OpenAI-shaped routes. Keys are
created per region (地域 selector) and do not cross: CN key on the SG host →
401 `401002` (measured, `a_models_KEY1_sg` / `c_chat_crossregion_KEY1_sg`).
`GET /v1/models` needs a valid key (no key → 401 `401001`) and is the
zero-inference login oracle; the impossible-id probe (`400` `400004` = key
accepted, model lookup precedes quota — `f_key2_chat_impossible`) is the second
one, used by the live harness.

### Thinking — a real control, measured on hy3

`thinkingLevelMap` sends top-level `reasoning_effort` (pi's default "openai"
format): `off→no_think`, `minimal/low→low`, `medium/high/xhigh/max→high`.
Measured on hy3 2026-11-26: default (no param) is thinking **on**
(`d_default_hy3`, 8/8 tokens reasoning); `no_think` **and** `none` both
behaviourally disable it; `low`/`high` both enable. `off` maps to a real
disable, not `null` (which would clamp *up* and silently bill reasoning).
Non-reasoning families (`hy-mt*`, `hy-role*`, vision ids) get `reasoning:
false` and no map. Note: pi's agent default level is `medium` → `high`, so a
real session sends `reasoning_effort: "high"` unless the user lowers it; the
`streamSimple` no-option path sends the `off` value (`no_think`).

`reasoning_content` must be returned verbatim on same-model replay (保留式思考
2026-11-26 docs) — pi's completions adapter does this by itself (thinking
blocks are serialised back as `reasoning_content`, pinned by the wire test), so
**no `before_provider_request` hook exists**; `test/entry.test.ts` asserts its
absence. Documented per-model quirk, not measured per model: GLM-5.3* and
Kimi-K2.7-Code* do not support `disabled` (accept-and-ignore), minimax-m3 only
`adaptive`/`disabled` — for those, `no_think` may be ignored, which is visible
as reasoning in the usage, not silent.

### Compat flags (pinned, not auto-detected)

`maxTokensField: "max_tokens"` (the documented chat field; the
`max_completion_tokens` priority is documented but **unmeasured** — the cap
oracle is dead), `supportsDeveloperRole: false` (the `developer` role was
accepted 200 but its effect unproven — pi sends `system`, which always works),
`supportsStore: false`, `supportsStrictMode: false` (json_schema needs
`additionalProperties:false`), `supportsLongCacheRetention: false`,
`supportsUsageInStreaming`/`supportsFinishReason: true` (both measured in the
SSE stream). The wire-format test asserts the exact bytes across the whole
catalog × every thinking level.

### Pricing and currency

CNY → USD at `DEFAULT_CNY_PER_USD = 6.7252` (2026-09-15, shared house rate),
overridable via `TOKENHUB_CNY_PER_USD`. `cacheWrite: 0` (no published
cache-write price). Unknown prices are published as **zeros + priceNote**, never
invented. There is no balance API reachable with a model key — the quota error
sends the user to the console (see below). Do not declare `promptCache`: the
cache TTL is not documented, and it would make pi send billed cache-warming
requests.

### Error paths (measured bodies in `test/errors.test.ts`)

The envelope is OpenAI-shaped (`{"error":{code,message,message_zh,request_id}}`,
code's first 3 digits = HTTP status), so pi's flattening keeps status + code and
the nested `request_id` survives. `message_end` rewrites, in order:

- **overflow** — code `400003` / overflow phrasings → prefixed
  `context_length_exceeded: ` so auto-compaction fires (rate-limit veto first);
- **quota/billing** — 402 `401007`/`401008`, 403 `403004` → readable message:
  the key *was* accepted (model lookup precedes the quota check), rotating it
  won't help, enable postpaid at Console > Online Inference Service
  (`tokenhub/inference`);
- **auth** — 401 `401001`–`401005` → readable message naming both causes (bad
  key; key bound to the other region — same `401002`) + console apikey URL.

`turn_end` appends a deduped persistent hint in the TUI only (`ctx.hasUI`
gate — print mode `pi -p` must keep printing the error). 429 (`429001..429006`,
`Retry-After`) is left untouched: pi already classifies it retryable via the
status token. Negative-safety tests assert every rewrite against pi's real
`isRetryableAssistantError` / `isContextOverflow` on the recorded bodies, before
and after.

## Verification log (dated)

- **2026-11-26 — offline suite: 91 tests, `npm test` green; `npm run typecheck`
  exit 0** against the installed pi 1.6.1 / pi-ai 1.6.1 (`node scripts/link-pi.mjs`).
  Layers: catalog invariants (incl. catalog == verbatim 2026-11-26 listing
  fixture), models/provider/auth, discovery, error negative-safety against
  pi's real classifiers, wire-format (real adapter, whole catalog × all levels),
  fake-pi entry (wiring + asserted hook absence), no-network guard.
- **2026-11-26 — live harness `npm run live`: 6/6 PASS, spend $0**
  (ledger `research/providers/tokenhub/raw/build-ledger.json`, keys as
  sha256/12): A listing diff (145 ids, 33 online language == catalog), B
  impossible-id → 400 `400004`, C no-auth → 401 `401001` + CN-key-on-SG → 401
  `401002`, D hy3 at pi's default level medium→`high` ≤8 tokens (usage
  27/8, reasoning 8/8 in raw SSE), E thinking off → `no_think`, no
  `reasoning_content`, F KEY2 → 402 `401008`.
- **2026-11-26 — real-pi pass** (see below).

### Real-pi pass (2026-11-26, pi 1.6.1, scratch HOME)

```
pi install git:github.com/RarogCmex/pi-tokenhub@main   # installed
TOKENHUB_API_KEY=$KEY1 pi --list-models                              # 33 tokenhub models,
                                                                      # windows/caps/reasoning/vision as in the table
TOKENHUB_API_KEY=sk-dead…-not-real pi --model tokenhub/hy3 -p "say ok"
  # print-mode error path: prints the rewritten 401 auth message (region hint,
  # console URL, original body + request_id) — turn_end entry correctly
  # suppressed without a UI, so `pi -p` still prints the error
TOKENHUB_API_KEY=$KEY1 pi --model tokenhub/hy3 --thinking off -p "Reply with exactly: OK"
  # → OK  (end-to-end generation through the real agent, thinking off)

## What is NOT verified (verify with a live key / console)

- **SG catalog**: both supplied keys are CN-bound (401 `401002` on the SG
  host), so the SG listing, entitlement differences and CN/SG catalog drift
  are unmeasured. Needs an SG-region key + `TOKENHUB_REGION=sg`.
- **Measured context/output ceilings by rejection**: the cap oracle is dead on
  all four surfaces (absurd `max_tokens` is accepted and generates); the
  oversized-prompt probe was deliberately not run (an accepted overshoot is
  billed in full). Listing caps are published instead, marked as listing-measured.
- The exact `400003` overflow wording (code documented, body never captured) —
  the rewrite matches the code + generic/CJK phrasings; verify the real body
  once with one rejected oversized prompt.
- RPM/TPM numbers and rate-limit header names (429 never provoked; only
  `x-request-id`/`x-trace-id` seen on 33 calls).
- `max_completion_tokens` vs `max_tokens` priority (unmeasured).
- `developer`-role effectiveness (accepted 200, effect unproven — hence not
  claimed), cache-hit accounting (`cached_tokens` was 0 everywhere; no cache
  probe run), `preserved_thinking` + tools interaction, cross-model
  `reasoning_content` replay in a real multi-model session (pi drops thinking
  blocks when the model changes — pi issues #3705/#3924).
- Non-chat modalities were not investigated (state 3 above).
