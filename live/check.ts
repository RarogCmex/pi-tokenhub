/**
 * Live checks against the real Tencent TokenHub gateway — the items the
 * offline suite cannot cover. NOT picked up by `npm test`: run explicitly
 * with `npm run live`.
 *
 * Cost classes (stated in the header per the house rule — a class is a claim
 * about the response, not the intention):
 *   1. FREE BY CONSTRUCTION — pre-inference rejections and GET /v1/models:
 *      A (listing diff), B (impossible-id 400004 key oracle), C (no-auth 401001
 *      and cross-region 401002), F (KEY2 402 quota rejection). Rejected calls
 *      are not billed.
 *   2. BOUNDED GENERATION, max_tokens ≤ 8 on KEY1 while its free-trial quota
 *      lasts (the same bound the 2026-11-26 research probe used, spend $0):
 *      D (hy3 default thinking) and E (thinking off). Accepted + generated,
 *      ledgered with usage; costs nothing while the free package holds.
 *
 * Every call is itemized into the build ledger at
 * research/providers/tokenhub/raw/build-ledger.json (override with
 * TOKENHUB_BUILD_LEDGER); keys are recorded only as sha256/12 fingerprints.
 *
 * Checks:
 *   A. GET /v1/models (free) — the 33 curated ids are present and online, and
 *      the listing's online-language set equals the catalog exactly.
 *   B. Key oracle (free rejection): chat with an impossible id → 400 400004
 *      proves the key was accepted (model lookup precedes quota).
 *   C. Region binding (free rejections): no key → 401 401001; CN key on the
 *      SG host → 401 401002.
 *   D. hy3 via pi's real adapter, max_tokens 8 — usage arrives, model echoes
 *      hy3, reasoning on by default (reasoning_content in the raw SSE).
 *   E. hy3 with thinking off via the adapter — payload carries
 *      reasoning_effort:"no_think", response carries no reasoning_content.
 *   F. KEY2 (quota exhausted) chat hy3 → 402 401008, free rejection.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import {
  normalizeContext,
  type Model,
  type ThinkingLevel,
  type Usage,
} from "@earendil-works/pi-ai";
import { CATALOG, CATALOG_BY_ID } from "../catalog.ts";
import { parseListing } from "../discovery.ts";
import {
  INTL_BASE_URL,
  PROVIDER_ID,
  cnyPerUsd,
  entryToModel,
  resolveBaseUrl,
} from "../models.ts";

// --- key loading -------------------------------------------------------------

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseSecretEnv(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const secretEnv = parseSecretEnv(join(pluginRoot, "secret.env"));

function loadAuthJsonKey(): string | undefined {
  try {
    const auth = JSON.parse(readFileSync(join(getAgentDir(), "auth.json"), "utf8"));
    const key = auth?.[PROVIDER_ID]?.key;
    return typeof key === "string" ? key.trim() : undefined;
  } catch {
    return undefined;
  }
}

function requireKey(label: string, fromEnv: string | undefined): string {
  const key = fromEnv?.trim();
  if (!key) throw new Error(`no ${label} key: set TOKENHUB_API_KEY, secret.env, or auth.json`);
  return key;
}

const KEY1 = requireKey("primary", process.env.TOKENHUB_API_KEY ?? secretEnv.KEY1) || loadAuthJsonKey()!;
const KEY2 = secretEnv.KEY2?.trim(); // quota-exhausted key from the research pass, if present
const BASE = resolveBaseUrl();
const api = openAICompletionsApi();

const keyFp = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 12);

// --- ledger ------------------------------------------------------------------

interface LedgerRow {
  label: string;
  cost_class: string;
  http: number;
  model?: string;
  key_fp?: string;
  input_tokens?: number;
  output_tokens?: number;
  reasoning_tokens?: number;
  derived_cost_cny?: number | null;
  note?: string;
}

const ledger: LedgerRow[] = [];

function ledgerPath(): string {
  const override = process.env.TOKENHUB_BUILD_LEDGER;
  if (override) return resolve(override);
  // <plugin>/../../../research/providers/tokenhub/raw/build-ledger.json
  return resolve(pluginRoot, "..", "..", "..", "research", "providers", "tokenhub", "raw", "build-ledger.json");
}

function flushLedger() {
  const path = ledgerPath();
  mkdirSync(dirname(path), { recursive: true });
  const payload = {
    generated_utc: new Date().toISOString(),
    provider: "tencent-tokenhub",
    base_url: BASE,
    generation_bound_tokens: 8,
    spend_usd_reported: 0.0,
    spend_basis:
      "provider reports no cost field; rejections are not billed and KEY1 generations ran inside the free trial package. derived_cost_cny is list-price arithmetic (hy3 1¥/M in, 4¥/M out), NOT a bill.",
    keys: [...new Set(ledger.map((r) => r.key_fp).filter(Boolean))],
    per_call: ledger,
  };
  writeFileSync(path, JSON.stringify(payload, null, 1) + "\n");
  console.log(`  ledger → ${path} (${ledger.length} calls)`);
}

// --- harness -----------------------------------------------------------------

let failures = 0;

function report(name: string, ok: boolean, detail: string): void {
  const tag = ok ? "PASS" : "FAIL";
  if (!ok) failures++;
  console.log(`\n[${tag}] ${name}\n${detail.replace(/^/gm, "  ")}`);
}

function model(id: string): Model<"openai-completions"> {
  const entry = CATALOG_BY_ID.get(id);
  if (!entry) throw new Error(`${id} not in catalog`);
  return entryToModel(entry, BASE, cnyPerUsd()) as Model<"openai-completions">;
}

async function raw(label: string, url: string, init: RequestInit, costClass: string, modelId?: string, key?: string): Promise<{ status: number; body: any; text: string }> {
  const response = await fetch(url, init);
  const text = await response.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* plain text */
  }
  ledger.push({
    label,
    cost_class: costClass,
    http: response.status,
    model: modelId,
    key_fp: key ? keyFp(key) : undefined,
    note: body?.error ? `code=${body.error.code}` : undefined,
  });
  return { status: response.status, body, text };
}

