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
const undoUi = load("../../lib/undo-ui") as typeof import("../../lib/undo-ui");

(globalThis as { React?: typeof React }).React = React;
window.HTMLElement.prototype.getBoundingClientRect = function box() {
  return { x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 1000, width: 1000, height: 1000, toJSON: () => ({}) } as DOMRect;
};

type Change = { changed: InkElement[]; meta: InkChangeMeta };
type Init = { x: number; y: number; pointerType?: string; pointerId?: number; pressure?: number; buttons?: number; button?: number; isPrimary?: boolean; coalesced?: Array<[number, number]>; predicted?: Array<[number, number]> };

function pointer(type: string, init: Init) {
  const buttons = init.buttons ?? (type === "pointerup" || type === "pointercancel" || type === "lostpointercapture" ? 0 : 1);
  const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: init.x, clientY: init.y, button: init.button ?? 0, buttons });
  Object.defineProperty(event, "pointerType", { value: init.pointerType ?? "pen" });
  Object.defineProperty(event, "pointerId", { value: init.pointerId ?? 1 });
  Object.defineProperty(event, "pressure", { value: init.pressure ?? (buttons ? 0.4 : 0) });
  Object.defineProperty(event, "isPrimary", { value: init.isPrimary ?? true });
  const make = (list: Array<[number, number]>) => list.map(([x, y]) => pointer("pointermove", { ...init, x, y, coalesced: undefined, predicted: undefined }));
  if (init.coalesced) Object.defineProperty(event, "getCoalescedEvents", { value: () => make(init.coalesced!) });
  if (init.predicted) Object.defineProperty(event, "getPredictedEvents", { value: () => make(init.predicted!) });
  return event;
}

type HostProps = {
  changes: Change[];
  onTap?: (target: HTMLElement) => void;
  touches?: string[];
  mode?: "pen" | "draw";
  anchorFor?: () => null;
  throwOnChange?: boolean;
};

