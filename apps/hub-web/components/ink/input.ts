/**
 * Who draws: pen detection, palm rejection, and the host's Draw mode. Pure, so it is tested without a browser.
 *
 * - The first `pointerType === "pen"` pointer marks a pen as seen for the browser session.
 * - Once a pen is seen, touch never draws (a resting palm arrives as touch), unless the person turns on
 *   "Draw with finger". Touches during a pen stroke, and for a short cooldown after the pen lifts, are
 *   swallowed so a palm cannot scroll or tap the page under the pen.
 * - Pen hover (no contact) never starts a stroke.
 * - A pen's eraser end (Wacom, Surface, USI: `buttons & 32`, or `button` 5 as it goes down) erases, and so does its
 *   tip while the barrel (side) button is held (`buttons & 2`); letting go of the button goes back to the tool in
 *   hand. Windows may report a barrel press with contact as the right button alone, so contact is read from the
 *   pressure as well as from the tip's button.
 * - A mouse draws only while the host's Draw mode is on.
 */

/** `pen`: a pen draws, other pointers belong to the host. `draw`: the host's Draw is on. `off`: read only. */
export type InkMode = "pen" | "draw" | "off";

export type PointerFacts = {
  pointerType: string;
  button: number;
  buttons: number;
  timeStamp: number;
  /** 0 for a hovering pen; a contact without a reading counts as pressed. */
  pressure?: number;
};

export type Decision =
  | { action: "draw"; erase: boolean }
  /** Not ours: the host handles it (scroll, select text, drag a block). */
  | { action: "pass" }
  /** Nobody gets it: a palm. */
  | { action: "swallow" };

export const PALM_COOLDOWN_MS = 300;
const PEN_SEEN_KEY = "ensemble.ink.penSeen";

const BUTTON_CONTACT = 1;
const BUTTON_BARREL = 2;
const BUTTON_ERASER = 32;
const BARREL_BUTTON = 2;
const ERASER_BUTTON = 5;

/** What a pen's buttons ask for now: `eraser` while its eraser end is down or its barrel button is held. */
export function penHeldTool(event: { pointerType: string; buttons: number; button: number }): "eraser" | null {
  if (event.pointerType !== "pen") return null;
  const eraserEnd = (event.buttons & BUTTON_ERASER) !== 0 || (event.button === ERASER_BUTTON && event.buttons !== 0);
  const barrel = (event.buttons & BUTTON_BARREL) !== 0;
  return eraserEnd || barrel ? "eraser" : null;
}

/** Whether a pen event touches the surface: the tip's button, or the eraser end or barrel with pressure. */
export function penContact(event: { buttons: number; button: number; pressure?: number }): boolean {
  if ((event.buttons & BUTTON_CONTACT) !== 0) return true;
  const other = (event.buttons & (BUTTON_ERASER | BUTTON_BARREL)) !== 0 || event.button === ERASER_BUTTON || event.button === BARREL_BUTTON;
  return other && (event.pressure === undefined || event.pressure > 0);
}

export function penRemembered(): boolean {
  try {
    return typeof sessionStorage !== "undefined" && sessionStorage.getItem(PEN_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberPen(): void {
  try {
    sessionStorage.setItem(PEN_SEEN_KEY, "1");
  } catch {
    // Private mode or storage off: the pen is remembered for this page only.
  }
}

export class PenSense {
  penSeen: boolean;
  fingerDraws = false;
  /**
   * The person turned on "Pencil types text here" on a host with text (a page): in `pen` mode a pen is not taken,
   * so the system's handwriting (iPadOS Scribble) types with it. The host's Draw mode still draws with it.
   */
  penTypes = false;
  private lastPenUp = -Infinity;
  private active: string | null = null;

  constructor(penSeen = false, private readonly cooldownMs = PALM_COOLDOWN_MS) {
    this.penSeen = penSeen;
  }

  /** True while a stroke (or erase, lasso, move) is in progress. */
  get busy(): boolean {
    return this.active !== null;
  }

  /** Decides what a pointer-down is for. Call `begin` when the caller takes it. */
  down(event: PointerFacts, mode: InkMode): Decision {
    const type = event.pointerType;
    if (type === "pen") this.penSeen = true;
    if (this.active !== null) return type === "touch" ? { action: "swallow" } : { action: "pass" };
    if (mode === "off") return { action: "pass" };
    if (type === "pen") {
      if (!this.penDraws(mode)) return { action: "pass" };
      // A barrel press while hovering is a pointer-down without contact: it changes the tool, it draws nothing.
      if (!penContact(event)) return { action: "pass" };
      const erase = (event.buttons & (BUTTON_ERASER | BUTTON_BARREL)) !== 0 || event.button === ERASER_BUTTON;
      return { action: "draw", erase };
    }
    if (type === "touch") {
      if (event.timeStamp - this.lastPenUp < this.cooldownMs) return { action: "swallow" };
      if (this.fingerDraws || (mode === "draw" && !this.penSeen)) return { action: "draw", erase: false };
      return { action: "pass" };
    }
    if (mode === "draw" && event.button === 0) return { action: "draw", erase: false };
    return { action: "pass" };
  }

  /** Whether a pen draws in `mode`, so the text under it must not take its strokes as handwriting (`pen-lock.ts`). */
  penDraws(mode: InkMode): boolean {
    return mode !== "off" && !(this.penTypes && mode === "pen");
  }

  /** Touches are refused for drawing while this returns true: a pen stroke or its cooldown. */
  palmGuard(timeStamp: number): boolean {
    return this.active === "pen" || timeStamp - this.lastPenUp < this.cooldownMs;
  }

  begin(pointerType: string): void {
    this.active = pointerType;
  }

  end(pointerType: string, timeStamp: number): void {
    if (pointerType === "pen") this.lastPenUp = timeStamp;
    this.active = null;
  }
}
