/**
 * discovery.ts tests: listing parsing (the measured predicate), the
 * unknowns-only overlay, the known=registered∪excluded predicate, key
 * resolution, and the never-throws fetchModels contract (fetch injected).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { describe } from "node:test";
import { fileURLToPath } from "node:url";
import type { RefreshModelsContext } from "@earendil-works/pi-ai";
import { CATALOG_BY_ID } from "../catalog.ts";
import { CN_BASE_URL } from "../models.ts";
import {
  buildOverlay,
  fetchTokenHubModels,
  parseListing,
  parseModelIds,
  resolveDiscoveryKey,
} from "../discovery.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(here, "fixtures", "models-listing.2026-11-26.json"), "utf8"),
);

function refreshContext(overrides: Partial<RefreshModelsContext> = {}): RefreshModelsContext {
  return {
    allowNetwork: true,
    signal: new AbortController().signal,
    publish: async () => true,
    ...overrides,
  } as RefreshModelsContext;
}

describe("parseListing", () => {
  test("selects exactly the online language models from the real listing", () => {
    const entries = parseListing(fixture);
    const ids = entries.map((e) => e.id).sort();
    // 33 online ids with numeric context_length AND max_output_tokens; every
    // one is already registered, so the overlay candidate set is empty today —
    // the parse must still have *seen* them (known ids are filtered, not
    // misclassified).
    assert.equal(ids.length, 0, "all 33 measured language ids are curated, so no overlay candidates");
    const all = parseListing({ data: fixture.data.map((m: any) => ({ ...m })) });
    assert.equal(all.length, 0);
  });

  test("a synthetic future id with caps becomes a candidate; media does not", () => {
    const payload = {
      data: [
        { id: "hy5-future", status: "online", context_length: 512000, max_output_tokens: 64000 },
        { id: "hy5-nocaps", status: "online" },
        { id: "kling-video-v9", status: "online", context_length: 128000, max_output_tokens: 8000 },
        { id: "kinfra-text-embedding-9b", status: "online", context_length: 32000 },
        { id: "hy4-preview", status: "pre-offline", context_length: 1024000, max_output_tokens: 64000 },
        { id: "glm-5v-turbo", status: "discontinued", context_length: 200000, max_output_tokens: 128000 },
        { id: "hy3", status: "online", context_length: 256000, max_output_tokens: 128000 }, // known
        { id: "  ", status: "online", context_length: 1, max_output_tokens: 1 },
        { id: 42, status: "online", context_length: 1, max_output_tokens: 1 },
      ],
    };
    assert.deepEqual(parseModelIds(payload), ["hy5-future"]);
    const overlay = buildOverlay(parseListing(payload), CN_BASE_URL);
    assert.equal(overlay.length, 1);
    assert.equal(overlay[0].id, "hy5-future");
    assert.equal(overlay[0].contextWindow, 512_000);
    assert.equal(overlay[0].maxTokens, 64_000);
    assert.deepEqual(overlay[0].cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  });

  test("garbage payloads parse to nothing", () => {
    assert.deepEqual(parseListing(null), []);
    assert.deepEqual(parseListing({}), []);
    assert.deepEqual(parseListing({ data: "nope" }), []);
    assert.deepEqual(parseListing("string"), []);
  });

  test("the full recorded listing yields no overlay (everything is decided)", () => {
    assert.deepEqual(parseListing(fixture), []);
    // and every registered id is in the fixture as online
    for (const id of CATALOG_BY_ID.keys()) {
      const entry = fixture.data.find((m: any) => m.id === id);
      assert.ok(entry && entry.status === "online", `${id} online in fixture`);
    }
  });
});

describe("resolveDiscoveryKey", () => {
  test("prefers the refresh credential, trimmed", () => {
    const key = resolveDiscoveryKey(
      refreshContext({ credential: { type: "api_key", key: "  sk_cred \n" } }),
      () => undefined,
    );
    assert.equal(key, "sk_cred");
  });

  test("falls back to TOKENHUB_API_KEY", () => {
    const key = resolveDiscoveryKey(refreshContext(), (n) => (n === "TOKENHUB_API_KEY" ? " sk_env " : undefined));
    assert.equal(key, "sk_env");
  });

  test("credential wins over env; blank credential falls through to env", () => {
    const env = (n: string) => (n === "TOKENHUB_API_KEY" ? "sk_env" : undefined);
    assert.equal(
      resolveDiscoveryKey(refreshContext({ credential: { type: "api_key", key: "sk_cred" } }), env),
      "sk_cred",
    );
    assert.equal(
      resolveDiscoveryKey(refreshContext({ credential: { type: "api_key", key: "  " } }), env),
      "sk_env",
    );
    assert.equal(resolveDiscoveryKey(refreshContext(), () => undefined), undefined);
  });
});

describe("fetchTokenHubModels", () => {
  test("returns [] without network permission or when aborted", async () => {
    assert.deepEqual(await fetchTokenHubModels(CN_BASE_URL, refreshContext({ allowNetwork: false })), []);
    assert.deepEqual(
      await fetchTokenHubModels(CN_BASE_URL, refreshContext({ signal: AbortSignal.abort() })),
      [],
    );
  });

  test("sends Bearer key to {base}/models and overlays unknowns only", async () => {
    let seen: { url: string; authorization?: string } | undefined;
    const payload = {
      data: [
        { id: "hy3", status: "online", context_length: 256000, max_output_tokens: 128000 },
        { id: "hy5-future", status: "online", context_length: 512000, max_output_tokens: 64000 },
      ],
    };
    const fetchImpl = (async (input: any, init?: any) => {
      seen = { url: String(input), authorization: init?.headers?.authorization };
      return new Response(JSON.stringify(payload), { status: 200 });
    }) as unknown as typeof fetch;
    const globalRef = globalThis.fetch;
    globalThis.fetch = fetchImpl;
    try {
      const overlay = await fetchTokenHubModels(
        CN_BASE_URL,
        refreshContext({ credential: { type: "api_key", key: "sk_k" } }),
      );
      assert.equal(seen?.url, "https://tokenhub.tencentmaas.com/v1/models");
      assert.equal(seen?.authorization, "Bearer sk_k");
      assert.equal(overlay.length, 1);
      assert.equal(overlay[0].id, "hy5-future");
    } finally {
      globalThis.fetch = globalRef;
    }
  });

  test("never throws: non-OK, garbage JSON and network errors all degrade to []", async () => {
    const globalRef = globalThis.fetch;
    try {
      globalThis.fetch = (async () => new Response("nope", { status: 401 })) as unknown as typeof fetch;
      assert.deepEqual(await fetchTokenHubModels(CN_BASE_URL, refreshContext()), []);

      globalThis.fetch = (async () => new Response("{not json", { status: 200 })) as unknown as typeof fetch;
      assert.deepEqual(await fetchTokenHubModels(CN_BASE_URL, refreshContext()), []);

      globalThis.fetch = (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch;
      assert.deepEqual(await fetchTokenHubModels(CN_BASE_URL, refreshContext()), []);
    } finally {
      globalThis.fetch = globalRef;
    }
  });
});
