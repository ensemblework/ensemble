import "../ui-test-dom";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { FreedrawElement, InkChangeMeta, InkElement, InkMode } from "./index";

const load = createRequire(import.meta.url);
load.extensions[".css"] = () => undefined;
const { InkLayer, useInk } = load("./index") as typeof import("./index");

(globalThis as { React?: typeof React }).React = React;
// jsdom lays nothing out. Give elements a box so frames have a hit area.
window.HTMLElement.prototype.getBoundingClientRect = function box() {
  return { x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 1000, width: 1000, height: 1000, toJSON: () => ({}) } as DOMRect;
};

type Change = { changed: InkElement[]; meta: InkChangeMeta };

function pointer(type: string, init: { x: number; y: number; pointerType: string; pointerId?: number; pressure?: number; buttons?: number; button?: number }) {
  const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: init.x, clientY: init.y, button: init.button ?? 0, buttons: init.buttons ?? (type === "pointerup" ? 0 : 1) });
  Object.defineProperty(event, "pointerType", { value: init.pointerType });
  Object.defineProperty(event, "pointerId", { value: init.pointerId ?? 1 });
  Object.defineProperty(event, "pressure", { value: init.pressure ?? (type === "pointerup" ? 0 : 0.4) });
  return event;
}

function Host({ changes, mode }: { changes: Change[]; mode?: InkMode }) {
  const [elements, setElements] = useState<InkElement[]>([]);
  const [current, setMode] = useState<InkMode>(mode ?? "pen");
  return (
    <InkLayer.Root mode={current} onModeChange={setMode}>
      <InkLayer.ToolRow />
      <DrawToggle />
      <InkLayer.Surface data-testid="surface">
        <a href="#linked" id="link">
          A link under the ink
        </a>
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

function DrawToggle() {
  const { mode, setMode } = useInk();
  return (
    <button type="button" id="draw" onClick={() => setMode(mode === "draw" ? "pen" : "draw")}>
      Draw
    </button>
  );
}

async function mount(node: React.ReactNode): Promise<{ root: Root; host: HTMLDivElement }> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return { root, host };
}

async function stroke(surface: Element, pointerType: string, points: Array<[number, number]>, pointerId = 1) {
  const [first, ...rest] = points;
  await act(async () => {
    surface.dispatchEvent(pointer("pointerdown", { x: first![0], y: first![1], pointerType, pointerId }));
  });
  for (const [x, y] of rest) {
    await act(async () => {
      surface.dispatchEvent(pointer("pointermove", { x, y, pointerType, pointerId }));
    });
  }
  const last = points[points.length - 1]!;
  await act(async () => {
    surface.dispatchEvent(pointer("pointerup", { x: last[0], y: last[1], pointerType, pointerId }));
  });
}

test("no stylus chrome until a pen touches; then the pen draws, and touch and mouse are left to the page", async () => {
  const changes: Change[] = [];
  const mounted = await mount(<Host changes={changes} />);
  try {
    const surface = document.querySelector(".ink-surface")!;
    assert.equal(document.querySelector('[role="toolbar"][aria-label="Drawing tools"]'), null, "no tool row before a pen");

    await stroke(surface, "mouse", [[10, 10], [40, 40]]);
    await stroke(surface, "touch", [[10, 10], [40, 40]], 2);
    assert.equal(changes.length, 0, "mouse and finger do not draw without Draw");

    await stroke(surface, "pen", [[20, 20], [30, 24], [45, 30], [60, 32]], 3);
    assert.ok(document.querySelector('[role="toolbar"][aria-label="Drawing tools"]'), "the tool row appears after a pen");
    assert.equal(changes.length, 1);
    const element = changes[0]!.changed[0] as FreedrawElement;
    assert.equal(element.type, "freedraw");
    assert.deepEqual(changes[0]!.meta, { input: "pen" });
    assert.equal(element.pressures.length, 5, "down, three moves, and the pointer-up point");
    assert.equal(element.simulatePressure, false);
    assert.ok(document.querySelector(`[data-ink-id="${element.id}"]`), "the committed stroke is drawn");

    await stroke(surface, "touch", [[100, 100], [150, 150]], 4);
    assert.equal(changes.length, 1, "after a pen, a finger never draws");

    const link = document.getElementById("link")!;
    let clicks = 0;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      clicks += 1;
    });
    await stroke(link, "pen", [[5, 5], [40, 9], [80, 12]], 5);
    await act(async () => {
      link.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    });
    assert.equal(clicks, 0, "the click after a pen stroke does not follow the link under it");
    assert.equal(changes.length, 2);

    await stroke(link, "pen", [[5, 5], [6, 6]], 6);
    assert.equal(clicks, 1, "a pen tap on a link clicks it");
    assert.equal(changes.length, 2, "and leaves no dot");

    const text = document.createElement("span");
    text.textContent = "plain words";
    surface.appendChild(text);
    await stroke(text, "pen", [[300, 300], [300, 300]], 7);
    assert.equal(changes.length, 3, "a pen tap on plain text is a dot");
    assert.equal((changes[2]!.changed[0] as FreedrawElement).points.length, 2);
  } finally {
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
  }
});

