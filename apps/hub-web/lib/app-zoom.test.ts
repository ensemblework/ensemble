import assert from "node:assert/strict";
import test from "node:test";
import { appZoomSupported, changeAppZoom, publishZoom, zoomLevel, zoomModifier } from "./app-zoom";

type AppWindow = { __ENSEMBLE_DESKTOP__?: Record<string, unknown>; __TAURI__?: unknown };
const globals = globalThis as unknown as { window?: AppWindow };

function app(desktop: Record<string, unknown> | undefined, invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown>) {
  globals.window = { __ENSEMBLE_DESKTOP__: desktop, __TAURI__: invoke ? { core: { invoke } } : undefined };
}

test("a level is one whole percent between 50 and 200", () => {
  assert.equal(zoomLevel(125), 125);
  assert.equal(zoomLevel(50), 50);
  assert.equal(zoomLevel(200), 200);
  for (const bad of [49, 201, 124.5, "125", null, undefined, Number.NaN]) assert.equal(zoomLevel(bad), null, String(bad));
  assert.equal(publishZoom(175), 175);
  assert.equal(publishZoom("big"), null);
  assert.equal(zoomModifier("macos"), "⌘");
  assert.equal(zoomModifier("windows"), "Ctrl");
});

test("only an app that reports its zoom offers it, and the page asks only for steps", async () => {
  try {
    globals.window = undefined;
    assert.equal(appZoomSupported(), false, "the server");
    app({ version: "0.9.18", platform: "linux" }, async () => 100);
    assert.equal(appZoomSupported(), false, "an app without zoom");
    assert.equal(await changeAppZoom("in"), null);
    const calls: Array<[string, unknown]> = [];
    app({ version: "0.9.19", platform: "linux", zoom: 100 }, async (command, args) => {
      calls.push([command, args]);
      return 110;
    });
    assert.equal(appZoomSupported(), true);
    assert.equal(await changeAppZoom("in"), 110);
    assert.deepEqual(calls, [["zoom", { change: "in" }]]);
    app({ zoom: 100 }, async () => 100);
    assert.equal(appZoomSupported(), false, "a browser that happens to have the object: no app version");
    app({ version: "0.9.19", zoom: 100 }, async () => { throw new Error("not allowed"); });
    assert.equal(await changeAppZoom("out"), null);
  } finally {
    globals.window = undefined;
  }
});
