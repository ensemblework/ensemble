import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PhonesSection } from "./phones.js";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

function json(data: unknown) {
  return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
}

async function render(tokens: Array<Record<string, unknown>>) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => (new URL(String(input), "http://localhost/").pathname === "/api/tokens" ? json({ tokens }) : json({}));
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <PhonesSection />
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      client.clear();
      host.remove();
      globalThis.fetch = realFetch;
    },
  };
}

const key = (scope: string, name: string) => ({ id: `${scope}-${name}`, name, prefix: "ens_abcd", scope, lastUsedAt: null, createdAt: new Date().toISOString() });

test("signed-in phones are listed by name, each with Sign out; editor keys are not", async () => {
  const view = await render([key("mobile", "Mira's iPhone"), key("full", "Editors · 4/12/2026"), key("bridge", "Ensemble CLI on Studio Mac")]);
  try {
    const text = view.host.textContent ?? "";
    assert.match(text, /Signed-in phones/);
    assert.match(text, /Mira's iPhone/);
    assert.match(text, /Not used yet/);
    assert.doesNotMatch(text, /Editors · |Ensemble CLI on/);
    assert.equal(Array.from(view.host.querySelectorAll("button")).filter((button) => /Sign out/.test(button.textContent ?? "")).length, 1);
  } finally {
    await view.done();
  }
});

test("with no phone signed in the card is not shown", async () => {
  const view = await render([key("full", "Editors · 4/12/2026")]);
  try {
    assert.equal(view.host.textContent, "");
  } finally {
    await view.done();
  }
});
