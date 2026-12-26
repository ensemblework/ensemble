import { AsyncLocalStorage } from "node:async_hooks";
import { Prisma, type PrismaClient } from "@prisma/client";
import { currentScope } from "../sharing/context.js";
import { sseHub, type Frame } from "./sse.js";

/**
 * Every write tells open screens that something changed, even where the code that wrote forgot to.
 *
 * Most writers publish their own event (`task`, `page`, `decision`…), and screens refresh from those. Many paths do
 * not: an agent's run moving on through the internal API, a connector's triage, a background job, a Node's request
 * waiting on you. Their rows changed and no screen heard, so the person had to reload. This layer watches every
 * create, update, upsert and delete on the models a screen shows, and once the write has committed sends one
 * `changed` frame on the space's channel naming the models (and the rows) that moved. The web app maps each model
 * to the queries it shows (`apps/hub-web/lib/live-models.ts`).
 *
 * - A frame goes out only after the transaction that wrote commits, and never for one that rolled back.
 * - Writes within a moment are sent together, and a channel gets at most one such frame a second.
 * - A model whose own event already went out on that channel meanwhile is left out: the writer's frame said it.
 *
 * Docs: docs/02 "Live updates".
 */

/** The `changed` frame: which models moved, and the rows when few. Personal frames reach your account wherever you work. */
export const CHANGED_EVENT = "changed";
export type ChangedFrame = { models: string[]; ids?: string[]; personal?: true };

type Model = {
  /** Events a writer publishes for this model itself: one of them on the channel meanwhile makes this frame redundant. */
  covered: string[];
  /** Only an explicit frame naming one of the same rows counts (an open page syncs by its own id). */
  byId?: boolean;
  /** Reaches its account on the account channel even while it works in another space. */
  personal?: boolean;
};

const WORK = ["workspace"];
/** Prisma model name (camelCase, as the client calls it) → how its writes are told. Models not here send nothing. */
export const LIVE_MODELS: Record<string, Model> = {
  task: { covered: ["task"] },
  taskPage: { covered: ["page", "page.steps"], byId: true },
  pageBoard: { covered: ["board"] },
  boardLabel: { covered: ["labels", "board"] },
  taskPageMention: { covered: ["page"] },
  pageDiscussion: { covered: ["page"] },
  pageRevision: { covered: ["page"] },
  taskTransition: { covered: ["task"] },
  completionRecord: { covered: ["task"] },
  planStep: { covered: WORK },
  run: { covered: WORK },
  runStep: { covered: WORK },
  workspaceSession: { covered: WORK },
  workspaceJob: { covered: WORK },
  workspaceEvent: { covered: WORK },
  sessionChoice: { covered: WORK },
  sessionHandoff: { covered: WORK },
  agentHandoff: { covered: WORK },
  jobFile: { covered: WORK },
  jobEvidence: { covered: WORK },
  codeReview: { covered: WORK },
  codeReviewDecision: { covered: WORK },
  device: { covered: ["device"] },
  notification: { covered: ["notification"], personal: true },
  approval: { covered: ["approval"] },
  agentDecision: { covered: ["decision"] },
  decisionRule: { covered: ["decision"] },
  person: { covered: ["context"] },
  personIdentity: { covered: ["context"] },
  project: { covered: ["context"] },
  projectLink: { covered: ["context"] },
  projectPerson: { covered: ["context"] },
  projectRepo: { covered: ["context"] },
  repo: { covered: ["context"] },
  artifact: { covered: ["context", "sync"] },
  contextSuppression: { covered: ["context"] },
  deliverable: { covered: ["deliverable"] },
  meetingNote: { covered: ["meetings"] },
  meetingSession: { covered: ["meetings"] },
  document: { covered: ["documents"] },
  skill: { covered: ["assistant.acted"] },
  skillRevision: { covered: ["assistant.acted"] },
  skillVersion: { covered: ["assistant.acted"] },
  agentRole: { covered: ["roles"] },
  assistantRoutine: { covered: ["routine"] },
  assistantConversation: { covered: [] },
  assistantMessage: { covered: [] },
  ensembleReply: { covered: [] },
  reminder: { covered: ["reminder.due"] },
  watcher: { covered: [] },
  blockDiagram: { covered: ["diagram"] },
  blockDiagramRevision: { covered: ["diagram"] },
  diagramLink: { covered: ["diagram"] },
  plot: { covered: ["context"] },
  plotDataset: { covered: ["context"] },
  widgetLayout: { covered: [] },
  mcpConnection: { covered: ["sync"] },
  syncState: { covered: ["sync"] },
  calendarFeed: { covered: ["sync"] },
  importJob: { covered: [] },
  spaceMember: { covered: ["sharing.changed"] },
  share: { covered: ["sharing.changed"] },
  publicLink: { covered: ["sharing.changed"] },
  nodeRun: { covered: ["approval"] },
  nodeMessage: { covered: ["approval"] },
};

const WRITES = new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert", "delete", "deleteMany"]);
/** Rows named in one frame at most; past that the frame names models only. */
const MAX_IDS = 40;

export type LiveTiming = { gatherMs: number; spacingMs: number };
const timing: LiveTiming = { gatherMs: 120, spacingMs: 1000 };

/** Work queued by writes inside an interactive transaction, run once it commits (lib/prisma.ts). */
export const transactionWork = new AsyncLocalStorage<Array<() => void>>();

type Pending = { models: Map<string, Set<string>>; since: number; timer?: NodeJS.Timeout };
const pending = new Map<string, Pending>();
const lastSent = new Map<string, number>();
/** Explicit frames per channel, newest last, kept for a few seconds: what a writer already told. */
const told = new Map<string, Array<{ at: number; event: string; ids: string[] }>>();
let sending = false;
let watching = false;

