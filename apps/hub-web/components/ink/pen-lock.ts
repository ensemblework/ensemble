/**
 * Keeps the system's handwriting-to-text (iPadOS Scribble, a stylus writing into text fields elsewhere) off the
 * text a pen draws over, so a pen stroke is ink only, never ink and typed text at once.
 *
 * How WebKit starts Scribble (WebKit `WKScribbleController.mm`, `WKContentViewInteraction.mm`,
 * `Page::editableElementsInRect`, `WebPage::focusTextInputContextAndPlaceCaret`):
 *
 * - UIKit's `UIIndirectScribbleInteraction` asks the page for the writable elements around the Pencil. WebKit
 *   answers with a list hit test of that rect: a text `input` or `textarea` that is not read-only or disabled, or
 *   the root of editable content, where "editable" is the computed `-webkit-user-modify` (which `contenteditable`
 *   sets), and the focused element when it is in the rect.
 * - Once the strokes read as writing, it focuses that element and places the caret, which needs the element to
 *   be focusable and editable at that moment; an element already focused is taken as it is.
 * - The page has no say in between: Scribble's gestures are UIKit's, not WebKit's, so cancelling `touchstart` or
 *   `pointerdown` (which the driver already does during a stroke) does not stop it.
 *
 * So the lock makes text nobody is typing in read-only to the system while a pen is near or on an ink surface:
 * `data-ink-pen` on the root element turns every unfocused editable root `-webkit-user-modify: read-only`
 * (`ink.css`; layout does not change), text fields inside the surface become `readOnly`, and on an iPad, on contact,
 * a focused field on or near the surface is blurred: WebKit lets Scribble write into the focused field by what it
 * knew when it was focused. Elsewhere focus stays, so typing, drawing and ⌘Z twice still undoes the stroke and then
 * the typing. It is held on pen hover (an Apple Pencil 2 or Pro over an M2 or later
 * iPad sends hover pointer events, so text is locked before the tip lands) and on pen contact, and let go a moment
 * after the pen lifts or leaves, at once on a finger or mouse press (a finger tap still places the caret) and on
 * a pen press outside every ink surface. A pen tap on a link or button lets go before its click, so a control that
 * focuses the editor still can.
 *
 * On an iPad the lock is sticky (`sticky`): it stays after the pen lifts until a finger or mouse presses, a pen
 * presses outside every surface, or code focuses text (`focus()` lets it go first), and once a pen has been used on
 * this device a surface holds it from the start (`arm`). Scribble starts from UIKit's own touch, before the page
 * hears the pen land, so text unlocked between strokes (a pause to pick a colour) let the system show its own ink
 * over the stroke until the pen lifted. A pen with no hover (Apple Pencil 1, USB-C) landed on unlocked text the
 * same way.
 */

export const PEN_LOCK_ATTR = "data-ink-pen";

/** An iPad (iPadOS reports a Mac with touch): its pen is an Apple Pencil, and its handwriting is Scribble. */
export function applePencil(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}
const FIELD_ATTR = "data-ink-readonly";
/** How long text stays locked after the pen lifts or leaves: Scribble reads a word as several strokes. */
export const PEN_LOCK_GRACE_MS = 1000;
/** A focused field this close to the surface (CSS pixels) is in reach of the strokes Scribble reads. */
const NEAR_PX = 48;

const TEXT_INPUTS = new Set(["", "text", "search", "email", "url", "tel", "password", "number"]);

type Field = HTMLInputElement | HTMLTextAreaElement;

function isField(element: Element): element is Field {
  const view = element.ownerDocument.defaultView;
  if (!view) return false;
  if (element instanceof view.HTMLTextAreaElement) return true;
  return element instanceof view.HTMLInputElement && TEXT_INPUTS.has(element.type);
}

/** Text a person can type into: a text field, or anything inside editable content. */
export function isTextEntry(element: Element | null): boolean {
  if (!element) return false;
  if (isField(element)) return !element.readOnly && !element.disabled;
  const html = element as HTMLElement;
  if (html.isContentEditable === true) return true;
  // jsdom and other engines without `isContentEditable`: the nearest contenteditable decides.
  const root = element.closest("[contenteditable]");
  return !!root && root.getAttribute("contenteditable") !== "false";
}

function near(a: DOMRect, b: DOMRect, by: number): boolean {
  return a.right >= b.left - by && a.left <= b.right + by && a.bottom >= b.top - by && a.top <= b.bottom + by;
}

