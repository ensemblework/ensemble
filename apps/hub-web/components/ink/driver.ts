import { strokeRadius } from "@ensemble/drawing";
import { inkCursor, wantsCursor } from "./cursor";
import { FINE_POINTER } from "./fine-pointer";
import { EraseGesture, type Gesture, LassoGesture, MoveGesture, type Sample, StrokeGesture, drawEraserGuide, pixelsPerUnit, selectionBounds } from "./gestures";
import { containsPoint, padBounds } from "./geometry";
import { penContact, penHeldTool } from "./input";
import { penLock } from "./pen-lock";
import type { InkStore } from "./store";
import { displayColor, eraserRadius } from "./theme";

type CoalescingEvent = PointerEvent & {
  getCoalescedEvents?: () => PointerEvent[];
  getPredictedEvents?: () => PointerEvent[];
};

/**
 * What a pen tap acts on instead of leaving a dot: links, buttons, form controls, mentions. Editable text is
 * not on the list: a tap on a page's words is a dot.
 */
const TAPPABLE =
  'a[href], button, input, select, textarea, label, summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="tab"], .mention, .mention-mark, .record-link, [data-ink-tap]';
/** A tap moves at most this far (CSS pixels) and lasts at most this long. */
export const TAP_SLOP_PX = 6;
export const TAP_MS = 350;

const CLICKED_INPUTS = new Set(["checkbox", "radio", "button", "submit", "reset", "file", "color", "range", "image"]);

/**
 * What a pen tap does to what it landed on, unless the host routes it (`onTap` on `InkLayer.Surface`): a
 * text field or a select takes focus, anything else gets a click.
 */
export function defaultInkTap(target: HTMLElement): void {
  const field =
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLInputElement && !CLICKED_INPUTS.has(target.type));
  if (field) target.focus();
  else target.click();
}

function sample(event: PointerEvent): Sample {
  return { clientX: event.clientX, clientY: event.clientY, pressure: event.pressure };
}

export type InputOptions = {
  /** The host's tap handler, read at tap time. */
  onTap?: () => ((target: HTMLElement) => void) | undefined;
};

/**
 * Wires pointer and touch input on the surface element to the store's gestures. Pointer listeners run in
 * the capture phase, so a pen stroke starting on a link, a React Flow node, or editor text reaches the ink
 * layer first; anything the layer does not take carries on to the host untouched.
 *
 * A gesture always ends: on its pointer-up or cancel, when its pointer capture is lost, on a window-level
 * up or cancel (the pen lifted outside the surface), on a move that reports no buttons pressed, and when a
 * new pen or mouse pointer goes down. Otherwise one lost pointer-up would leave every later touch swallowed.
 *
 * iPad Safari sends `pointerdown` before `touchstart` and scrolls on a Pencil drag unless `touchstart` /
 * `touchmove` are cancelled. Those listeners are not passive: while the layer owns a gesture (and for a
 * moment after a pen stroke) they cancel and stop touches, so neither the page nor a host's own touch
 * handlers (React Flow's d3-zoom) see the stroke or a palm. Touches the layer did not take pass untouched.
 *
 * A pen that hovers over the surface or draws on it locks the page's text against the system's handwriting
 * (iPadOS Scribble), so a stroke is never ink and typed text at once (`pen-lock.ts`).
 */
/** Every changed touch is a stylus (iPad Safari's `Touch.touchType`). */
function stylusOnly(event: TouchEvent): boolean {
  const touches = Array.from(event.changedTouches ?? []);
  return touches.length > 0 && touches.every((touch) => (touch as Touch & { touchType?: string }).touchType === "stylus");
}

