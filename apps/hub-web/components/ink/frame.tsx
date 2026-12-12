"use client";

import { type ReactNode, type RefObject, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type Bounds, type FreedrawElement, type InkAnchor, type InkElement, type Point, isFreedraw, isHighlighter } from "./element";
import { useHubScheme, useInkContext } from "./context";
import { type Placement, type StrokePlace, frameBounds, intersects, padBounds, placeCopies, unionBounds } from "./geometry";
import type { FrameSnapshot, InkAnchorFrame, InkChangeMeta, InkFrameHost, InkStrokeShape } from "./store";
import { strokeSvgPath, strokeTransform } from "@ensemble/drawing";
import { type InkScheme, displayColor } from "./theme";

export type InkFrameProps = {
  /** Stable id of this frame: the drawing page it shows. */
  id: string;
  /**
   * The frame's elements as the host's sync layer has them (`snapshot.elements` once loaded), merged by
   * version: newer local copies win. The sync layer's callbacks go to `useInk()`'s `replace` (`onRemote`,
   * applied by id whatever the version, so a refused edit reverts), `reset` (`onReset`), and `drop`
   * (`onRefused`).
   */
  elements: readonly InkElement[];
  /** The person's changes: whole elements with a new `version`, deletions as `isDeleted: true`. */
  onChange?: (changed: InkElement[], meta: InkChangeMeta) => void;
  /**
   * A fixed-size frame (a PDF page in points, an image in pixels, a slide): frame units stretch to fill the
   * frame's parent. Without it, one frame unit is one CSS pixel of the parent, and ink may draw anywhere.
   */
  size?: { width: number; height: number };
  /**
   * The pen's width is chosen in screen pixels and stored in frame units: a bounded frame whose units are not
   * CSS pixels (a PDF page in points, a 4,000 px photo, a slide) gets the same on-screen thickness as a page at
   * pen-down, whatever the file's resolution or the viewer's zoom. Off by default.
   */
  screenWidth?: boolean;
  /**
   * The colours ink is shown in: `app` (default; `auto` is the same) follows the Hub's theme; `light` or `dark`
   * for content that keeps its own whatever the theme (a PDF page, a photo, a slide stays light). The tool row's
   * swatches follow the frame last drawn on, or the scheme every frame shares.
   */
  scheme?: "app" | "auto" | "light" | "dark";
  /**
   * Where an unbounded frame takes ink. Default: its nearest ancestor with a size (the editor column, the
   * React Flow viewport). When areas overlap, the smallest one under the pointer wins.
   */
  area?: () => Element | null;
  /** Client pixels to frame units. Defaults to the inverse of the frame's own screen transform. */
  toFrame?: (clientX: number, clientY: number) => Point;
  /**
   * The anchor for a finished or moved stroke (frame units), or null for free ink. A page host calls
   * `classifyStroke` with its word boxes here to choose a `text` mark or a `block` anchor; a diagram uses
   * `nodeAnchorFor`.
   */
  anchorFor?: (stroke: InkStrokeShape) => InkAnchor | null;
  /**
   * Where an anchor is now, as an `AnchorFrame` (frame units): a block's top-left and the column width, a
   * node's box, or the box a mark's words are in. The layer places and scales the ink from it (`placeStroke`).
   * `"hidden"` when the anchor is out of sight (a closed toggle): not drawn, not lost. Null when the block,
   * node, or words are gone: the ink is hidden and listed as lost until they come back. Called once per
   * stroke after each relayout, so read block positions once per pass.
   */
  frameFor?: (anchor: InkAnchor, element: FreedrawElement) => InkAnchorFrame;
  /** Any change re-reads anchor positions, the same as `relayout(id)`. */
  layoutKey?: unknown;
  /** Skip strokes far outside the viewport when the frame holds many. On by default. */
  cull?: boolean;
  className?: string;
};

const CULL_FROM = 300;
/**
 * Stroke paths, most recently used last. Bounded: a long page's paths would otherwise all stay in memory
 * once scrolled past (a word-sized stroke's path is about 10 KB of text). The bound always leaves room for
 * every stroke the mounted frames draw now (`drawing`), so making one path never pushes out another that is
 * on screen: a fixed bound below that made each render evict the paths it was about to draw, for ever.
 */
const pathCache = new Map<FreedrawElement, string>();
const MAX_PATHS = 3000;
/** Strokes each mounted frame draws now (in its draw region, or all of them when it does not cull). */
const drawing = new Map<object, number>();
const nodeCache = new WeakMap<FreedrawElement, { placement: Placement; scheme: InkScheme; offset: Point | null; node: ReactNode }>();

