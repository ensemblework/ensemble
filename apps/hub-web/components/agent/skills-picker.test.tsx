import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ThreadSkills } from "@ensemble/shared-types";
import { SkillsPicker } from "./skills-picker.js";

Object.defineProperty(globalThis, "self", { configurable: true, value: window });
(globalThis as { React?: typeof React }).React = React;

const ENSEMBLE = {
  skills: [
    { name: "ensemble", description: "Use when working with the person's Ensemble records.", license: "MIT", body: "## Ensemble\n\nUse its tools.", references: [], sha256: "a".repeat(64) },
    { name: "diagrams", description: "Use when drawing a diagram.", license: "MIT", body: "## Diagrams\n\nDraw boxes and arrows.", references: ["references/dsl.md"], sha256: "b".repeat(64) },
  ],
};
const MINE = { skills: [{ id: "s-notes", slug: "release-notes", name: "Release notes", description: "Use when writing release notes.", enabled: true }, { id: "s-off", slug: "old", name: "Old", description: "", enabled: false }] };

function Harness({ seen }: { seen: Array<ThreadSkills | null> }) {
  const [value, setValue] = useState<ThreadSkills | null>(null);
  return <SkillsPicker scope="thread" value={value} onChange={(next) => { seen.push(next); setValue(next); }} />;
}

test("the Skills picker switches Ensemble's skills off, adds the owner's to every turn, stops suggestions and shows what a skill says", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = url.includes("/api/skills/ensemble") ? ENSEMBLE : MINE;
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const seen: Array<ThreadSkills | null> = [];
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))));
  };
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><Harness seen={seen} /></QueryClientProvider>));
    await settle();
    const trigger = host.querySelector<HTMLButtonElement>('[data-testid="skills-picker"]')!;
    assert.match(trigger.getAttribute("aria-label") ?? "", /As Ensemble picks them/);
    await act(async () => trigger.click());
    await settle();
    const panel = () => document.querySelector('[data-testid="skills-panel"]')!;
    assert.match(panel().textContent ?? "", /Skills for this thread/);
    const ensembleRows = [...panel().querySelectorAll('[data-testid="skills-ensemble-row"]')];
    assert.equal(ensembleRows.length, 2);
    const owner = [...panel().querySelectorAll('[data-testid="skills-owner-row"]')];
    assert.equal(owner.length, 1, "a skill switched off on the Skills page is not offered");

    await act(async () => ensembleRows[1]!.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
    assert.deepEqual(seen.at(-1), { off: ["diagrams"] });

    const select = panel().querySelector<HTMLSelectElement>('[data-testid="skills-owner-row"] select')!;
    await act(async () => {
      select.value = "always";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.deepEqual(seen.at(-1), { off: ["diagrams"], add: ["s-notes"] });

    const suggest = panel().querySelector<HTMLButtonElement>('[aria-label^="Suggestions"]')!;
    await act(async () => suggest.click());
    assert.deepEqual(seen.at(-1), { off: ["diagrams"], add: ["s-notes"], suggest: false });
    await settle();
    assert.equal(host.querySelector(".tools-count")?.textContent, "3");

    // Reading one of Ensemble's skills: its text, where it comes from and its licence.
    await act(async () => panel().querySelector<HTMLButtonElement>('[aria-label="Read diagrams"]')!.click());
    await settle();
    const dialog = document.querySelector('[data-testid="ensemble-skill"]')!;
    assert.match(dialog.textContent ?? "", /skills\/diagrams\/SKILL\.md/);
    assert.match(dialog.textContent ?? "", /Draw boxes and arrows/);
    assert.match(dialog.textContent ?? "", /MIT/);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    globalThis.fetch = real;
  }
});