interface StreamResult {
  status: number;
  errorMessage?: string;
  stopReason?: string;
  text: string;
  reasoningSeen: boolean;
  usage?: Usage;
  payload?: Record<string, any>;
  rawExcerpt: string;
}

async function runStream(
  label: string,
  target: Model<"openai-completions">,
  options: { reasoning?: ThinkingLevel; maxTokens?: number; key: string },
): Promise<StreamResult> {
  let payload: Record<string, any> | undefined;
  let rawExcerpt = "";
  let reasoningSeen = false;
  const ctx = normalizeContext({
    systemPrompt: "You are a concise assistant. Answer with exactly one word.",
    messages: [{ role: "user", content: "Say ok.", timestamp: Date.now() }],
  });
  const stream = api.streamSimple(target, ctx, {
    apiKey: options.key,
    reasoning: options.reasoning,
    maxTokens: options.maxTokens ?? 8,
    onPayload: (body) => {
      payload = body as Record<string, any>;
    },
    fetch: (async (input: any, init?: any) => {
      const response = await fetch(input, init);
      if (response.ok && response.body) {
        const clone = response.clone();
        void clone.text().then((t) => {
          rawExcerpt = t.slice(0, 4000);
          reasoningSeen = /reasoning_content/.test(t);
        });
      }
      return response;
    }) as unknown as typeof fetch,
  });
  let errorMessage: string | undefined;
  let stopReason: string | undefined;
  let text = "";
  let usage: Usage | undefined;
  for await (const event of stream) {
    if (event.type === "error") errorMessage = event.error.errorMessage;
    if (event.type === "done") {
      stopReason = event.reason;
      usage = event.message.usage;
      text = event.message.content
        .filter((c: any) => c.type === "text")
        .map((c: any) => c.text)
        .join("");
    }
  }
  // settle the background raw read
  await new Promise((r) => setTimeout(r, 300));
  const status = errorMessage ? Number(errorMessage.match(/^(\d{3})/)?.[1] ?? 0) : 200;
  const row: LedgerRow = {
    label,
    cost_class: "bounded generation ≤8 max_tokens (free trial quota on KEY1)",
    http: status || 200,
    model: target.id,
    key_fp: keyFp(options.key),
    input_tokens: usage?.input,
    output_tokens: usage?.output,
    reasoning_tokens: usage?.reasoning,
  };
  // hy3 list price: input 1 ¥/M, output 4 ¥/M → (in*1 + out*4) / 1e6 ¥.
  // Derived, not a bill — TokenHub reports no cost field.
  row.derived_cost_cny = usage && target.id === "hy3" ? (usage.input * 1 + usage.output * 4) / 1e6 : null;
  ledger.push(row);
  return { status: status || 200, errorMessage, stopReason, text, reasoningSeen, usage, payload, rawExcerpt };
}

// --- checks ------------------------------------------------------------------