function pathLimit(): number {
  let total = 0;
  for (const count of drawing.values()) total += count;
  return Math.max(MAX_PATHS, Math.ceil(total * 1.5));
}

function pathOf(element: FreedrawElement): string {
  let d = pathCache.get(element);
  if (d === undefined) d = strokeSvgPath(element);
  else pathCache.delete(element);
  pathCache.set(element, d);
  const limit = pathLimit();
  while (pathCache.size > limit) pathCache.delete(pathCache.keys().next().value!);
  return d;
}

/**
 * The shared path cache, for the dev-only harness's stroke budget (`e2e/ink-budget.mjs`): how many paths it keeps
 * and their text, and a way to empty it to see what it holds in the heap.
 */
export function inkPathCache(): { paths: number; chars: number; limit: number; drop(): void } {
  let chars = 0;
  for (const d of pathCache.values()) chars += d.length;
  return { paths: pathCache.size, chars, limit: pathLimit(), drop: () => pathCache.clear() };
}

/** Marks a cached path as used now, so paths made next push out others first. */
function touchPath(element: FreedrawElement): void {
  const d = pathCache.get(element);
  if (d === undefined) return;
  pathCache.delete(element);
  pathCache.set(element, d);
}

function guarded<T>(name: string, run: () => T, fallback: T): T {
  try {
    return run();
  } catch (error) {
    console.error(`The ink host's ${name} failed.`, error);
    return fallback;
  }
}

function clientToSvg(svg: SVGSVGElement | null, x: number, y: number): Point {
  const matrix = svg?.getScreenCTM?.();
  if (!matrix) return { x, y };
  const m = matrix.inverse();
  return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
}

type StrokeProps = { element: FreedrawElement; placement: Placement; scheme: InkScheme; offset: Point | null };

const InkStroke = memo(function InkStroke({ element, placement, scheme, offset }: StrokeProps) {
  const d = pathOf(element);
  const fill = displayColor(element.strokeColor, scheme, isHighlighter(element));
  const fillOpacity = element.opacity < 100 ? element.opacity / 100 : undefined;
  const at = (place: StrokePlace) => {
    const transform = strokeTransform(element, place);
    return offset ? `translate(${offset.x} ${offset.y}) ${transform}` : transform;
  };
  const stroke = <path d={d} transform={at(placement)} fill={fill} fillOpacity={fillOpacity} data-ink-id={element.id} />;
  if (!placement.copies?.length) return stroke;
  // A mark whose words now wrap is drawn once more on each further line (`data-ink-copy`, not counted as a stroke).
  return (
    <>
      {stroke}
      {placement.copies.map((copy, index) => (
        <path key={index} d={d} transform={at(copy)} fill={fill} fillOpacity={fillOpacity} data-ink-copy={element.id} />
      ))}
    </>
  );
});

type Region = { core: Bounds; full: Bounds; ahead: Bounds };

/**
 * The part of the frame worth drawing, in coarse steps so scrolling re-renders rarely: `core` is the
 * viewport, `full` adds one screen on every side (drawn), `ahead` three (paths made in idle time).
 */
function useVisibleRegion(host: InkFrameHost, enabled: boolean, layout: number): Region | null | undefined {
  // Undefined until measured: the first render draws nothing rather than every stroke, and the layout
  // effect measures before the browser paints.
  const [region, setRegion] = useState<Region | null | undefined>(undefined);
  useLayoutEffect(() => {
    if (!enabled) return;
    let raf = 0;
    let key = "";
    const update = () => {
      raf = 0;
      const a = host.toFrame(0, 0);
      const b = host.toFrame(window.innerWidth, window.innerHeight);
      const minX = Math.min(a.x, b.x);
      const maxX = Math.max(a.x, b.x);
      const minY = Math.min(a.y, b.y);
      const maxY = Math.max(a.y, b.y);
      const width = Math.max(maxX - minX, 1);
      const height = Math.max(maxY - minY, 1);
      const stepX = width / 2;
      const stepY = height / 2;
      const snap = (screens: number): Bounds => ({
        minX: Math.floor((minX - width * screens) / stepX) * stepX,
        minY: Math.floor((minY - height * screens) / stepY) * stepY,
        maxX: Math.ceil((maxX + width * screens) / stepX) * stepX,
        maxY: Math.ceil((maxY + height * screens) / stepY) * stepY,
      });
      const next = { core: snap(0), full: snap(1), ahead: snap(3) };
      const nextKey = `${next.full.minX},${next.full.minY},${next.full.maxX},${next.full.maxY},${next.core.minY},${next.core.maxY}`;
      if (nextKey !== key) {
        key = nextKey;
        setRegion(next);
      }
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
    };
  }, [enabled, host, layout]);
  return enabled ? region : null;
}

