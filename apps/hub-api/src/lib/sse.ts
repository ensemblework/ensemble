import { EventEmitter } from "node:events";
import type { FastifyReply, FastifyRequest } from "fastify";
import { streamCorsHeaders } from "./cors-origin.js";
import { hubCorsPolicy } from "./hub-cors.js";
import { currentScope } from "../sharing/context.js";

/**
 * `to` limits a frame to one person (an account id). `about` names the one item a frame is
 * about, so a person with a single shared item hears only about that item.
 */
export type Frame = {
  event: string;
  data: unknown;
  to?: string;
  about?: { kind: string; id: string };
  ownerOnly?: boolean;
  /**
   * Only the screens watching one thing hear it, as `account:client` keys (a whiteboard's pointer and live-stroke
   * frames, drawings/whiteboard-live.ts); a stream whose ticket named no client hears none.
   */
  watchers?: ReadonlySet<string>;
};

/** Who is listening. Without it (device streams, older callers) the listener is the owner. */
export type Listener = {
  accountId?: string;
  owner?: boolean;
  /** Set for a single shared item: only frames about it get through. */
  share?: { kind: string; resourceId: string; shareId?: string; linkId?: string };
  /** The account channel of someone working in another space: personal frames only. */
  personalOnly?: boolean;
  /** A computer's runtime on its device stream: which runtime process (`INSTANCE_HEADER`), and when the stream opened. */
  runtime?: { instance: string; openedAt: number };
  /** The screen (browser tab, app launch) this stream belongs to, named on its ticket: frames for watchers find it by it. */
  client?: string;
};

type Subscriber = { reply: FastifyReply; listener: Listener };

/** Frames for the person who acted: an assistant reply streams to them, not to the space. */
const ACTOR_EVENTS = new Set(["assistant.frame", "assistant.acted", "undo.changed", "undo.recorded"]);
/** The owner's private surfaces: reminders, connected-app syncs, their computers. */
const OWNER_EVENTS = new Set(["reminder.due", "sync", "device"]);
/** Live co-editing steps on a page or task page (pages/collab.ts). */
const PAGE_STEPS = "page.steps";
/** Reach you on your account channel wherever you are working. */
const PERSONAL_EVENTS = new Set(["sharing.changed", "notification", "activity.changed", "settings.changed"]);

function ids(data: unknown): string[] {
  if (!data || typeof data !== "object") return [];
  const row = data as Record<string, unknown>;
  return [row.id, row.taskId, row.pageId, row.resourceId].filter((value): value is string => typeof value === "string");
}

/**
 * Ink on a target (`drawing.changed`, routes/drawings.ts): a page, diagram or meeting share hears about its own
 * item's ink, a task share about its task page's ink, and a board share about any task page's ink, as it opens
 * those pages today.
 */
function drawingSees(share: NonNullable<Listener["share"]>, data: unknown): boolean {
  const notice = (data ?? {}) as { kind?: unknown; id?: unknown; taskId?: unknown };
  switch (share.kind) {
    case "page":
    case "diagram":
    case "meeting":
      return notice.kind === share.kind && notice.id === share.resourceId;
    case "task":
      return typeof notice.taskId === "string" && notice.taskId === share.resourceId;
    case "board":
      return typeof notice.taskId === "string";
    default:
      return false;
  }
}

/** Whether one shared item's viewer may see a frame. Unknown frames stay out. */
function shareSees(share: NonNullable<Listener["share"]>, frame: Frame): boolean {
  if (frame.event === "drawing.changed") return drawingSees(share, frame.data);
  if (frame.about) return frame.about.kind === share.kind && frame.about.id === share.resourceId;
  const about = ids(frame.data);
  switch (share.kind) {
    case "page":
    case "task":
      return (frame.event === "page" || frame.event === "task" || frame.event === PAGE_STEPS) && about.includes(share.resourceId);
    case "board":
      return frame.event === "task" || ((frame.event === "page" || frame.event === PAGE_STEPS) && Boolean((frame.data as { taskId?: string } | null)?.taskId));
    case "diagram":
    case "plot":
    case "plot_space":
      return frame.event === "context" && about.includes(share.resourceId);
    case "workspace":
      return frame.event === "workspace" || frame.event === "agent";
    default:
      return false;
  }
}

export function delivers(listener: Listener, frame: Frame, actor: string | undefined): boolean {
  if (frame.watchers && !(listener.client && listener.accountId && frame.watchers.has(`${listener.accountId}:${listener.client}`))) return false;
  if (listener.personalOnly) {
    // A write's own notice (lib/live-writes.ts) reaches your account channel when it is about your own rows (notifications).
    const personal = PERSONAL_EVENTS.has(frame.event) || (frame.event === "changed" && (frame.data as { personal?: unknown } | null)?.personal === true);
    return personal && (!frame.to || frame.to === listener.accountId);
  }
  const owner = listener.owner ?? true;
  if (frame.ownerOnly && !owner) return false;
  if (frame.to) return frame.to === listener.accountId || (!listener.accountId && owner);
  if (ACTOR_EVENTS.has(frame.event)) return actor ? actor === listener.accountId || (!listener.accountId && owner) : owner;
  if (OWNER_EVENTS.has(frame.event)) return owner;
  if (listener.share) return shareSees(listener.share, frame);
  return true;
}

class SseHub {
  private readonly channels = new Map<string, Set<Subscriber>>();
  private readonly bus = new EventEmitter();

