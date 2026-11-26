/**
 * Catalog invariants — test the data, not just the functions that read it.
 *
 * The fixture test/fixtures/models-listing.2026-11-26.json is the verbatim
 * `GET /v1/models` body recorded on the live CN gateway (2026-11-26), so the
 * "curated catalog == measured reality" regression fails in CI with no key.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { describe } from "node:test";
import { fileURLToPath } from "node:url";
import {
  CATALOG,
  CATALOG_BY_ID,
  EXCLUDED_RE,
  NO_THINKING_RE,
  SKIP_MODEL_IDS,
  TOKENHUB_EFFORT,
  isKnownId,
  normalizeModelId,
} from "../catalog.ts";

const here = dirname(fileURLToPath(import.meta.url));
const listing = JSON.parse(
  readFileSync(join(here, "fixtures", "models-listing.2026-11-26.json"), "utf8"),
) as { data: { id: string; status: string; context_length?: number; max_output_tokens?: number }[] };

/** The listing's own definition of a chat-served language model. */
const measuredLanguageIds = listing.data
  .filter(
    (m) =>
      m.status === "online" &&
      typeof m.context_length === "number" &&
      typeof m.max_output_tokens === "number",
  )
  .map((m) => m.id)
  .sort();

describe("catalog invariants", () => {
  test("ids are unique and match the live listing exactly", () => {
    assert.equal(CATALOG_BY_ID.size, CATALOG.length, "duplicate model id in catalog");
    const curated = CATALOG.map((e) => e.id).sort();
    assert.deepEqual(
      curated,
      measuredLanguageIds,
      "curated ids must equal the online language ids of the 2026-11-26 listing",
    );
  });

  test("every entry's window and cap equal the measured listing values", () => {
    const byId = new Map(listing.data.map((m) => [m.id, m]));
    for (const entry of CATALOG) {
      const live = byId.get(entry.id);
      assert.ok(live, `${entry.id} not in fixture`);
      assert.equal(live.status, "online", `${entry.id} not online in listing`);
      assert.equal(entry.contextWindow, live.context_length, `${entry.id} contextWindow`);
      assert.equal(entry.maxTokens, live.max_output_tokens, `${entry.id} maxTokens`);
    }
  });

  test("windows and caps are positive and ordered", () => {
    // Named exemption with its reason: the live listing (2026-11-26) reports
    // kimi-k3 with max_output_tokens 1024000 > context_length 1000000 — the
    // gateway publishes the two limits independently, so the house rule
    // "maxTokens ≤ contextWindow" has exactly one measured exception.
    const OUTPUT_CAP_ABOVE_WINDOW = new Set(["kimi-k3"]);
    for (const entry of CATALOG) {
      assert.ok(entry.contextWindow > 0, `${entry.id} contextWindow`);
      assert.ok(entry.maxTokens > 0, `${entry.id} maxTokens`);
      if (!OUTPUT_CAP_ABOVE_WINDOW.has(entry.id)) {
        assert.ok(
          entry.maxTokens <= entry.contextWindow,
          `${entry.id} maxTokens ${entry.maxTokens} exceeds contextWindow ${entry.contextWindow}`,
        );
      }
      assert.ok(entry.name.length > 0, `${entry.id} has no display name`);
      assert.ok(entry.input.includes("text"), `${entry.id} must accept text`);
    }
  });

  test("hy3 carries the measured window/cap and the only verified price", () => {
    const hy3 = CATALOG_BY_ID.get("hy3");
    assert.ok(hy3);
    // live listing 2026-11-26: context_length 256000, max_output_tokens 128000;
    // 模型价格 doc: 1 ¥/M in, 4 ¥/M out, 0.25 ¥/M cache hit.
    assert.equal(hy3.contextWindow, 256_000);
    assert.equal(hy3.maxTokens, 128_000);
    assert.deepEqual(hy3.cny, { input: 1, output: 4, cacheRead: 0.25 });
  });

  test("prices are zero exactly for the unpriced entries, which carry a priceNote", () => {
    for (const entry of CATALOG) {
      const zero = entry.cny.input === 0 && entry.cny.output === 0 && entry.cny.cacheRead === 0;
      if (zero) {
        // "unpriced" must be distinguishable from "free": a note is mandatory.
        assert.ok(entry.priceNote, `${entry.id} is unpriced (0) but has no priceNote`);
        assert.notEqual(entry.id, "hy3", "hy3 is priced, not zero");
      } else {
        assert.ok(entry.cny.input > 0, `${entry.id} input price`);
        assert.ok(entry.cny.output > 0, `${entry.id} output price`);
        assert.ok(
          entry.cny.cacheRead <= entry.cny.input,
          `${entry.id} cacheRead costs more than fresh input`,
        );
      }
    }
  });

  test("only effort-kind entries declare a thinking map; the map is complete", () => {
    for (const entry of CATALOG) {
      if (entry.thinking.kind === "effort") {
        assert.deepEqual(entry.thinking.levels, TOKENHUB_EFFORT, `${entry.id} map`);
      }
    }
    // No pi-internal level name may ever be sent: every level is mapped to a
    // TokenHub token, and off maps to a real disable (no_think), not null.
    assert.equal(TOKENHUB_EFFORT.off, "no_think");
    const legal = new Set(["no_think", "low", "high"]);
    for (const [level, value] of Object.entries(TOKENHUB_EFFORT)) {
      assert.ok(value === null || legal.has(value), `level ${level} maps to illegal ${value}`);
    }
  });

  test("non-reasoning families are exactly the NO_THINKING_RE families", () => {
    for (const entry of CATALOG) {
      const nonThinker = entry.thinking.kind === "none";
      assert.equal(nonThinker, NO_THINKING_RE.test(entry.id), `${entry.id} thinking kind mismatch`);
    }
  });

  test("vision ids advertise image input, the rest text-only", () => {
    for (const entry of CATALOG) {
      const vision = /vision/i.test(entry.id);
      assert.deepEqual(entry.input, vision ? ["text", "image"] : ["text"], `${entry.id} input`);
    }
  });
});

