import type { StoredElement } from "@ensemble/drawing";

// Live collaboration on a whiteboard (docs/stylus-drawing-build.md, D4), with no Excalidraw import: who is on
// the board and who draws (`POST …/watch`, renewed while it is open), this person's pointer and stroke in
// progress going out (`…/pointer`, `…/live`, only while another screen is on the board), and other people's
// arriving as `drawing.pointer`, `drawing.live` and `drawing.watchers` frames that only the board's screens hear.

export type LivePerson = { accountId: string; name: string; initials: string; color: string; editing: boolean; waiting: boolean };
export type WatchAnswer = { editing: boolean; limit: number; screens?: number; renewMs: number; expiresMs: number; people: LivePerson[] };
export type LivePointer = { x: number; y: number; tool: "pointer" | "laser"; down: boolean };

/** Another person's stroke in progress, as the canvas overlay draws it (Excalidraw freedraw fields). */
export type LiveStrokeElement = {
  id: string;
  type: "freedraw";
  x: number;
  y: number;
  points: Array<[number, number]>;
  pressures: number[];
  simulatePressure: boolean;
  strokeColor: string;
  strokeWidth: number;
  opacity: number;
};
export type LiveStroke = { key: string; accountId: string; element: LiveStrokeElement; done: boolean; at: number };
/** Another screen's pointer, keyed by `accountId:client`. */
export type LiveCursor = LivePointer & { accountId: string; at: number };

type StrokeFrame = Omit<LiveStrokeElement, "type"> & { from: number; done: boolean };

export type LiveApi = {
  watch: (body: { client: string; open: boolean; edit: boolean }, options?: { keepalive?: boolean }) => Promise<WatchAnswer>;
  pointer: (body: { client: string; pointer: LivePointer }) => Promise<unknown>;
  live: (body: { client: string; stroke: StrokeFrame; pointer?: Pick<LivePointer, "x" | "y"> }) => Promise<unknown>;
};

export type LiveState = {
  /** The first watch answer arrived: whether this person may draw is known. */
  joined: boolean;
  editing: boolean;
  limit: number;
  /** Screens on the board, this one included (0 until the first answer). */
  screens: number;
  people: readonly LivePerson[];
  /** Other screens' pointers, by `accountId:client`. */
  pointers: ReadonlyMap<string, LiveCursor>;
  strokes: readonly LiveStroke[];
  /** The session ended: nothing more goes out from this screen. */
  signedOut: boolean;
};

/** At most this often a pointer goes out (about twelve a second). */
export const POINTER_MS = 80;
/** A stroke in progress goes out about ten times a second. */
export const LIVE_MS = 100;
/** A stroke whose sender went quiet is dropped; one finished whose element has not arrived, a little later. */
export const STROKE_IDLE_MS = 3_000;
export const STROKE_DONE_MS = 6_000;
const FRAME_POINTS_MAX = 600;
/** The most points a stroke in progress grows to on a receiver; the finished element brings the rest. */
export const LIVE_STROKE_POINTS_MAX = 4_000;

type Timers = { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void };

const EMPTY_POINTERS: ReadonlyMap<string, LiveCursor> = new Map();

/** Boards open on this screen (by board id), so closing one view does not close the board under another view of it. */
const openHere = new Map<string, number>();

export class BoardLive {
  private state: LiveState = { joined: false, editing: false, limit: 5, screens: 0, people: [], pointers: EMPTY_POINTERS, strokes: [], signedOut: false };
  private readonly listeners = new Set<() => void>();
  private readonly timers: Timers;
  private readonly now: () => number;
  private renewTimer: unknown = null;
  private sweepTimer: unknown = null;
  private pointerTimer: unknown = null;
  private liveTimer: unknown = null;
  private pendingPointer: LivePointer | null = null;
  private lastPointerAt = 0;
  private outgoing: { id: string; sent: number; element: StoredElement | null; done: boolean } | null = null;
  private renewMs = 15_000;
  private stopped = false;
  private started = false;