async function main() {
  console.log(`tokenhub live checks — base=${BASE} key1=${keyFp(KEY1)}${KEY2 ? ` key2=${keyFp(KEY2)}` : ""}`);
  console.log("cost classes: free-by-construction rejections + GET; bounded ≤8-token generations on the free-trial key. spend target $0.\n");

  // A. listing diff (free)
  {
    const r = await raw("A_models_listing", `${BASE}/models`, { headers: { authorization: `Bearer ${KEY1}` } }, "free: GET /v1/models", undefined, KEY1);
    const entries = parseListing(r.body);
    const onlineLang = (r.body?.data ?? [])
      .filter((m: any) => m.status === "online" && typeof m.context_length === "number" && typeof m.max_output_tokens === "number")
      .map((m: any) => m.id)
      .sort();
    const curated = CATALOG.map((e) => e.id).sort();
    const missing = curated.filter((id) => !onlineLang.includes(id));
    report(
      "A. GET /v1/models matches the curated catalog",
      r.status === 200 && missing.length === 0 && onlineLang.length === curated.length,
      `http=${r.status} listing ids=${r.body?.data?.length} online-language=${onlineLang.length} curated=${curated.length} missing=${JSON.stringify(missing)} overlay-candidates=${entries.length}`,
    );
  }

  // B. key oracle (free rejection): impossible id → 400 400004 = key accepted
  {
    const r = await raw(
      "B_chat_impossible_id",
      `${BASE}/chat/completions`,
      {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${KEY1}` },
        body: JSON.stringify({ model: "gpt-9-turbo-not-real", messages: [{ role: "user", content: "hi" }], max_tokens: 8 }),
      },
      "free: designed-to-reject 400",
      "gpt-9-turbo-not-real",
      KEY1,
    );
    report(
      "B. impossible-id oracle: 400 code 400004 (key accepted)",
      r.status === 400 && r.body?.error?.code === "400004",
      `http=${r.status} code=${r.body?.error?.code} msg=${r.body?.error?.message?.slice(0, 80)}`,
    );
  }

  // C. region binding (free rejections)
  {
    const noauth = await raw("C_models_noauth", `${BASE}/models`, {}, "free: designed-to-reject 401");
    const cross = await raw(
      "C_models_cn_key_on_sg_host",
      `${INTL_BASE_URL}/models`,
      { headers: { authorization: `Bearer ${KEY1}` } },
      "free: designed-to-reject 401 (region mismatch)",
      undefined,
      KEY1,
    );
    report(
      "C. no-auth → 401 401001; CN key on SG host → 401 401002",
      noauth.status === 401 && noauth.body?.error?.code === "401001" && cross.status === 401 && cross.body?.error?.code === "401002",
      `noauth: http=${noauth.status} code=${noauth.body?.error?.code}; sg-host: http=${cross.status} code=${cross.body?.error?.code}`,
    );
  }

  // D. hy3 bounded generation at pi's DEFAULT thinking level (medium → high),
  //    ≤8 tokens. pi's agent passes reasoning explicitly (DEFAULT_THINKING_LEVEL
  //    = "medium"), so this is the shape a real session sends.
  {
    const r = await runStream("D_hy3_default_thinking_medium", model("hy3"), {
      key: KEY1,
      maxTokens: 8,
      reasoning: "medium",
    });
    report(
      "D. hy3 via pi adapter at pi's default level (medium→high), max_tokens 8: usage + reasoning on",
      !r.errorMessage &&
        !!r.usage &&
        r.usage.input > 0 &&
        r.payload?.reasoning_effort === "high" &&
        r.reasoningSeen,
      `http=${r.status} stop=${r.stopReason} usage=${JSON.stringify(r.usage && { input: r.usage.input, output: r.usage.output, reasoning: r.usage.reasoning })} reasoning_in_raw_sse=${r.reasoningSeen} payload_reasoning_effort=${r.payload?.reasoning_effort ?? "(omitted)"}`,
    );
  }

  // E. hy3 thinking off (≤8 tokens): payload no_think, no reasoning in SSE
  {
    const r = await runStream("E_hy3_thinking_off", model("hy3"), { key: KEY1, maxTokens: 8, reasoning: "off" as ThinkingLevel });
    report(
      "E. hy3 thinking off: payload reasoning_effort=no_think, no reasoning_content in SSE",
      !r.errorMessage && r.payload?.reasoning_effort === "no_think" && !r.reasoningSeen,
      `http=${r.status} stop=${r.stopReason} payload_reasoning_effort=${r.payload?.reasoning_effort} reasoning_in_raw_sse=${r.reasoningSeen} text=${JSON.stringify(r.text)}`,
    );
  }

  // F. KEY2 quota-exhausted → 402 401008 (free rejection)
  if (KEY2) {
    const r = await raw(
      "F_key2_quota_402",
      `${BASE}/chat/completions`,
      {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${KEY2}` },
        body: JSON.stringify({ model: "hy3", messages: [{ role: "user", content: "hi" }], max_tokens: 8 }),
      },
      "free: designed-to-reject 402 (quota exhausted)",
      "hy3",
      KEY2,
    );
    report(
      "F. KEY2 (quota exhausted) → 402 code 401008",
      r.status === 402 && r.body?.error?.code === "401008",
      `http=${r.status} code=${r.body?.error?.code} msg=${r.body?.error?.message?.slice(0, 90)}`,
    );
  } else {
    report("F. KEY2 quota check", true, "skipped: no KEY2 in secret.env");
  }

  flushLedger();

  console.log(failures === 0 ? "\nALL LIVE CHECKS PASSED" : `\n${failures} LIVE CHECK(S) FAILED`);
  process.exitCode = failures === 0 ? 0 : 1;
}

await main();