  subscribe(userId: string, reply: FastifyReply, listener: Listener = {}): void {
    let set = this.channels.get(userId);
    if (!set) {
      set = new Set();
      this.channels.set(userId, set);
    }
    const subscriber = { reply, listener };
    set.add(subscriber);
    reply.raw.on("close", () => this.drop(userId, subscriber));
  }

  private drop(userId: string, subscriber: Subscriber): void {
    const set = this.channels.get(userId);
    if (!set) return;
    set.delete(subscriber);
    if (set.size === 0) this.channels.delete(userId);
  }

  /** Open streams and the channels (spaces) they listen on, for /metrics. */
  stats(): { streams: number; channels: number } {
    let streams = 0;
    for (const set of this.channels.values()) streams += set.size;
    return { streams, channels: this.channels.size };
  }

  unsubscribe(userId: string, reply: FastifyReply): void {
    const set = this.channels.get(userId);
    if (!set) return;
    for (const subscriber of set) if (subscriber.reply === reply) this.drop(userId, subscriber);
  }

  /**
   * Closes the streams on a channel that match, for example everyone someone stopped sharing
   * with. Their tab reconnects with a fresh ticket, which checks access again.
   */
  close(channel: string, match: (listener: Listener) => boolean = () => true): number {
    const set = this.channels.get(channel);
    if (!set) return 0;
    let closed = 0;
    for (const subscriber of [...set]) {
      if (!match(subscriber.listener)) continue;
      this.drop(channel, subscriber);
      closed += 1;
      try {
        subscriber.reply.raw.end("event: sharing.changed\ndata: {}\n\n");
      } catch {
        // Already gone.
      }
    }
    return closed;
  }

  /**
   * Ends the streams of other runtimes on a device's channel that opened before `newest`, writing `frame` as
   * their last. Whatever order two openings are handled in, only the newest stays. The runtimes closed.
   */
  replace(channel: string, newest: { instance: string; openedAt: number }, frame: Frame): string[] {
    const set = this.channels.get(channel);
    if (!set) return [];
    const closed: string[] = [];
    for (const subscriber of [...set]) {
      const runtime = subscriber.listener.runtime;
      if (!runtime || runtime.instance === newest.instance) continue;
      if (runtime.openedAt > newest.openedAt || (runtime.openedAt === newest.openedAt && runtime.instance > newest.instance)) continue;
      this.drop(channel, subscriber);
      closed.push(runtime.instance);
      const socket = subscriber.reply.raw;
      if (socket.destroyed || socket.writableEnded) continue;
      try {
        socket.end(`event: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`);
      } catch {
        // The computer already hung up.
      }
    }
    return closed;
  }

  /** Whether a computer's runtime (`INSTANCE_HEADER`) has its event stream open on a device's channel in this process. */
  runtimeOpen(channel: string, instance: string): boolean {
    for (const subscriber of this.channels.get(channel) ?? []) {
      const socket = subscriber.reply.raw;
      if (subscriber.listener.runtime?.instance === instance && !socket.destroyed && !socket.writableEnded) return true;
    }
    return false;
  }

  /** How many streams are open on a channel. */
  listeners(userId: string): number {
    return this.channels.get(userId)?.size ?? 0;
  }

  publish(userId: string, frame: Frame): void {
    this.write(userId, frame, false);
  }

  /** Write one frame to every subscriber on `userId`, then close those streams. */
  end(userId: string, frame: Frame): void {
    this.write(userId, frame, true);
  }

  private write(userId: string, frame: Frame, close: boolean): void {
    this.bus.emit("frame", { userId, frame });
    const set = this.channels.get(userId);
    if (!set) return;
    const payload = `event: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`;
    const actor = ACTOR_EVENTS.has(frame.event) ? currentScope()?.accountId : undefined;
    for (const subscriber of close ? [...set] : set) {
      if (!delivers(subscriber.listener, frame, actor)) continue;
      if (close) this.drop(userId, subscriber);
      const socket = subscriber.reply.raw;
      if (close) {
        if (socket.destroyed || socket.writableEnded) continue;
        try {
          socket.end(payload);
        } catch {
          // The computer already hung up.
        }
        continue;
      }
      socket.write(payload);
    }
  }

  /** Every frame as it is written: tests, and live pages that re-read what a write changed (pages/collab.ts). */
  onFrame(listener: (event: { userId: string; frame: Frame }) => void): () => void {
    this.bus.on("frame", listener);
    return () => this.bus.off("frame", listener);
  }
}

export const sseHub = new SseHub();

export async function sseHandler(request: FastifyRequest, reply: FastifyReply, userId: string, listener: Listener = {}): Promise<void> {
  reply.hijack();
  const headers: Record<string, string> = {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  };
  // hijack() skips @fastify/cors, so the stream adds the same allowlist itself.
  Object.assign(headers, streamCorsHeaders(request.headers.origin, hubCorsPolicy()));
  reply.raw.writeHead(200, headers);
  reply.raw.write(":\n\n");
  sseHub.subscribe(userId, reply, listener);
  // Working in a space that is not your account: your own notices still reach you.
  if (listener.accountId && listener.accountId !== userId) sseHub.subscribe(listener.accountId, reply, { accountId: listener.accountId, personalOnly: true });
  const ping = setInterval(() => {
    if (reply.raw.destroyed || reply.raw.writableEnded) {
      clearInterval(ping);
      return;
    }
    try {
      reply.raw.write("event: ping\ndata: {}\n\n");
    } catch {
      clearInterval(ping);
    }
  }, 25_000);
  reply.raw.on("close", () => clearInterval(ping));
}