  constructor(
    private readonly options: {
      boardId: string;
      me: string;
      client: string;
      api: LiveApi;
      /** Whether this screen asks for a place: an editor of the space, on a board that is not archived. */
      wantsEdit: () => boolean;
      timers?: Timers;
      now?: () => number;
    },
  ) {
    this.timers = options.timers ?? { set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) };
    this.now = options.now ?? Date.now;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): LiveState => this.state;

  private set(next: Partial<LiveState>): void {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }

  /** Opens the board: watches now, and again every `renewMs` until `stop`. */
  start(): Promise<void> {
    if (this.stopped || !this.started) openHere.set(this.options.boardId, (openHere.get(this.options.boardId) ?? 0) + 1);
    this.started = true;
    this.stopped = false;
    this.scheduleSweep();
    return this.renew();
  }

  /** Says the board is still open (or asks for a place again), now. Nothing once the board is closed here. */
  async renew(): Promise<void> {
    if (this.stopped) return;
    if (this.renewTimer !== null) this.timers.clear(this.renewTimer);
    this.renewTimer = null;
    try {
      const answer = await this.options.api.watch({ client: this.options.client, open: true, edit: this.options.wantsEdit() });
      if (this.stopped) return;
      this.renewMs = answer.renewMs;
      this.set({ joined: true, editing: answer.editing, limit: answer.limit, screens: answer.screens ?? this.state.screens, people: answer.people, signedOut: false, ...this.keepPresent(answer.people) });
    } catch {
      // Offline or the server restarted: the next renewal asks again. Saving waits in the outbox meanwhile.
      if (!this.state.joined && !this.stopped) this.set({ joined: true, editing: this.options.wantsEdit() });
    }
    if (!this.stopped) this.renewTimer = this.timers.set(() => void this.renew(), this.renewMs);
  }

  /** Closes the board on this screen; with `keepalive` the request survives the tab closing. */
  stop(options: { keepalive?: boolean } = {}): void {
    if (this.stopped) return;
    this.stopped = true;
    for (const timer of [this.renewTimer, this.sweepTimer, this.pointerTimer, this.liveTimer]) if (timer !== null) this.timers.clear(timer);
    this.renewTimer = this.sweepTimer = this.pointerTimer = this.liveTimer = null;
    const left = (openHere.get(this.options.boardId) ?? 1) - 1;
    if (left > 0) {
      openHere.set(this.options.boardId, left);
      return;
    }
    openHere.delete(this.options.boardId);
    void this.options.api.watch({ client: this.options.client, open: false, edit: false }, options).catch(() => undefined);
  }

  /** Another screen is on the board to hear this one's frames. */
  private heard(): boolean {
    return this.state.screens > 1 && !this.state.signedOut;
  }

  /**
   * This person's pointer moved (scene coordinates). Sent at most every `POINTER_MS`, and only while another
   * screen is on the board; a stroke in progress carries it instead.
   */
  pointer(pointer: LivePointer): void {
    if (!this.state.editing || this.stopped || this.outgoing || !this.heard()) return;
    this.pendingPointer = pointer;
    if (this.pointerTimer !== null) return;
    const wait = Math.max(0, POINTER_MS - (this.now() - this.lastPointerAt));
    this.pointerTimer = this.timers.set(() => {
      this.pointerTimer = null;
      const next = this.pendingPointer;
      this.pendingPointer = null;
      if (!next || this.stopped || !this.state.editing || !this.heard()) return;
      this.lastPointerAt = this.now();
      void this.options.api.pointer({ client: this.options.client, pointer: next }).catch((error: unknown) => this.refusedFrame(error));
    }, wait);
  }

  /** The element being drawn changed (or ended: null). Freehand strokes go out as they are drawn. */
  drawing(element: StoredElement | null): void {
    if (!this.state.editing || this.stopped) return;
    if (!element) {
      if (this.outgoing) {
        this.outgoing.done = true;
        this.flushLive();
      }
      return;
    }
    if (element.type !== "freedraw") return;
    if (!this.outgoing || this.outgoing.id !== element.id) {
      if (this.outgoing) {
        this.outgoing.done = true;
        this.flushLive();
      }
      this.outgoing = { id: element.id, sent: 0, element, done: false };
    } else this.outgoing.element = element;
    if (this.liveTimer === null) this.liveTimer = this.timers.set(() => this.flushLive(), LIVE_MS);
  }

  private flushLive(): void {
    if (this.liveTimer !== null) this.timers.clear(this.liveTimer);
    this.liveTimer = null;
    const outgoing = this.outgoing;
    const element = outgoing?.element as unknown as { id: string; x: number; y: number; points?: Array<[number, number]>; pressures?: number[]; simulatePressure?: boolean; strokeColor?: string; strokeWidth?: number; opacity?: number } | null;
    if (!outgoing || !element) return;
    // Alone on the board: nothing goes out, and nothing counts as sent, so someone arriving mid-stroke gets it all.
    if (!this.heard()) {
      if (outgoing.done) this.outgoing = null;
      else this.liveTimer = this.timers.set(() => this.flushLive(), LIVE_MS);
      return;
    }
    const points = (element.points ?? []).slice(outgoing.sent, outgoing.sent + FRAME_POINTS_MAX);
    if (!points.length && !outgoing.done) return;
    const pressures = element.pressures?.length ? element.pressures.slice(outgoing.sent, outgoing.sent + points.length) : undefined;
    const from = outgoing.sent;
    outgoing.sent += points.length;
    const more = outgoing.sent < (element.points?.length ?? 0);
    const done = outgoing.done && !more;
    const last = points.at(-1);
    void this.options.api
      .live({
        client: this.options.client,
        stroke: {
          id: element.id,
          from,
          x: element.x,
          y: element.y,
          points,
          ...(pressures && pressures.length === points.length ? { pressures } : {}),
          simulatePressure: element.simulatePressure ?? true,
          strokeColor: element.strokeColor ?? "#1e1e1e",
          strokeWidth: element.strokeWidth ?? 2,
          opacity: element.opacity ?? 100,
          done,
        } as StrokeFrame,
        ...(last ? { pointer: { x: element.x + last[0], y: element.y + last[1] } } : {}),
      })
      .catch((error: unknown) => this.refusedFrame(error));
    if (done) this.outgoing = null;
    else if (more || !outgoing.done) this.liveTimer = this.timers.set(() => this.flushLive(), LIVE_MS);
  }

  /**
   * A frame the server refused. For want of a place or a watch (the server restarted, the watch lapsed): ask
   * again. The session ended (401): nothing more goes out from this screen; the next save takes the person to sign in.
   */
  private refusedFrame(error: unknown): void {
    const status = (error as { status?: number } | null)?.status;
    if (status === 401) {
      this.outgoing = null;
      this.set({ signedOut: true });
      return;
    }
    if (status === 409) void this.renew();
  }

  /** A frame from the event stream for this board. */
  frame(event: string, data: unknown): void {
    if (this.stopped || !data || typeof data !== "object") return;
    const row = data as Record<string, unknown>;
    if (row.kind !== "whiteboard" || row.id !== this.options.boardId) return;
    if (event === "drawing.watchers") {
      const people = Array.isArray(row.people) ? (row.people as LivePerson[]) : [];
      const mine = people.find((person) => person.accountId === this.options.me);
      const screens = typeof row.screens === "number" ? row.screens : this.state.screens;
      this.set({ people, screens, limit: typeof row.limit === "number" ? row.limit : this.state.limit, editing: Boolean(mine?.editing), ...this.keepPresent(people) });
      return;
    }
    if (typeof row.accountId !== "string" || typeof row.client !== "string") return;
    if (row.accountId === this.options.me && row.client === this.options.client) return;
    const accountId = row.accountId;
    const screen = `${accountId}:${row.client}`;
    const at = this.now();
    if (event === "drawing.pointer") {
      const pointers = new Map(this.state.pointers);
      pointers.set(screen, { accountId, x: Number(row.x), y: Number(row.y), tool: row.tool === "laser" ? "laser" : "pointer", down: row.down === true, at });
      this.set({ pointers });
      return;
    }
    if (event === "drawing.live" && row.stroke && typeof row.stroke === "object") {
      const frame = row.stroke as StrokeFrame;
      const key = `${screen}:${frame.id}`;
      const current = this.state.strokes.find((stroke) => stroke.key === key);
      // Frames follow on from what is here: one that does not (lost, out of order, or a stroke joined midway) is
      // dropped, and the finished element brings the stroke. A stroke stops growing here at the cap.
      const known = current?.element.points.length ?? 0;
      if (frame.from !== known || !Array.isArray(frame.points)) return;
      const room = Math.max(0, LIVE_STROKE_POINTS_MAX - known);
      const added = frame.points.slice(0, room);
      const points = [...(current?.element.points ?? []), ...added];
      const pressures = frame.pressures ? [...(current?.element.pressures ?? []), ...frame.pressures.slice(0, room)] : [];
      const element: LiveStrokeElement = {
        id: frame.id,
        type: "freedraw",
        x: frame.x,
        y: frame.y,
        points,
        pressures: pressures.length === points.length ? pressures : [],
        simulatePressure: frame.simulatePressure || pressures.length !== points.length,
        strokeColor: frame.strokeColor,
        strokeWidth: frame.strokeWidth,
        opacity: frame.opacity,
      };
      const strokes = this.state.strokes.filter((stroke) => stroke.key !== key);
      strokes.push({ key, accountId, element, done: frame.done, at });
      const pointer = row.pointer as { x?: unknown; y?: unknown } | undefined;
      const next: Partial<LiveState> = { strokes };
      if (pointer && typeof pointer.x === "number" && typeof pointer.y === "number") {
        const pointers = new Map(this.state.pointers);
        pointers.set(screen, { accountId, x: pointer.x, y: pointer.y, tool: "pointer", down: !frame.done, at });
        next.pointers = pointers;
      }
      this.set(next);
    }
  }

  /** Elements arrived through the element write: the strokes in progress they finish leave the overlay. */
  arrived(elements: readonly StoredElement[]): void {
    if (!this.state.strokes.length) return;
    const ids = new Set(elements.map((element) => element.id));
    const strokes = this.state.strokes.filter((stroke) => !ids.has(stroke.element.id));
    if (strokes.length !== this.state.strokes.length) this.set({ strokes });
  }

  /** Drops strokes whose sender went quiet, and finished ones whose element never came. */
  sweep(): void {
    const now = this.now();
    const strokes = this.state.strokes.filter((stroke) => now - stroke.at < (stroke.done ? STROKE_DONE_MS : STROKE_IDLE_MS));
    if (strokes.length !== this.state.strokes.length) this.set({ strokes });
  }

  private scheduleSweep(): void {
    if (this.sweepTimer !== null) this.timers.clear(this.sweepTimer);
    this.sweepTimer = this.timers.set(() => {
      this.sweepTimer = null;
      this.sweep();
      if (!this.stopped) this.scheduleSweep();
    }, 1_000);
  }

  /** Pointers and strokes of people no longer on the board go with them. */
  private keepPresent(people: readonly LivePerson[]): Partial<LiveState> {
    const here = new Set(people.filter((person) => person.editing).map((person) => person.accountId));
    const pointers = new Map([...this.state.pointers].filter(([, pointer]) => here.has(pointer.accountId)));
    const strokes = this.state.strokes.filter((stroke) => here.has(stroke.accountId));
    return {
      ...(pointers.size !== this.state.pointers.size ? { pointers } : {}),
      ...(strokes.length !== this.state.strokes.length ? { strokes } : {}),
    };
  }

  dispose(): void {
    this.listeners.clear();
  }
}

/** Who to show where: people drawing, then watching; the cap notice names the people drawing. */
export function fullBoardLine(people: readonly LivePerson[], limit: number): string {
  const drawing = people.filter((person) => person.editing).map((person) => person.name);
  const names = drawing.length <= 1 ? drawing.join("") : `${drawing.slice(0, -1).join(", ")} and ${drawing.at(-1)}`;
  return `${limit} people are drawing on this whiteboard${names ? `: ${names}` : ""}. You can watch, and you can draw once one of them leaves.`;
}
