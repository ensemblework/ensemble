import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AWAKE_DEFAULTS, type AwakeSettingsPatch, type AwakeStatus } from "@ensemble/shared-types/awake";
import { KeepAwakeSection, KeepAwakeSettings } from "./keep-awake.js";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

function status(over: Partial<AwakeStatus> = {}): AwakeStatus {
  return {
    settings: { ...AWAKE_DEFAULTS },
    state: "holding",
    runs: 2,
    heldSince: "2026-12-21T10:00:00.000Z",
    releasedBecause: null,
    summary: "2 runs active · keeping awake",
    platform: "linux",
    supported: true,
    lid: { supported: true, needsSetup: false, closed: false },
    battery: { percent: 80, onBattery: false },
    heat: { supported: true, hot: false },
    muted: false,
    problem: null,
    ...over,
  };
}

/** A click, then the save it starts and the screen it changes. */
async function press(button: HTMLButtonElement) {
  await act(async () => {
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      client.clear();
      host.remove();
    },
  };
}

test("Keep awake: the status line, four rows, and each switch saves its own setting", async () => {
  let current = status();
  const saved: AwakeSettingsPatch[] = [];
  const view = await render(
    <KeepAwakeSettings
      load={async () => current}
      save={async (patch) => {
        saved.push(patch);
        current = status({ settings: { ...current.settings, ...patch } });
        return current;
      }}
    />,
  );
  try {
    assert.equal(view.host.querySelector('[data-testid="awake-status"]')?.textContent, "2 runs active · keeping awake");
    const rows = Array.from(view.host.querySelectorAll<HTMLElement>("div[data-setting-label]")).map((row) => row.dataset.settingLabel);
    assert.deepEqual(rows, ["Keep awake while Ensemble works", "Also when the lid closes", "Mute when the lid closes", "Longest hold"]);
    const toggle = (label: string) => view.host.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${label}"]`)!;
    assert.equal(toggle("Keep awake while Ensemble works").getAttribute("aria-checked"), "true");
    await press(toggle("Mute when the lid closes"));
    assert.deepEqual(saved, [{ mute: false }]);
    assert.equal(toggle("Mute when the lid closes").getAttribute("aria-checked"), "false");
    await press(toggle("Keep awake while Ensemble works"));
    assert.deepEqual(saved.at(-1), { enabled: false });
    assert.equal(toggle("Also when the lid closes").disabled, true, "the rest waits on the main switch");
    assert.equal(view.host.querySelector<HTMLInputElement>('input[aria-label="Longest hold"]')!.value, "2");
    assert.doesNotMatch(view.host.textContent ?? "", /—|--/);
  } finally {
    await view.done();
  }
});

test("Keep awake on a Mac before the one-time setup offers Allow", async () => {
  let setups = 0;
  const view = await render(
    <KeepAwakeSettings
      load={async () => status({ platform: "darwin", lid: { supported: true, needsSetup: true, closed: false }, summary: "1 run active · keeping awake (not on lid close)" })}
      setup={async () => {
        setups += 1;
        return status({ platform: "darwin" });
      }}
    />,
  );
  try {
    const row = view.host.querySelector<HTMLElement>('div[data-setting-label="Allow lid close on this Mac"]');
    assert.ok(row);
    await press(row.querySelector<HTMLButtonElement>("button.btn")!);
    assert.equal(setups, 1);
    assert.equal(view.host.querySelector('div[data-setting-label="Allow lid close on this Mac"]'), null);
  } finally {
    await view.done();
  }
});

test("outside the desktop app the section is not drawn", async () => {
  const view = await render(<KeepAwakeSection />);
  try {
    assert.equal(view.host.textContent, "");
  } finally {
    await view.done();
  }
});