export function attachInput(surface: HTMLElement, store: InkStore, options: InputOptions = {}): () => void {
  let gesture: Gesture | null = null;
  let pointerId = -1;
  let pointerType = "";
  let raf = 0;
  /** The browser's click after a stroke belongs to the stroke: swallow it, until the next pointer-down. */
  let swallowClick = false;
  let tap: { target: HTMLElement; x: number; y: number; time: number; moved: number } | null = null;
  let layer: SVGSVGElement | null = null;
  const lock = penLock();
  const removeFromLock = lock?.add(surface);
  /** A pen pressed on a link or button takes focus from a text field only once it moves: it may be a tap. */
  let blurLater = false;
  /**
   * Whether each pen pointer last touched the surface. With a button already held (the barrel, pressed while
   * hovering), the tip landing is a move, not a pointer-down: the move that first reports contact starts the gesture.
   */
  const penTouching = new Map<number, boolean>();
  // ── The desktop cursor (cursor.ts): the tool's own look where the pointer hovers over a frame ──
  const desktop = typeof matchMedia === "function" ? matchMedia(FINE_POINTER) : null;
  let hovering: { x: number; y: number; type: string } | null = null;
  let cursorFrame = 0;
  let shownCursor = "";
  const setCursor = (value: string) => {
    if (value === shownCursor) return;
    shownCursor = value;
    if (value) {
      surface.style.setProperty("--ink-cursor", value);
      surface.setAttribute("data-ink-cursor", "");
    } else {
      surface.style.removeProperty("--ink-cursor");
      surface.removeAttribute("data-ink-cursor");
    }
  };
  /**
   * The eraser's circle under a pen hovering over a frame (an Apple Pencil over an M2 or later iPad, a pen on a
   * tablet), so the person sees what it will erase before the tip lands: the same circle the eraser shows while it
   * erases. A desktop pen and a mouse get the cursor instead. `null`: none shown.
   */
  let hoverGuide: string | null = null;
  const clearHoverGuide = () => {
    if (hoverGuide === null) return;
    const guide = store.host(hoverGuide)?.guidePath();
    if (guide?.dataset.kind === "eraser") {
      guide.removeAttribute("d");
      delete guide.dataset.kind;
    }
    hoverGuide = null;
  };
  const paintHoverGuide = () => {
    const at = hovering;
    const ui = store.ui();
    const tool = ui.heldTool ?? ui.tool;
    if (gesture || !at || at.type !== "pen" || desktop?.matches || tool !== "eraser" || !store.sense.penDraws(ui.mode)) return clearHoverGuide();
    const frameId = store.frameAt(at.x, at.y);
    const host = frameId ? store.host(frameId) : null;
    const guide = host?.guidePath();
    if (!frameId || !host || !guide) return clearHoverGuide();
    if (hoverGuide !== frameId) clearHoverGuide();
    const point = host.toFrame(at.x, at.y);
    drawEraserGuide(guide, point.x, point.y, eraserRadius(ui.eraserSize) / pixelsPerUnit(host, at.x, at.y));
    hoverGuide = frameId;
  };
  const paintCursor = () => {
    cursorFrame = 0;
    paintHoverGuide();
    const at = hovering;
    const ui = store.ui();
    if (!at || !wantsCursor(at.type, ui.mode, store.sense.penDraws(ui.mode), desktop?.matches ?? false)) return setCursor("");
    const frameId = store.frameAt(at.x, at.y);
    const host = frameId ? store.host(frameId) : null;
    if (!host) return setCursor("");
    const tool = ui.heldTool ?? ui.tool;
    let size = 0;
    let color = "#1e1e1e";
    if (tool === "pen" || tool === "highlighter") {
      const style = ui.styles[tool];
      const units = style.width * (host.widthScale?.(at.x, at.y) ?? 1);
      size = 2 * strokeRadius(units) * pixelsPerUnit(host, at.x, at.y);
      color = displayColor(style.color, host.scheme(), tool === "highlighter");
    }
    setCursor(inkCursor({ tool, color, size, eraserRadius: eraserRadius(ui.eraserSize) }));
  };
  /** At most once a frame: finding the frame under the pointer reads layout. */
  const queueCursor = () => {
    if (!cursorFrame && typeof requestAnimationFrame === "function") cursorFrame = requestAnimationFrame(paintCursor);
  };
  /**
   * Once a pen was used on this device, the page's text is locked from the start (a sticky lock, an iPad's): the
   * first stroke then never lands on text Scribble may take. Once per surface; a press lets it go as usual. A pen
   * that no longer draws (Pencil types text here, drawing off) lets it go.
   */
  let armed = false;
  const armLock = () => {
    if (!lock?.sticky) return;
    const ui = store.ui();
    const draws = store.sense.penDraws(ui.mode);
    if (!draws) {
      if (lock.held && !gesture) lock.release();
      return;
    }
    if (armed || !ui.penSeen) return;
    armed = true;
    lock.arm(surface);
  };
  const unsubscribeCursor = store.subscribeUi(() => {
    armLock();
    queueCursor();
  });
  armLock();

  /** A pen's eraser end or barrel button holds the eraser for now; the tool row and cursor show it. */
  const noteHeld = (event: PointerEvent) => {
    if (event.pointerType === "pen") store.setHeldTool(penHeldTool(event));
  };

  const render = () => {
    raf = 0;
    gesture?.render();
  };
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(render);
  };

  const stop = (event: Event) => {
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  };

  const startGesture = (event: PointerEvent): Gesture | null => {
    const ui = store.ui();
    const decision = store.sense.down(event, ui.mode);
    if (event.pointerType === "pen") store.markPenSeen();
    if (decision.action === "swallow") {
      stop(event);
      return null;
    }
    const first = sample(event);
    const input = event.pointerType === "pen" ? "pen" : "pointer";
    const selected = selectionBounds(store);
    if (selected && ui.mode !== "off") {
      const host = store.host(selected.frameId);
      const point = host?.toFrame(event.clientX, event.clientY);
      const mayMove = decision.action === "draw" || (event.pointerType === "touch" && !store.sense.palmGuard(event.timeStamp));
      if (host && point && mayMove && containsPoint(padBounds(selected, 4), point.x, point.y)) {
        store.setActiveFrame(selected.frameId);
        return new MoveGesture(store, selected.frameId, host, input, first);
      }
    }
    if (decision.action !== "draw") return null;
    const frameId = store.frameAt(event.clientX, event.clientY);
    const host = frameId ? store.host(frameId) : null;
    if (!frameId || !host) return null;
    store.setActiveFrame(frameId);
    const tool = decision.erase ? "eraser" : ui.tool;
    if (tool === "eraser") {
      store.clearSelection();
      return new EraseGesture(store, frameId, host, input, first, ui.eraseMode, eraserRadius(ui.eraserSize));
    }
    if (tool === "lasso") return new LassoGesture(store, frameId, host, first);
    store.clearSelection();
    return new StrokeGesture(store, frameId, host, tool, ui.styles[tool], input, first);
  };

  /**
   * Ends the running gesture. `up` is a normal lift (a tap may become a click); `cancel` and `lost` keep the
   * ink drawn so far without adding the last event as a point, and drop a lasso, move, or erase.
   */
  const finish = (how: "up" | "cancel" | "lost" | "abort", event: PointerEvent | null) => {
    const current = gesture;
    if (!current) return;
    gesture = null;
    const id = pointerId;
    pointerId = -1;
    window.removeEventListener("pointerup", onWindowUp, true);
    window.removeEventListener("pointercancel", onWindowCancel, true);
    window.removeEventListener("touchstart", onWindowTouch, active);
    window.removeEventListener("touchmove", onWindowTouch, active);
    window.removeEventListener("blur", onAway);
    document.removeEventListener("visibilitychange", onHidden);
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    const tapped =
      how === "up" &&
      event &&
      tap &&
      !(current instanceof EraseGesture) &&
      Math.max(tap.moved, Math.hypot(event.clientX - tap.x, event.clientY - tap.y)) <= TAP_SLOP_PX &&
      event.timeStamp - tap.time <= TAP_MS
        ? tap.target
        : null;
    tap = null;
    blurLater = false;
    let ended = false;
    try {
      if (tapped) current.cancel();
      else if (how === "up" && event) current.end(sample(event));
      else if (how !== "abort" && current instanceof StrokeGesture) current.end(null);
      else current.cancel();
      ended = true;
    } finally {
      // A host callback that throws while the gesture ends (anchorFor, frameFor, onChange) must not leave
      // the pen marked active: that would cancel every later touch and draw nothing more.
      store.sense.end(pointerType, event?.timeStamp ?? performance.now());
      store.setBusy(false);
      if (!ended) {
        const host = store.host(current.frameId);
        host?.livePath()?.removeAttribute("d");
        host?.guidePath()?.removeAttribute("d");
      }
      layer?.removeAttribute("data-active");
      layer = null;
      try {
        if (surface.hasPointerCapture?.(id)) surface.releasePointerCapture(id);
      } catch {
        // Already released.
      }
    }
    swallowClick = how === "up";
    if (pointerType === "pen") {
      // A tap's control may focus the editor: text is text again before its click. After a stroke the lock
      // stays a moment, for the next stroke of a word.
      if (tapped) lock?.release();
      else lock?.releaseSoon();
    }
    // A tap on a link, checkbox, button, or mention goes to it (or to the host's onTap), not to a dot. The
    // browser's own click for this pointer-up is swallowed either way.
    if (tapped) (options.onTap?.() ?? defaultInkTap)(tapped);
  };

  const onPointerDown = (event: PointerEvent) => {
    swallowClick = false;
    noteHeld(event);
    hovering = { x: event.clientX, y: event.clientY, type: event.pointerType };
    queueCursor();
    if (event.pointerType === "pen") penTouching.set(event.pointerId, penContact(event));
    // The eraser takes the circle over while it erases; any other tool has no use for it.
    clearHoverGuide();
    if (gesture) {
      // The old lift was lost: the same pointer comes down again (pens keep their id on Windows and Android),
      // a new pen or mouse pointer comes down, or a new first finger does. End that gesture and take this one.
      const again = event.pointerId === pointerId;
      const newPointer = event.pointerType === pointerType && event.pointerType !== "touch";
      const newFirstFinger = pointerType === "touch" && event.pointerType === "touch" && event.isPrimary;
      if (again || newPointer || newFirstFinger) finish("lost", null);
      else {
        // A second pointer while one draws: a palm or a second finger. Nobody gets it.
        if (event.pointerType === "touch") stop(event);
        return;
      }
    }
    const next = startGesture(event);
    if (!next) return;
    gesture = next;
    store.onGesture?.();
    pointerId = event.pointerId;
    pointerType = event.pointerType;
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>(TAPPABLE) : null;
    tap = target && surface.contains(target) && !(next instanceof MoveGesture) ? { target, x: event.clientX, y: event.clientY, time: event.timeStamp, moved: 0 } : null;
    if (pointerType === "pen") {
      blurLater = tap !== null;
      lock?.hold(surface, true, !blurLater);
    }
    store.sense.begin(pointerType);
    store.setBusy(true);
    // Only the frame being drawn on gets its own compositing layer, and only while the gesture runs.
    layer = store.host(next.frameId)?.livePath()?.ownerSVGElement ?? null;
    layer?.setAttribute("data-active", "");
    stop(event);
    window.addEventListener("pointerup", onWindowUp, true);
    window.addEventListener("pointercancel", onWindowCancel, true);
    // A palm anywhere on the page, even outside the surface, must not scroll the content under the pen.
    window.addEventListener("touchstart", onWindowTouch, active);
    window.addEventListener("touchmove", onWindowTouch, active);
    // The page hidden or the window left mid-stroke: no lift will come.
    window.addEventListener("blur", onAway);
    document.addEventListener("visibilitychange", onHidden);
    try {
      surface.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic or already released pointers cannot be captured; the window listeners still end the gesture.
    }
    schedule();
  };

  /** A pen hovering over the surface (no contact): text is locked before the tip lands. */
  const onHover = (event: PointerEvent) => {
    if (event.pointerType !== "pen" || event.buttons !== 0 || !lock) return;
    if (!store.sense.penDraws(store.ui().mode)) return;
    lock.hold(surface, false);
    lock.releaseSoon();
  };

  const onPointerMove = (event: PointerEvent) => {
    noteHeld(event);
    if (!gesture) {
      if (event.pointerType === "pen" && penContact(event) && !penTouching.get(event.pointerId)) {
        // The tip landed while the barrel was held: no pointer-down comes for it.
        onPointerDown(event);
        return;
      }
      if (event.pointerType === "pen") penTouching.set(event.pointerId, penContact(event));
      onHover(event);
      hovering = { x: event.clientX, y: event.clientY, type: event.pointerType };
      queueCursor();
      return;
    }
    if (event.pointerId !== pointerId) return;
    stop(event);
    if (event.buttons === 0) {
      // Nothing is pressed any more: the lift was lost.
      finish("lost", event);
      return;
    }
    if (tap) tap.moved = Math.max(tap.moved, Math.hypot(event.clientX - tap.x, event.clientY - tap.y));
    if (blurLater && tap && tap.moved > TAP_SLOP_PX) {
      blurLater = false;
      lock?.blurNear(surface);
    }
    const coalesced = (event as CoalescingEvent).getCoalescedEvents?.() ?? [];
    const predicted = (event as CoalescingEvent).getPredictedEvents?.() ?? [];
    gesture.move((coalesced.length ? coalesced : [event]).map(sample), predicted.map(sample));
    schedule();
  };

  const onPointerUp = (event: PointerEvent) => {
    if (event.pointerType === "pen") {
      penTouching.set(event.pointerId, false);
      noteHeld(event);
    }
    if (!gesture || event.pointerId !== pointerId) return;
    stop(event);
    finish("up", event);
  };
  // The system took the pointer (a gesture, an alert). Ink drawn so far is kept; a lasso or move is dropped.
  const onPointerCancel = (event: PointerEvent) => {
    if (!gesture || event.pointerId !== pointerId) return;
    stop(event);
    finish("cancel", event);
  };
  // The pen lifted outside the surface, or capture failed: the window still hears it.
  const onWindowUp = (event: PointerEvent) => onPointerUp(event);
  const onWindowCancel = (event: PointerEvent) => onPointerCancel(event);
  const onLostCapture = (event: PointerEvent) => {
    // Only the surface's own capture: a child's lostpointercapture bubbles here too.
    if (gesture && event.pointerId === pointerId && event.target === surface) finish("lost", event);
  };
  const onAway = () => finish("lost", null);
  const onHidden = () => {
    if (document.visibilityState === "hidden") finish("lost", null);
  };

  const onClick = (event: MouseEvent) => {
    // `detail` is 0 for a click from the keyboard, which never belongs to a stroke.
    if (!swallowClick || event.detail === 0) return;
    swallowClick = false;
    stop(event);
  };

  /**
   * Touches the layer owns are cancelled and stopped before host handlers: during a gesture, and in the palm
   * cooldown after a pen stroke (except a Pencil's own touches, iPad Safari's `touchType: "stylus"`, so a tap
   * on a host control right after writing still lands). `touchend` and `touchcancel` are never stopped: hosts
   * may see an end without a start, which d3-zoom and d3-drag ignore.
   */
  const onTouch = (event: TouchEvent) => {
    if (!event.cancelable) return;
    if (gesture) stop(event);
    else if (store.sense.palmGuard(event.timeStamp) && !stylusOnly(event)) stop(event);
  };
  const onWindowTouch = (event: TouchEvent) => {
    if (gesture && event.cancelable) stop(event);
  };

  const onContextMenu = (event: MouseEvent) => {
    // Pen press-and-hold, and a barrel button click, read as a right click on Windows: on ink they are the eraser.
    const pen = (event as Partial<PointerEvent>).pointerType === "pen" && store.sense.penDraws(store.ui().mode);
    if (gesture || swallowClick || pen) stop(event);
  };
  /** A pointer arrived over the surface: its cursor, and a pen's lock. */
  const onOver = (event: PointerEvent) => {
    noteHeld(event);
    onHover(event);
    hovering = { x: event.clientX, y: event.clientY, type: event.pointerType };
    queueCursor();
  };
  /** The pointer left: no cursor here, and a pen's buttons hold nothing here any more. */
  const onLeave = (event: PointerEvent) => {
    hovering = null;
    setCursor("");
    clearHoverGuide();
    if (event.pointerType !== "pen") return;
    penTouching.delete(event.pointerId);
    store.setHeldTool(null);
  };

  const onSelectStart = (event: Event) => {
    if (gesture) event.preventDefault();
  };

  const capture = { capture: true } as const;
  const active = { capture: true, passive: false } as const;
  surface.addEventListener("pointerdown", onPointerDown, capture);
  surface.addEventListener("pointermove", onPointerMove, capture);
  surface.addEventListener("pointerover", onOver, capture);
  surface.addEventListener("pointerleave", onLeave);
  surface.addEventListener("pointerup", onPointerUp, capture);
  surface.addEventListener("pointercancel", onPointerCancel, capture);
  surface.addEventListener("lostpointercapture", onLostCapture, capture);
  surface.addEventListener("click", onClick, capture);
  surface.addEventListener("contextmenu", onContextMenu, capture);
  surface.addEventListener("selectstart", onSelectStart, capture);
  surface.addEventListener("touchstart", onTouch, active);
  surface.addEventListener("touchmove", onTouch, active);
  return () => {
    // Unmounting mid-gesture: nothing is written.
    finish("abort", null);
    surface.removeEventListener("pointerdown", onPointerDown, capture);
    surface.removeEventListener("pointermove", onPointerMove, capture);
    surface.removeEventListener("pointerover", onOver, capture);
    surface.removeEventListener("pointerleave", onLeave);
    surface.removeEventListener("pointerup", onPointerUp, capture);
    surface.removeEventListener("pointercancel", onPointerCancel, capture);
    surface.removeEventListener("lostpointercapture", onLostCapture, capture);
    surface.removeEventListener("click", onClick, capture);
    surface.removeEventListener("contextmenu", onContextMenu, capture);
    surface.removeEventListener("selectstart", onSelectStart, capture);
    surface.removeEventListener("touchstart", onTouch, active);
    surface.removeEventListener("touchmove", onTouch, active);
    removeFromLock?.();
    unsubscribeCursor();
    if (cursorFrame) cancelAnimationFrame(cursorFrame);
    clearHoverGuide();
    setCursor("");
  };
}
