/**
 * One undo stack per user (docs/11_HOW_THE_ASSISTANT_WORKS.md, Apply and Undo).
 *
 * An entry stores the fields that changed, plus the row's updatedAt after the
 * write. Undo and redo touch only those fields, and only when they still hold
 * the recorded values. A mismatch drops the entry and returns 409 so a bad
 * row can never sit on top of the stack.
 *
 * Undo of a create moves the row to Trash. It never hard-deletes.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { Prisma, type Actor, type PrismaClient } from "@prisma/client";
import { Settings } from "@ensemble/shared-types";
import { appendLedger } from "./ledger.js";
import { sseHub } from "./sse.js";
import { lockUserTransaction } from "./user-lock.js";
import { actorFor, currentScope, isVisitor, nodeActingIn, type RequestScope } from "../sharing/context.js";
import { syncFileText } from "../files/visibility.js";
import { tidyUndoLabel } from "./undo-label.js";
import { DrawingError, flipChangeInk, judgePageInk, type WriteResult } from "../drawings/store.js";
import { actingAccount, assigneeOf, taskAssignmentChanged } from "../services/task-assignee.js";
import { notifySkillsChanged } from "../skills/notify.js";
import { returningRole, RoleRoomError } from "../roles/store.js";

export type UndoModel =
  | "partRow"
  | "testResult"
  | "objective"
  | "gradingRow"
  | "citationLink"
  | "deployEvent"
  | "courtHoliday"
  | "timetableSlot"
  | "attendanceMark"

  | "widgetLayout"
  | "task"
  | "taskPage"
  | "project"
  | "deliverable"
  | "person"
  | "skill"
  | "agentRole"
  | "meetingNote"
  | "meetingSession"
  | "repo"
  | "preference"
  | "contextSuppression"
  | "run"
  | "reminder"
  | "document"
  | "watcher"
  /** An agent change's ink on one drawing page (`${pageId}|${changeId}`): undo erases it, redo puts it back. */
  | "drawingInk";

export type UndoKind = "create" | "update" | "delete" | "batch";

/** Legacy op shape. New entries store patches; this remains so existing callers compile. */
export type UndoOp =
  | { op: "create"; model: UndoModel; id: string; data: Record<string, unknown> }
  | { op: "update"; model: UndoModel; id: string; before: Record<string, unknown>; after: Record<string, unknown> }
  | { op: "delete"; model: UndoModel; id: string; data: Record<string, unknown> }
  | { op: "batch"; ops: UndoOp[] };

export type UndoPatch = {
  model: UndoModel;
  id: string;
  kind: "create" | "update" | "delete";
  fields: Record<string, { before: unknown; after: unknown }>;
  version: string | null;
  undoVersion?: string | null;
};

const DATE_TAG = "$date";
const SKIP = new Set(["updatedAt", "createdAt", "id", "userId"]);
const STAMPED_MODELS = new Set(Prisma.dmmf.datamodel.models.filter(model => model.fields.some(field => field.name === "updatedAt")).map(model => model.name[0]!.toLowerCase() + model.name.slice(1)));

const JSON_NULLABLE: Record<UndoModel, readonly string[]> = {
  partRow: [],
  testResult: [],
  objective: [],
  gradingRow: [],
  citationLink: [],
  deployEvent: [],
  courtHoliday: [],
  timetableSlot: [],
  attendanceMark: [],

  widgetLayout: [],
  task: ["blockedQuestion"],
  taskPage: ["content"],
  project: [],
  deliverable: [],
  person: [],
  skill: ["proposedChanges"],
  agentRole: [],
  meetingNote: ["extraction"],
  meetingSession: ["content"],
  repo: [],
  preference: [],
  contextSuppression: [],
  run: ["checkpoint", "question"],
  reminder: ["titleContent"],
  document: ["parseError", "enrichmentError"],
  watcher: [],
  drawingInk: [],
};

const DELEGATE: Record<UndoModel, string> = {
  partRow: "partRow",
  testResult: "testResult",
  objective: "objective",
  gradingRow: "gradingRow",
  citationLink: "citationLink",
  deployEvent: "deployEvent",
  courtHoliday: "courtHoliday",
  timetableSlot: "timetableSlot",
  attendanceMark: "attendanceMark",

  widgetLayout: "widgetLayout",
  task: "task",
  taskPage: "taskPage",
  project: "project",
  deliverable: "deliverable",
  person: "person",
  skill: "skill",
  agentRole: "agentRole",
  meetingNote: "meetingNote",
  meetingSession: "meetingSession",
  repo: "repo",
  preference: "preference",
  contextSuppression: "contextSuppression",
  run: "run",
  reminder: "reminder",
  document: "document",
  watcher: "watcher",
  drawingInk: "drawingElement",
};

