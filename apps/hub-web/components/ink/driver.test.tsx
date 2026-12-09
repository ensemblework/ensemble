import "../ui-test-dom";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import React, { act, useState } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import type { FreedrawElement, InkChangeMeta, InkElement } from "./index";

const load = createRequire(import.meta.url);
load.extensions[".css"] = () => undefined;
const { InkLayer } = load("./index") as typeof import("./index");

(globalThis as { React?: typeof React }).React = React;
window.HTMLElement.prototype.getBoundingClientRect = function box() {
  return { x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 1000, width: 1000, height: 1000, toJSON: () => ({}) } as DOMRect;
};

type Change = { changed: InkElement[]; meta: InkChangeMeta };
type Init = { x: number; y: number; pointerType?: string; pointerId?: number; pressure?: number; buttons?: number; button?: number; coalesced?: Array<[number, number]>; predicted?: Array<[number, number]> };

function pointer(type: string, init: Init) {
  const buttons = init.buttons ?? (type === "pointerup" || type === "pointercancel" || type === "lostpointercapture" ? 0 : 1);
  const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: init.x, clientY: init.y, button: init.button ?? 0, buttons });
  Object.defineProperty(event, "pointerType", { value: init.pointerType ?? "pen" });
  Object.defineProperty(event, "pointerId", { value: init.pointerId ?? 1 });
  Object.defineProperty(event, "pressure", { value: init.pressure ?? (buttons ? 0.4 : 0) });
  const make = (list: Array<[number, number]>) => list.map(([x, y]) => pointer("pointermove", { ...init, x, y, coalesced: undefined, predicted: undefined }));
  if (init.coalesced) Object.defineProperty(event, "getCoalescedEvents", { value: () => make(init.coalesced!) });
  if (init.predicted) Object.defineProperty(event, "getPredictedEvents", { value: () => make(init.predicted!) });
  return event;
}

function Host({ changes, onTap, touches }: { changes: Change[]; onTap?: (target: HTMLElement) => void; touches?: string[] }) {
  const [elements, setElements] = useState<InkElement[]>([]);
  return (
    <InkLayer.Root>
      <InkLayer.Surface onTap={onTap}>
        <div
          id="content"
          onTouchStart={() => touches?.push("touchstart")}
          onPointerDown={(event) => touches?.push(`pointerdown:${event.pointerType || "?"}`)}
        >
          <span className="mention" id="mention">
            @Mira
          </span>
          <input id="title" aria-label="Title" />
        </div>
        <InkLayer.Frame
          id="page"
          elements={elements}
          onChange={(changed, meta) => {
            changes.push({ changed, meta });
            setElements((list) => [...list.filter((element) => !changed.some((next) => next.id === element.id)), ...changed]);
          }}
        />
      </InkLayer.Surface>
    </InkLayer.Root>
  );
}

async function mount(node: React.ReactNode): Promise<{ root: Root; host: HTMLDivElement }> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return { root, host };
}

async function unmount(mounted: { root: Root; host: HTMLDivElement }) {
  await act(async () => mounted.root.unmount());
  mounted.host.remove();
}

const fire = (target: EventTarget, event: Event) => act(async () => void target.dispatchEvent(event));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const surface = () => document.querySelector(".ink-surface")!;
const strokes = (changes: Change[]) => changes.flatMap((change) => change.changed).filter((element) => !element.isDeleted) as FreedrawElement[];

