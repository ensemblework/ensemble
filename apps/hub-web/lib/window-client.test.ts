import assert from "node:assert/strict";
import test from "node:test";
import { api } from "./api";
import { windowClient } from "./window-client";

test("a Code thread's watch names this window, with one id for the page's life in the form the API takes", async () => {
  const id = windowClient();
  assert.match(id, /^[A-Za-z0-9_-]{1,64}$/);
  assert.equal(windowClient(), id, "made once");
  const original = globalThis.fetch;
  const bodies: unknown[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")));
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  try {
    await api.watchCodeThread("0b8f7c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f", true);
    await api.watchCodeThread("0b8f7c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f", false);
    assert.deepEqual(bodies, [{ open: true, client: id }, { open: false, client: id }], "closing it here clears only this window's mark");
  } finally {
    globalThis.fetch = original;
  }
});