const TRASHABLE = new Set<UndoModel>([
  "task",
  "taskPage",
  "project",
  "deliverable",
  "person",
  "skill",
  "agentRole",
  "meetingNote",
  "meetingSession",
  "repo",
  "reminder",
  "document",
]);

/**
 * Undo and redo without an entry id (the top bar, Ctrl/Cmd+Z) reach back this far, so a click
 * never brings back something deleted days ago. A toast's or an assistant card's Undo names its
 * entry and still works while the entry is on the stack.
 */
export const UNDO_WINDOW_MS = 10 * 60_000;

function windowStart(now = Date.now()): Date {
  return new Date(now - UNDO_WINDOW_MS);
}

/** What the top bar's Undo and Redo would do now, for this person. */
export async function undoState(db: Db, userId: string): Promise<{ canUndo: boolean; canRedo: boolean; undoLabel: string | null; redoLabel: string | null }> {
  const actorAccountId = actorFor(userId);
  const since = windowStart();
  const [undo, redo] = await Promise.all([
    db.undoEntry.findFirst({ where: { userId, actorAccountId, undoneAt: null, createdAt: { gte: since } }, orderBy: { seq: "desc" }, select: { label: true } }),
    db.undoEntry.findFirst({ where: { userId, actorAccountId, undoneAt: { gte: since } }, orderBy: { undoneAt: "desc" }, select: { label: true } }),
  ]);
  return { canUndo: Boolean(undo), canRedo: Boolean(redo), undoLabel: undo?.label ?? null, redoLabel: redo?.label ?? null };
}

export class UndoConflict extends Error {
  readonly statusCode = 409;
  constructor(label: string) {
    super(`${tidyUndoLabel(label)}: changed since, so undo skipped it`);
    this.name = "UndoConflict";
  }
}

type Db = Prisma.TransactionClient | PrismaClient;

type Group = { patches: UndoPatch[]; labels: string[] };

const groups = new AsyncLocalStorage<Group>();
const lastIds = new WeakMap<object, string>();

export function encodeSnapshot(value: unknown): unknown {
  if (value instanceof Date) return { [DATE_TAG]: value.toISOString() };
  if (Array.isArray(value)) return value.map(encodeSnapshot);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, encodeSnapshot(item)]));
  }
  return value;
}

function decodeValue(value: unknown): unknown {
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.map(decodeValue);
  if (value && typeof value === "object") {
    const rec = value as Record<string, unknown>;
    if (typeof rec[DATE_TAG] === "string") return new Date(rec[DATE_TAG] as string);
    return Object.fromEntries(Object.entries(rec).map(([key, item]) => [key, decodeValue(item)]));
  }
  return value;
}

export function decodeSnapshot(model: UndoModel, value: unknown): Record<string, unknown> {
  const decoded = decodeValue(value) as Record<string, unknown>;
  for (const field of JSON_NULLABLE[model]) {
    if (decoded[field] === null) decoded[field] = Prisma.DbNull;
  }
  return decoded;
}

export function sameValue(left: unknown, right: unknown): boolean {
  const a = decodeValue(left);
  const b = decodeValue(right);
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof Date && typeof b === "string") return a.toISOString() === new Date(b).toISOString();
  if (b instanceof Date && typeof a === "string") return b.toISOString() === new Date(a).toISOString();
  if (a == null && b == null) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

function versionOf(row: Record<string, unknown> | null | undefined): string | null {
  if (typeof row?.inkVersions === "string") return row.inkVersions;
  const value = row?.updatedAt;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value) return new Date(value).toISOString();
  const tagged = value && typeof value === "object" ? (value as Record<string, unknown>)[DATE_TAG] : undefined;
  return typeof tagged === "string" ? new Date(tagged).toISOString() : null;
}

export function diffFields(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, { before: unknown; after: unknown }> {
  const fields: Record<string, { before: unknown; after: unknown }> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (SKIP.has(key)) continue;
    if (!sameValue(before[key], after[key])) fields[key] = { before: encodeSnapshot(before[key]), after: encodeSnapshot(after[key]) };
  }
  return fields;
}

