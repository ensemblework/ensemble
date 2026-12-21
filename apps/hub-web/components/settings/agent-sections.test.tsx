import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Settings } from "@ensemble/shared-types";
import { AutonomySection, OrchestrationSection, QuietHoursSection } from "./sections.js";

// sections.tsx and ui.tsx are compiled with the classic JSX runtime under tsx, so they need React in scope here.
(globalThis as { React?: typeof React }).React = React;

const SETTINGS = Settings.parse({});

test("agent limits and quiet-hour fields have contextual accessible labels", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    // The trust-sharing row asks this computer whether it can share trust; with no answer it stays hidden.
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false, enabled: false } } });
    await act(async () => root.render(<QueryClientProvider client={client}>
      <AutonomySection settings={SETTINGS} patch={() => {}} />
      <OrchestrationSection settings={SETTINGS} patch={() => {}} />
      <QuietHoursSection settings={SETTINGS} patch={() => {}} />
    </QueryClientProvider>));
    for (const input of host.querySelectorAll("input,select")) {
      assert.ok(input.getAttribute("aria-label") || input.getAttribute("aria-labelledby"), input.outerHTML);
    }
    for (const name of ["Daily action safety limit", "Tasks that run at once", "Outside the Ensemble workspace", "Quiet hours start", "Quiet hours end"]) {
      assert.ok(host.querySelector(`[aria-label="${name}"]`), name);
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