function rowIds(row: unknown): string[] {
  if (!row || typeof row !== "object") return [];
  const value = row as Record<string, unknown>;
  return [value.id, value.taskId, value.pageId].filter((id): id is string => typeof id === "string" && id.length > 0);
}

function frameIds(data: unknown): string[] {
  const row = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  if (!row) return [];
  return [...rowIds(row), ...(Array.isArray(row.ids) ? row.ids.filter((id): id is string => typeof id === "string") : [])];
}

function watchExplicitFrames(): void {
  if (watching) return;
  watching = true;
  sseHub.onFrame(({ userId, frame }) => {
    if (sending || frame.event === CHANGED_EVENT) return;
    const now = Date.now();
    const list = (told.get(userId) ?? []).filter((entry) => now - entry.at < 5000);
    list.push({ at: now, event: frame.event, ids: frameIds(frame.data) });
    told.set(userId, list.slice(-200));
  });
}

/** The space (or account) a written row belongs to: its own `userId`, the write's, or the request's space. */
function channelOf(result: unknown, args: Record<string, unknown> | undefined): string | null {
  const own = result && typeof result === "object" ? (result as Record<string, unknown>).userId : undefined;
  if (typeof own === "string") return own;
  for (const part of [args?.data, args?.create, args?.where]) {
    const value = part && typeof part === "object" && !Array.isArray(part) ? (part as Record<string, unknown>).userId : undefined;
    if (typeof value === "string") return value;
  }
  if (Array.isArray(args?.data)) {
    const first = (args.data[0] as Record<string, unknown> | undefined)?.userId;
    if (typeof first === "string") return first;
  }
  return currentScope()?.spaceId ?? null;
}

function flush(channel: string): void {
  const entry = pending.get(channel);
  if (!entry) return;
  pending.delete(channel);
  const seen = (told.get(channel) ?? []).filter((frame) => frame.at >= entry.since);
  const models: string[] = [];
  const ids = new Set<string>();
  for (const [model, rows] of entry.models) {
    const spec = LIVE_MODELS[model];
    if (!spec) continue;
    const heard = seen.filter((frame) => spec.covered.includes(frame.event));
    if (spec.byId) {
      // An open page syncs by its own id: only the rows no writer named are left to tell.
      if (heard.some((frame) => !frame.ids.length)) continue;
      const left = [...rows].filter((id) => !heard.some((frame) => frame.ids.includes(id)));
      if (rows.size && !left.length) continue;
      models.push(model);
      for (const id of left) ids.add(id);
    } else {
      if (heard.length) continue;
      models.push(model);
      for (const id of rows) ids.add(id);
    }
  }
  if (!models.length) return;
  const named = ids.size <= MAX_IDS ? [...ids] : [];
  const data: ChangedFrame = { models, ...(named.length ? { ids: named } : {}), ...(models.some((model) => LIVE_MODELS[model]?.personal) ? { personal: true as const } : {}) };
  lastSent.set(channel, Date.now());
  sending = true;
  try {
    sseHub.publish(channel, { event: CHANGED_EVENT, data } satisfies Frame);
  } finally {
    sending = false;
  }
}

/** Queues one written model for its channel's next `changed` frame. */
export function noteWrite(channel: string, model: string, ids: string[]): void {
  if (!LIVE_MODELS[model]) return;
  watchExplicitFrames();
  let entry = pending.get(channel);
  if (!entry) {
    entry = { models: new Map(), since: Date.now() };
    pending.set(channel, entry);
  }
  const rows = entry.models.get(model) ?? new Set<string>();
  for (const id of ids) rows.add(id);
  entry.models.set(model, rows);
  if (entry.timer) return;
  const spacing = (lastSent.get(channel) ?? 0) + timing.spacingMs - Date.now();
  entry.timer = setTimeout(() => flush(channel), Math.max(timing.gatherMs, spacing));
  entry.timer.unref?.();
}

function modelKey(model: string | undefined): string | null {
  if (!model) return null;
  return model.charAt(0).toLowerCase() + model.slice(1);
}

/**
 * The client, telling screens about its writes (see the top of this file). Reads pass through untouched; a write
 * that fails tells nobody.
 */
export function withLiveWrites(client: PrismaClient): PrismaClient {
  watchExplicitFrames();
  const extended = client.$extends(
    Prisma.defineExtension({
      name: "live-writes",
      query: {
        $allModels: {
          async $allOperations({ model, operation, args, query }) {
            const result = await query(args);
            if (!WRITES.has(operation)) return result;
            const key = modelKey(model);
            if (!key || !LIVE_MODELS[key]) return result;
            try {
              const rows = Array.isArray(result) ? result : [result];
              const count = (result as { count?: unknown } | null)?.count;
              if (typeof count === "number" && count === 0) return result;
              const channel = channelOf(rows[0], args as Record<string, unknown>);
              if (!channel) return result;
              const ids = rows.flatMap(rowIds).slice(0, MAX_IDS);
              const work = () => noteWrite(channel, key, ids);
              const queue = transactionWork.getStore();
              if (queue) queue.push(work);
              else work();
            } catch {
              // Telling screens never fails a write.
            }
            return result;
          },
        },
      },
    }),
  );
  return extended as unknown as PrismaClient;
}

/** Tests: shorter waits, and nothing left pending between cases. */
export function setLiveTiming(next: Partial<LiveTiming>): void {
  Object.assign(timing, next);
}

export function resetLiveWrites(): void {
  for (const entry of pending.values()) clearTimeout(entry.timer);
  pending.clear();
  lastSent.clear();
  told.clear();
}