function patchesFromCall(kind: UndoKind, forward: UndoOp): UndoPatch[] {
  if (forward.op === "batch") return forward.ops.flatMap((child) => patchesFromCall(child.op === "update" ? "update" : child.op === "create" ? "create" : "delete", child));
  if (kind === "create" || forward.op === "create") {
    const data = forward.op === "create" ? forward.data : forward.op === "delete" ? forward.data : {};
    const model = forward.model;
    const id = forward.id;
    if (model === "watcher") {
      return [{ model, id, kind: "create", fields: { status: { before: "cancelled", after: "active" } }, version: null }];
    }
    // A suppression has no Trash: undo deletes it and redo writes the same row back.
    if (model === "contextSuppression") return [{ model, id, kind: "create", fields: { row: { before: null, after: encodeSnapshot(data) } }, version: null }];
    return [{ model, id, kind: "create", fields: { deletedAt: { before: null, after: null } }, version: versionOf(data) }];
  }
  if (forward.op === "update") {
    return [
      {
        model: forward.model,
        id: forward.id,
        kind: kind === "delete" ? "delete" : "update",
        fields: diffFields(forward.before, forward.after),
        version: versionOf(forward.after),
      },
    ];
  }
  const data = forward.data;
  return [{ model: forward.model, id: forward.id, kind: "create", fields: { deletedAt: { before: null, after: null } }, version: versionOf(data) }];
}

function delegate(db: Db, model: UndoModel): {
  findFirst: (args: { where: { id: string } }) => Promise<Record<string, unknown> | null>;
  update: (args: { where: { id: string }; data: Record<string, unknown> }) => Promise<Record<string, unknown>>;
} {
  return db[DELEGATE[model] as keyof Db] as never;
}

async function depthFor(db: Db, userId: string): Promise<number> {
  const row = await db.preference.findFirst({ where: { userId, key: "hub.settings", deletedAt: null }, select: { value: true } });
  const parsed = Settings.safeParse(row?.value ?? {});
  const depth = parsed.success ? parsed.data.undoDepth : 5;
  return Math.min(20, Math.max(3, depth));
}

/** Requests that recorded an undo entry; app.ts tells the person's tabs once the response is out. */
const recorded = new WeakSet<RequestScope>();

export function recordedUndo(scope: RequestScope): boolean {
  return recorded.has(scope);
}

async function writeEntry(
  db: Prisma.TransactionClient,
  input: { userId: string; label: string; kind: UndoKind; actor?: Actor; subject: string; href?: string; source?: string; patches: UndoPatch[] },
): Promise<string> {
  await lockUserTransaction(db, input.userId);
  // Each person in a space has their own undo history (null: the owner).
  const actorAccountId = actorFor(input.userId);
  // Someone on a public link with no account has no undo history (and no users row to point at).
  if (isVisitor(actorAccountId)) return randomUUID();
  await db.undoEntry.deleteMany({ where: { userId: input.userId, actorAccountId, undoneAt: { not: null } } });
  const last = await db.undoEntry.findFirst({ where: { userId: input.userId }, orderBy: { seq: "desc" }, select: { seq: true } });
  const seq = (last?.seq ?? 0n) + 1n;
  const id = randomUUID();
  const ops = encodeSnapshot(input.patches) as Prisma.InputJsonValue;
  // An Ensemble Node acting for the person (node/spaces.ts) is named on the entry: `node:<id>`.
  const node = nodeActingIn(input.userId);
  await db.undoEntry.create({
    data: {
      id,
      userId: input.userId,
      actorAccountId,
      seq,
      label: tidyUndoLabel(input.label),
      kind: input.patches.length > 1 ? "batch" : input.kind,
      actor: input.actor ?? "me",
      subject: input.subject,
      href: input.href,
      inverse: ops,
      forward: ops,
      ops,
      source: input.source ?? (node ? `node:${node}` : input.actor === "agent" ? "assistant" : "ui"),
      groupId: id,
    },
  });
  const depth = await depthFor(db, input.userId);
  const extras = await db.undoEntry.findMany({
    where: { userId: input.userId, actorAccountId, undoneAt: null },
    orderBy: { seq: "desc" },
    skip: depth,
    select: { id: true },
  });
  if (extras.length) await db.undoEntry.deleteMany({ where: { id: { in: extras.map((row) => row.id) } } });
  lastIds.set(db, id);
  const scope = currentScope();
  if (scope) recorded.add(scope);
  return id;
}

export async function recordUndoInTransaction(
  db: Prisma.TransactionClient,
  input: {
    userId: string;
    label: string;
    kind: UndoKind;
    actor?: Actor;
    subject: string;
    href?: string;
    inverse: UndoOp;
    forward: UndoOp;
  },
): Promise<string> {
  const patches = patchesFromCall(input.kind, input.forward);
  const group = groups.getStore();
  if (group) {
    group.patches.push(...patches);
    group.labels.push(input.label);
    return "grouped";
  }
  return writeEntry(db, { ...input, patches });
}