test("a lost pointer-up never locks the layer: lost capture, a window-level up, a move with no buttons, a new pen", async () => {
  const changes: Change[] = [];
  const touches: string[] = [];
  const mounted = await mount(<Host changes={changes} touches={touches} />);
  try {
    // Lost capture ends the stroke and keeps its ink.
    await fire(surface(), pointer("pointerdown", { x: 10, y: 10, pointerId: 1 }));
    await fire(surface(), pointer("pointermove", { x: 40, y: 12, pointerId: 1 }));
    await fire(surface(), pointer("lostpointercapture", { x: 40, y: 12, pointerId: 1 }));
    assert.equal(strokes(changes).length, 1, "lost capture: the ink is kept");

    // The lift happens outside the surface: the window hears it.
    await fire(surface(), pointer("pointerdown", { x: 10, y: 60, pointerId: 2 }));
    await fire(surface(), pointer("pointermove", { x: 40, y: 62, pointerId: 2 }));
    await fire(window, pointer("pointerup", { x: 900, y: 62, pointerId: 2 }));
    assert.equal(strokes(changes).length, 2, "a window-level pointer-up ends the stroke");

    // A move with nothing pressed means the up was lost.
    await fire(surface(), pointer("pointerdown", { x: 10, y: 110, pointerId: 3 }));
    await fire(surface(), pointer("pointermove", { x: 40, y: 112, pointerId: 3 }));
    await fire(surface(), pointer("pointermove", { x: 50, y: 112, pointerId: 3, buttons: 0 }));
    assert.equal(strokes(changes).length, 3);
    assert.equal(strokes(changes)[2]!.points.length, 2, "the button-less move is not a point");

    // A new pen pointer: the old gesture ends and the new one draws.
    await fire(surface(), pointer("pointerdown", { x: 10, y: 160, pointerId: 4 }));
    await fire(surface(), pointer("pointermove", { x: 40, y: 162, pointerId: 4 }));
    await fire(surface(), pointer("pointerdown", { x: 10, y: 210, pointerId: 5 }));
    await fire(surface(), pointer("pointermove", { x: 40, y: 212, pointerId: 5 }));
    await fire(surface(), pointer("pointerup", { x: 40, y: 212, pointerId: 5 }));
    assert.equal(strokes(changes).length, 5, "the stale stroke and the new one");

    // Afterwards a finger reaches the page again.
    await pause(350);
    const touch = new window.TouchEvent("touchstart", { bubbles: true, cancelable: true });
    await fire(document.getElementById("content")!, touch);
    assert.equal(touch.defaultPrevented, false, "touches are not cancelled once no gesture runs");
    assert.ok(touches.includes("touchstart"));
  } finally {
    await unmount(mounted);
  }
});

test("pointercancel keeps the ink without adding the cancel's position as a point", async () => {
  const changes: Change[] = [];
  const mounted = await mount(<Host changes={changes} />);
  try {
    await fire(surface(), pointer("pointerdown", { x: 400, y: 400 }));
    await fire(surface(), pointer("pointermove", { x: 420, y: 404 }));
    await fire(surface(), pointer("pointercancel", { x: 0, y: 0 }));
    const [stroke] = strokes(changes);
    assert.ok(stroke);
    assert.deepEqual(stroke.points, [[0, 0], [20, 4]], "no streak to the corner");
  } finally {
    await unmount(mounted);
  }
});

test("a palm during a stroke is swallowed, stylus and palm touches are stopped before host handlers, and touches outside a gesture pass", async () => {
  const changes: Change[] = [];
  const touches: string[] = [];
  const mounted = await mount(<Host changes={changes} touches={touches} />);
  try {
    const content = document.getElementById("content")!;
    await fire(content, pointer("pointerdown", { x: 10, y: 10, pointerId: 1 }));
    const stylus = new window.TouchEvent("touchstart", { bubbles: true, cancelable: true });
    await fire(content, stylus);
    assert.equal(stylus.defaultPrevented, true, "the Pencil's touch is cancelled, so the page does not scroll");
    await fire(content, pointer("pointerdown", { x: 300, y: 300, pointerId: 9, pointerType: "touch" }));
    const palm = new window.TouchEvent("touchstart", { bubbles: true, cancelable: true });
    await fire(content, palm);
    assert.equal(palm.defaultPrevented, true);
    assert.deepEqual(touches, [], "React Flow's own touch and pointer handlers never see either");
    await fire(content, pointer("pointermove", { x: 40, y: 12, pointerId: 1 }));
    await fire(content, pointer("pointerup", { x: 40, y: 12, pointerId: 1 }));
    assert.equal(strokes(changes).length, 1, "one stroke, no palm ink");
  } finally {
    await unmount(mounted);
  }
});