type IdleWindow = Window & {
  requestIdleCallback?: (callback: (deadline: { timeRemaining(): number }) => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

/** Path work stays well under a frame, so a pen touching down is answered at once. */
const SLICE_MS = 6;
/** Paths a render may make for strokes entering the viewport; the rest follow on the next frames. */
const RENDER_SLICE_MS = 8;
/** The newest strokes (last in z-order) whose paths a render makes before its walk, whatever the slice. */
const NEWEST_FIRST = 8;
/**
 * While a view catches up, partial batches of made paths are drawn at most this often: each redraw walks every
 * stroke, so one per slice made scrolling a dense page janky on a slow CPU. A complete view is drawn at once.
 */
const BATCH_MS = 100;

/**
 * Makes stroke paths outside render, in short slices and never while a stroke is drawn. `urgent` strokes are
 * in view and wait for their path: they are made on the next animation frames and drawn in batches, after
 * each slice, as they are ready. `soon` strokes are around the view (drawn once made); `ahead` ones are a few
 * screens away (made in idle time so scrolling finds them ready, not drawn, and only while the cache has room:
 * they never push out a path that is drawn).
 */
function useDeferredPaths(urgent: readonly FreedrawElement[], soon: readonly FreedrawElement[], ahead: readonly FreedrawElement[], busy: () => boolean, drew: () => void): void {
  const queue = useRef({ urgent, soon, ahead });
  useLayoutEffect(() => {
    queue.current = { urgent, soon, ahead };
  });
  const hurry = urgent.length > 0;
  const pending = hurry || soon.length > 0 || ahead.length > 0;
  useEffect(() => {
    if (!pending) return;
    const w = window as IdleWindow;
    let handle = 0;
    let frame = 0;
    let cancelled = false;
    let made = 0;
    let shown = 0;
    let inView = 0;
    let lastDrew = performance.now();
    const make = (list: readonly FreedrawElement[], end: number, kind: "view" | "around" | "ahead"): boolean => {
      for (const element of list) {
        if (pathCache.has(element)) continue;
        if (performance.now() >= end) return false;
        if (kind === "ahead" && pathCache.size >= pathLimit()) return true;
        pathOf(element);
        if (kind !== "ahead") made += 1;
        if (kind === "view") inView += 1;
      }
      return true;
    };
    const run = (sliceEnd: number) => {
      if (cancelled) return;
      if (busy()) return later();
      const { urgent: now, soon: next, ahead: far } = queue.current;
      const viewDone = make(now, sliceEnd, "view");
      const done = viewDone && make(next, sliceEnd, "around");
      // Draw at once when the view is complete (a stroke just written, a screen scrolled to) and when everything
      // around it is; partial batches at most every BATCH_MS, since each redraw walks every stroke.
      const at = performance.now();
      if (made > shown && ((viewDone && inView > 0) || done || at - lastDrew >= BATCH_MS)) {
        shown = made;
        inView = 0;
        lastDrew = at;
        drew();
      }
      if (!done || !make(far, sliceEnd, "ahead")) later();
    };
    const later = () => {
      if (queue.current.urgent.some((element) => !pathCache.has(element))) {
        frame = requestAnimationFrame(() => run(performance.now() + SLICE_MS));
      } else if (w.requestIdleCallback) {
        handle = w.requestIdleCallback((deadline) => run(performance.now() + Math.min(SLICE_MS, Math.max(1, deadline.timeRemaining() - 1))));
      } else {
        handle = window.setTimeout(() => run(performance.now() + SLICE_MS), 16);
      }
    };
    later();
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      if (w.cancelIdleCallback) w.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
    };
  }, [busy, pending, hurry, drew]);
}

type StrokesProps = {
  frameId: string;
  snapshot: FrameSnapshot;
  region: Region | null | undefined;
  scheme: InkScheme;
  boxRef: RefObject<SVGGElement | null>;
};

/**
 * The frame's strokes and selection box. Memoised on the frame's snapshot, so a host that re-renders for
 * its own reasons does not walk every stroke again.
 */
const FrameStrokes = memo(function FrameStrokes({ frameId, snapshot, region, scheme, boxRef }: StrokesProps) {
  const { store } = useInkContext();
  const [, redraw] = useState(0);
  const drew = useCallback(() => redraw((n) => n + 1), []);
  const strokes: ReactNode[] = [];
  const selectedBounds: Bounds[] = [];
  const selectedCopies: Bounds[][] = [];
  // Many strokes: draw what is in view now (up to a slice of path work per render, the rest on the next
  // frames), the screen around it once its paths are made, and make paths a few screens ahead in idle time.
  const urgent: FreedrawElement[] = [];
  const soon: FreedrawElement[] = [];
  const ahead: FreedrawElement[] = [];
  let inView = 0;
  const sliceEnd = performance.now() + RENDER_SLICE_MS;
  // The newest strokes are last in z-order. On a dense page the slice runs out before the walk reaches them, so
  // a stroke just written would wait for the next frame and a second walk: their paths are made first.
  if (region) {
    let seen = 0;
    for (let i = snapshot.ordered.length - 1; i >= 0 && seen < NEWEST_FIRST; i -= 1) {
      const element = snapshot.ordered[i]!;
      if (!isFreedraw(element) || snapshot.hidden.has(element.id)) continue;
      seen += 1;
      if (pathCache.has(element) || !store.placement(frameId, element)) continue;
      const bounds = store.bounds(frameId, element);
      if (bounds && intersects(bounds, region.core)) pathOf(element);
    }
  }
  for (const element of region === undefined ? [] : snapshot.ordered) {
    if (!isFreedraw(element) || snapshot.hidden.has(element.id)) continue;
    const placement = store.placement(frameId, element);
    // Lost anchor: hidden until its block comes back or the host shows it as free ink.
    if (!placement) continue;
    const selected = snapshot.selected?.has(element.id) ?? false;
    const bounds = store.bounds(frameId, element)!;
    if (selected) {
      selectedBounds.push(bounds);
      // A mark drawn once per line has a box on each line rather than one across the column.
      selectedCopies.push(placement.copies?.length ? placeCopies(placement).map((copy) => frameBounds(element, copy)) : [bounds]);
    }
    else if (region) {
      if (!intersects(bounds, region.full)) {
        if (!pathCache.has(element) && intersects(bounds, region.ahead)) ahead.push(element);
        continue;
      }
      inView += 1;
      if (pathCache.has(element)) touchPath(element);
      else {
        if (!intersects(bounds, region.core)) {
          soon.push(element);
          continue;
        }
        if (performance.now() >= sliceEnd) {
          urgent.push(element);
          continue;
        }
        pathOf(element);
      }
    }
    const offset = selected ? snapshot.drag : null;
    // Reuse the same React element for an unchanged stroke, so a commit only diffs what changed.
    const cached = nodeCache.get(element);
    if (cached && cached.placement === placement && cached.scheme === scheme && cached.offset === offset) strokes.push(cached.node);
    else {
      const node = <InkStroke key={element.id} element={element} placement={placement} scheme={scheme} offset={offset} />;
      nodeCache.set(element, { placement, scheme, offset, node });
      strokes.push(node);
    }
  }
  // The cache keeps room for every stroke this frame draws (the count from its last render).
  const token = useRef({}).current;
  drawing.set(token, region ? inView + selectedBounds.length : strokes.length);
  useEffect(
    () => () => {
      drawing.delete(token);
      // A dense frame leaving (a closed document) gives its room back.
      const limit = pathLimit();
      while (pathCache.size > limit) pathCache.delete(pathCache.keys().next().value!);
    },
    [token],
  );
  useDeferredPaths(urgent, soon, ahead, store.busy, drew);
  // One box for the selection, or one per line for a mark drawn once per line (its first copies together, then its seconds).
  const lines = Math.max(0, ...selectedCopies.map((copies) => copies.length));
  const boxes = Array.from({ length: lines }, (_, index) => unionBounds(selectedCopies.flatMap((copies) => (copies[index] ? [copies[index]] : []))))
    .filter((union): union is Bounds => !!union)
    .map((union) => padBounds(union, 2));
  const drag = snapshot.drag;
  return (
    <>
      {strokes}
      {boxes.length ? (
        <g ref={boxRef}>
          {boxes.map((box, index) => (
            <rect
              key={index}
              className="ink-selection"
              x={box.minX + (drag?.x ?? 0)}
              y={box.minY + (drag?.y ?? 0)}
              width={box.maxX - box.minX}
              height={box.maxY - box.minY}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </g>
      ) : null}
    </>
  );
});

/**
 * One drawing page on the host: an SVG placed where the host renders it (inside a PDF page's box, the
 * React Flow viewport, the editor column). Its parent must be positioned. It draws the frame's strokes,
 * the stroke in progress, and the lasso selection.
 */
export function InkFrame(props: InkFrameProps) {
  const { id, elements, size, layoutKey, cull = true, className } = props;
  const { store } = useInkContext();
  const svgRef = useRef<SVGSVGElement>(null);
  const liveRef = useRef<SVGPathElement>(null);
  const guideRef = useRef<SVGPathElement>(null);
  const cutRef = useRef<SVGGElement>(null);
  const boxRef = useRef<SVGGElement>(null);
  const latest = useRef(props);
  const hubScheme = useHubScheme();
  const scheme: InkScheme = props.scheme === "light" || props.scheme === "dark" ? props.scheme : hubScheme;
  const schemeRef = useRef(scheme);

  useLayoutEffect(() => {
    latest.current = props;
    schemeRef.current = scheme;
  });

  const host = useMemo<InkFrameHost>(
    () => ({
      hitArea() {
        const svg = svgRef.current;
        if (!svg) return null;
        if (latest.current.size) return svg.getBoundingClientRect();
        const own = latest.current.area?.();
        if (own) return own.getBoundingClientRect();
        for (let node = svg.parentElement; node; node = node.parentElement) {
          const rect = node.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) return rect;
        }
        return null;
      },
      toFrame(x, y) {
        const own = latest.current.toFrame;
        return own ? own(x, y) : clientToSvg(svgRef.current, x, y);
      },
      widthScale(x, y) {
        if (!latest.current.screenWidth) return 1;
        const a = this.toFrame(x, y);
        const b = this.toFrame(x + 100, y);
        const units = Math.hypot(b.x - a.x, b.y - a.y);
        return units > 0 && Number.isFinite(units) ? units / 100 : 1;
      },
      // A host callback that throws makes the stroke free ink (anchorFor) or hides it (frameFor: "hidden", so
      // it is not listed as lost), and never stops the pen or a render.
      anchorFor: (stroke) => guarded("anchorFor", () => latest.current.anchorFor?.(stroke) ?? null, null),
      frameFor: (anchor, element) => guarded<InkAnchorFrame>("frameFor", () => latest.current.frameFor?.(anchor, element) ?? null, "hidden"),
      onChange: (changed, meta) => latest.current.onChange?.(changed, meta),
      scheme: () => schemeRef.current,
      livePath: () => liveRef.current,
      guidePath: () => guideRef.current,
      cutGroup: () => cutRef.current,
      selectionBox: () => boxRef.current,
    }),
    [],
  );

  useLayoutEffect(() => {
    store.attach(id, host);
    return () => store.detach(id, host);
  }, [host, id, store]);

  useLayoutEffect(() => {
    store.sync(id, elements);
  }, [elements, id, store]);

  const firstLayout = useRef(true);
  useLayoutEffect(() => {
    if (firstLayout.current) {
      firstLayout.current = false;
      return;
    }
    store.relayout(id);
  }, [id, layoutKey, store]);

  const subscribe = useCallback((listener: () => void) => store.subscribeFrame(id, listener), [id, store]);
  const read = useCallback(() => store.frameSnapshot(id), [id, store]);
  const snapshot = useSyncExternalStore(subscribe, read, read);
  const region = useVisibleRegion(host, cull && snapshot.ordered.length >= CULL_FROM, snapshot.layout);
  useLayoutEffect(() => {
    const live = liveRef.current;
    const pending = live?.dataset.pending;
    // The committed stroke is drawn now, or it was dropped while it was written (a local refusal inside
    // onChange): either way the live copy goes.
    if (live && pending) {
      live.removeAttribute("d");
      delete live.dataset.pending;
    }
    // So do the pieces the eraser drew while it cut: the frame draws the committed ones now.
    const cuts = cutRef.current;
    if (cuts && cuts.dataset.pending !== undefined) {
      cuts.replaceChildren();
      delete cuts.dataset.pending;
    }
  }, [id, snapshot, store]);

  const box = {
    "data-bounded": size ? "" : undefined,
    viewBox: size ? `0 0 ${size.width} ${size.height}` : undefined,
    preserveAspectRatio: size ? "none" : undefined,
    "aria-hidden": true,
    focusable: false,
  } as const;
  // The stroke being drawn and the lasso and eraser guides are a second SVG on its own compositing layer:
  // redrawing them every frame then repaints that layer only, not every finished stroke on the page.
  return (
    <>
      <svg ref={svgRef} className={className ? `ink-frame ${className}` : "ink-frame"} data-ink-frame={id} {...box}>
        <FrameStrokes frameId={id} snapshot={snapshot} region={region} scheme={scheme} boxRef={boxRef} />
      </svg>
      <svg className="ink-frame ink-frame-live" {...box}>
        <g ref={cutRef} className="ink-cuts" />
        <path ref={liveRef} className="ink-live" />
        <path ref={guideRef} className="ink-guide" vectorEffect="non-scaling-stroke" />
      </svg>
    </>
  );
}