/**
 * A tile layout change, saved as a preference. Back-to-back changes to the same layout (a tile moved five
 * places with the arrow keys) are one entry, so they never push older actions out of the history: its undo
 * puts back the layout from before the first of them. Answers the entry's id, or "" when the layout is back
 * where it started (the entry is dropped).
 */
export async function recordLayoutUndo(
  db: Prisma.TransactionClient,
  input: { userId: string; key: string; rowId: string; label: string; before: Record<string, unknown>; after: Record<string, unknown> },
): Promise<string> {
  await lockUserTransaction(db, input.userId);
  const subject = `preference:${input.key}`;
  const actorAccountId = actorFor(input.userId);
  const last = await db.undoEntry.findFirst({ where: { userId: input.userId, actorAccountId }, orderBy: { seq: "desc" } });
  const patches = last && !last.undoneAt && last.subject === subject && last.createdAt >= windowStart() ? readPatches(last) : [];
  const prior = patches.length === 1 && patches[0]!.model === "preference" && patches[0]!.id === input.rowId ? patches[0]! : null;
  if (!last || !prior) {
    return recordUndoInTransaction(db, {
      userId: input.userId,
      label: input.label,
      kind: "update",
      subject,
      forward: { op: "update", model: "preference", id: input.rowId, before: input.before, after: input.after },
      inverse: { op: "update", model: "preference", id: input.rowId, before: input.after, after: input.before },
    });
  }
  const start = { ...input.before, ...Object.fromEntries(Object.entries(prior.fields).map(([field, pair]) => [field, pair.before])) };
  const fields = diffFields(start, input.after);
  if (!Object.keys(fields).length) {
    await db.undoEntry.delete({ where: { id: last.id } });
    return "";
  }
  const ops = encodeSnapshot([{ ...prior, fields, version: null }]) as Prisma.InputJsonValue;
  await db.undoEntry.update({
    where: { id: last.id },
    data: { label: tidyUndoLabel(last.label === input.label ? input.label : "Arranged tiles"), ops, forward: ops, inverse: ops, createdAt: new Date() },
  });
  lastIds.set(db, last.id);
  const scope = currentScope();
  if (scope) recorded.add(scope);
  return last.id;
}

/** Many rows changed by one action ("Moved 41 tasks to Trash"): one label and one stack entry for all of them. */
export async function recordUndoBatch(
  db: Prisma.TransactionClient,
  input: { userId: string; label: string; kind: UndoKind; actor?: Actor; subject: string; href?: string; forward: UndoOp[] },
): Promise<string> {
  const patches = input.forward.flatMap((op) => patchesFromCall(input.kind, op));
  const group = groups.getStore();
  if (group) {
    group.patches.push(...patches);
    group.labels.push(input.label);
    return "grouped";
  }
  return writeEntry(db, { userId: input.userId, label: input.label, kind: input.kind, actor: input.actor, subject: input.subject, href: input.href, patches });
}

/**
 * An agent change's ink on one drawing page, as `writeElementsTx` wrote it in this transaction: undo erases those
 * elements and redo puts them back, unless someone changed one since. Grouped with the change's other writes (the
 * page edit that made its writing spaces) when inside `withUndoGroup`. An agent change is all or nothing: a refused
 * or superseded element throws, so the caller's transaction rolls back; with nothing written there is nothing to
 * undo. The fingerprint is read from the rows as written.
 */
export async function recordInkUndo(
  db: Prisma.TransactionClient,
  input: { userId: string; label: string; actor?: Actor; subject: string; href?: string; pageId: string; change: string; written: WriteResult },
): Promise<string> {
  const { written } = input;
  if (written.refused.length || written.superseded.length) {
    throw new DrawingError(409, written.refused[0]?.reason ?? "Some of the ink changed while it was written. Try again.", written.refused[0]?.code ?? "conflict");
  }
  const ids = [...new Set(written.accepted)];
  if (!ids.length) return "";
  const rows = await db.drawingElement.findMany({ where: { pageId: input.pageId, elementId: { in: ids } }, select: { elementId: true, version: true, versionNonce: true } });
  if (rows.length !== ids.length) throw new DrawingError(409, "The ink was not written.", "conflict");
  const byId = new Map(rows.map((row) => [row.elementId, row]));
  const patch: UndoPatch = {
    model: "drawingInk",
    id: `${input.pageId}|${input.change}`,
    kind: "create",
    fields: { elements: { before: null, after: ids } },
    version: inkFingerprint(ids, (id) => byId.get(id)!),
  };
  const group = groups.getStore();
  if (group) {
    group.patches.push(patch);
    group.labels.push(input.label);
    return "grouped";
  }
  return writeEntry(db, { userId: input.userId, label: input.label, kind: "create", actor: input.actor, subject: input.subject, href: input.href, patches: [patch] });
}

