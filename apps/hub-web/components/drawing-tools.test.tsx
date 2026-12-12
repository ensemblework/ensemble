/** @jsxRuntime automatic */
/** @jsxImportSource react */
import "./ui-test-dom.js";
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DRAWING_TOOLS_KEY, deviceDrawingTools, setDeviceDrawingTools, useDeviceDrawingTools, useDrawingTools } from "@/lib/drawing-tools";
import { DrawButton } from "./editor/page-ink/draw-button";
import { DrawingToolsMenuItem, DrawingToolsRow, useInkRowHide } from "./drawing-tools";
import { ToastProvider } from "./toast";

Object.defineProperty(globalThis, "self", { configurable: true, value: window });
// The toast host is compiled with the classic JSX runtime here.
(globalThis as { React?: typeof React }).React = React;
// A shell that is still loading never answers.
globalThis.fetch = (() => new Promise<Response>(() => undefined)) as typeof fetch;

type Shell = { modules: string } | null;

/** Renders `ui` with the account's shell (`modules`), or none yet (loading). */
async function render(ui: React.ReactNode, shell: Shell) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, enabled: shell !== null } } });
  if (shell) client.setQueryData(["shell"], { user: { id: "u1" }, space: null, activeTemplateId: null, onboardingTemplateId: null, ...shell });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <ToastProvider>{ui}</ToastProvider>
      </QueryClientProvider>,
    );
  });
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
    },
  };
}

function Probe() {
  const tools = useDrawingTools();
  const device = useDeviceDrawingTools();
  return <output data-tools={String(tools)} data-device={String(device)} />;
}
const probe = (host: HTMLElement) => {
  const node = host.querySelector("output")!;
  return { tools: node.dataset.tools, device: node.dataset.device };
};

const flip = (on: boolean) => act(async () => setDeviceDrawingTools(on));

afterEach(() => {
  window.localStorage.clear();
});

test("the switch is this device's: on by default, `off` in localStorage when hidden, and gone again when shown", () => {
  assert.equal(deviceDrawingTools(), true);
  setDeviceDrawingTools(false);
  assert.equal(window.localStorage.getItem(DRAWING_TOOLS_KEY), "off");
  assert.equal(deviceDrawingTools(), false);
  setDeviceDrawingTools(true);
  assert.equal(window.localStorage.getItem(DRAWING_TOOLS_KEY), null, "on leaves nothing behind");
  window.localStorage.setItem(DRAWING_TOOLS_KEY, "something else");
  assert.equal(deviceDrawingTools(), true, "only `off` hides them");
});

test("useDrawingTools needs the drawings module and this device's switch; it waits for the shell unless the device already says no", async () => {
  const cases: Array<[Shell, boolean, string]> = [
    [{ modules: "drawings" }, true, "true"],
    [{ modules: "drawings" }, false, "false"],
    [{ modules: "" }, true, "false"],
    [null, true, "null"],
    [null, false, "false"],
  ];
  for (const [shell, device, expected] of cases) {
    setDeviceDrawingTools(device);
    const view = await render(<Probe />, shell);
    assert.equal(probe(view.host).tools, expected, `${JSON.stringify(shell)} with the device ${device ? "on" : "off"}`);
    await view.done();
  }
});

test("every view follows the switch at once, and a change in another tab arrives through storage", async () => {
  const view = await render(<Probe />, { modules: "drawings" });
  assert.deepEqual(probe(view.host), { tools: "true", device: "true" });
  await flip(false);
  assert.deepEqual(probe(view.host), { tools: "false", device: "false" });
  await flip(true);
  // Another tab of this browser hides them: localStorage changes there and a storage event arrives here.
  await act(async () => {
    window.localStorage.setItem(DRAWING_TOOLS_KEY, "off");
    window.dispatchEvent(new window.StorageEvent("storage", { key: DRAWING_TOOLS_KEY, newValue: "off" }));
  });
  assert.deepEqual(probe(view.host), { tools: "false", device: "false" });
  await view.done();
});

test("a page's Draw button goes with drawing tools hidden on this device, and comes back with them", async () => {
  const view = await render(<DrawButton page={{ kind: "page", id: "p1" }} />, { modules: "drawings" });
  const draw = () => view.host.querySelector("[data-page-draw]");
  assert.ok(draw(), "shown with drawings on and the device's tools on");
  await flip(false);
  assert.equal(draw(), null, "gone on a device that hides them");
  await flip(true);
  assert.ok(draw());
  await view.done();
  const off = await render(<DrawButton page={{ kind: "page", id: "p1" }} />, { modules: "" });
  assert.equal(off.host.querySelector("[data-page-draw]"), null, "never without the module");
  await off.done();
});

test("the page menu hides drawing tools in one click with an Undo, and shows them again", async () => {
  let closed = 0;
  const view = await render(<DrawingToolsMenuItem close={() => (closed += 1)} />, { modules: "drawings" });
  const item = () => view.host.querySelector("button")!;
  assert.equal(item().textContent, "Hide drawing tools on this device");
  await act(async () => item().click());
  assert.equal(closed, 1, "the menu closes");
  assert.equal(deviceDrawingTools(), false);
  assert.match(view.host.textContent ?? "", /Drawing tools hidden on this device/);
  const undo = Array.from(view.host.querySelectorAll("button")).find((button) => button.textContent === "Undo");
  assert.ok(undo, "the notice offers Undo");
  await act(async () => undo.click());
  assert.equal(deviceDrawingTools(), true, "Undo shows them again");
  await flip(false);
  assert.equal(item().textContent, "Show drawing tools on this device");
  await act(async () => item().click());
  assert.equal(deviceDrawingTools(), true);
  await view.done();
  const off = await render(<DrawingToolsMenuItem close={() => undefined} />, { modules: "" });
  assert.equal(off.host.querySelector("button"), null, "no item without the drawings module");
  await off.done();
});

test("the Settings row is a switch for this device that stays to turn the tools back on", async () => {
  setDeviceDrawingTools(false);
  const view = await render(<DrawingToolsRow />, { modules: "drawings" });
  const toggle = view.host.querySelector<HTMLButtonElement>('[role="switch"]')!;
  assert.ok(toggle, "a switch");
  assert.equal(toggle.getAttribute("aria-checked"), "false");
  await act(async () => toggle.click());
  assert.equal(deviceDrawingTools(), true);
  assert.equal(toggle.getAttribute("aria-checked"), "true");
  await view.done();
});

test("the ink tool row's hide hides them in one click, with the same Undo", async () => {
  let hide: (() => void) | undefined;
  function Row() {
    hide = useInkRowHide().onHideOnDevice;
    return null;
  }
  const view = await render(<Row />, { modules: "drawings" });
  assert.ok(hide, "every host hands the row its hide");
  await act(async () => hide!());
  assert.equal(deviceDrawingTools(), false);
  const undo = Array.from(view.host.querySelectorAll("button")).find((button) => button.textContent === "Undo");
  assert.ok(undo);
  await act(async () => undo.click());
  assert.equal(deviceDrawingTools(), true);
  await view.done();
});