export type PenLockTimers = {
  set: (run: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

const browserTimers: PenLockTimers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class PenLock {
  private surfaces = new Set<HTMLElement>();
  private holders = new Set<HTMLElement>();
  private fields = new Set<Field>();
  private timer: unknown = null;
  private listening = false;
  /** Whether contact takes focus from a text field near the surface: where Scribble is (an iPad). */
  blurFocused = applePencil();
  /** Whether the lock stays once the pen lifts, until a press or a focus lets it go: where Scribble is (an iPad). */
  sticky = applePencil();
  private restoreFocus: (() => void) | null = null;

  constructor(
    readonly doc: Document,
    private readonly graceMs = PEN_LOCK_GRACE_MS,
    private readonly timers: PenLockTimers = browserTimers,
  ) {}

  /** Whether text is locked now. */
  get held(): boolean {
    return this.doc.documentElement.hasAttribute(PEN_LOCK_ATTR);
  }

  /** An ink surface: a pen pressed outside every surface lets the lock go. Returns the removal. */
  add(surface: HTMLElement): () => void {
    this.surfaces.add(surface);
    return () => {
      this.surfaces.delete(surface);
      if (this.holders.has(surface)) this.release();
    };
  }

  /**
   * A pen over `surface` (`contact` false: hovering) or on it (`contact` true: a stroke, erase, lasso or tap
   * starts). `blur` (default: on contact) takes focus from a text field on or near the surface.
   */
  hold(surface: HTMLElement, contact: boolean, blur = contact): void {
    this.cancelTimer();
    if (blur) this.blurNear(surface);
    if (!this.held) this.doc.documentElement.setAttribute(PEN_LOCK_ATTR, "");
    // Fields are locked once per surface and hold; a blurred field is locked on contact.
    if (!this.holders.has(surface) || blur) {
      this.holders.add(surface);
      this.lockFields(surface);
    }
    this.listen();
  }

  /** Takes focus from a text field on or near `surface`, as a stroke starts that is not a tap (on an iPad). */
  blurNear(surface: HTMLElement): void {
    if (!this.blurFocused) return;
    const active = this.doc.activeElement;
    if (!(active instanceof this.doc.defaultView!.HTMLElement) || !isTextEntry(active)) return;
    if (active.closest("[data-ink-chrome]")) return;
    if (surface.contains(active) || near(active.getBoundingClientRect(), surface.getBoundingClientRect(), NEAR_PX)) active.blur();
    if (this.held && surface.contains(active) && isField(active) && !active.readOnly && !active.disabled) this.lockField(active);
  }

  /**
   * A surface on a device where a pen was used: text is locked before any pen comes (sticky locks only), so the
   * first stroke finds it locked too. A press or a focus lets it go as usual.
   */
  arm(surface: HTMLElement): void {
    if (!this.sticky || this.held) return;
    this.hold(surface, false, false);
  }

  /** The pen lifted or moved on: text is unlocked after the grace period, unless the pen is back first (a sticky lock stays). */
  releaseSoon(): void {
    if (!this.held) return;
    if (this.sticky) {
      this.cancelTimer();
      return;
    }
    this.cancelTimer();
    this.timer = this.timers.set(() => {
      this.timer = null;
      this.release();
    }, this.graceMs);
  }

  /** Text is text again now. */
  release(): void {
    this.cancelTimer();
    this.doc.documentElement.removeAttribute(PEN_LOCK_ATTR);
    for (const field of this.fields) {
      if (field.hasAttribute(FIELD_ATTR)) {
        field.removeAttribute(FIELD_ATTR);
        field.readOnly = false;
      }
    }
    this.fields.clear();
    this.holders.clear();
    this.unlisten();
  }

  private lockFields(surface: HTMLElement): void {
    const active = this.doc.activeElement;
    for (const field of surface.querySelectorAll<Field>("input, textarea")) {
      if (field === active || !isField(field) || field.readOnly || field.disabled) continue;
      if (field.closest("[data-ink-chrome]")) continue;
      this.lockField(field);
    }
  }

  private lockField(field: Field): void {
    field.readOnly = true;
    field.setAttribute(FIELD_ATTR, "");
    this.fields.add(field);
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }

  /** Any press that is not a pen on an ink surface: a finger or mouse taps text, a pen goes to the app's controls. */
  private readonly onPress = (event: PointerEvent) => {
    if (event.pointerType === "pen") {
      const target = event.target instanceof this.doc.defaultView!.Node ? event.target : null;
      if (target && [...this.surfaces].some((surface) => surface.contains(target))) return;
    }
    this.release();
  };

  private listen(): void {
    if (this.listening) return;
    this.listening = true;
    this.doc.defaultView?.addEventListener("pointerdown", this.onPress, true);
    this.watchFocus();
  }

  private unlisten(): void {
    if (!this.listening) return;
    this.listening = false;
    this.doc.defaultView?.removeEventListener("pointerdown", this.onPress, true);
    this.restoreFocus?.();
    this.restoreFocus = null;
  }

  /**
   * While text is locked, code that focuses it (the editor's own focus, a host's "write here") lets the lock go
   * first: locked text cannot take focus. Only while held, and only for text entry outside the layer's controls.
   */
  private watchFocus(): void {
    const view = this.doc.defaultView as (Window & typeof globalThis) | null;
    const proto = view?.HTMLElement?.prototype;
    if (!proto || this.restoreFocus) return;
    const original = proto.focus;
    const lock = this;
    const focus = function (this: HTMLElement, options?: FocusOptions) {
      if (lock.held && isTextEntry(this) && !this.closest("[data-ink-chrome]")) lock.release();
      return original.call(this, options);
    };
    proto.focus = focus;
    this.restoreFocus = () => {
      if (proto.focus === focus) proto.focus = original;
    };
  }
}

let shared: PenLock | null = null;

/** The page's one lock: every ink surface on the page shares it. */
export function penLock(): PenLock | null {
  if (typeof document === "undefined") return null;
  if (!shared || shared.doc !== document) shared = new PenLock(document);
  return shared;
}