/** Where the open group's labels stand now (-1 outside a group), for `relabelUndoSince`. */
export function undoLabelsMark(): number {
  return groups.getStore()?.labels.length ?? -1;
}

/**
 * One label for what was recorded since `mark` (a page edit and its ink, written as one change) instead of each
 * write's own; labels the batch's other writes recorded before it stay. No-op outside a group.
 */
export function relabelUndoSince(mark: number, label: string): void {
  const group = groups.getStore();
  if (!group || mark < 0 || mark > group.labels.length) return;
  group.labels.splice(mark, group.labels.length - mark, label);
}

/** Several writes inside one transaction become one stack entry. */
export async function withUndoGroup<T>(db: Prisma.TransactionClient, meta: { userId: string; actor?: Actor; subject: string; href?: string }, fn: () => Promise<T>): Promise<{ result: T; undoEntryId: string | null }> {
  if (groups.getStore()) return { result: await fn(), undoEntryId: null };
  await lockUserTransaction(db, meta.userId);
  const group: Group = { patches: [], labels: [] };
  const result = await groups.run(group, fn);
  if (!group.patches.length) return { result, undoEntryId: null };
  // One label per thing done: a page edit and its ink recorded under one label read once.
  const labels = [...new Set(group.labels)];
  const label = labels.length === 1 ? labels[0]! : labels.join("; ");
  const undoEntryId = await writeEntry(db, {
    userId: meta.userId,
    label,
    kind: group.patches.length > 1 ? "batch" : group.patches[0]!.kind,
    actor: meta.actor,
    subject: meta.subject,
    href: meta.href,
    patches: group.patches,
  });
  return { result, undoEntryId };
}

export function lastUndoId(db: object): string | undefined {
  return lastIds.get(db);
}

function readPatches(entry: { ops: unknown; forward: unknown }): UndoPatch[] {
  const ops = Array.isArray(entry.ops) ? (entry.ops as UndoPatch[]) : [];
  if (ops.length && ops.every((patch) => patch && typeof patch === "object" && "fields" in patch)) return ops;
  return [];
}

/** An ink patch's page, and its elements in the order they were recorded. */
function inkOf(patch: UndoPatch): { pageId: string; ids: string[] } {
  const ids = patch.fields.elements?.after;
  return { pageId: patch.id.split("|")[0]!, ids: Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [] };
}

/** An ink patch's fingerprint: each element's version and nonce, so any change to a stroke (even a same-version one that wins on its nonce) shows. */
const inkFingerprint = (ids: readonly string[], of: (id: string) => { version: number; versionNonce: number }) => JSON.stringify(ids.map((id) => [id, of(id).version, of(id).versionNonce]));

/**
 * The state of an agent change's ink, as a row: each element's version and nonce (a person who moved, recoloured or
 * erased one changed them), and whether all of them are erased. Null when one is gone for good (swept).
 *
 * Lock order: the drawing page is locked here, and `runEntry` checks every other patch first (so a page's
 * `task_pages` row is locked before its drawing page), then ink patches by page id, in either direction. Page
 * writes (pages/store.ts, then `judgePageInk`) take them in that order too.
 */
async function inkRow(db: Db, patch: UndoPatch): Promise<Record<string, unknown> | null> {
  const { pageId, ids } = inkOf(patch);
  await db.$queryRaw`SELECT id FROM drawing_pages WHERE id = ${pageId} FOR UPDATE`;
  const rows = await db.drawingElement.findMany({ where: { pageId, elementId: { in: ids } }, select: { elementId: true, version: true, versionNonce: true, isDeleted: true } });
  if (!ids.length || rows.length !== ids.length) return null;
  const byId = new Map(rows.map((row) => [row.elementId, row]));
  return { inkVersions: inkFingerprint(ids, (id) => byId.get(id)!), deletedAt: rows.every((row) => row.isDeleted) ? "erased" : null };
}

/**
 * The order an entry's patches are checked (and their rows locked) in: every other patch first, in the entry's
 * order, then ink patches by page id, whatever the direction (see `inkRow`).
 */
export function lockOrder(patches: readonly UndoPatch[]): UndoPatch[] {
  const ink = patches.filter((patch) => patch.model === "drawingInk").sort((a, b) => (inkOf(a).pageId < inkOf(b).pageId ? -1 : inkOf(a).pageId > inkOf(b).pageId ? 1 : 0));
  return [...patches.filter((patch) => patch.model !== "drawingInk"), ...ink];
}

