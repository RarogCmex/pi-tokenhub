/**
 * models.ts unit tests: base-url/region resolution, CNY→USD conversion,
 * entryToModel wiring (compat, thinking gating, cost).
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { CATALOG, CATALOG_BY_ID } from "../catalog.ts";
import {
  CHAT_COMPAT,
  CN_BASE_URL,
  DEFAULT_CNY_PER_USD,
  INTL_BASE_URL,
  PROVIDER_ID,
  buildModels,
  cnyPerUsd,
  cnyToUsd,
  entryToModel,
  guessInput,
  guessThinking,
  resolveBaseUrl,
  unknownModelToModel,
} from "../models.ts";

describe("resolveBaseUrl", () => {
  test("defaults to the CN site with /v1", () => {
    assert.equal(resolveBaseUrl(() => undefined), CN_BASE_URL);
    assert.equal(CN_BASE_URL, "https://tokenhub.tencentmaas.com/v1");
  });

  test("TOKENHUB_REGION=sg selects the international site", () => {
    assert.equal(resolveBaseUrl((n) => (n === "TOKENHUB_REGION" ? "sg" : undefined)), INTL_BASE_URL);
    assert.equal(INTL_BASE_URL, "https://tokenhub-intl.tencentmaas.com/v1");
    assert.equal(resolveBaseUrl((n) => (n === "TOKENHUB_REGION" ? " intl " : undefined)), INTL_BASE_URL);
  });

  test("an unrecognised region value fails open to CN", () => {
    assert.equal(resolveBaseUrl((n) => (n === "TOKENHUB_REGION" ? "moon" : undefined)), CN_BASE_URL);
    assert.equal(resolveBaseUrl((n) => (n === "TOKENHUB_REGION" ? "CN" : undefined)), CN_BASE_URL);
  });

  test("TOKENHUB_BASE_URL wins, trimmed and without trailing slashes", () => {
    assert.equal(
      resolveBaseUrl((n) => (n === "TOKENHUB_BASE_URL" ? "  https://proxy.example.com/th/v1///  " : undefined)),
      "https://proxy.example.com/th/v1",
    );
    // override beats region
    assert.equal(
      resolveBaseUrl((n) =>
        n === "TOKENHUB_BASE_URL" ? "https://proxy.example.com/v1" : n === "TOKENHUB_REGION" ? "sg" : undefined,
      ),
      "https://proxy.example.com/v1",
    );
  });

  test("a blank override is ignored", () => {
    assert.equal(resolveBaseUrl((n) => (n === "TOKENHUB_BASE_URL" ? "   " : undefined)), CN_BASE_URL);
  });
});

describe("CNY→USD conversion", () => {
  test("the house rate is the dated shared constant", () => {
    assert.equal(DEFAULT_CNY_PER_USD, 6.7252);
    assert.equal(cnyPerUsd(() => undefined), 6.7252);
  });

  test("env override wins; garbage falls back to the default", () => {
    assert.equal(cnyPerUsd((n) => (n === "TOKENHUB_CNY_PER_USD" ? "7.5" : undefined)), 7.5);
    assert.equal(cnyPerUsd((n) => (n === "TOKENHUB_CNY_PER_USD" ? "abc" : undefined)), 6.7252);
    assert.equal(cnyPerUsd((n) => (n === "TOKENHUB_CNY_PER_USD" ? "-3" : undefined)), 6.7252);
  });

  test("hy3's ¥1/¥4/¥0.25 per 1M converts to positive USD", () => {
    // 1 / 6.7252 = 0.1486937… → 0.148694 at 6-decimal precision
    assert.equal(cnyToUsd(1, DEFAULT_CNY_PER_USD), 0.148694);
    assert.ok(cnyToUsd(4, DEFAULT_CNY_PER_USD) > cnyToUsd(1, DEFAULT_CNY_PER_USD));
    // sub-cent tiers stay non-zero at 6-decimal precision
    assert.ok(cnyToUsd(0.25, DEFAULT_CNY_PER_USD) > 0);
  });
});

describe("entryToModel", () => {
  const rate = DEFAULT_CNY_PER_USD;

  test("wires provider id, api, baseUrl and the chat compat block", () => {
    const model = entryToModel(CATALOG_BY_ID.get("hy3")!, CN_BASE_URL, rate);
    assert.equal(model.provider, PROVIDER_ID);
    assert.equal(model.id, "hy3");
    assert.equal(model.api, "openai-completions");
    assert.equal(model.baseUrl, CN_BASE_URL);
    assert.deepEqual(model.compat, CHAT_COMPAT);
    assert.equal(model.compat?.maxTokensField, "max_tokens");
    assert.equal(model.compat?.supportsStore, false);
    assert.equal(model.compat?.supportsDeveloperRole, false);
    assert.equal(model.compat?.supportsReasoningEffort, true);
  });

  test("reasoning models carry the effort map; non-reasoning models carry none", () => {
    const hy3 = entryToModel(CATALOG_BY_ID.get("hy3")!, CN_BASE_URL, rate);
    assert.equal(hy3.reasoning, true);
    assert.equal(hy3.thinkingLevelMap?.off, "no_think");
    const mt = entryToModel(CATALOG_BY_ID.get("hy-mt2-pro")!, CN_BASE_URL, rate);
    assert.equal(mt.reasoning, false);
    assert.equal(mt.thinkingLevelMap, undefined, "a map next to reasoning:false contradicts itself");
  });

  test("priced hy3 converts to USD; unpriced entries stay zero-cost", () => {
    const hy3 = entryToModel(CATALOG_BY_ID.get("hy3")!, CN_BASE_URL, rate);
    assert.equal(hy3.cost.input, 0.148694);
    assert.equal(hy3.cost.output, cnyToUsd(4, rate));
    assert.equal(hy3.cost.cacheRead, cnyToUsd(0.25, rate));
    assert.equal(hy3.cost.cacheWrite, 0);
    const ds = entryToModel(CATALOG_BY_ID.get("deepseek-v4-pro")!, CN_BASE_URL, rate);
    assert.deepEqual(ds.cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  });

  test("buildModels covers the whole catalog on the given baseUrl", () => {
    const models = buildModels(INTL_BASE_URL, rate);
    assert.equal(models.length, CATALOG.length);
    for (const m of models) {
      assert.equal(m.baseUrl, INTL_BASE_URL);
      assert.equal(m.provider, PROVIDER_ID);
    }
  });
});

describe("unknownModelToModel (discovery overlay shape)", () => {
  test("zero cost, conservative defaults, family-guessed thinking/input", () => {
    const m = unknownModelToModel("hy5-future", CN_BASE_URL);
    assert.deepEqual(m.cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    assert.equal(m.contextWindow, 32_768);
    assert.equal(m.maxTokens, 4_096);
    assert.equal(m.reasoning, true);
    assert.equal(m.thinkingLevelMap?.off, "no_think");
    assert.deepEqual(m.input, ["text"]);

    const vision = unknownModelToModel("hy-vision-9", CN_BASE_URL, 128_000, 16_000);
    assert.deepEqual(vision.input, ["text", "image"]);
    assert.equal(vision.contextWindow, 128_000);

    const mt = unknownModelToModel("hy-mt3-pro", CN_BASE_URL);
    assert.equal(mt.reasoning, false);
    assert.equal(mt.thinkingLevelMap, undefined);
  });

  test("guess helpers agree with the catalog families", () => {
    assert.equal(guessThinking("hy-mt2-lite").kind, "none");
    assert.equal(guessThinking("glm-5.4").kind, "effort");
    assert.deepEqual(guessInput("hunyuan-t1-vision-x"), ["text", "image"]);
    assert.deepEqual(guessInput("kimi-k4"), ["text"]);
  });
});
