/**
 * Offline-suite guard and loader alias.
 *
 * Loaded as a preload (`node --test --import ./test/no-network.ts`) so the whole
 * `node --test` run:
 *
 *  1. has `globalThis.fetch` replaced with a throwing stub — a test that
 *     accidentally dials the real TokenHub gateway fails loudly instead of
 *     spending the user's quota, making "offline tests" a property of the
 *     suite rather than a claim about it;
 *  2. resolves the bare "@earendil-works/pi-ai" specifier to pi-ai's `compat`
 *     entrypoint, exactly as pi's extension loader does. Plain Node resolves it
 *     to `dist/index`, which does not export `openAICompletionsApi`, so without
 *     this mirror `index.ts` (the one pi-runtime-coupled file) could not be
 *     imported by the entry test.
 */

import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@earendil-works/pi-ai") {
      return next("@earendil-works/pi-ai/compat", context);
    }
    return next(specifier, context);
  },
});

const blocked = (input: unknown): never => {
  const url = typeof input === "string" ? input : ((input as { url?: string })?.url ?? String(input));
  throw new Error(
    `offline suite dialed out: ${url} — stub fetch in the test (Layer 2) ` +
      `or move the check to live/check.ts`,
  );
};

globalThis.fetch = blocked as unknown as typeof fetch;

// Ambient-switch isolation. The provider must honour TOKENHUB_REGION,
// TOKENHUB_BASE_URL and TOKENHUB_CNY_PER_USD at runtime, so the default
// arguments of cnPerUsd()/resolveBaseUrl() keep reading process.env — which
// means a developer who exports one of them cannot run the suite (buildModels'
// `rate` default would pick up the shell value and the cost assertions fail).
// Cleared before any source module is imported. Keep in sync with the
// *_ENV_VAR constants in models.ts; spelled out because a preload must not
// import the tree it is isolating.
for (const name of ["TOKENHUB_REGION", "TOKENHUB_BASE_URL", "TOKENHUB_CNY_PER_USD"]) {
  delete process.env[name];
}