/**
 * Records whose `content` is a page body with ink: locked when checked, before any drawing page (`lockOrder`), as their
 * own writes lock them before judging their ink. A page open for live editing is written back from memory under this
 * lock too (pages/collab.ts).
 */
const BODY_TABLES: Partial<Record<UndoModel, string>> = { taskPage: "task_pages", project: "projects", meetingSession: "meeting_sessions" };

async function loadRow(db: Db, patch: UndoPatch): Promise<Record<string, unknown> | null> {
  if (patch.model === "drawingInk") return inkRow(db, patch);
  const table = BODY_TABLES[patch.model];
  if (table) await db.$queryRaw`SELECT id FROM ${Prisma.raw(table)} WHERE id = ${patch.id} FOR UPDATE`;
  return delegate(db, patch.model).findFirst({ where: { id: patch.id } });
}

function mismatch(patch: UndoPatch, row: Record<string, unknown> | null, direction: "undo" | "redo"): string | null {
  if (patch.kind === "create" && patch.model === "contextSuppression") return direction === "undo" ? (row ? null : "missing") : row ? "exists" : null;
  if (!row) return "missing";
  if (patch.model === "drawingInk") {
    // Any stroke changed since by someone else (moved, recoloured, erased) holds the change where it is.
    const erased = row.deletedAt != null;
    if (direction === "undo") return erased ? "deletedAt" : patch.version && row.inkVersions !== patch.version ? "version" : null;
    return !erased ? "deletedAt" : patch.undoVersion && row.inkVersions !== patch.undoVersion ? "version" : null;
  }
  if (patch.kind === "create" && patch.model === "watcher") {
    const status = String(row.status ?? "");
    if (direction === "undo" && status !== "active") return "status";
    if (direction === "redo" && status !== "cancelled") return "status";
    return null;
  }
  if (patch.kind === "create") {
    const trashed = row.deletedAt != null;
    if (direction === "undo") {
      if (trashed) return "deletedAt";
      if (patch.version && !sameValue(row.updatedAt, patch.version)) return "version";
    } else if (!trashed || (patch.undoVersion && !sameValue(row.updatedAt, patch.undoVersion))) return "deletedAt";
    return null;
  }
  const side = direction === "undo" ? "after" : "before";
  for (const [key, pair] of Object.entries(patch.fields)) {
    if (!sameValue(row[key], pair[side])) return key;
  }
  if (direction === "undo" && patch.version && !sameValue(row.updatedAt, patch.version)) return "version";
  if (direction === "redo" && patch.undoVersion && !sameValue(row.updatedAt, patch.undoVersion)) return "version";
  return null;
}

/** Records whose `content` is a page body with ink anchored to its blocks. */
const INK_RECORDS: Partial<Record<string, "page" | "project" | "meeting">> = { taskPage: "page", project: "project", meetingSession: "meeting" };

