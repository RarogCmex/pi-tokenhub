/**
 * provider.ts tests: base-url resolution, the /login flow with its
 * zero-inference key validation (fetch injected — the offline suite never
 * dials out), auth resolution precedence, and the createProvider wiring.
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import type { AuthContext, ProviderAuthInteraction, ProviderStreams } from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai";
import { CATALOG_BY_ID } from "../catalog.ts";
import {
  API_KEYS_URL,
  CN_BASE_URL,
  PROVIDER_ID,
  buildModels,
  entryToModel,
} from "../models.ts";
import {
  API_KEY_AUTH_NAME,
  buildTokenHubProvider,
  resolveTokenHubBaseUrl,
  tokenhubApiKeyAuth,
  validateKeyZeroInference,
} from "../provider.ts";

const unused: ProviderStreams = {
  stream: () => {
    throw new Error("not used");
  },
  streamSimple: () => {
    throw new Error("not used");
  },
};

function authContext(env: Record<string, string>): AuthContext {
  return {
    env: async (name: string) => env[name],
    fileExists: async () => false,
  };
}

function interaction(entered: string): ProviderAuthInteraction & {
  notifications: { message: string; links?: readonly { url: string; label?: string }[] }[];
} {
  const notifications: { message: string; links?: readonly { url: string; label?: string }[] }[] = [];
  return {
    signal: new AbortController().signal,
    notifications,
    notify: (event) => {
      if (event.type === "info") notifications.push({ message: event.message, links: event.links });
    },
    prompt: async () => entered,
  } as ProviderAuthInteraction & {
    notifications: { message: string; links?: readonly { url: string; label?: string }[] }[];
  };
}

/** A fetch stub that answers like the recorded gateway. */
function stubFetch(status: number, body: unknown): typeof fetch {
  return (async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
}

const THROWING_FETCH = (async () => {
  throw new TypeError("fetch failed");
}) as unknown as typeof fetch;

describe("resolveTokenHubBaseUrl", () => {
  test("defaults to CN; region and override behave like resolveBaseUrl", () => {
    assert.equal(resolveTokenHubBaseUrl(() => undefined), CN_BASE_URL);
    assert.equal(
      resolveTokenHubBaseUrl((n) => (n === "TOKENHUB_REGION" ? "sg" : undefined)),
      "https://tokenhub-intl.tencentmaas.com/v1",
    );
    assert.equal(
      resolveTokenHubBaseUrl((n) => (n === "TOKENHUB_BASE_URL" ? "https://mirror.example/v1/" : undefined)),
      "https://mirror.example/v1",
    );
  });
});

describe("validateKeyZeroInference", () => {
  test("200 means the key is valid and region-matched", async () => {
    const verdict = await validateKeyZeroInference("sk_x", CN_BASE_URL, stubFetch(200, { object: "list", data: [] }));
    assert.deepEqual(verdict, { ok: true });
  });

  test("401/403 is a hard rejection carrying status and body", async () => {
    const body = { error: { code: "401002", message: "The API Key does not exist or signature verification failed." } };
    const verdict = await validateKeyZeroInference("sk_bad", CN_BASE_URL, stubFetch(401, body));
    assert.equal(verdict.ok, false);
    if (verdict.ok === false) {
      assert.equal(verdict.status, 401);
      assert.match(verdict.body, /401002/);
    }
  });

  test("a network failure is unverifiable, not a rejection", async () => {
    const verdict = await validateKeyZeroInference("sk_x", CN_BASE_URL, THROWING_FETCH);
    assert.equal(verdict.ok, "unverifiable");
  });

  test("a non-auth HTTP error is unverifiable too", async () => {
    const verdict = await validateKeyZeroInference("sk_x", CN_BASE_URL, stubFetch(500, "oops"));
    assert.equal(verdict.ok, "unverifiable");
  });

  test("the request goes to {base}/models with a Bearer header", async () => {
    let seen: { url: string; authorization?: string } | undefined;
    const recording = (async (input: any, init?: any) => {
      seen = { url: String(input), authorization: init?.headers?.authorization };
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    await validateKeyZeroInference("sk_secret", "https://tokenhub.tencentmaas.com/v1/", recording);
    assert.equal(seen?.url, "https://tokenhub.tencentmaas.com/v1/models");
    assert.equal(seen?.authorization, "Bearer sk_secret");
  });
});

describe("api key auth", () => {
  const auth = tokenhubApiKeyAuth();

  test("is named for the /login list", () => {
    assert.equal(auth.name, API_KEY_AUTH_NAME);
  });

  test("login points at the console (with the region warning) before prompting", async () => {
    const ui = interaction("sk_abc123");
    // validateKeyZeroInference uses global fetch here — blocked by the
    // no-network preload → "unverifiable" path → saves with a warning.
    const credential = await auth.login!(ui);
    assert.deepEqual(credential, { type: "api_key", key: "sk_abc123" });
    assert.equal(ui.notifications[0].links?.[0]?.url, API_KEYS_URL);
    assert.match(ui.notifications[0].message, /地域|region/i);
    const warn = ui.notifications.find((n) => /Could not reach/.test(n.message));
    assert.ok(warn, "offline login must save with an unverifiable warning");
  });

  test("login trims whitespace from a pasted key", async () => {
    const credential = await auth.login!(interaction("  sk_abc123\n"));
    assert.equal(credential.key, "sk_abc123");
  });

  test("login refuses an empty key", async () => {
    await assert.rejects(() => auth.login!(interaction("   \n")), /No API key entered/);
  });

  test("login warns about an unexpected shape but still saves it", async () => {
    const ui = interaction("some-other-format");
    const credential = await auth.login!(ui);
    assert.equal(credential.key, "some-other-format");
    assert.ok(ui.notifications.some((n) => /does not look like a TokenHub key/.test(n.message)));
  });

  test("resolve prefers the stored credential and trims it", async () => {
    const result = await auth.resolve({
      ctx: authContext({ TOKENHUB_API_KEY: "sk_from_env" }),
      credential: { type: "api_key", key: "  sk_stored \n" },
      signal: new AbortController().signal,
    });
    assert.equal(result?.auth.apiKey, "sk_stored");
  });

  test("resolve falls back to the environment variable and names it", async () => {
    const result = await auth.resolve({
      ctx: authContext({ TOKENHUB_API_KEY: "  sk_from_env\n" }),
      signal: new AbortController().signal,
    });
    assert.equal(result?.auth.apiKey, "sk_from_env");
    assert.equal(result?.source, "TOKENHUB_API_KEY");
  });

  test("resolve reports unconfigured when neither source has a key", async () => {
    assert.equal(
      await auth.resolve({ ctx: authContext({}), signal: new AbortController().signal }),
      undefined,
    );
    assert.equal(
      await auth.resolve({
        ctx: authContext({}),
        credential: { type: "api_key", key: "   " },
        signal: new AbortController().signal,
      }),
      undefined,
    );
  });
});

describe("buildTokenHubProvider", () => {
  test("registers under the expected identity with api-key auth", () => {
    const provider = buildTokenHubProvider(unused);
    assert.equal(provider.id, PROVIDER_ID);
    assert.equal(provider.name, "Tencent TokenHub");
    assert.equal(provider.baseUrl, CN_BASE_URL);
    assert.ok(provider.auth.apiKey, "api-key auth must be present");
    assert.equal(provider.auth.oauth, undefined);
    assert.equal(typeof provider.auth.apiKey!.login, "function");
    assert.equal(typeof provider.auth.apiKey!.resolve, "function");
  });

  test("serves the curated catalog synchronously, on completions only", () => {
    const provider = buildTokenHubProvider(unused);
    const models = provider.getModels();
    assert.equal(models.length, CATALOG_BY_ID.size);
    for (const model of models) {
      assert.equal(model.provider, PROVIDER_ID);
      assert.equal(model.api, "openai-completions");
      assert.equal(model.baseUrl, CN_BASE_URL);
    }
  });

  test("opts into dynamic refresh so new listing ids appear", () => {
    assert.equal(typeof buildTokenHubProvider(unused).refreshModels, "function");
  });

  test("propagates a custom base url to every model", () => {
    const provider = buildTokenHubProvider(unused, "https://proxy.example.com/th/v1");
    assert.equal(provider.baseUrl, "https://proxy.example.com/th/v1");
    for (const model of provider.getModels()) {
      assert.equal(model.baseUrl, "https://proxy.example.com/th/v1");
    }
  });

  test("sends chat models through the injected completions adapter", () => {
    let calls = 0;
    const counting: ProviderStreams = {
      stream: () => {
        calls++;
        throw new Error("completions");
      },
      streamSimple: unused.streamSimple,
    };
    const provider = buildTokenHubProvider(counting);
    const model = provider.getModels().find((m) => m.id === "hy3")!;
    assert.equal(model.api, "openai-completions");
    assert.throws(
      () => provider.stream(model, normalizeContext({ messages: [] })),
      /completions/,
    );
    assert.equal(calls, 1);
  });

  test("the catalog models match entryToModel output", () => {
    const provider = buildTokenHubProvider(unused);
    const hy3 = provider.getModels().find((m) => m.id === "hy3")!;
    const expected = entryToModel(CATALOG_BY_ID.get("hy3")!, CN_BASE_URL, 6.7252);
    assert.deepEqual(hy3, expected);
    assert.ok(buildModels(CN_BASE_URL).length > 0);
  });
});