test("Draw mode lets a mouse draw; eraser, undo and redo work from the tool row", async () => {
  const changes: Change[] = [];
  const mounted = await mount(<Host changes={changes} />);
  try {
    const surface = document.querySelector(".ink-surface")!;
    await act(async () => (document.getElementById("draw") as HTMLButtonElement).click());
    assert.ok(document.querySelector('[aria-label="Drawing tools"]'), "Draw shows the tool row without a pen");
    assert.ok(Array.from(document.querySelectorAll("button")).some((button) => button.textContent === "Done"));
    assert.equal(document.querySelector('[aria-label="Draw with finger"]'), null, "the finger switch is pen chrome");

    await stroke(surface, "mouse", [[10, 50], [60, 50], [110, 52]]);
    assert.equal(changes.length, 1);
    assert.deepEqual(changes[0]!.meta, { input: "pointer" });
    const drawn = changes[0]!.changed[0] as FreedrawElement;
    assert.equal(drawn.simulatePressure, true, "a mouse has no pressure");

    await act(async () => (document.querySelector('[aria-label="Highlighter"]') as HTMLButtonElement).click());
    await stroke(surface, "mouse", [[10, 120], [120, 120]]);
    const highlight = changes[1]!.changed[0] as FreedrawElement;
    assert.equal(highlight.opacity, 40);
    assert.equal(highlight.customData?.ensemble?.role, "highlighter");
    assert.ok(highlight.pressures.every((pressure) => pressure === 0.5), "constant pressure");

    await act(async () => (document.querySelector('[aria-label="Eraser"]') as HTMLButtonElement).click());
    await stroke(surface, "mouse", [[60, 40], [60, 60]]);
    assert.equal(changes.length, 3);
    assert.equal(changes[2]!.changed[0]!.id, drawn.id);
    assert.equal(changes[2]!.changed[0]!.isDeleted, true);
    assert.equal(document.querySelector(`[data-ink-id="${drawn.id}"]`), null);

    await act(async () => (document.querySelector('[aria-label="Undo"]') as HTMLButtonElement).click());
    assert.equal(changes[3]!.changed[0]!.isDeleted, false);
    assert.ok(document.querySelector(`[data-ink-id="${drawn.id}"]`), "undo brings the erased stroke back");
    await act(async () => (document.querySelector('[aria-label="Redo"]') as HTMLButtonElement).click());
    assert.equal(changes[4]!.changed[0]!.isDeleted, true);

    await act(async () => window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" })));
    assert.equal(document.querySelector('[aria-label="Drawing tools"]'), null, "Escape leaves Draw mode; no pen, so no tool row");
  } finally {
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
  }
});

test("every stroke in view is drawn, past the path cache's 3,000, and ink appears in batches as paths are made", async () => {
  const { keysBetween, newFreedraw } = await import("@ensemble/drawing");
  const count = 3_300;
  const keys = keysBetween(null, null, count);
  // Small strokes on a 60 × 55 grid inside the 1024 × 768 window: all of them in the draw region.
  const elements = keys.map((index, i) =>
    newFreedraw({ id: `s${i}`, index, x: (i % 60) * 16 + 4, y: Math.floor(i / 60) * 12 + 4, points: [[0, 0], [6, 2], [10, 1]], pressures: [0.3, 0.5, 0.4], strokeWidth: 0.5 }),
  );
  const mounted = await mount(
    <InkLayer.Root>
      <InkLayer.Surface>
        <InkLayer.Frame id="dense" elements={elements} />
      </InkLayer.Surface>
    </InkLayer.Root>,
  );
  try {
    const drawn = () => document.querySelectorAll("path[data-ink-id]").length;
    const seen = new Set<number>();
    const deadline = Date.now() + 15_000;
    while (drawn() < count && Date.now() < deadline) {
      seen.add(drawn());
      await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    }
    assert.equal(drawn(), count, "every stroke in view drawn; none pushed out of the cache by the next");
    assert.ok([...seen].filter((n) => n > 0 && n < count).length >= 2, `drawn in batches as paths are ready (${[...seen].join(", ")})`);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
    assert.equal(drawn(), count, "and they stay drawn");
  } finally {
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
  }
});

test("a stroke just written on a dense page is drawn in the same render, even when the render's slice is spent", async () => {
  const { keysBetween, newFreedraw } = await import("@ensemble/drawing");
  const count = 1_200;
  const keys = keysBetween(null, null, count + 1);
  const make = (i: number) =>
    newFreedraw({ id: `d${i}`, index: keys[i]!, x: (i % 60) * 16 + 4, y: Math.floor(i / 60) * 12 + 4, points: [[0, 0], [6, 2], [10, 1]], pressures: [0.3, 0.5, 0.4], strokeWidth: 0.5 });
  const elements = Array.from({ length: count }, (_, i) => make(i));
  const view = (list: typeof elements) => (
    <InkLayer.Root>
      <InkLayer.Surface>
        <InkLayer.Frame id="newest" elements={list} />
      </InkLayer.Surface>
    </InkLayer.Root>
  );
  const mounted = await mount(view(elements));
  const realNow = performance.now.bind(performance);
  try {
    const drawn = () => document.querySelectorAll("path[data-ink-id]").length;
    const deadline = Date.now() + 15_000;
    while (drawn() < count && Date.now() < deadline) await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    assert.equal(drawn(), count);
    // A slow device: every clock read is 10 ms later, so the walk's slice is spent before it starts.
    let skew = 0;
    performance.now = () => realNow() + (skew += 10);
    const written = { ...make(count), x: 300, y: 200 };
    await act(async () => mounted.root.render(view([...elements, written])));
    performance.now = realNow;
    assert.ok(document.querySelector(`path[data-ink-id="${written.id}"]`), "drawn at once, not a frame and a second walk later");
  } finally {
    performance.now = realNow;
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
  }
});

test("in a dark app the tool row shows a light page's swatches as that page draws them", async () => {
  const before = document.documentElement.dataset.theme;
  document.documentElement.dataset.theme = "dark";
  const changes: Change[] = [];
  const mounted = await mount(
    <InkLayer.Root defaultMode="draw">
      <InkLayer.ToolRow />
      <InkLayer.Surface>
        <InkLayer.Frame id="pdf-1" scheme="light" elements={[]} onChange={(changed, meta) => changes.push({ changed, meta })} />
      </InkLayer.Surface>
    </InkLayer.Root>,
  );
  try {
    const black = () => document.querySelector('[aria-label="Black"] .ink-dot')?.getAttribute("style") ?? "";
    assert.match(black(), /rgb\(30, 30, 30\)|#1e1e1e/i, "black stays black on a light page, not the dark theme's grey");
    await stroke(document.querySelector(".ink-surface")!, "mouse", [[10, 10], [60, 12]]);
    assert.equal(changes.length, 1);
    assert.equal((changes[0]!.changed[0] as FreedrawElement).strokeColor, "#1e1e1e");
    assert.match(black(), /rgb\(30, 30, 30\)|#1e1e1e/i);
  } finally {
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
    if (before === undefined) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = before;
  }
});

test("the tool row's swatches follow a light frame that mounts after it", async () => {
  const before = document.documentElement.dataset.theme;
  document.documentElement.dataset.theme = "dark";
  const tree = (pdf: boolean) => (
    <InkLayer.Root defaultMode="draw">
      <InkLayer.ToolRow />
      <InkLayer.Surface>{pdf ? <InkLayer.Frame id="pdf-1" scheme="light" elements={[]} /> : null}</InkLayer.Surface>
    </InkLayer.Root>
  );
  const mounted = await mount(tree(false));
  try {
    const black = () => document.querySelector('[aria-label="Black"] .ink-dot')?.getAttribute("style") ?? "";
    assert.doesNotMatch(black(), /rgb\(30, 30, 30\)|#1e1e1e/i, "no frame yet: the dark app's colours");
    await act(async () => mounted.root.render(tree(true)));
    assert.match(black(), /rgb\(30, 30, 30\)|#1e1e1e/i, "the light page mounted: its colours");
  } finally {
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
    if (before === undefined) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = before;
  }
});

test("a frameFor that throws hides its ink without listing it as lost", async () => {
  const { anchorElement, newFreedraw } = await import("@ensemble/drawing");
  const quiet = console.error;
  console.error = () => undefined;
  const element = anchorElement(newFreedraw({ id: "on-node", x: 0, y: 0, points: [[0, 0], [20, 4]], pressures: [] }), { kind: "node", id: "n1", w: 100, h: 50 }, { x: 0, y: 0, w: 100, h: 50 }, { x: 5, y: 5 });
  let lost: (frameId: string) => readonly InkElement[] = () => [];
  function Bridge() {
    lost = useInk().lostElements;
    return null;
  }
  const mounted = await mount(
    <InkLayer.Root>
      <Bridge />
      <InkLayer.Surface>
        <InkLayer.Frame
          id="d"
          elements={[element]}
          frameFor={() => {
            throw new Error("host failed");
          }}
        />
      </InkLayer.Surface>
    </InkLayer.Root>,
  );
  try {
    assert.equal(document.querySelector('[data-ink-id="on-node"]'), null, "not drawn");
    assert.equal(lost("d").length, 0, "and not called lost");
  } finally {
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
    console.error = quiet;
  }
});

test("over a light page in a dark app, width samples use the row's own foreground and black gets a ring", async () => {
  const before = document.documentElement.dataset.theme;
  document.documentElement.dataset.theme = "dark";
  const mounted = await mount(
    <InkLayer.Root defaultMode="draw">
      <InkLayer.ToolRow />
      <InkLayer.Surface>
        <InkLayer.Frame id="pdf-1" scheme="light" elements={[]} />
      </InkLayer.Surface>
    </InkLayer.Root>,
  );
  try {
    const fills = [...document.querySelectorAll(".ink-width .ink-sample path")].map((path) => path.getAttribute("fill"));
    assert.ok(fills.length > 0);
    assert.ok(fills.every((fill) => fill === "currentColor"), `black ink on the dark row is drawn in the row's foreground (${fills.join(", ")})`);
    assert.ok(document.querySelector('[aria-label="Black"] .ink-dot')!.hasAttribute("data-faint"), "the black swatch gets the stronger ring");
    assert.ok(!document.querySelector('[aria-label="Blue"] .ink-dot')!.hasAttribute("data-faint"));
  } finally {
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
    if (before === undefined) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = before;
  }
  // In a light app with a light page, the samples keep the ink's colour.
  const light = await mount(
    <InkLayer.Root defaultMode="draw">
      <InkLayer.ToolRow />
      <InkLayer.Surface>
        <InkLayer.Frame id="pdf-1" scheme="light" elements={[]} />
      </InkLayer.Surface>
    </InkLayer.Root>,
  );
  try {
    const fills = [...document.querySelectorAll(".ink-width .ink-sample path")].map((path) => path.getAttribute("fill"));
    assert.ok(fills.every((fill) => fill === "#1e1e1e"), fills.join(", "));
  } finally {
    await act(async () => light.root.unmount());
    light.host.remove();
  }
});

test("with a host history, ink announces each step and the tool row's Undo and the keys are the host's", async () => {
  const changes: Change[] = [];
  const calls: string[] = [];
  let undoInk: (() => boolean | "refused") | null = null;
  function Bridge() {
    const ink = useInk();
    undoInk = ink.undoInk;
    return null;
  }
  function HostWithHistory() {
    const [elements, setElements] = useState<InkElement[]>([]);
    const [steps, setSteps] = useState(0);
    const [undone, setUndone] = useState(0);
    const history = React.useMemo(
      () => ({
        canUndo: steps > 0,
        canRedo: undone > 0,
        undo: () => {
          calls.push("host undo");
          setUndone((count) => count + 1);
        },
        redo: () => calls.push("host redo"),
        recorded: () => {
          calls.push("recorded");
          setSteps((count) => count + 1);
        },
      }),
      [steps, undone],
    );
    return (
      <InkLayer.Root defaultMode="draw" history={history}>
        <InkLayer.ToolRow />
        <Bridge />
        <InkLayer.Surface>
          <InkLayer.Frame
            id="diagram"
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
  const mounted = await mount(<HostWithHistory />);
  try {
    const surface = document.querySelector(".ink-surface")!;
    const undo = () => document.querySelector('[aria-label="Undo"]') as HTMLButtonElement;
    assert.equal(undo().disabled, true, "the host's history is empty");
    await stroke(surface, "mouse", [[10, 50], [60, 50], [110, 52]]);
    assert.deepEqual(calls, ["recorded"], "one stroke, one step on the host's stack");
    assert.equal(undo().disabled, false);
    await act(async () => undo().click());
    assert.deepEqual(calls, ["recorded", "host undo"], "the row's Undo asks the host");
    assert.equal(changes.length, 1, "the host decides whose step is next; the layer changed nothing yet");
    await act(async () => window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "z", ctrlKey: true, shiftKey: true })));
    assert.deepEqual(calls.at(-1), "host redo");
    let undone: boolean | "refused" = false;
    await act(async () => {
      undone = undoInk!();
    });
    assert.equal(undone, true);
    assert.equal(changes[1]!.changed[0]!.isDeleted, true, "undoInk takes the stroke back");
    assert.equal(calls.filter((call) => call === "recorded").length, 1, "an undo is not a new step");
    assert.equal(undoInk!(), false, "nothing of ink's own is left");
  } finally {
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
  }
});

test("a host part that holds the frame's sync gets an undo while the Frame is unmounted (useInkOutlet)", async () => {
  const { useInkOutlet } = load("./index") as typeof import("./index");
  const changes: Change[] = [];
  const outlet: Change[] = [];
  let ink: ReturnType<typeof useInk> | null = null;
  let showFrame: ((shown: boolean) => void) | null = null;
  function Body() {
    const [elements, setElements] = useState<InkElement[]>([]);
    const [shown, setShown] = useState(true);
    showFrame = setShown;
    ink = useInk();
    const send = (changed: InkElement[], meta: InkChangeMeta) => {
      setElements((list) => [...list.filter((element) => !changed.some((next) => next.id === element.id)), ...changed]);
      return meta;
    };
    useInkOutlet("page", (changed, meta) => outlet.push({ changed, meta: send(changed, meta) }));
    return (
      <InkLayer.Surface>
        {shown ? <InkLayer.Frame id="page" elements={elements} onChange={(changed, meta) => changes.push({ changed, meta: send(changed, meta) })} /> : null}
      </InkLayer.Surface>
    );
  }
  const mounted = await mount(
    <InkLayer.Root defaultMode="draw">
      <Body />
    </InkLayer.Root>,
  );
  try {
    await stroke(document.querySelector(".ink-surface")!, "mouse", [[10, 50], [60, 50], [110, 52]]);
    assert.equal(changes.length, 1);
    await act(async () => showFrame!(false));
    await act(async () => ink!.undo());
    assert.equal(ink!.canRedo, true);
    assert.equal(outlet.length, 1, "the undo went to the sync's holder");
    assert.equal(outlet[0]!.changed[0]!.isDeleted, true);
    assert.equal(changes.length, 1, "not to a Frame");
  } finally {
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
  }
});

test("the selection bar takes the first free place around the strokes, inside the frame, and covers nothing", () => {
  const { placeBar } = load("./selection-bar") as typeof import("./selection-bar");
  const size = { width: 54, height: 54 };
  const bounds = { left: 0, top: 0, right: 1000, bottom: 800 };
  const strokes = { left: 400, top: 300, right: 500, bottom: 340 };
  assert.deepEqual(placeBar(strokes, size, bounds, []), { left: 423, top: 236 }, "above, centred");
  const blockAbove = { left: 380, top: 200, right: 520, bottom: 290 };
  assert.deepEqual(placeBar(strokes, size, bounds, [blockAbove]), { left: 423, top: 350 }, "below when a block is above");
  const blockBelow = { left: 380, top: 345, right: 505, bottom: 420 };
  assert.deepEqual(placeBar(strokes, size, bounds, [blockAbove, blockBelow]), { left: 510, top: 293 }, "to the right when both are taken");
  const nearTop = { left: 400, top: 20, right: 500, bottom: 60 };
  const toolRow = { left: 200, top: 0, right: 800, bottom: 70 };
  const placed = placeBar(nearTop, size, bounds, [toolRow]);
  assert.ok(placed.top >= 70 || placed.left >= 800 || placed.left + 54 <= 200, "never on the tool row");
  // Packed in on every side within one bar's reach: one bar farther out, above, is free.
  const packed = [
    { left: 380, top: 230, right: 520, bottom: 290 },
    blockBelow,
    { left: 505, top: 250, right: 580, bottom: 400 },
    { left: 320, top: 250, right: 395, bottom: 400 },
  ];
  assert.deepEqual(placeBar(strokes, size, bounds, packed), { left: 423, top: 172 }, "one bar farther out before covering anything");
  const walled = placeBar(strokes, size, { left: 390, top: 290, right: 510, bottom: 350 }, []);
  assert.ok(walled.left >= 390 && walled.top >= 290 && walled.left + 54 <= 510 && walled.top + 54 <= 350, "kept inside the frame when nothing fits");
});

test("the eraser's menu: whole strokes or parts of strokes; parts cuts with the frame's live pieces and the tool in hand twice switches back", async () => {
  const changes: Change[] = [];
  const mounted = await mount(<Host changes={changes} mode="draw" />);
  try {
    const surface = document.querySelector(".ink-surface")!;
    await stroke(surface, "mouse", [[10, 50], [60, 50], [110, 50]]);
    const drawn = changes[0]!.changed[0] as FreedrawElement;
    const options = document.querySelector('[aria-label="Eraser options"]') as HTMLButtonElement;
    assert.equal(options.getAttribute("aria-expanded"), "false");
    await act(async () => options.click());
    const parts = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="radio"].ink-choice')).find((button) => button.textContent?.includes("Erase parts of strokes"))!;
    assert.equal(parts.getAttribute("aria-checked"), "false", "whole strokes by default");
    await act(async () => parts.click());
    assert.equal(document.querySelector('[aria-label="Eraser"]')!.getAttribute("aria-checked"), "true", "choosing a way picks the eraser up");
    assert.equal(document.querySelector(".ink-choices"), null, "the menu closes");

    await stroke(surface, "mouse", [[60, 30], [60, 70]]);
    const cut = changes.at(-1)!.changed;
    assert.deepEqual(
      cut.filter((element) => element.isDeleted).map((element) => element.id),
      [drawn.id],
    );
    assert.equal(cut.filter((element) => !element.isDeleted).length, 2, "two pieces");
    assert.equal(document.querySelectorAll(".ink-cuts > *").length, 0, "the live pieces go once the frame draws the committed ones");
    assert.equal(document.querySelectorAll("[data-ink-id]").length, 2);

    // The eraser in hand, tapped again: back to the pen.
    await act(async () => (document.querySelector('[aria-label="Eraser"]') as HTMLButtonElement).click());
    assert.equal(document.querySelector('[aria-label="Pen"]')!.getAttribute("aria-checked"), "true");
  } finally {
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
  }
});

function BarHost({ context = "page", hide, extra }: { context?: string; hide?: () => void; extra?: React.ReactNode }) {
  return (
    <div data-ink-area="" id="area">
      <InkLayer.Root defaultMode="draw">
        <InkLayer.ToolRow context={context} onHideOnDevice={hide} menuExtra={extra} />
        <InkLayer.Surface>
          <InkLayer.Frame id="page" elements={[]} onChange={() => undefined} />
        </InkLayer.Surface>
      </InkLayer.Root>
    </div>
  );
}

const click = (selector: string) => act(async () => (document.querySelector(selector) as HTMLElement).click());
const openMenu = () => click('[aria-label="More drawing options"]');

test("the pen bar: its menu moves, minimises and hides it; it stands in a column at a side; each context keeps its place", async () => {
  const globals = globalThis as { localStorage?: Storage };
  const had = "localStorage" in globals;
  globals.localStorage ??= window.localStorage;
  let hidden = 0;
  const mounted = await mount(<BarHost hide={() => (hidden += 1)} extra={<button id="background">Background</button>} />);
  try {
    await openMenu();
    assert.ok(document.querySelector('[aria-label="Drawing options"] #background'), "the host's own controls are in the menu");
    assert.equal(document.querySelectorAll('[role="radiogroup"][aria-label="Move to"] [role="radio"]').length, 4);
    await click('[aria-label="Move to the bottom"]');
    const float = () => document.querySelector<HTMLElement>("#area .ink-dock-float");
    assert.equal(float()?.dataset.dock, "bottom", "docked at the bottom of the host's area");
    assert.ok(float()!.querySelector(".ink-row"), "the row is in the floating dock");
    assert.equal(document.querySelector('.ink-dock[data-dock="top"] .ink-row'), null, "and not in the host's place");
    assert.equal(localStorage.getItem("ensemble.ink.bar.page"), '{"dock":"bottom","collapsed":false}');

    await openMenu();
    await click('[aria-label="Move to the left"]');
    assert.equal(float()?.dataset.dock, "left");
    assert.ok(float()!.hasAttribute("data-column"), "a side stands the tools in a column");
    assert.equal(document.querySelector(".ink-row")!.getAttribute("aria-orientation"), "vertical");

    await openMenu();
    await click(".ink-menu .ink-choice");
    const pill = document.querySelector<HTMLButtonElement>(".ink-pill");
    assert.ok(pill, "minimised to a pill");
    assert.equal(pill!.getAttribute("aria-label"), "Drawing tools: Pen, Black. Show the tools");
    assert.equal(document.querySelector(".ink-row"), null);
    await act(async () => pill!.click());
    assert.ok(document.querySelector(".ink-row"), "one tap opens it again");

    // Dragged by its grip: it snaps to the nearest edge of the area (1000 × 768 on screen here).
    const grip = document.querySelector(".ink-grip")!;
    const at = (type: string, x: number, y: number) => pointer(type, { x, y, pointerType: "mouse", buttons: type === "pointerup" ? 0 : 1 });
    await act(async () => void grip.dispatchEvent(at("pointerdown", 30, 400)));
    await act(async () => void grip.dispatchEvent(at("pointermove", 600, 400)));
    await act(async () => void grip.dispatchEvent(at("pointermove", 990, 380)));
    await act(async () => void grip.dispatchEvent(at("pointerup", 990, 380)));
    assert.equal(float()?.dataset.dock, "right");

    await openMenu();
    await click('[aria-label="Drawing options"] .ink-menu-part:last-child .ink-choice');
    assert.equal(hidden, 1, "Hide drawing tools on this device calls the host");
  } finally {
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
  }
  const again = await mount(<BarHost />);
  try {
    assert.equal(document.querySelector<HTMLElement>("#area .ink-dock-float")?.dataset.dock, "right", "the page's place is remembered");
    await openMenu();
    assert.equal(
      Array.from(document.querySelectorAll(".ink-menu .ink-choice")).some((button) => button.textContent?.includes("Hide drawing tools")),
      false,
      "no hide item without the host's switch",
    );
  } finally {
    await act(async () => again.root.unmount());
    again.host.remove();
  }
  const diagram = await mount(<BarHost context="diagram" />);
  try {
    assert.equal(document.querySelector("#area .ink-dock-float"), null, "a diagram keeps its own place: the top");
    assert.ok(document.querySelector('.ink-dock[data-dock="top"] .ink-row'));
  } finally {
    await act(async () => diagram.root.unmount());
    diagram.host.remove();
    localStorage.removeItem("ensemble.ink.bar.page");
    if (!had) delete globals.localStorage;
  }
});
