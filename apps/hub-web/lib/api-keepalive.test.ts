import assert from "node:assert/strict";
import test from "node:test";
import { api, KEEPALIVE_BYTES } from "./api";

test("a save sent as the page closes keeps alive only when the whole body, its base included, fits the browser's limit", async () => {
  const original = globalThis.fetch;
  const sent: Array<{ keepalive: boolean; size: number }> = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ keepalive: Boolean(init?.keepalive), size: new Blob([String(init?.body ?? "")]).size });
    return new Response(JSON.stringify({ workspace: { id: "w", title: "Plots", config: {}, code: "", updatedAt: "2026-11-28T00:00:00.000Z" } }), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const small = { kind: "workspace", tiles: [], datasetIds: [] };
    await api.savePlotWorkspace({ id: "w", config: small, code: "" }, { keepalive: true, base: { id: "w", config: small, code: "" } });
    // 30 KB of edit and 30 KB of base: each part passes a 60 KB check, the body does not.
    const code = "x".repeat(30_000);
    await api.savePlotWorkspace({ id: "w", config: small, code }, { keepalive: true, base: { id: "w", config: small, code } });
    assert.equal(sent[0]!.keepalive, true);
    assert.ok(sent[1]!.size > KEEPALIVE_BYTES);
    assert.equal(sent[1]!.keepalive, false, "too big for keepalive: sent as a normal request");
  } finally {
    globalThis.fetch = original;
  }
});