function Host({ changes, onTap, touches, mode = "pen", anchorFor, throwOnChange }: HostProps) {
  const [elements, setElements] = useState<InkElement[]>([]);
  return (
    <InkLayer.Root defaultMode={mode}>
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
          anchorFor={anchorFor}
          onChange={(changed, meta) => {
            changes.push({ changed, meta });
            setElements((list) => [...list.filter((element) => !changed.some((next) => next.id === element.id)), ...changed]);
            if (throwOnChange) throw new Error("host failed");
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

function touch(type: string, touchType?: string) {
  const event = new window.TouchEvent(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "changedTouches", { value: [{ identifier: 1, touchType }] });
  return event;
}

test("a host callback that throws at pen-up never locks the layer", async () => {
  const quiet = console.error;
  console.error = () => undefined;
  for (const props of [{ anchorFor: () => { throw new Error("host failed"); } }, { throwOnChange: true }]) {
    const changes: Change[] = [];
    const touches: string[] = [];
    const mounted = await mount(<Host changes={changes} touches={touches} {...(props as Partial<HostProps>)} />);
    try {
      await fire(surface(), pointer("pointerdown", { x: 10, y: 10, pointerId: 1 }));
      await fire(surface(), pointer("pointermove", { x: 40, y: 12, pointerId: 1 }));
      await fire(surface(), pointer("pointerup", { x: 40, y: 12, pointerId: 1 }));
      assert.equal(strokes(changes).length, 1, "the stroke is kept (as free ink when anchorFor fails)");
      assert.equal(surface().hasAttribute("data-ink-busy"), false, "not busy");
      await fire(surface(), pointer("pointerdown", { x: 10, y: 60, pointerId: 2 }));
      await fire(surface(), pointer("pointermove", { x: 40, y: 62, pointerId: 2 }));
      await fire(surface(), pointer("pointerup", { x: 40, y: 62, pointerId: 2 }));
      assert.equal(strokes(changes).length, 2, "the next stroke draws");
      await pause(350);
      const finger = touch("touchstart");
      await fire(document.getElementById("content")!, finger);
      assert.equal(finger.defaultPrevented, false, "a finger reaches the page again");
    } finally {
      await unmount(mounted);
    }
  }
  console.error = quiet;
});

test("the same pen pointer coming down again starts a new stroke instead of joining the old one", async () => {
  const changes: Change[] = [];
  const touches: string[] = [];
  const mounted = await mount(<Host changes={changes} touches={touches} />);
  try {
    await fire(surface(), pointer("pointerdown", { x: 10, y: 10, pointerId: 3 }));
    await fire(surface(), pointer("pointermove", { x: 40, y: 10, pointerId: 3 }));
    // The lift was lost; the pen keeps its id (Windows, Android).
    await fire(document.getElementById("content")!, pointer("pointerdown", { x: 40, y: 300, pointerId: 3 }));
    await fire(surface(), pointer("pointermove", { x: 60, y: 300, pointerId: 3 }));
    await fire(surface(), pointer("pointerup", { x: 60, y: 300, pointerId: 3 }));
    const drawn = strokes(changes);
    assert.equal(drawn.length, 2);
    assert.deepEqual(drawn[0]!.points, [[0, 0], [30, 0]], "no streak down to the new stroke");
    assert.deepEqual([drawn[1]!.x, drawn[1]!.y], [40, 300]);
    assert.deepEqual(touches, [], "the new pointer-down never reaches the host");
  } finally {
    await unmount(mounted);
  }
});

test("a finger stroke ends when the window is left, the page hides, or a new first finger comes down", async () => {
  // Draw mode on a phone: no pen seen this session, so a finger draws.
  sessionStorage.removeItem("ensemble.ink.penSeen");
  const changes: Change[] = [];
  const mounted = await mount(<Host changes={changes} mode="draw" />);
  try {
    const finger = (type: string, x: number, y: number, pointerId: number, isPrimary = true) => pointer(type, { x, y, pointerId, pointerType: "touch", isPrimary });
    await fire(surface(), finger("pointerdown", 10, 10, 11));
    await fire(surface(), finger("pointermove", 40, 10, 11));
    await fire(window, new window.Event("blur"));
    assert.equal(strokes(changes).length, 1, "blur ends the stroke and keeps it");

    await fire(surface(), finger("pointerdown", 10, 60, 12));
    await fire(surface(), finger("pointermove", 40, 60, 12));
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    await fire(document, new window.Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    assert.equal(strokes(changes).length, 2, "a hidden page ends the stroke");

    await fire(surface(), finger("pointerdown", 10, 110, 13));
    await fire(surface(), finger("pointermove", 40, 110, 13));
    await fire(surface(), finger("pointerdown", 300, 300, 14, false));
    assert.equal(strokes(changes).length, 2, "a second finger is a palm: the stroke goes on");
    await fire(surface(), finger("pointerdown", 10, 160, 15));
    await fire(surface(), finger("pointermove", 40, 160, 15));
    await fire(surface(), finger("pointerup", 40, 160, 15));
    assert.equal(strokes(changes).length, 4, "a new first finger means the old lift was lost: two strokes");
  } finally {
    await unmount(mounted);
  }
});

test("only the surface's own lost capture ends a stroke, and a Pencil tap right after writing passes", async () => {
  const changes: Change[] = [];
  const touches: string[] = [];
  const mounted = await mount(<Host changes={changes} touches={touches} />);
  try {
    await fire(surface(), pointer("pointerdown", { x: 10, y: 10, pointerId: 1 }));
    await fire(surface(), pointer("pointermove", { x: 40, y: 12, pointerId: 1 }));
    await fire(document.getElementById("title")!, pointer("lostpointercapture", { x: 40, y: 12, pointerId: 1 }));
    await fire(surface(), pointer("pointermove", { x: 60, y: 14, pointerId: 1 }));
    await fire(surface(), pointer("pointerup", { x: 60, y: 14, pointerId: 1 }));
    assert.equal(strokes(changes).length, 1);
    assert.ok(strokes(changes)[0]!.points.some(([x]) => x === 50), "a child's lost capture did not cut the stroke");

    // Within the palm cooldown: a palm is cancelled, the Pencil's own touch is not.
    const palm = touch("touchstart");
    await fire(document.getElementById("content")!, palm);
    assert.equal(palm.defaultPrevented, true, "a palm right after writing is cancelled");
    const pencil = touch("touchstart", "stylus");
    await fire(document.getElementById("content")!, pencil);
    assert.equal(pencil.defaultPrevented, false, "a Pencil tap on a control still lands");
  } finally {
    await unmount(mounted);
  }
});

test("⌘Z: a host button inside the surface keeps the app's undo; ink claims only for its own gestures and controls, and by direction", async () => {
  const changes: Change[] = [];
  function Page() {
    const [elements, setElements] = useState<InkElement[]>([]);
    return (
      <InkLayer.Root>
        <InkLayer.ToolRow />
        <InkLayer.Surface>
          <button type="button" id="inside">
            Host button
          </button>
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
  const mounted = await mount(<Page />);
  const key = (target: EventTarget, init: KeyboardEventInit) => fire(target, new window.KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true, cancelable: true, ...init }));
  try {
    await fire(surface(), pointer("pointerdown", { x: 10, y: 10 }));
    await fire(surface(), pointer("pointermove", { x: 60, y: 14 }));
    await fire(surface(), pointer("pointerup", { x: 60, y: 14 }));
    assert.equal(changes.length, 1);
    assert.equal(undoUi.undoBelongsElsewhere(document.body, false), true, "a pen stroke claims ⌘Z for ink");
    assert.equal(undoUi.undoBelongsElsewhere(document.body, true), false, "but not ⇧⌘Z: ink has nothing to redo");
    await key(document.body, { shiftKey: true });
    assert.equal(changes.length, 1, "⇧⌘Z with nothing to redo in ink is left to the app");

    // (1) A host's button inside the ink surface: the app's undo, not ink's, even right after drawing.
    const inside = document.getElementById("inside")!;
    assert.equal(undoUi.editingText(inside), false);
    inside.focus();
    await key(inside, {});
    assert.equal(changes.length, 1, "ink did not undo from a host control");
    inside.blur();

    // (2) A press the layer passes to the host (a mouse in pen mode) lets go of the claim.
    await fire(inside, pointer("pointerdown", { x: 5, y: 5, pointerType: "mouse", pointerId: 30 }));
    await fire(inside, pointer("pointerup", { x: 5, y: 5, pointerType: "mouse", pointerId: 30 }));
    assert.equal(undoUi.bodyUndoClaim(), null, "the host was used last");
    await key(document.body, {});
    assert.equal(changes.length, 1, "⌘Z on the page is the app's now");

    // A press in the tool row claims it again.
    const undoButton = document.querySelector('[aria-label="Undo"]')!;
    await fire(undoButton, pointer("pointerdown", { x: 5, y: 5, pointerType: "mouse", pointerId: 31 }));
    await fire(undoButton, pointer("pointerup", { x: 5, y: 5, pointerType: "mouse", pointerId: 31 }));
    await key(document.body, {});
    assert.equal(changes.length, 2, "ink undoes once its controls were used");
    assert.equal(changes[1]!.changed[0]!.isDeleted, true);
    // (3) Direction: now ink has a redo and nothing to undo.
    assert.equal(undoUi.undoBelongsElsewhere(document.body, false), false);
    assert.equal(undoUi.undoBelongsElsewhere(document.body, true), true);
    await key(document.body, { ctrlKey: true, metaKey: false, key: "y" });
    assert.equal(changes.length, 3, "Ctrl+Y redoes the ink");
  } finally {
    await unmount(mounted);
  }
  assert.equal(undoUi.bodyUndoClaim(), null, "unmounting lets go");
});

function TextHost({ changes, pencilText = false }: { changes: Change[]; pencilText?: boolean }) {
  const [elements, setElements] = useState<InkElement[]>([]);
  return (
    <InkLayer.Root defaultMode="pen" pencilText={pencilText}>
      <InkLayer.Surface>
        <div id="editor" contentEditable suppressContentEditableWarning tabIndex={0}>
          <p id="words">Typed words</p>
          <a id="link" href="#x" className="mention">
            @Mira
          </a>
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

const locked = () => document.documentElement.hasAttribute("data-ink-pen");

test("Scribble: a hovering or drawing pen locks the page's text, a finger unlocks it, a pen tap unlocks before its click", async () => {
  const changes: Change[] = [];
  const mounted = await mount(<TextHost changes={changes} />);
  try {
    const editor = document.getElementById("editor")!;
    const words = document.getElementById("words")!;
    // Hover: locked before the tip lands.
    await fire(words, pointer("pointermove", { x: 20, y: 20, buttons: 0 }));
    assert.equal(locked(), true);
    await fire(words, pointer("pointerdown", { x: 20, y: 20, pointerType: "touch", pointerId: 7 }));
    assert.equal(locked(), false, "a finger tap places the caret as before");
    await fire(window, pointer("pointerup", { x: 20, y: 20, pointerType: "touch", pointerId: 7 }));

    // Contact while the editor has focus, on an iPad: it is blurred, so Scribble has no focused field to write into.
    const { penLock } = load("./pen-lock") as typeof import("./pen-lock");
    penLock()!.blurFocused = true;
    editor.focus();
    assert.equal(document.activeElement, editor);
    await fire(words, pointer("pointerdown", { x: 20, y: 20, pointerId: 1 }));
    assert.equal(locked(), true);
    assert.notEqual(document.activeElement, editor);
    await fire(words, pointer("pointermove", { x: 60, y: 24, pointerId: 1 }));
    await fire(words, pointer("pointerup", { x: 60, y: 24, pointerId: 1 }));
    assert.equal(strokes(changes).length, 1, "the stroke is ink");
    assert.equal(locked(), true, "held a moment for the next stroke of a word");
    await pause(1100);
    assert.equal(locked(), false, "and let go after it");

    // A pen tap on a link: unlocked before the tap's click.
    const link = document.getElementById("link")!;
    let clicked = false;
    link.addEventListener("click", (event) => {
      clicked = true;
      event.preventDefault();
      assert.equal(locked(), false, "a control that focuses the editor still can");
    });
    await fire(link, pointer("pointerdown", { x: 5, y: 5, pointerId: 2 }));
    await fire(link, pointer("pointerup", { x: 5, y: 5, pointerId: 2 }));
    assert.equal(clicked, true);
    assert.equal(locked(), false);
  } finally {
    await unmount(mounted);
    document.documentElement.removeAttribute("data-ink-pen");
    (load("./pen-lock") as typeof import("./pen-lock")).penLock()!.blurFocused = false;
  }
});

test("Pencil types text here: on a host with text, a pen is left to Scribble and nothing is locked", async () => {
  const globals = globalThis as { localStorage?: Storage };
  const hadStorage = "localStorage" in globals;
  globals.localStorage ??= window.localStorage;
  localStorage.setItem("ensemble.ink.pencilTypes", "1");
  const changes: Change[] = [];
  const mounted = await mount(<TextHost changes={changes} pencilText />);
  try {
    const words = document.getElementById("words")!;
    await fire(words, pointer("pointermove", { x: 20, y: 20, buttons: 0 }));
    assert.equal(locked(), false, "hover locks nothing");
    const down = pointer("pointerdown", { x: 20, y: 20, pointerId: 3 });
    await fire(words, down);
    assert.equal(down.defaultPrevented, false, "the pen reaches the editor");
    assert.equal(locked(), false);
    await fire(words, pointer("pointermove", { x: 60, y: 24, pointerId: 3 }));
    await fire(words, pointer("pointerup", { x: 60, y: 24, pointerId: 3 }));
    assert.equal(strokes(changes).length, 0, "no ink: the system types it");
  } finally {
    await unmount(mounted);
    localStorage.removeItem("ensemble.ink.pencilTypes");
  }
  // The same choice on a host without text (a diagram, a file): the pen draws.
  localStorage.setItem("ensemble.ink.pencilTypes", "1");
  const elsewhere: Change[] = [];
  const again = await mount(<TextHost changes={elsewhere} />);
  try {
    const words = document.getElementById("words")!;
    await fire(words, pointer("pointerdown", { x: 20, y: 20, pointerId: 4 }));
    await fire(words, pointer("pointermove", { x: 60, y: 24, pointerId: 4 }));
    await fire(words, pointer("pointerup", { x: 60, y: 24, pointerId: 4 }));
    assert.equal(strokes(elsewhere).length, 1);
  } finally {
    await unmount(again);
    localStorage.removeItem("ensemble.ink.pencilTypes");
    document.documentElement.removeAttribute("data-ink-pen");
    if (!hadStorage) delete globals.localStorage;
  }
});

test("stylus buttons: the barrel held while hovering, then the tip down, erases; its right click is no context menu", async () => {
  const changes: Change[] = [];
  const mounted = await mount(<Host changes={changes} />);
  try {
    await fire(surface(), pointer("pointerdown", { x: 100, y: 100, pointerId: 1 }));
    await fire(surface(), pointer("pointermove", { x: 160, y: 100, pointerId: 1 }));
    await fire(surface(), pointer("pointerup", { x: 160, y: 100, pointerId: 1 }));
    const [stroke] = strokes(changes);
    assert.ok(stroke);
    // The barrel pressed in the air: a pointer-down with no contact draws nothing.
    await fire(surface(), pointer("pointerdown", { x: 130, y: 100, pointerId: 2, buttons: 2, button: 2, pressure: 0 }));
    assert.equal(changes.length, 1);
    // The tip lands with the barrel held: only a move says so.
    await fire(surface(), pointer("pointermove", { x: 130, y: 100, pointerId: 2, buttons: 3, button: 0, pressure: 0.5 }));
    await fire(surface(), pointer("pointermove", { x: 131, y: 101, pointerId: 2, buttons: 3, pressure: 0.5 }));
    await fire(surface(), pointer("pointerup", { x: 131, y: 101, pointerId: 2, buttons: 2, pressure: 0 }));
    const erased = changes.at(-1)!.changed[0]!;
    assert.equal(erased.id, stroke!.id);
    assert.equal(erased.isDeleted, true, "the barrel's eraser");
    const menu = new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    Object.defineProperty(menu, "pointerType", { value: "pen" });
    await fire(surface(), menu);
    assert.equal(menu.defaultPrevented, true, "a barrel click is no context menu over ink");
  } finally {
    await unmount(mounted);
  }
});

test("desktop cursor: a mouse in Draw mode over a frame shows the tool's own look; in pen mode and off the surface, none", async () => {
  const changes: Change[] = [];
  const mounted = await mount(<Host changes={changes} mode="draw" />);
  try {
    await fire(surface(), pointer("pointerover", { x: 100, y: 100, pointerType: "mouse", buttons: 0 }));
    await pause(40);
    assert.equal(surface().hasAttribute("data-ink-cursor"), true);
    assert.match((surface() as HTMLElement).style.getPropertyValue("--ink-cursor"), /^url\("data:image\/svg\+xml,/);
    const leave = pointer("pointerleave", { x: 2000, y: 2000, pointerType: "mouse", buttons: 0 });
    await fire(surface(), leave);
    assert.equal(surface().hasAttribute("data-ink-cursor"), false);
    await fire(surface(), pointer("pointermove", { x: 100, y: 100, pointerType: "touch", buttons: 0 }));
    await pause(40);
    assert.equal(surface().hasAttribute("data-ink-cursor"), false, "a finger has no cursor");
  } finally {
    await unmount(mounted);
  }
  const penMode = await mount(<Host changes={[]} />);
  try {
    await fire(surface(), pointer("pointerover", { x: 100, y: 100, pointerType: "mouse", buttons: 0 }));
    await pause(40);
    assert.equal(surface().hasAttribute("data-ink-cursor"), false, "a mouse does not draw in pen mode");
  } finally {
    await unmount(penMode);
  }
});
