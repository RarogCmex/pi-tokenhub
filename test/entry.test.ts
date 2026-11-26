/**
 * Fake-pi entry test: import the real extension default export with a stubbed
 * `ExtensionAPI` and assert the wiring — provider registered, exactly the
 * `message_end` + `turn_end` hooks and NO `before_provider_request` (the
 * asserted absence: every pi 1.6.1 payload shape was probed against this
 * gateway and accepted, so a hook is a deliberate act, and this test is the
 * one that fails if someone adds one). The preload aliases
 * "@earendil-works/pi-ai" to the compat entrypoint so `index.ts` imports.
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import tokenhubExtension from "../index.ts";

type Handler = (event: any, context?: any) => any;

function fakePi(): { pi: ExtensionAPI; handlers: Map<string, Handler[]>; providers: any[] } {
  const handlers = new Map<string, Handler[]>();
  const providers: any[] = [];
  const pi = {
    on: (event: string, handler: Handler) => {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {};
    },
    registerProvider: (provider: any) => {
      providers.push(provider);
    },
    registerCommand: () => {},
  } as unknown as ExtensionAPI;
  return { pi, handlers, providers };
}

function run(handlers: Map<string, Handler[]>, event: string, payload: any, context?: any): any {
  const list = handlers.get(event) ?? [];
  let result: any;
  for (const handler of list) result = handler(payload, context);
  return result;
}

const AUTH_401 = '401: {"error":{"type":"authentication_error","code":"401002","message":"The API Key does not exist or signature verification failed.","request_id":"ba8b01b2"}}';
const QUOTA_402 = '402: {"error":{"type":"permission_error","code":"401008","message":"The free trial quota for the service has been exhausted and postpaid billing is not enabled.","request_id":"e974c7d2"}}';
const OVERFLOW_400 = '400: {"error":{"type":"invalid_request_error","code":"400003","message":"The input is too long."}}';

describe("extension wiring", () => {
  test("registers the tokenhub provider and exactly message_end + turn_end", () => {
    const { pi, handlers, providers } = fakePi();
    tokenhubExtension(pi);
    assert.equal(providers.length, 1);
    assert.equal(providers[0].id, "tokenhub");
    assert.equal(providers[0].name, "Tencent TokenHub");
    assert.deepEqual([...handlers.keys()].sort(), ["message_end", "turn_end"],
      "no before_provider_request hook may be registered — pi's shapes were all probed accepted");
  });

  test("message_end rewrites an overflow so compaction can fire", () => {
    const { pi, handlers } = fakePi();
    tokenhubExtension(pi);
    const result = run(handlers, "message_end", {
      message: { role: "assistant", stopReason: "error", provider: "tokenhub", errorMessage: OVERFLOW_400 },
    });
    assert.match(result.message.errorMessage, /^context_length_exceeded: /);
  });

  test("message_end clarifies a 401 auth failure and leaves other providers alone", () => {
    const { pi, handlers } = fakePi();
    tokenhubExtension(pi);
    const auth = run(handlers, "message_end", {
      message: { role: "assistant", stopReason: "error", provider: "tokenhub", errorMessage: AUTH_401 },
    });
    assert.match(auth.message.errorMessage, /console\.cloud\.tencent\.com\/tokenhub\/apikey/);
    assert.match(auth.message.errorMessage, /TOKENHUB_REGION/);
    assert.match(auth.message.errorMessage, /401002/);

    const other = run(handlers, "message_end", {
      message: { role: "assistant", stopReason: "error", provider: "openai", errorMessage: AUTH_401 },
    });
    assert.equal(other, undefined);

    const ok = run(handlers, "message_end", {
      message: { role: "assistant", stopReason: "stop", provider: "tokenhub", errorMessage: AUTH_401 },
    });
    assert.equal(ok, undefined);
  });

  test("message_end clarifies a 402 quota as billing, not credentials", () => {
    const { pi, handlers } = fakePi();
    tokenhubExtension(pi);
    const result = run(handlers, "message_end", {
      message: { role: "assistant", stopReason: "error", provider: "tokenhub", errorMessage: QUOTA_402 },
    });
    assert.match(result.message.errorMessage, /tokenhub\/inference/);
    assert.match(result.message.errorMessage, /rotating the key will not help/i);
  });

  test("message_end order: an overflow that also mentions quota still compacts", () => {
    const { pi, handlers } = fakePi();
    tokenhubExtension(pi);
    const weird = '400: {"error":{"code":"400003","message":"input too long; quota billing note"}}';
    const result = run(handlers, "message_end", {
      message: { role: "assistant", stopReason: "error", provider: "tokenhub", errorMessage: weird },
    });
    assert.match(result.message.errorMessage, /^context_length_exceeded: /);
  });

  test("turn_end appends a deduped auth hint in the TUI only", () => {
    const { pi, handlers } = fakePi();
    tokenhubExtension(pi);
    const message = { role: "assistant", stopReason: "error", provider: "tokenhub", errorMessage: AUTH_401 };
    const result = run(handlers, "turn_end", { outcome: "error", message, entries: [] }, { hasUI: true });
    assert.equal(result.entries.length, 1);
    assert.equal(result.entries[0].customType, "tokenhub-auth-help");
    assert.match(result.entries[0].content, /apikey/);

    const deduped = run(
      handlers,
      "turn_end",
      { outcome: "error", message, entries: [{ customType: "tokenhub-auth-help" }] },
      { hasUI: true },
    );
    assert.equal(deduped, undefined);
  });

  test("turn_end appends a deduped quota hint, distinct from the auth one", () => {
    const { pi, handlers } = fakePi();
    tokenhubExtension(pi);
    const message = { role: "assistant", stopReason: "error", provider: "tokenhub", errorMessage: QUOTA_402 };
    const result = run(handlers, "turn_end", { outcome: "error", message, entries: [] }, { hasUI: true });
    assert.equal(result.entries[0].customType, "tokenhub-quota-help");
    assert.match(result.entries[0].content, /postpaid/);

    const auth = run(
      handlers,
      "turn_end",
      {
        outcome: "error",
        message: { role: "assistant", stopReason: "error", provider: "tokenhub", errorMessage: AUTH_401 },
        entries: [{ customType: "tokenhub-quota-help" }],
      },
      { hasUI: true },
    );
    assert.equal(auth.entries.length, 2);
    assert.equal(auth.entries[1].customType, "tokenhub-auth-help");
  });

  test("turn_end stays silent in print mode so `pi -p` still prints the error", () => {
    const { pi, handlers } = fakePi();
    tokenhubExtension(pi);
    const result = run(
      handlers,
      "turn_end",
      {
        outcome: "error",
        message: { role: "assistant", stopReason: "error", provider: "tokenhub", errorMessage: AUTH_401 },
        entries: [],
      },
      { hasUI: false },
    );
    assert.equal(result, undefined);
  });

  test("a successful turn produces no entry", () => {
    const { pi, handlers } = fakePi();
    tokenhubExtension(pi);
    const result = run(
      handlers,
      "turn_end",
      { outcome: "stop", message: { role: "assistant", stopReason: "stop", provider: "tokenhub" }, entries: [] },
      { hasUI: true },
    );
    assert.equal(result, undefined);
  });
});