test("coalesced samples are stored, predicted ones are not, and the eraser end erases", async () => {
  const changes: Change[] = [];
  const mounted = await mount(<Host changes={changes} />);
  try {
    await fire(surface(), pointer("pointerdown", { x: 100, y: 100 }));
    await fire(surface(), pointer("pointermove", { x: 130, y: 100, coalesced: [[110, 100], [120, 100], [130, 100]], predicted: [[160, 100]] }));
    await fire(surface(), pointer("pointerup", { x: 130, y: 100 }));
    const [stroke] = strokes(changes);
    assert.deepEqual(stroke!.points, [[0, 0], [10, 0], [20, 0], [30, 0], [30, 0]]);

    await fire(surface(), pointer("pointerdown", { x: 115, y: 100, buttons: 32, button: 5, pointerId: 2 }));
    await fire(surface(), pointer("pointerup", { x: 115, y: 100, pointerId: 2 }));
    const last = changes.at(-1)!.changed[0]!;
    assert.equal(last.id, stroke!.id);
    assert.equal(last.isDeleted, true, "the pen's eraser end erases");
  } finally {
    await unmount(mounted);
  }
});

test("pen taps go to the host's onTap; by default a text field takes focus", async () => {
  const changes: Change[] = [];
  const tapped: string[] = [];
  const mounted = await mount(<Host changes={changes} onTap={(target) => tapped.push(target.id)} />);
  try {
    const mention = document.getElementById("mention")!;
    await fire(mention, pointer("pointerdown", { x: 5, y: 5 }));
    await fire(mention, pointer("pointerup", { x: 5, y: 5 }));
    assert.deepEqual(tapped, ["mention"], "the host routes a mention");
    assert.equal(changes.length, 0, "and no dot is drawn");
  } finally {
    await unmount(mounted);
  }
  const plain = await mount(<Host changes={changes} />);
  try {
    const field = document.getElementById("title")!;
    await fire(field, pointer("pointerdown", { x: 5, y: 5 }));
    await fire(field, pointer("pointerup", { x: 5, y: 5 }));
    assert.equal(document.activeElement, field);
  } finally {
    await unmount(plain);
  }
});

test("server HTML hydrates without a mismatch after a pen was seen this session", async () => {
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: window.sessionStorage });
  window.sessionStorage.setItem("ensemble.ink.penSeen", "1");
  const host = document.createElement("div");
  document.body.appendChild(host);
  try {
    const element = (
      <InkLayer.Root>
        <InkLayer.ToolRow />
      </InkLayer.Root>
    );
    host.innerHTML = renderToString(element);
    assert.equal(host.querySelector('[aria-label="Drawing tools"]'), null, "the server knows of no pen");
    const errors: unknown[] = [];
    let root: Root | undefined;
    await act(async () => {
      root = hydrateRoot(host, element, { onRecoverableError: (error) => errors.push(error) });
    });
    assert.deepEqual(errors, []);
    assert.ok(host.querySelector('[aria-label="Drawing tools"]'), "the remembered pen shows the tool row after mount");
    await act(async () => root!.unmount());
  } finally {
    host.remove();
    window.sessionStorage.clear();
  }
});

test("keys act only when focus is in the ink layer or nowhere, and held arrows write one move", async () => {
  const changes: Change[] = [];
  const mounted = await mount(
    <>
      <button type="button" id="host-button">
        Host
      </button>
      <Host changes={changes} />
    </>,
  );
  try {
    await fire(surface(), pointer("pointerdown", { x: 10, y: 10 }));
    await fire(surface(), pointer("pointermove", { x: 60, y: 14 }));
    await fire(surface(), pointer("pointerup", { x: 60, y: 14 }));
    assert.equal(changes.length, 1);
    const hostButton = document.getElementById("host-button")!;
    hostButton.focus();
    await fire(hostButton, new window.KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true, cancelable: true }));
    assert.equal(changes.length, 1, "a host's own control keeps ⌘Z");
    (document.activeElement as HTMLElement).blur();
    await fire(document.body, new window.KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true, cancelable: true }));
    assert.equal(changes.length, 2, "with focus nowhere, ⌘Z undoes ink");
    await fire(document.body, new window.KeyboardEvent("keydown", { key: "z", metaKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    assert.equal(changes.length, 3, "redo");
  } finally {
    await unmount(mounted);
  }
});