async function applyPatch(db: Db, userId: string, patch: UndoPatch, direction: "undo" | "redo", later: Array<(db: PrismaClient) => Promise<void>>): Promise<void> {
  const now = new Date();
  if (patch.model === "drawingInk") {
    const { ids, pageId } = inkOf(patch);
    later.push(await flipChangeInk(db as Prisma.TransactionClient, { space: userId, account: await actingAccount(db, userId), pageId, ids, erase: direction === "undo" }));
    return;
  }
  const rowDelegate = delegate(db, patch.model);
  if (patch.kind === "create") {
    if (patch.model === "watcher") {
      await rowDelegate.update({
        where: { id: patch.id },
        data: direction === "undo" ? { status: "cancelled", cancelledAt: now } : { status: "active", cancelledAt: null },
      });
      return;
    }
    if (patch.model === "contextSuppression") {
      if (direction === "undo") await db.contextSuppression.deleteMany({ where: { id: patch.id, userId } });
      else await db.contextSuppression.create({ data: decodeValue(patch.fields.row?.after) as Prisma.ContextSuppressionUncheckedCreateInput });
      return;
    }
    if (!TRASHABLE.has(patch.model)) throw new UndoConflict(patch.id);
    const back = patch.model === "agentRole" && direction === "redo" ? await returningRole(db as Prisma.TransactionClient, userId, patch.id) : {};
    await rowDelegate.update({ where: { id: patch.id }, data: { deletedAt: direction === "undo" ? now : null, ...back } });
    if (patch.model === "document") await syncFileText(db, patch.id);
    return;
  }
  const data: Record<string, unknown> = {};
  for (const [key, pair] of Object.entries(patch.fields)) {
    data[key] = direction === "undo" ? pair.before : pair.after;
  }
  if (STAMPED_MODELS.has(DELEGATE[patch.model])) data.updatedAt = now;
  const decoded = decodeSnapshot(patch.model, data);
  // A role out of Trash keeps the space's rules: room for it, and one lead (roles/store.ts).
  if (patch.model === "agentRole" && "deletedAt" in decoded && decoded.deletedAt === null) Object.assign(decoded, await returningRole(db as Prisma.TransactionClient, userId, patch.id));
  // Content put back is a new revision, so open editors and live pages see it changed.
  if (patch.model === "taskPage" && "content" in patch.fields) decoded.revision = { increment: 1 };
  // Putting back who has a task tells Ensemble Node, as the change itself did (docs/35 §6.6).
  const reassigns = patch.model === "task" && ["owner", "assigneeNodeId", "assigneeRoomId"].some((key) => key in patch.fields);
  const held = reassigns ? await db.task.findUnique({ where: { id: patch.id }, select: { owner: true, assigneeNodeId: true, assigneeRoomId: true } }) : null;
  await rowDelegate.update({ where: { id: patch.id }, data: decoded });
  // A page body put back is a snapshot the block rules already made; its ink is judged against it.
  const inkKind = INK_RECORDS[patch.model];
  if (inkKind && "content" in patch.fields) await judgePageInk(db, { space: userId, target: { kind: inkKind, id: patch.id } });
  if (held) {
    const fresh = await db.task.findUnique({ where: { id: patch.id }, select: { owner: true, assigneeNodeId: true, assigneeRoomId: true, updatedAt: true } });
    if (fresh) taskAssignmentChanged({ taskId: patch.id, spaceId: userId, at: fresh.updatedAt, before: assigneeOf(held), after: assigneeOf(fresh), byAccountId: await actingAccount(db, userId), byNodeId: nodeActingIn(userId) });
  }
  if (patch.model === "document" && "deletedAt" in patch.fields) await syncFileText(db, patch.id);
  const status = patch.fields.status;
  const owner = patch.fields.owner;
  if (patch.model === "task" && status) {
    const fromStatus = String(direction === "undo" ? status.after : status.before);
    const toStatus = String(direction === "undo" ? status.before : status.after);
    if (fromStatus && toStatus && fromStatus !== toStatus && fromStatus !== "undefined" && toStatus !== "undefined") {
      await db.taskTransition.create({
        data: {
          userId,
          taskId: patch.id,
          fromStatus: fromStatus as never,
          toStatus: toStatus as never,
          ...(owner
            ? {
                fromOwner: (direction === "undo" ? owner.after : owner.before) as never,
                toOwner: (direction === "undo" ? owner.before : owner.after) as never,
              }
            : {}),
          actor: "me",
          reason: direction,
        },
      });
    }
  }
}

async function flipStoredCalls(db: PrismaClient, userId: string, entryId: string, direction: "undo" | "redo"): Promise<void> {
  const nextState = direction === "undo" ? "undone" : "ok";
  const rewrite = (calls: Array<Record<string, unknown>>) => {
    let changed = false;
    const next = calls.map((call) => {
      if (call.undoEntryId !== entryId) return call;
      changed = true;
      return { ...call, state: nextState };
    });
    return changed ? next : null;
  };
  try {
    const messages = await db.assistantMessage.findMany({ where: { userId, role: "assistant" }, orderBy: { createdAt: "desc" }, take: 24 });
    for (const message of messages) {
      const calls = Array.isArray(message.toolCalls) ? (message.toolCalls as Array<Record<string, unknown>>) : [];
      const next = rewrite(calls);
      if (next) await db.assistantMessage.update({ where: { id: message.id }, data: { toolCalls: next as Prisma.InputJsonValue } });
    }
    const replies = await db.ensembleReply.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 24 });
    for (const reply of replies) {
      const calls = Array.isArray(reply.toolCalls) ? (reply.toolCalls as Array<Record<string, unknown>>) : [];
      const next = rewrite(calls);
      if (next) await db.ensembleReply.update({ where: { id: reply.id }, data: { toolCalls: next as Prisma.InputJsonValue } });
    }
  } catch {
    // The row change already committed. A stale card label must not fail the undo.
  }
}

