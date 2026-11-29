import "../ui-test-dom";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FeatureTour, starterQuestion, startersFor } from "./tour";

(globalThis as { React?: typeof React }).React = React;

test("Plots offers its real Today tile only where Today has a desk to place it on", () => {
  assert.deepEqual(startersFor("plots", "branch"), ["saved-plots"]);
  assert.deepEqual(startersFor("plots", null), [], "no desk, no question and no card in the old strip");
  assert.equal(starterQuestion("saved-plots"), "Add a Plots tile to Today?");
  assert.deepEqual(startersFor("code", null), ["repos", "review-queue"]);
  assert.equal(starterQuestion("repos"), "Add Repos to Today?");
});

/** Escape pressed somewhere on the page: whether the tour took it. */
async function escapeTaken(): Promise<boolean> {
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  await act(async () => { document.body.dispatchEvent(event); });
  return event.defaultPrevented;
}

test("with nothing to ask, the tour leaves Escape to the page; while asking, Escape closes it", async () => {
  for (const [template, asks] of [[null, false], ["mkt.branch-desk", true]] as const) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } } });
    client.setQueryData(["shell"], { modules: "plots", activeTemplateId: template, user: { id: "u1", name: "Mira" } });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<QueryClientProvider client={client}><FeatureTour /></QueryClientProvider>));
      await act(async () => { window.dispatchEvent(new window.CustomEvent("ensemble:feature-tour", { detail: { id: "plots" } })); });
      assert.equal(Boolean(document.querySelector("[data-feature-tour]")), asks);
      assert.equal(await escapeTaken(), asks, asks ? "Escape closes the question" : "no hidden listener swallows Escape");
      assert.equal(document.querySelector("[data-feature-tour]"), null);
      assert.equal(await escapeTaken(), false, "once closed, Escape is the page's again");
    } finally {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
    }
  }
});