describe("known = registered ∪ excluded", () => {
  test("discontinued and pre-offline listing ids are decided against", () => {
    for (const id of [
      "deepseek/deepseek-v4-flash-vision-exp",
      "deepseek-v4-flash-0731",
      "deepseek-v4-flash-202605",
      "glm-5v-turbo",
      "hy4-preview",
      "minimax-m2.7",
    ]) {
      assert.ok(SKIP_MODEL_IDS.has(normalizeModelId(id)), `${id} in SKIP_MODEL_IDS`);
      assert.ok(isKnownId(id), `${id} must be known`);
      assert.ok(!CATALOG_BY_ID.has(id), `${id} must not be registered`);
    }
  });

  test("embeddings and media ids are excluded by regex", () => {
    for (const id of [
      "kinfra-text-embedding-0.6b",
      "kinfra-vl-embedding-8b",
      "kling-video-v4",
      "seedream-image-v5.5",
      "tripo-3d-p2",
      "hy-asr-3.0-preview",
      "minimax-speech-2.8-hd",
      "hy-video-v1.5",
      "miora-3d",
    ]) {
      assert.ok(isKnownId(id), `${id} must be known/excluded`);
      assert.ok(!CATALOG_BY_ID.has(id), `${id} must not be registered`);
    }
    assert.ok(EXCLUDED_RE.test("some-future-video-thing"));
  });

  test("a genuinely new language id is not known", () => {
    assert.equal(isKnownId("hy5"), false);
    assert.equal(isKnownId("glm-6"), false);
  });

  test("the fixture's non-language ids are all known", () => {
    // Every fixture id that is not a registered language model must be known
    // (excluded or skipped), so discovery can never re-add it.
    const curated = new Set(CATALOG_BY_ID.keys());
    for (const m of listing.data) {
      if (!curated.has(m.id)) assert.ok(isKnownId(m.id), `${m.id} must be known`);
    }
  });
});