async function runEntry(db: PrismaClient, userId: string, entryId: string | undefined, direction: "undo" | "redo"): Promise<{ label: string; entryId: string }> {
  const actorAccountId = actorFor(userId);
  const entry = entryId
    ? await db.undoEntry.findFirst({ where: { id: entryId, userId, actorAccountId } })
    : direction === "undo"
      ? await db.undoEntry.findFirst({ where: { userId, actorAccountId, undoneAt: null, createdAt: { gte: windowStart() } }, orderBy: { seq: "desc" } })
      : await db.undoEntry.findFirst({ where: { userId, actorAccountId, undoneAt: { gte: windowStart() } }, orderBy: { undoneAt: "desc" } });
  if (!entry) throw Object.assign(new Error(direction === "undo" ? "Nothing to undo." : "Nothing to redo."), { statusCode: 204 });
  if (direction === "undo" && entry.undoneAt) throw new UndoConflict(entry.label);
  if (direction === "redo" && !entry.undoneAt) throw new UndoConflict(entry.label);
  const patches = readPatches(entry);
  if (!patches.length) {
    await db.undoEntry.delete({ where: { id: entry.id } });
    throw new UndoConflict(entry.label);
  }
  const ordered = direction === "undo" ? [...patches].reverse() : patches;
  // Work for after the commit: telling open drawings that ink changed.
  const later: Array<(db: PrismaClient) => Promise<void>> = [];
  try {
    await db.$transaction(async (tx) => {
      for (const patch of lockOrder(ordered)) {
        const row = await loadRow(tx, patch);
        const why = mismatch(patch, row, direction);
        if (why) throw new UndoConflict(entry.label);
      }
      for (const patch of ordered) await applyPatch(tx, userId, patch, direction, later);
      const stamped = patches.map((patch) => ({ ...patch }));
      for (const patch of stamped) {
        const fresh = await loadRow(tx, patch);
        const stamp = versionOf(fresh);
        if (direction === "undo") patch.undoVersion = stamp;
        else if (stamp) patch.version = stamp;
      }
      await tx.undoEntry.update({
        where: { id: entry.id },
        data: {
          undoneAt: direction === "undo" ? new Date() : null,
          ops: encodeSnapshot(stamped) as Prisma.InputJsonValue,
        },
      });
      // Ink is written under its pages' locks, as a page of strokes: the element write's own time, not the default 5 s.
    }, patches.some((patch) => patch.model === "drawingInk") ? { timeout: 30_000 } : undefined);
  } catch (error) {
    // No room for a role yet: the entry stays, to run once there is.
    if (error instanceof RoleRoomError) throw error;
    await db.undoEntry.delete({ where: { id: entry.id } }).catch(() => undefined);
    if (error instanceof UndoConflict) throw error;
    throw new UndoConflict(entry.label);
  }
  for (const job of later) await job(db).catch(() => undefined);
  await flipStoredCalls(db, userId, entry.id, direction);
  // A skill, or the settings with find-skill's switch, changed: the computers' copies follow (skills/notify.ts).
  if (patches.some((patch) => patch.model === "skill" || (patch.model === "preference" && patch.fields.value))) notifySkillsChanged(userId);
  // A project put back in Trash (its deletion redone, its creation undone): its Codex projects on the person's
  // computers go too, as when it was deleted (workspace/project-delete.ts).
  const trashed = patches.filter((patch) => patch.model === "project" && (patch.kind === "create" ? direction === "undo" : (direction === "undo" ? patch.fields.deletedAt?.before : patch.fields.deletedAt?.after) != null));
  if (trashed.length) void import("../workspace/project-delete.js").then(({ noteProjectDeleted }) => Promise.all(trashed.map((patch) => noteProjectDeleted(db, userId, patch.id)))).catch(() => undefined);
  for (const patch of patches.filter(item => item.model === "preference" && item.fields.value)) {
    const row = await db.preference.findFirst({ where: { id: patch.id, key: "hub.settings" }, select: { value: true } });
    const parsed = row ? Settings.safeParse(row.value) : null;
    if (parsed?.success) sseHub.publish(userId, { event: "assistant.acted", data: { keys: ["settings"], appearance: parsed.data.appearance } });
  }
  if (patches.some((patch) => patch.model === "agentRole")) sseHub.publish(userId, { event: "roles", data: { action: direction } });
  await appendLedger({ userId, actor: entry.actor, action: direction, payload: { id: entry.id, label: entry.label } });
  const state = await undoState(db, userId);
  sseHub.publish(userId, {
    event: "undo.changed",
    data: { entryId: entry.id, direction, label: entry.label, canUndo: state.canUndo, canRedo: state.canRedo },
  });
  return { label: entry.label, entryId: entry.id };
}

export async function undoLast(db: PrismaClient, userId: string, entryId?: string): Promise<{ label: string; entryId: string }> {
  return runEntry(db, userId, entryId, "undo");
}

export async function redoLast(db: PrismaClient, userId: string, entryId?: string): Promise<{ label: string; entryId: string }> {
  return runEntry(db, userId, entryId, "redo");
}
