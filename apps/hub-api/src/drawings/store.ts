import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import {
  BatchError,
  INK_PAGE_BUDGET,
  VERSION_JUMP_MAX,
  dedupeById,
  validateBatch,
  validateElement,
  pageLimit,
  anchorOf,
  jsonBytes,
  keysBetween,
  pageText,
  toTombstone,
  touch,
  wins,
  type Anchor,
  type PageSettings,
  type Refusal,
  type StoredElement,
  type TargetKind as InkTargetKind,
} from "@ensemble/drawing";
import { allIds, type DiagramModel } from "@ensemble/block-diagrams";
import { hasModule } from "@ensemble/shared-types";
import { drawingBackground, type DrawingBackground } from "@ensemble/shared-types/drawing-backgrounds";
import { afterCommit } from "../lib/prisma.js";
import { sseHub } from "../lib/sse.js";

// The drawing store (docs/stylus-drawing-build.md, "Data model and routes"): one document per target that has
// ink (a page, project, meeting, diagram or file) or per whiteboard, its pages, and one row per element,
// written with the per-element merge. Who may read or write ink is decided by its target.

/** The `:kind` segment of `/api/drawings/:kind/:id`. `task` reaches a task's page by the task's id. */
export const ROUTE_KINDS = ["page", "task", "project", "meeting", "diagram", "file", "whiteboard"] as const;
export type RouteKind = (typeof ROUTE_KINDS)[number];
/** `drawing_documents.target_kind`: `DRAWING_TARGET_KINDS`, plus `template` for the ink saved with a page template (no routes). */
export type TargetKind = InkTargetKind | "template";

/** Anchor kinds each target's ink may use: words and blocks on pages, nodes on diagrams, none on files and whiteboards. */
const ANCHOR_KINDS: Readonly<Record<TargetKind, readonly Anchor["kind"][]>> = {
  page: ["text", "block"],
  project: ["text", "block"],
  meeting: ["text", "block"],
  template: ["text", "block"],
  diagram: ["node"],
  file: [],
  whiteboard: [],
};

/**
 * Why an element does not belong on this kind of target, or null. Pages, projects, meetings, diagrams and
 * files are drawn by the ink layer, which keeps pen and highlighter strokes only; a whiteboard takes every
 * allowed type. Deletes always go through.
 */
export function refusalForTarget(kind: TargetKind, element: StoredElement): Refusal | null {
  if (element.isDeleted) return null;
  if (kind !== "whiteboard" && element.type !== "freedraw") return { id: element.id, code: "type", reason: "Only pen and highlighter ink can be saved here." };
  const anchor = anchorOf(element);
  if (anchor && !ANCHOR_KINDS[kind].includes(anchor.kind)) return { id: element.id, code: "custom_data", reason: `Ink anchored to a ${anchor.kind} can't be saved on a ${kind}.` };
  return null;
}

/** Pages of one file's drawing document: one per source page or slide. */
export const FILE_PAGES_MAX = 2_000;
/** Rows a catch-up returns before it asks the client to read the page again instead. */
export const CATCH_UP_MAX = 5_000;
/** How long a tombstone is kept: as long as a client's outbox keeps an unsent change. */
export const TOMBSTONE_DAYS = 30;
/** How long ink whose block or node is gone is kept, so undo or a restore can bring it back. */
export const LOST_INK_DAYS = 30;
/** Bytes of live elements one page may hold: past it, new and growing elements are refused; shrinking and erasing still go through. */
export const INK_PAGE_BYTES = 32 * 1024 * 1024;
/** Bytes of live elements one space's drawings may hold in all. */
export const INK_SPACE_BYTES = 512 * 1024 * 1024;
/** Bytes a catch-up returns before it asks the client to read the page again instead. */
export const CATCH_UP_BYTES = 16 * 1024 * 1024;
/** Typed text elements, and characters, read for a page's `search_text`. */
const SEARCH_TEXTS_MAX = 2_000;
const SEARCH_TEXT_CHARS = 100_000;
/** How long a space's ink total is reused before it is read again: the space cap is soft by what lands meanwhile. */
const SPACE_BYTES_TTL_MS = 30_000;

const spaceBytes = new Map<string, { bytes: number; at: number }>();

/**
 * A space's ink bytes (live and tombstoned rows), read at most every 30 seconds and kept current by this process's
 * writes, cached for a while (a soft cap: concurrent writes can pass it by a batch each). Read inside
 * a caller's transaction (`keep: false`), the total can hold that transaction's own uncommitted writes, so it is not
 * kept: the write adds its bytes to the cache only after it commits.
 */
export async function spaceInkBytes(db: Db, space: string, options: { keep?: boolean } = {}): Promise<number> {
  const hit = spaceBytes.get(space);
  if (hit && Date.now() - hit.at < SPACE_BYTES_TTL_MS) return hit.bytes;
  const [row] = await db.$queryRaw<Array<{ bytes: number }>>`
    SELECT COALESCE(SUM(approx_bytes), 0)::bigint::float8 AS bytes FROM drawing_pages WHERE user_id = ${space}`;
  if (spaceBytes.size > 10_000) spaceBytes.clear();
  const bytes = row?.bytes ?? 0;
  if (options.keep !== false) spaceBytes.set(space, { bytes, at: Date.now() });
  return bytes;
}

function addSpaceBytes(space: string, delta: number): void {
  const hit = spaceBytes.get(space);
  if (hit) hit.bytes += delta;
}

/** Drops the cached totals, so the next write reads them again (tests that change bytes directly). */
export function forgetSpaceInkBytes(): void {
  spaceBytes.clear();
}

type Db = PrismaClient | Prisma.TransactionClient;

export class DrawingError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export const NOT_FOUND = "That drawing is not in this space.";
export const NO_TARGET = "That is not in this space.";

/**
 * A target the caller can open: in this space and not in Trash. `id` is the stored target id (a task's page
 * id for `task`), null when the record has nothing to draw on yet (a task whose page was never written) and
 * for a whiteboard, whose document is `documentId`.
 */
export type Target = {
  route: RouteKind;
  kind: TargetKind;
  id: string | null;
  title: string;
  sha256: string | null;
  taskId: string | null;
  documentId: string | null;
};

type DocumentRow = Prisma.DrawingDocumentGetPayload<object>;
type PageRow = Prisma.DrawingPageGetPayload<object>;

export async function findTarget(db: Db, space: string, route: RouteKind, id: string, modules: string | null): Promise<Target | null> {
  const base = { route, sha256: null, taskId: null, documentId: null };
  switch (route) {
    case "page": {
      const page = await db.taskPage.findFirst({
        where: { id, userId: space, deletedAt: null, OR: [{ taskId: null }, { task: { deletedAt: null } }] },
        select: { id: true, title: true, taskId: true, task: { select: { title: true } } },
      });
      return page ? { ...base, kind: "page", id: page.id, title: page.task?.title || page.title, taskId: page.taskId } : null;
    }
    case "task": {
      const task = await db.task.findFirst({ where: { id, userId: space, deletedAt: null }, select: { id: true, title: true } });
      if (!task) return null;
      const page = await db.taskPage.findFirst({ where: { taskId: task.id, userId: space, deletedAt: null }, select: { id: true } });
      return { ...base, kind: "page", id: page?.id ?? null, title: task.title, taskId: task.id };
    }
    case "project": {
      const project = await db.project.findFirst({ where: { id, userId: space, deletedAt: null }, select: { id: true, name: true } });
      return project ? { ...base, kind: "project", id: project.id, title: project.name } : null;
    }
    case "meeting": {
      const meeting = await db.meetingSession.findFirst({ where: { id, userId: space, deletedAt: null }, select: { id: true, title: true } });
      return meeting ? { ...base, kind: "meeting", id: meeting.id, title: meeting.title ?? "" } : null;
    }
    case "diagram": {
      if (!hasModule(modules, "diagrams")) return null;
      const diagram = await db.blockDiagram.findFirst({ where: { id, userId: space, deletedAt: null }, select: { id: true, title: true } });
      return diagram ? { ...base, kind: "diagram", id: diagram.id, title: diagram.title } : null;
    }
    case "file": {
      const file = await db.document.findFirst({ where: { id, userId: space, deletedAt: null }, select: { id: true, filename: true, sha256: true } });
      return file ? { ...base, kind: "file", id: file.id, title: file.filename, sha256: file.sha256 } : null;
    }
    case "whiteboard": {
      const board = await db.drawingDocument.findFirst({ where: { id, userId: space, targetKind: "whiteboard" }, select: { id: true, title: true } });
      return board ? { ...base, kind: "whiteboard", id: null, title: board.title, documentId: board.id } : null;
    }
  }
}

/** The target's drawing document, or null when nothing is drawn there yet. */
export async function documentOf(db: Db, space: string, target: Target): Promise<DocumentRow | null> {
  if (target.kind === "whiteboard") return db.drawingDocument.findFirst({ where: { id: target.documentId!, userId: space } });
  if (!target.id) return null;
  return db.drawingDocument.findFirst({ where: { userId: space, targetKind: target.kind, targetId: target.id } });
}

/** One page of the target's document: a page of another document is not found. */
export async function pageOf(db: Db, document: DocumentRow, pageId: string): Promise<PageRow | null> {
  return db.drawingPage.findFirst({ where: { id: pageId, documentId: document.id, userId: document.userId } });
}

export function pageSummary(page: PageRow) {
  return {
    id: page.id,
    documentId: page.documentId,
    position: page.position,
    title: page.title,
    seq: page.seq,
    sourcePageIndex: page.sourcePageIndex,
    pageWidth: page.pageWidth,
    pageHeight: page.pageHeight,
    elementCount: page.elementCount,
    lastInput: page.lastInput,
    thumbnailSeq: page.thumbnailSeq,
    updatedAt: page.updatedAt.toISOString(),
    archivedAt: page.archivedAt?.toISOString() ?? null,
  };
}

/** A page as the client reads it; `kind` is its target's, for the page limit (a whiteboard's is its own). */
export function pageView(page: PageRow, kind: TargetKind) {
  return {
    ...pageSummary(page),
    settings: (page.settings ?? {}) as PageSettings,
    approxBytes: page.approxBytes,
    sweptThroughSeq: page.sweptThroughSeq,
    budget: { elements: INK_PAGE_BUDGET, limit: pageLimit(kind) },
  };
}

/**
 * The target as a client keys it: the stored kind and id (a task's page id; a whiteboard's document id) and the
 * task, so a canvas finds unsent marks saved under either name.
 */
export function targetView(target: Target) {
  return { kind: target.kind, id: target.id ?? target.documentId, taskId: target.taskId, title: target.title };
}

export function documentView(document: DocumentRow, pages: PageRow[], target: Target) {
  return {
    id: document.id,
    kind: document.targetKind as TargetKind,
    targetId: document.targetId,
    title: document.title || target.title,
    sourceSha256: document.sourceSha256,
    /** A file whose original changed after these marks were made. */
    sourceChanged: Boolean(target.sha256 && document.sourceSha256 && target.sha256 !== document.sourceSha256),
    /** The paper behind the ink, the same on every device; `none` when unset. */
    background: drawingBackground(document.background),
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    archivedAt: document.archivedAt?.toISOString() ?? null,
    pages: pages.map(pageSummary),
  };
}

/** Pages of a document in order: by source page for a file, otherwise by position, byte by byte. */
export async function documentPages(db: Db, documentId: string): Promise<PageRow[]> {
  const ids = await db.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM drawing_pages WHERE document_id = ${documentId}
    ORDER BY source_page_index NULLS LAST, position COLLATE "C", id COLLATE "C"`;
  if (!ids.length) return [];
  const rows = await db.drawingPage.findMany({ where: { id: { in: ids.map((row) => row.id) } } });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((row) => byId.get(row.id) ?? []);
}

/**
 * `drawing.changed`: rows were written on a page of a target's ink. It carries no elements; clients with the
 * target open fetch what changed. `about` names the target, and `taskId` the task when the target is a task's
 * page, so single-item shares hear about their own item only (`shareSees` in lib/sse.ts). `clientId` is the
 * writing tab, null for the server's own sweeps.
 */
export function publishInkChange(
  space: string,
  target: { kind: TargetKind; id: string | null; taskId: string | null },
  change: { documentId: string; pageId: string; seq: number; clientId: string | null; background?: DrawingBackground },
): void {
  if (target.kind === "template") return;
  const id = target.id ?? change.documentId;
  sseHub.publish(space, { event: "drawing.changed", data: { kind: target.kind, id, taskId: target.taskId, ...change }, about: { kind: target.kind, id } });
}

/** The notice for a page the server itself changed (a sweep), resolving its target. */
async function publishPageChange(db: Db, pageId: string, seq: number): Promise<void> {
  const page = await db.drawingPage.findUnique({ where: { id: pageId }, select: { documentId: true, userId: true, document: { select: { targetKind: true, targetId: true } } } });
  if (!page) return;
  const kind = page.document.targetKind as TargetKind;
  const taskId = kind === "page" && page.document.targetId ? ((await db.taskPage.findUnique({ where: { id: page.document.targetId }, select: { taskId: true } }))?.taskId ?? null) : null;
  publishInkChange(page.userId, { kind, id: page.document.targetId, taskId }, { documentId: page.documentId, pageId, seq, clientId: null });
}

export type PageSize = { width: number; height: number };

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

async function addPages(tx: Prisma.TransactionClient, document: DocumentRow, account: string, sizes: Array<PageSize | null>, firstIndex = 0) {
  const positions = keysBetween(null, null, firstIndex + sizes.length).slice(firstIndex);
  await tx.drawingPage.createMany({
    data: sizes.map((size, offset) => ({
      userId: document.userId,
      documentId: document.id,
      position: positions[offset]!,
      sourcePageIndex: document.targetKind === "file" ? firstIndex + offset : null,
      pageWidth: size?.width ?? null,
      pageHeight: size?.height ?? null,
      updatedBy: account,
    })),
  });
}

/**
 * `documentForTarget` inside a caller's transaction (an Apply that writes ink): the document of a page, task,
 * project, meeting or diagram, made with its one page if missing. A race with another maker waits for it and takes
 * its document (`ON CONFLICT DO NOTHING`), never aborting the caller's transaction. Not for files or whiteboards.
 */
export async function documentForTargetTx(tx: Prisma.TransactionClient, input: { space: string; account: string; target: Target }) {
  const { space, account, target } = input;
  if (target.kind === "whiteboard" || target.kind === "file" || !target.id) throw new DrawingError(409, "Write something on this page before drawing on it.", "no_page");
  const made = await tx.$executeRaw`
    INSERT INTO drawing_documents (id, user_id, target_kind, target_id, created_by, updated_by, created_at, updated_at)
    VALUES (${randomUUID()}, ${space}, ${target.kind}, ${target.id}, ${account}, ${account}, (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'))
    ON CONFLICT (user_id, target_kind, target_id) DO NOTHING`;
  const document = await tx.drawingDocument.findFirstOrThrow({ where: { userId: space, targetKind: target.kind, targetId: target.id } });
  if (made) await addPages(tx, document, account, [null]);
  return { document, pages: await documentPages(tx, document.id), created: made > 0 };
}

/**
 * The target's drawing document, made on first use with its pages: one for most targets, one per source page
 * for a file (`pages`, sizes in page coordinates). Two tabs making it at once get the same document. A file's
 * document gains the pages it lacks when a longer `pages` arrives. A whiteboard is made by `createWhiteboard`.
 */
export async function documentForTarget(db: PrismaClient, input: { space: string; account: string; target: Target; pages?: PageSize[] }) {
  const { space, account, target } = input;
  if (target.kind === "whiteboard") {
    const document = await documentOf(db, space, target);
    if (!document) throw new DrawingError(404, NOT_FOUND);
    return { document, pages: await documentPages(db, document.id), created: false };
  }
  if (!target.id) throw new DrawingError(409, "Write something on this page before drawing on it.", "no_page");
  if (target.kind === "file" && (!input.pages || input.pages.length === 0)) throw new DrawingError(400, "Send the size of each page of the file.");
  const targetId = target.id;
  const find = () => db.drawingDocument.findFirst({ where: { userId: space, targetKind: target.kind, targetId } });
  let document = await find();
  let created = false;
  if (!document) {
    try {
      document = await db.$transaction(async (tx) => {
        const row = await tx.drawingDocument.create({
          data: { userId: space, targetKind: target.kind, targetId, sourceSha256: target.sha256, createdBy: account, updatedBy: account },
        });
        await addPages(tx, row, account, target.kind === "file" ? input.pages! : [null]);
        return row;
      });
      created = true;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      document = await find();
      if (!document) throw error;
    }
  } else if (target.kind === "file" && input.pages) {
    const have = await db.drawingPage.count({ where: { documentId: document.id } });
    if (input.pages.length > have) {
      try {
        await db.$transaction((tx) => addPages(tx, document!, account, input.pages!.slice(have), have));
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
  }
  return { document, pages: await documentPages(db, document.id), created };
}

/**
 * Sets the paper behind a target's ink, making its document (and its one page) when nothing is drawn there yet,
 * and tells every open view with `drawing.changed` carrying `background`. Its `seq` is the page's own, so a view
 * that does not know the field fetches nothing. A file keeps its own look.
 */
export async function setBackground(db: PrismaClient, input: { space: string; account: string; target: Target; background: DrawingBackground }) {
  const { target } = input;
  if (target.kind === "file") throw new DrawingError(400, "A file keeps its own look: it has no background.", "no_background");
  const made = await documentForTarget(db, { space: input.space, account: input.account, target });
  if (made.document.archivedAt) throw new DrawingError(404, "This drawing was archived.", "archived");
  const background = input.background === "none" ? null : input.background;
  const document = await db.drawingDocument.update({ where: { id: made.document.id }, data: { background, updatedBy: input.account } });
  const page = made.pages[0];
  if (page) publishInkChange(input.space, target, { documentId: document.id, pageId: page.id, seq: page.seq, clientId: null, background: input.background });
  return { document, pages: made.pages };
}

/** A new whiteboard: its document (the whiteboard's id) and its one page. */
export async function createWhiteboard(db: PrismaClient, input: { space: string; account: string; title: string }) {
  const document = await db.$transaction(async (tx) => {
    const row = await tx.drawingDocument.create({
      data: { userId: input.space, targetKind: "whiteboard", targetId: null, title: input.title, createdBy: input.account, updatedBy: input.account },
    });
    await addPages(tx, row, input.account, [null]);
    return row;
  });
  return { document, pages: await documentPages(db, document.id) };
}

/** What happened to a target's ink when the target was copied. */
export type InkCopy = "copied" | "none" | "full";

/**
 * Copies a target's ink to another target: duplicating a page or diagram, saving a page as a template, and
 * making a page from one. Live ink is copied with its element ids (rows are keyed by page and element), so
 * anchors to the copied blocks or nodes still match. Ink that lost its anchor is left behind. When the copy
 * would pass the space's ink total, the target is copied without its ink (`full`) and the caller says so.
 */
export async function copyInk(
  db: Prisma.TransactionClient,
  input: { space: string; account: string; from: { kind: TargetKind; id: string }; to: { kind: TargetKind; id: string } },
): Promise<InkCopy> {
  const source = await db.drawingDocument.findFirst({ where: { userId: input.space, targetKind: input.from.kind, targetId: input.from.id } });
  if (!source) return "none";
  const [size] = await db.$queryRaw<Array<{ bytes: number }>>`
    SELECT COALESCE(SUM(e.size), 0)::bigint::float8 AS bytes FROM drawing_elements e JOIN drawing_pages p ON p.id = e.page_id
    WHERE p.document_id = ${source.id} AND NOT e.is_deleted AND e.anchor_lost_at IS NULL`;
  const bytes = size?.bytes ?? 0;
  if (bytes > 0 && (await spaceInkBytes(db, input.space)) + bytes > INK_SPACE_BYTES) return "full";
  const copy = await db.drawingDocument.create({
    data: {
      userId: input.space,
      targetKind: input.to.kind,
      targetId: input.to.id,
      title: source.title,
      sourceSha256: source.sourceSha256,
      background: source.background,
      createdBy: input.account,
      updatedBy: input.account,
    },
  });
  for (const page of await documentPages(db, source.id)) {
    const next = await db.drawingPage.create({
      data: {
        userId: input.space,
        documentId: copy.id,
        position: page.position,
        title: page.title,
        settings: page.settings as Prisma.InputJsonValue,
        sourcePageIndex: page.sourcePageIndex,
        pageWidth: page.pageWidth,
        pageHeight: page.pageHeight,
        searchText: page.searchText,
        lastInput: page.lastInput,
        updatedBy: input.account,
      },
    });
    const copied = await db.$queryRaw<Array<{ count: number; bytes: number }>>`
      WITH rows AS (
        INSERT INTO drawing_elements (page_id, element_id, user_id, version, version_nonce, z_index, is_deleted, data, size, seq, created_by, updated_by, updated_at)
        SELECT ${next.id}, element_id, user_id, version, version_nonce, z_index, false, data, size, 1, COALESCE(created_by, updated_by), ${input.account}, (NOW() AT TIME ZONE 'UTC')
        FROM drawing_elements WHERE page_id = ${page.id} AND NOT is_deleted AND anchor_lost_at IS NULL
        RETURNING size
      )
      SELECT COUNT(*)::int AS count, COALESCE(SUM(size), 0)::int AS bytes FROM rows`;
    const { count, bytes: pageBytes } = copied[0] ?? { count: 0, bytes: 0 };
    if (count) await db.drawingPage.update({ where: { id: next.id }, data: { seq: 1, elementCount: count, approxBytes: pageBytes } });
  }
  addSpaceBytes(input.space, bytes);
  return "copied";
}

type StoredRow = { data: Prisma.JsonValue };

/**
 * A page's live elements in z-order and the `seq` they reflect, read as one snapshot. Lost ink is included (the
 * host hides it and offers Show), except with `found` (a public link, which reads only the ink on the page).
 */
export async function readPage(db: PrismaClient, pageId: string, options: { found?: boolean } = {}) {
  const lost = options.found ? Prisma.sql`AND anchor_lost_at IS NULL` : Prisma.empty;
  return db.$transaction(
    async (tx) => {
      const page = await tx.drawingPage.findUniqueOrThrow({ where: { id: pageId } });
      const rows = await tx.$queryRaw<StoredRow[]>`
        SELECT data FROM drawing_elements WHERE page_id = ${pageId} AND NOT is_deleted ${lost}
        ORDER BY z_index COLLATE "C" NULLS LAST, element_id COLLATE "C"`;
      return { page, elements: rows.map((row) => row.data as unknown as StoredElement) };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

/**
 * Every row written after `since`, tombstones included, for a client that missed notices or was offline. Null
 * when the page cannot answer from rows (tombstones after `since` were swept, or there are more than
 * `CATCH_UP_MAX`): the client reads the page again. With `found`, a lost row comes as a tombstone.
 */
export async function changesSince(db: PrismaClient, pageId: string, since: number, options: { found?: boolean } = {}) {
  return db.$transaction(
    async (tx) => {
      const page = await tx.drawingPage.findUniqueOrThrow({ where: { id: pageId }, select: { seq: true, sweptThroughSeq: true } });
      if (since < page.sweptThroughSeq) return null;
      if (since >= page.seq) return { seq: page.seq, elements: [] as StoredElement[] };
      const [size] = await tx.$queryRaw<Array<{ count: number; bytes: number }>>`
        SELECT COUNT(*)::int AS count, COALESCE(SUM(size), 0)::bigint::float8 AS bytes FROM drawing_elements WHERE page_id = ${pageId} AND seq > ${since}`;
      if (!size || size.count > CATCH_UP_MAX || size.bytes > CATCH_UP_BYTES) return null;
      const rows = await tx.$queryRaw<Array<StoredRow & { lost: boolean }>>`
        SELECT data, anchor_lost_at IS NOT NULL AS lost FROM drawing_elements WHERE page_id = ${pageId} AND seq > ${since}
        ORDER BY seq, element_id COLLATE "C" LIMIT ${CATCH_UP_MAX + 1}`;
      if (rows.length > CATCH_UP_MAX) return null;
      const element = (row: StoredRow & { lost: boolean }) => {
        const data = row.data as unknown as StoredElement;
        // A visitor gets the row's tombstone, never the lost ink itself.
        return options.found && row.lost ? (toTombstone(data) as StoredElement) : data;
      };
      return { seq: page.seq, elements: rows.map(element) };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

export type WriteResult = {
  seq: number;
  /** Ids now stored as sent: written by this request, or already identical. */
  accepted: string[];
  /** The stored copy of each element that lost the merge. */
  superseded: StoredElement[];
  refused: Refusal[];
  /**
   * The stored copy of each refused element the page already has: the sender puts it back (a refused edit of a
   * mark is reverted, never removed, since everyone else still sees the mark).
   */
  kept: StoredElement[];
  /** True when at least one row was written, so a notice goes out. */
  wrote: boolean;
};

type CurrentRow = {
  element_id: string;
  version: number;
  version_nonce: number;
  is_deleted: boolean;
  size: number;
  type: string | null;
  /** Ensemble's own marks on the stored element (a tombstone keeps them): see `AGENT_MARKS`. */
  agent_by: string | null;
  agent_change: string | null;
  agent_text: string | null;
  /** `restyled: "agent"`: an agent recoloured or re-widthed ink it did not write (`restyled`). */
  agent_restyled: string | null;
  /** The stored element's hand and pen (`HAND`, `PEN`) and anchor, read only for an agent's write. */
  look: Record<string, unknown> | null;
  anchor: unknown;
};

/**
 * What only Ensemble writes on ink: `by: "agent"`, the agent change's id, and the text it wrote in the person's hand
 * (`customData.ensemble`). A request carries them only as the stored element has them (a move or recolour of real
 * agent ink), never on new ink and never changed, so no writer can make a stroke read as Ensemble's own.
 */
const AGENT_MARKS = ["by", "change", "text"] as const;
type AgentMarks = Partial<Record<(typeof AGENT_MARKS)[number], string>>;

function agentMarks(element: StoredElement): AgentMarks {
  const ensemble = "customData" in element ? (element.customData?.ensemble as Record<string, unknown> | undefined) : undefined;
  const marks: AgentMarks = {};
  for (const key of AGENT_MARKS) if (typeof ensemble?.[key] === "string") marks[key] = ensemble[key] as string;
  return marks;
}

const storedMarks = (row: CurrentRow | undefined): AgentMarks =>
  row ? Object.fromEntries(AGENT_MARKS.flatMap((key) => (row[`agent_${key}`] === null ? [] : [[key, row[`agent_${key}`]!]]))) : {};

const sameMarks = (a: AgentMarks, b: AgentMarks) => AGENT_MARKS.every((key) => (a[key] ?? null) === (b[key] ?? null));

/** `element` with `by: "agent"` (new ink an agent's request wrote). */
function markedByAgent(element: StoredElement): StoredElement {
  const ensemble = "customData" in element ? element.customData?.ensemble : undefined;
  return { ...element, customData: { ...("customData" in element ? element.customData : {}), ensemble: { ...ensemble, by: "agent" } } } as StoredElement;
}

/** The same JSON value, whatever the order of an object's keys (Postgres reorders them). */
function sameJson(a: unknown, b: unknown): boolean {
  const canon = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(canon) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => x.localeCompare(y)).map(([key, item]) => [key, canon(item)])) : (value ?? null);
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

/**
 * A stroke's hand: its points and pressures, and whether the pressures are real (drawings/style-learning.ts reads
 * them as the person's writing), with the value a stroke without them has. Moving it (`x`, `y`) is not in it.
 */
const HAND = { points: [], pressures: [], simulatePressure: false } as const satisfies Record<string, unknown>;
/** A stroke's pen, which learning reads as the person's colour, palette and width. */
const PEN = { strokeColor: null, strokeWidth: null } as const satisfies Record<string, unknown>;

function differs(fields: Record<string, unknown>, sent: StoredElement, row: CurrentRow): boolean {
  const own = sent as unknown as Record<string, unknown>;
  return Object.entries(fields).some(([key, empty]) => !sameJson(own[key] ?? empty, row.look?.[key] ?? empty));
}

/** Freedraw, the only ink read or learned as a person's hand: an agent's write stamps nothing else. */
const isStroke = (type: unknown) => type === "freedraw";

/**
 * Whether an agent's write changes the hand of a stroke it did not write: new points or pressures, a new anchor, or
 * bringing an erased stroke back (its tombstone keeps none of that to compare with, so any ink could come back).
 * Such a stroke is no longer the person's hand (`by: "agent"`).
 */
function rehanded(sent: StoredElement, row: CurrentRow): boolean {
  const anchor = "customData" in sent ? ((sent.customData?.ensemble as { anchor?: unknown } | undefined)?.anchor ?? null) : null;
  return !sameJson(anchor, row.anchor) || differs(HAND, sent, row);
}

/**
 * `element` with Ensemble's `restyled` mark as the server decides it, whatever the request sent: on when an agent
 * recoloured or re-widthed a stroke it did not write (still the person's hand, but not their pen), kept once set,
 * and off on anything else (a copy of a restyled stroke is a new stroke of the person's).
 */
function withRestyled(element: StoredElement, on: boolean): StoredElement {
  const ensemble = "customData" in element ? (element.customData?.ensemble as Record<string, unknown> | undefined) : undefined;
  if (on === (ensemble?.restyled === "agent")) return element;
  if (on) return { ...element, customData: { ...("customData" in element ? element.customData : {}), ensemble: { ...ensemble, restyled: "agent" } } } as StoredElement;
  const { restyled: _restyled, ...rest } = ensemble ?? {};
  return { ...element, customData: { ...("customData" in element ? element.customData : {}), ensemble: rest } } as StoredElement;
}

/**
 * A tombstone that keeps the marks of the agent ink it erased (and a stroke's `restyled`), so putting that ink back
 * (Undo) keeps it as it was.
 */
function withMarks(element: StoredElement, row: CurrentRow | undefined): StoredElement {
  const marks: Record<string, string> = { ...storedMarks(row), ...(row?.agent_restyled ? { restyled: row.agent_restyled } : {}) };
  if (!element.isDeleted || !Object.keys(marks).length || "customData" in element) return element;
  return { ...element, customData: { ensemble: marks } } as StoredElement;
}

/** The stored stroke a request's piece says the pixel eraser cut it from (`customData.ensemble.cutFrom`). */
function cutFromOf(element: StoredElement): string | null {
  const ensemble = "customData" in element ? (element.customData?.ensemble as Record<string, unknown> | undefined) : undefined;
  return typeof ensemble?.cutFrom === "string" ? ensemble.cutFrom : null;
}

/** `element` without `cutFrom`, which is said on a request and never stored. */
function withoutCutFrom(element: StoredElement): StoredElement {
  if (!("customData" in element) || !element.customData?.ensemble || !("cutFrom" in element.customData.ensemble)) return element;
  const { cutFrom: _from, ...ensemble } = element.customData.ensemble as Record<string, unknown>;
  const { ensemble: _old, ...custom } = element.customData as Record<string, unknown>;
  const customData = Object.keys(ensemble).length ? { ...custom, ensemble } : custom;
  const { customData: _all, ...rest } = element as StoredElement & { customData?: unknown };
  return (Object.keys(customData).length ? { ...rest, customData } : rest) as StoredElement;
}

/** `element` with exactly these Ensemble marks (and `restyled`), the rest of its `customData.ensemble` kept. */
function withInheritedMarks(element: StoredElement, marks: AgentMarks, restyled: string | null): StoredElement {
  const ensemble = { ...((("customData" in element ? element.customData?.ensemble : undefined) ?? {}) as Record<string, unknown>) };
  for (const key of [...AGENT_MARKS, "restyled"]) delete ensemble[key];
  Object.assign(ensemble, marks, restyled ? { restyled } : {});
  return { ...element, customData: { ...("customData" in element ? element.customData : {}), ensemble } } as StoredElement;
}

type Stroke = { x: number; y: number; angle: number; points: Array<[number, number]>; strokeColor: string; strokeWidth: number; opacity: number; simulatePressure: boolean; customData?: { ensemble?: { anchor?: unknown } } };

/** How far (stored units) a piece's point may be from the line it was cut from: the client rounds to hundredths. */
const CUT_SLACK = 0.05;

function nearLine(x: number, y: number, line: ReadonlyArray<readonly [number, number]>, slack: number): boolean {
  if (line.length === 1) return Math.hypot(x - line[0]![0], y - line[0]![1]) <= slack;
  for (let i = 1; i < line.length; i += 1) {
    const [ax, ay] = line[i - 1]!;
    const [bx, by] = line[i]!;
    const dx = bx - ax;
    const dy = by - ay;
    const length2 = dx * dx + dy * dy;
    const t = length2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length2)) : 0;
    if (Math.hypot(ax + dx * t - x, ay + dy * t - y) <= slack) return true;
  }
  return false;
}

/**
 * Whether `piece` is part of `original` as the pixel eraser cuts it: a stroke in the same pen and anchor, unrotated,
 * whose every point lies on the original's line. Its marks are then the original's (`cutFrom`).
 */
function isPieceOf(piece: StoredElement, original: Stroke): boolean {
  if (piece.type !== "freedraw" || !("points" in piece)) return false;
  const own = piece as unknown as Stroke;
  if (own.angle !== 0 || original.angle !== 0) return false;
  if (own.strokeColor !== original.strokeColor || own.strokeWidth !== original.strokeWidth || own.opacity !== original.opacity || own.simulatePressure !== original.simulatePressure) return false;
  if (!sameJson(own.customData?.ensemble?.anchor ?? null, original.customData?.ensemble?.anchor ?? null)) return false;
  if (own.points.length < 2 || own.points.length > original.points.length + 2) return false;
  const line = original.points.map(([x, y]) => [original.x + x, original.y + y] as const);
  return own.points.every(([x, y]) => nearLine(own.x + x, own.y + y, line, CUT_SLACK));
}

/** Bytes of an element as UTF-8 JSON, the unit of every size cap. */
function sizeOf(element: StoredElement): number {
  return jsonBytes(element);
}

type WriteInput = {
  space: string;
  account: string;
  pageId: string;
  documentId: string;
  targetKind: TargetKind;
  elements: StoredElement[];
  refused: Refusal[];
  lastInput?: "pen" | "pointer";
  /** Ensemble writing its own ink (an Apply, an Undo of it): the only write that may set `AGENT_MARKS`. Said by the caller. */
  agentInk?: boolean;
  /**
   * The request is an agent's (a key, the assistant: `writerOf`), not the person's: its new ink is marked
   * `by: "agent"`, and so is a stroke of the person's it redraws, re-presses, re-anchors or brings back (`rehanded`), so
   * neither is ever read or learned as the person's handwriting. One it only recolours or re-widths is `restyled`:
   * still read as the person's, but not learned as their pen's colour or width.
   */
  byAgent?: boolean;
};

type Prepared = { candidates: StoredElement[]; refused: Refusal[]; spaceBefore: number };
type Written = { result: WriteResult; written: number };

/** Before the page lock: elements the target refuses, pictures not stored yet, and the space's ink so far. */
async function prepareWrite(db: Db, input: WriteInput, options: { keep?: boolean } = {}): Promise<Prepared> {
  const refused = [...input.refused];
  const fitting = input.elements.filter((element) => {
    const refusal = refusalForTarget(input.targetKind, element);
    if (refusal) refused.push(refusal);
    return !refusal;
  });
  const imageIds = [
    ...new Set(fitting.flatMap((element) => (element.type === "image" && !element.isDeleted && "fileId" in element && element.fileId ? [element.fileId] : []))),
  ];
  const stored = imageIds.length
    ? new Set(
        (await db.drawingBlob.findMany({ where: { documentId: input.documentId, role: "image", fileId: { in: imageIds } }, select: { fileId: true } })).map(
          (row) => row.fileId,
        ),
      )
    : new Set<string | null>();
  const candidates = fitting.filter((element) => {
    if (element.type !== "image" || element.isDeleted || !("fileId" in element)) return true;
    if (element.fileId && stored.has(element.fileId)) return true;
    refused.push({ id: element.id, code: "file", reason: "This picture is not stored with the drawing yet." });
    return false;
  });

  // The space's total is cached: concurrent writes on other pages can pass the cap by a batch each (a soft cap).
  const spaceBefore = await spaceInkBytes(db, input.space, options);
  return { candidates, refused, spaceBefore };
}

/**
 * Pieces of agent ink the pixel eraser cut (`cutFrom`), each with the marks it keeps. A piece qualifies when it is new
 * to the page, its stroke is stored live on this page and deleted in this same write by a delete that wins, it lies on
 * that stroke's line in the same pen and anchor (`isPieceOf`), and the pieces of one stroke hold no more points than
 * it did, two for each cut end. Anything else keeps no marks, so a client cannot stamp Ensemble's marks on ink of its
 * own. Only a person's write: an agent's request marks its new ink itself.
 */
async function cutPieces(
  tx: Prisma.TransactionClient,
  input: WriteInput,
  candidates: readonly StoredElement[],
  byId: ReadonlyMap<string, CurrentRow>,
): Promise<Map<string, { marks: AgentMarks; restyled: string | null }>> {
  const found = new Map<string, { marks: AgentMarks; restyled: string | null }>();
  if (input.agentInk || input.byAgent) return found;
  const asked = candidates.flatMap((element) => {
    const from = cutFromOf(element);
    return from && !element.isDeleted && !byId.has(element.id) && from !== element.id ? [{ element, from }] : [];
  });
  if (!asked.length) return found;
  const deleting = new Map(candidates.filter((element) => element.isDeleted).map((element) => [element.id, element]));
  const sources = [...new Set(asked.map(({ from }) => from))].filter((id) => {
    const row = byId.get(id);
    const del = deleting.get(id);
    return row && !row.is_deleted && row.type === "freedraw" && del && wins(del, { id, version: row.version, versionNonce: row.version_nonce }) && del.version - row.version <= VERSION_JUMP_MAX;
  });
  if (!sources.length) return found;
  const rows = await tx.$queryRaw<Array<{ element_id: string; data: Stroke }>>`
    SELECT element_id, data FROM drawing_elements WHERE page_id = ${input.pageId} AND element_id = ANY(${sources}::text[])`;
  const strokes = new Map(rows.map((row) => [row.element_id, row.data]));
  const used = new Map<string, { points: number; pieces: number }>();
  for (const { element, from } of asked) {
    const original = strokes.get(from);
    const row = byId.get(from);
    if (!original || !row || !isPieceOf(element, original)) continue;
    // Each piece is the original's own points plus its two cut ends: together no more than the stroke had.
    const so = used.get(from) ?? { points: 0, pieces: 0 };
    const next = { points: so.points + (element as unknown as Stroke).points.length - 2, pieces: so.pieces + 1 };
    if (next.points > original.points.length || next.pieces > Math.max(8, original.points.length)) continue;
    used.set(from, next);
    found.set(element.id, { marks: storedMarks(row), restyled: row.agent_restyled });
  }
  return found;
}

/** The write itself, under the page's row lock, in `tx`. */
async function writeLocked(tx: Prisma.TransactionClient, input: WriteInput, prepared: Prepared): Promise<Written> {
  const { candidates, refused, spaceBefore } = prepared;
  const [locked] = await tx.$queryRaw<Array<{ seq: number; element_count: number; approx_bytes: number; archived_at: Date | null }>>`
    SELECT seq, element_count, approx_bytes, archived_at FROM drawing_pages WHERE id = ${input.pageId} AND user_id = ${input.space} FOR UPDATE`;
  if (!locked) throw new DrawingError(404, NOT_FOUND);
  if (locked.archived_at) throw new DrawingError(404, "This page was archived.", "archived");
  let pageBytes = locked.approx_bytes;
  let spaceTotal = spaceBefore;
  let written = 0;
  const ids = candidates.map((element) => element.id);
  const current = ids.length
    ? await tx.$queryRaw<CurrentRow[]>`
        SELECT element_id, version, version_nonce, is_deleted, size, data->>'type' AS type,
          data->'customData'->'ensemble'->>'by' AS agent_by, data->'customData'->'ensemble'->>'change' AS agent_change,
          data->'customData'->'ensemble'->>'text' AS agent_text, data->'customData'->'ensemble'->>'restyled' AS agent_restyled,
          CASE WHEN ${input.byAgent === true} THEN jsonb_build_object('points', data->'points', 'pressures', data->'pressures',
            'simulatePressure', data->'simulatePressure', 'strokeColor', data->'strokeColor', 'strokeWidth', data->'strokeWidth') END AS look,
          CASE WHEN ${input.byAgent === true} THEN data->'customData'->'ensemble'->'anchor' END AS anchor
        FROM drawing_elements
        WHERE page_id = ${input.pageId} AND element_id = ANY(${ids}::text[])`
    : [];
  const byId = new Map(current.map((row) => [row.element_id, row]));
  const inherited = await cutPieces(tx, input, candidates, byId);
  const accepted: string[] = [];
  const losers: string[] = [];
  const winners: StoredElement[] = [];
  let live = locked.element_count;
  for (const asSent of candidates) {
    // A piece of agent ink the pixel eraser cut, checked against its stroke: that stroke's marks, as Ensemble's own.
    const cut = inherited.get(asSent.id);
    const sent = cut ? withInheritedMarks(withoutCutFrom(asSent), cut.marks, cut.restyled) : withoutCutFrom(asSent);
    const row = byId.get(sent.id);
    // New ink from an agent's request is marked as an agent's (and an agent's edit of it keeps that mark even when
    // its own copy lacks it); what it may carry is then that mark, and only that. So is a stroke of someone else's
    // the request redraws, re-presses, re-anchors or brings back: its hand is the agent's now, not the person's.
    const theirs = Boolean(input.byAgent && !sent.isDeleted && row && row.agent_by !== "agent" && isStroke(row.type) && isStroke(sent.type));
    const rewritten = theirs && rehanded(sent, row!);
    const marked = input.byAgent && !sent.isDeleted && (!row || rewritten || (row.agent_by === "agent" && !agentMarks(sent).by)) ? markedByAgent(sent) : sent;
    // A stroke of the person's an agent recoloured or re-widthed stays their hand (read as theirs), but its colour
    // and width are no longer learned as their pen's (`restyled`, set only here).
    const restyled =
      !rewritten && isStroke(sent.type) && row?.agent_by !== "agent" && (row?.agent_restyled === "agent" || (theirs && differs(PEN, sent, row!)) || cut?.restyled === "agent");
    const element = sent.isDeleted ? marked : withRestyled(marked, restyled);
    const stored = row ? { id: row.element_id, version: row.version, versionNonce: row.version_nonce } : null;
    if (stored && stored.version === element.version && stored.versionNonce === element.versionNonce) {
      accepted.push(element.id);
      continue;
    }
    const expected = row ? (rewritten ? { ...storedMarks(row), by: "agent" } : storedMarks(row)) : input.byAgent ? { by: "agent" } : (cut?.marks ?? {});
    if (!input.agentInk && !element.isDeleted && !sameMarks(agentMarks(element), expected)) {
      refused.push({ id: element.id, code: "custom_data", reason: "Only Ensemble marks ink as its own writing." });
      continue;
    }
    // A delete of a mark the page never had (drawn and erased before it was sent): nothing exists to delete
    // anywhere, so it is accepted without writing a row.
    if (element.isDeleted && !row) {
      accepted.push(element.id);
      continue;
    }
    if (!wins(element, stored)) {
      losers.push(element.id);
      continue;
    }
    // A change that leaps far past the stored version (0 for an id the page does not have) would leave everyone
    // else unable to change it, or, for a delete, unable to bring it back.
    if (element.version - (row?.version ?? 0) > VERSION_JUMP_MAX) {
      refused.push({ id: element.id, code: "version", reason: "This change skips too many versions of the mark." });
      continue;
    }
    const becomesLive = !element.isDeleted && (!row || row.is_deleted);
    if (becomesLive && live >= pageLimit(input.targetKind)) {
      refused.push({ id: element.id, code: "budget", reason: `This page is full: it holds ${pageLimit(input.targetKind).toLocaleString("en-US")} marks. Erase some to add more.` });
      continue;
    }
    // Bytes: a live change that grows the page past its size or the space past its total is refused; shrinking,
    // and erasing a stored mark (its tombstone replaces its row, and the sweep removes it), go through.
    const growth = sizeOf(element) - (row?.size ?? 0);
    if (!element.isDeleted && growth > 0 && pageBytes + growth > INK_PAGE_BYTES) {
      refused.push({ id: element.id, code: "budget", reason: "This page holds as much ink as it can. Erase some to add more." });
      continue;
    }
    if (!element.isDeleted && growth > 0 && spaceTotal + growth > INK_SPACE_BYTES) {
      refused.push({ id: element.id, code: "budget", reason: "This space holds as much ink as it can. Erase some to add more." });
      continue;
    }
    pageBytes += growth;
    spaceTotal += growth;
    if (becomesLive) live += 1;
    else if (element.isDeleted && row && !row.is_deleted) live -= 1;
    winners.push(element);
  }

  let seq = locked.seq;
  let wrote = false;
  if (winners.length) {
    const next = locked.seq + 1;
    const records = winners.map((element) => {
      const data = withMarks(element, byId.get(element.id));
      return {
        element_id: element.id,
        version: element.version,
        version_nonce: element.versionNonce,
        z_index: element.index ?? null,
        is_deleted: element.isDeleted === true,
        data,
        size: sizeOf(data),
      };
    });
    // An edited element is judged again on the target's next write, so it no longer counts as lost. `created_by`
    // is set when the element is first stored and never changed: whose handwriting it is (drawings/consent.ts).
    const upserted = await tx.$queryRaw<Array<{ element_id: string }>>`
      INSERT INTO drawing_elements (page_id, element_id, user_id, version, version_nonce, z_index, is_deleted, data, size, seq, created_by, updated_by, updated_at)
      SELECT ${input.pageId}, x.element_id, ${input.space}, x.version, x.version_nonce, x.z_index, x.is_deleted, x.data, x.size, ${next}, ${input.account}, ${input.account}, (NOW() AT TIME ZONE 'UTC')
      FROM jsonb_to_recordset(${JSON.stringify(records)}::jsonb)
        AS x(element_id text, version int, version_nonce int, z_index text, is_deleted boolean, data jsonb, size int)
      ON CONFLICT (page_id, element_id) DO UPDATE SET
        version = EXCLUDED.version, version_nonce = EXCLUDED.version_nonce, z_index = EXCLUDED.z_index,
        is_deleted = EXCLUDED.is_deleted, data = EXCLUDED.data, size = EXCLUDED.size, seq = EXCLUDED.seq,
        created_by = COALESCE(drawing_elements.created_by, drawing_elements.updated_by), updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at, anchor_lost_at = NULL
      WHERE EXCLUDED.version > drawing_elements.version
         OR (EXCLUDED.version = drawing_elements.version AND EXCLUDED.version_nonce < drawing_elements.version_nonce)
      RETURNING element_id`;
    const done = new Set(upserted.map((row) => row.element_id));
    for (const element of winners) {
      if (done.has(element.id)) accepted.push(element.id);
      else losers.push(element.id);
    }
    if (done.size) {
      wrote = true;
      seq = next;
      let bytes = 0;
      let liveDelta = 0;
      let textChanged = false;
      for (const element of winners) {
        if (!done.has(element.id)) continue;
        const row = byId.get(element.id);
        bytes += sizeOf(withMarks(element, row)) - (row?.size ?? 0);
        if (!element.isDeleted && (!row || row.is_deleted)) liveDelta += 1;
        if (element.isDeleted && row && !row.is_deleted) liveDelta -= 1;
        if (element.type === "text" || row?.type === "text") textChanged = true;
      }
      let searchText: string | undefined;
      if (textChanged) {
        // Only the fields reading order needs: at most SEARCH_TEXTS_MAX texts and about SEARCH_TEXT_CHARS characters.
        const texts = await tx.$queryRaw<StoredRow[]>`
          SELECT data FROM (
            SELECT jsonb_build_object('id', element_id, 'type', 'text', 'isDeleted', false, 'x', data->'x', 'y', data->'y',
                'text', to_jsonb(left(data->>'text', ${SEARCH_TEXT_CHARS}::int)), 'originalText', to_jsonb(left(data->>'originalText', ${SEARCH_TEXT_CHARS}::int)),
                'customData', jsonb_build_object('ensemble', jsonb_build_object('at', data #> '{customData,ensemble,at}'))) AS data,
              SUM(length(left(COALESCE(data->>'originalText', data->>'text', ''), ${SEARCH_TEXT_CHARS}::int)))
                OVER (ORDER BY z_index COLLATE "C" NULLS LAST, element_id COLLATE "C") AS through,
              length(left(COALESCE(data->>'originalText', data->>'text', ''), ${SEARCH_TEXT_CHARS}::int)) AS own
            FROM drawing_elements WHERE page_id = ${input.pageId} AND NOT is_deleted AND data->>'type' = 'text'
          ) texts
          WHERE through - own < ${SEARCH_TEXT_CHARS}::int
          ORDER BY through
          LIMIT ${SEARCH_TEXTS_MAX}::int`;
        searchText = pageText(texts.map((row) => row.data as unknown as StoredElement)).slice(0, SEARCH_TEXT_CHARS);
      }
      await tx.drawingPage.update({
        where: { id: input.pageId },
        data: {
          seq: next,
          elementCount: { increment: liveDelta },
          approxBytes: { increment: bytes },
          updatedBy: input.account,
          ...(searchText !== undefined ? { searchText } : {}),
          ...(input.lastInput ? { lastInput: input.lastInput } : {}),
        },
      });
      written = bytes;
    }
  }

  const superseded = losers.length
    ? (
        await tx.$queryRaw<StoredRow[]>`
          SELECT data FROM drawing_elements WHERE page_id = ${input.pageId} AND element_id = ANY(${losers}::text[])`
      ).map((row) => row.data as unknown as StoredElement)
    : [];
  const refusedIds = [...new Set(refused.map((row) => row.id).filter(Boolean))];
  const kept = refusedIds.length
    ? (
        await tx.$queryRaw<StoredRow[]>`
          SELECT data FROM drawing_elements WHERE page_id = ${input.pageId} AND element_id = ANY(${refusedIds}::text[])`
      ).map((row) => row.data as unknown as StoredElement)
    : [];
  return { result: { seq, accepted, superseded, refused, kept, wrote }, written };
}

/** After the write commits: the space's cached total, the document's last writer, and readings of changed strokes. */
async function afterWrite(db: Db, input: WriteInput, done: Written): Promise<void> {
  if (done.result.wrote) {
    addSpaceBytes(input.space, done.written);
    // After the commit and outside the page lock: a purge deletes the document before its pages, so the write
    // must not take the document's row while it holds a page's.
    await db.drawingDocument.updateMany({ where: { id: input.documentId }, data: { updatedBy: input.account, updatedAt: new Date() } });
    // Handwriting read from strokes this write changed or erased is read again when next asked (drawings/transcribe.ts).
    if (done.result.accepted.length) await db.drawingTranscription.deleteMany({ where: { pageId: input.pageId, elementIds: { hasSome: done.result.accepted } } });
  }
}

/**
 * The element write: under the page's row lock, each element is upserted only when it wins the merge (`wins`
 * from @ensemble/drawing, and the same condition in the statement). New elements past the page limit (`pageLimit`) are
 * refused; edits and deletes of elements on the page always go through. `seq` rises by one when anything was
 * written, and the rows written carry it.
 */
export async function writeElements(db: PrismaClient, input: WriteInput): Promise<WriteResult> {
  const prepared = await prepareWrite(db, input);
  const done = await db.$transaction((tx) => writeLocked(tx, input, prepared), { timeout: 30_000 });
  await afterWrite(db, input, done);
  return done.result;
}

/**
 * The same write inside a caller's transaction (an Apply that edits a page and writes its ink as one change). The
 * elements come from code, not a request, so they are checked as a request's are (`validateBatch`) and kept one per
 * id (`dedupeById`: a second row for an id would abort the caller's transaction). The caller runs `after` once its
 * transaction commits: the space's cached total, the document's last writer, and the page's notice when it wrote.
 */
export function writeElementsTx(
  tx: Prisma.TransactionClient,
  input: Omit<WriteInput, "refused" | "agentInk"> & { refused?: Refusal[]; agentInk: boolean },
): Promise<{ result: WriteResult; after: (db: PrismaClient) => Promise<void> }> {
  let batch: ReturnType<typeof validateBatch>;
  try {
    batch = validateBatch(input.elements);
  } catch (error) {
    if (error instanceof BatchError) throw new DrawingError(error.code === "too_large" ? 413 : 400, error.message, error.code);
    throw error;
  }
  return writeChecked(tx, { ...input, elements: batch.elements, refused: [...(input.refused ?? []), ...batch.refused] });
}

/** `writeElementsTx` for elements already checked (the store's own rows): one per id, under the page's lock. */
async function writeChecked(tx: Prisma.TransactionClient, input: WriteInput): Promise<{ result: WriteResult; after: (db: PrismaClient) => Promise<void> }> {
  const checked: WriteInput = { ...input, elements: dedupeById(input.elements) };
  const prepared = await prepareWrite(tx, checked, { keep: false });
  const done = await writeLocked(tx, checked, prepared);
  return {
    result: done.result,
    after: async (db) => {
      await afterWrite(db, checked, done);
      if (done.result.wrote) await publishPageChange(db, checked.pageId, done.result.seq);
    },
  };
}

/**
 * An agent change's ink erased (`erase`, for Undo) or put back (Redo), as an ordinary write in the caller's
 * transaction: each element's version rises, so open drawings and later merges see the change. A write that is
 * refused (a page that filled up since, or was archived) throws, so the undo rolls back. Erased, the ink is kept whole
 * (the rows were checked when first written; a person's erase stores a bare tombstone), so Redo can put it back until
 * the tombstone sweep removes it. Put back, the ink is judged
 * against its page again (the write clears `anchor_lost_at`), so ink whose block is gone stays lost. Answers the work
 * for after the commit, the page's one notice included.
 */
export async function flipChangeInk(
  tx: Prisma.TransactionClient,
  input: { space: string; account: string; pageId: string; ids: readonly string[]; erase: boolean },
): Promise<(db: PrismaClient) => Promise<void>> {
  const page = await tx.drawingPage.findUnique({ where: { id: input.pageId }, select: { userId: true, documentId: true, document: { select: { targetKind: true, targetId: true } } } });
  if (!page || page.userId !== input.space) throw new DrawingError(404, NOT_FOUND);
  const rows = await tx.$queryRaw<StoredRow[]>`SELECT data FROM drawing_elements WHERE page_id = ${input.pageId} AND element_id = ANY(${[...input.ids]}::text[])`;
  const elements = rows.map((row) => touch(row.data as unknown as StoredElement, { isDeleted: input.erase }) as StoredElement);
  // Put back as checked today: a rule tightened since the ink was written makes Redo a conflict, not a bad row.
  if (!input.erase && elements.some((element) => !validateElement(element).ok)) throw new DrawingError(409, "This ink can no longer be put back.", "conflict");
  const { result, after } = await writeChecked(tx, {
    space: page.userId,
    account: input.account,
    pageId: input.pageId,
    documentId: page.documentId,
    targetKind: page.document.targetKind as TargetKind,
    elements,
    refused: [],
    // Ensemble's own ink, erased or put back whole: its marks are kept as they were.
    agentInk: true,
  });
  if (result.accepted.length !== input.ids.length) throw new DrawingError(409, result.refused[0]?.reason ?? "The ink changed while it was undone.", "conflict");
  const kind = page.document.targetKind;
  if (!input.erase && page.document.targetId && (kind === "page" || kind === "project" || kind === "meeting")) {
    await judgePageInk(tx, { space: input.space, target: { kind, id: page.document.targetId } });
  }
  return after;
}

const ANCHOR_KIND = Prisma.sql`e.data #>> '{customData,ensemble,anchor,kind}'`;
const ANCHOR_ID = Prisma.sql`CASE ${ANCHOR_KIND} WHEN 'text' THEN e.data #>> '{customData,ensemble,anchor,block}' ELSE e.data #>> '{customData,ensemble,anchor,id}' END`;

/**
 * Marks the target's anchored ink whose block (a page, project or meeting) or node (a diagram) is gone, and
 * clears the mark on ink whose block or node is back. Called on every write to the target with the ids it
 * holds now. A text mark is judged by its block. Lost ink is kept, and deleted `LOST_INK_DAYS` after it was
 * first seen lost (`sweepLostInk`).
 */
export async function markLostInk(db: Db, input: { space: string; target: { kind: TargetKind; id: string }; ids: readonly string[]; locked?: boolean }): Promise<{ lost: number; found: number }> {
  // The page rows are locked first, in id order, as the element write locks its page before its rows.
  if ("$transaction" in db) return (db as PrismaClient).$transaction((tx) => markLostInk(tx, input));
  if (!input.locked) await db.$queryRaw`
    SELECT p.id FROM drawing_pages p JOIN drawing_documents d ON d.id = p.document_id
    WHERE d.user_id = ${input.space} AND d.target_kind = ${input.target.kind} AND d.target_id = ${input.target.id}
    ORDER BY p.id FOR UPDATE OF p`;
  const kinds = input.target.kind === "diagram" ? ["node"] : ["text", "block"];
  const rows = await db.$queryRaw<Array<{ lost: boolean; page: string; element: string }>>`
    UPDATE drawing_elements e
    SET anchor_lost_at = CASE WHEN ${ANCHOR_ID} = ANY(${[...input.ids]}::text[]) THEN NULL ELSE COALESCE(e.anchor_lost_at, (NOW() AT TIME ZONE 'UTC')) END
    FROM drawing_pages p JOIN drawing_documents d ON d.id = p.document_id
    WHERE e.page_id = p.id AND d.user_id = ${input.space} AND d.target_kind = ${input.target.kind} AND d.target_id = ${input.target.id}
      AND NOT e.is_deleted AND ${ANCHOR_KIND} = ANY(${kinds}::text[])
      AND ((${ANCHOR_ID} = ANY(${[...input.ids]}::text[])) = (e.anchor_lost_at IS NOT NULL))
    RETURNING e.anchor_lost_at IS NOT NULL AS lost, e.page_id AS page, e.element_id AS element`;
  // Rows whose lost state changed move to a new seq, so readers' catch-ups bring them: a public link leaves lost
  // ink out of its reads and sends it as a tombstone, and must see a mark come back when its block does.
  const byPage = new Map<string, string[]>();
  for (const row of rows) byPage.set(row.page, [...(byPage.get(row.page) ?? []), row.element]);
  for (const [page, elements] of byPage) {
    const [bumped] = await db.$queryRaw<Array<{ seq: number }>>`UPDATE drawing_pages SET seq = seq + 1 WHERE id = ${page} RETURNING seq`;
    if (!bumped) continue;
    await db.$executeRaw`UPDATE drawing_elements SET seq = ${bumped.seq} WHERE page_id = ${page} AND element_id = ANY(${elements}::text[])`;
    // Told once the record's write commits (and never if it rolls back), so a reader that fetches finds it. It
    // goes before anything the caller does after its own transaction (an ink write's `after()`).
    afterCommit(db, (client) => publishPageChange(client, page, bumped.seq));
  }
  return { lost: rows.filter((row) => row.lost).length, found: rows.filter((row) => !row.lost).length };
}

/** A page-editor record and the block ids its stored content holds now, at any depth. */
const CONTENT_IDS: Record<"page" | "project" | "meeting", (id: string) => Prisma.Sql> = {
  page: (id) => Prisma.sql`SELECT DISTINCT v #>> '{}' AS id FROM task_pages t, jsonb_path_query(t.content, 'strict $.**.blockId') v WHERE t.id = ${id} AND jsonb_typeof(v) = 'string'`,
  project: (id) => Prisma.sql`SELECT DISTINCT v #>> '{}' AS id FROM projects t, jsonb_path_query(t.content, 'strict $.**.blockId') v WHERE t.id = ${id} AND jsonb_typeof(v) = 'string'`,
  meeting: (id) => Prisma.sql`SELECT DISTINCT v #>> '{}' AS id FROM meeting_sessions t, jsonb_path_query(t.content, 'strict $.**.blockId') v WHERE t.id = ${id} AND jsonb_typeof(v) = 'string'`,
};

/**
 * `markLostInk` for a page, project page or meeting note, after a write that changed its block ids. The ids
 * are read from the stored content once the target's ink is locked, so of two writes the later judgment
 * always sees the later content. Costs one query when the target has no ink. Runs in the caller's
 * transaction when given one, so it sees that transaction's write.
 */
export async function judgePageInk(db: Db, input: { space: string; target: { kind: "page" | "project" | "meeting"; id: string } }): Promise<{ lost: number; found: number }> {
  if ("$transaction" in db) return (db as PrismaClient).$transaction((tx) => judgePageInk(tx, input));
  const locked = await db.$queryRaw<Array<{ id: string }>>`
    SELECT p.id FROM drawing_pages p JOIN drawing_documents d ON d.id = p.document_id
    WHERE d.user_id = ${input.space} AND d.target_kind = ${input.target.kind} AND d.target_id = ${input.target.id}
    ORDER BY p.id FOR UPDATE OF p`;
  if (!locked.length) return { lost: 0, found: 0 };
  const ids = (await db.$queryRaw<Array<{ id: string }>>(CONTENT_IDS[input.target.kind](input.target.id))).map((row) => row.id);
  return markLostInk(db, { ...input, ids, locked: true });
}

/** `markLostInk` for a diagram from its model's ids: every diagram write calls it in its own transaction. */
export function judgeDiagramInk(db: Db, input: { space: string; diagramId: string; model: unknown }) {
  const ids = input.model && typeof input.model === "object" && "nodes" in input.model ? allIds(input.model as DiagramModel) : [];
  return markLostInk(db, { space: input.space, target: { kind: "diagram", id: input.diagramId }, ids });
}

/**
 * Deletes this space's ink that has been lost for longer than `before` allows: each element becomes a tombstone
 * one version up, in a new batch of its page, so open tabs and offline copies drop it too.
 */
export async function sweepLostInk(db: PrismaClient, userId: string, before: Date): Promise<number> {
  const pages = await db.$queryRaw<Array<{ page_id: string }>>`
    SELECT DISTINCT page_id FROM drawing_elements WHERE user_id = ${userId} AND NOT is_deleted AND anchor_lost_at < ${before}`;
  let removed = 0;
  for (const { page_id: pageId } of pages) {
    const swept = await db.$transaction(async (tx) => {
      const [page] = await tx.$queryRaw<Array<{ seq: number }>>`SELECT seq FROM drawing_pages WHERE id = ${pageId} FOR UPDATE`;
      if (!page) return { count: 0, bytes: 0 };
      const lost = await tx.$queryRaw<Array<{ element_id: string; type: string; version: number; version_nonce: number; z_index: string | null; size: number }>>`
        SELECT element_id, data->>'type' AS type, version, version_nonce, z_index, size FROM drawing_elements
        WHERE page_id = ${pageId} AND NOT is_deleted AND anchor_lost_at < ${before} FOR UPDATE`;
      if (!lost.length) return { count: 0, bytes: 0 };
      const next = page.seq + 1;
      const stones = lost.map((row) => {
        const stone = toTombstone({ id: row.element_id, type: row.type as StoredElement["type"], version: row.version + 1, versionNonce: row.version_nonce, index: row.z_index });
        return { element_id: row.element_id, version: stone.version, data: stone, size: sizeOf(stone) };
      });
      // The writer stays known (a legacy row has only `updated_by`): a stroke restored after the sweep is still
      // its writer's, never the restorer's, for reading it (drawings/consent.ts).
      await tx.$executeRaw`
        UPDATE drawing_elements e
        SET is_deleted = true, version = x.version, data = x.data, size = x.size, seq = ${next},
            anchor_lost_at = NULL, created_by = COALESCE(e.created_by, e.updated_by), updated_by = NULL, updated_at = (NOW() AT TIME ZONE 'UTC')
        FROM jsonb_to_recordset(${JSON.stringify(stones)}::jsonb) AS x(element_id text, version int, data jsonb, size int)
        WHERE e.page_id = ${pageId} AND e.element_id = x.element_id`;
      const bytes = stones.reduce((sum, row) => sum + row.size, 0) - lost.reduce((sum, row) => sum + row.size, 0);
      await tx.drawingPage.update({ where: { id: pageId }, data: { seq: next, elementCount: { decrement: lost.length }, approxBytes: { increment: bytes } } });
      // What was read of swept handwriting goes with it, so search no longer finds it.
      await tx.drawingTranscription.deleteMany({ where: { pageId, elementIds: { hasSome: lost.map((row) => row.element_id) } } });
      return { count: lost.length, bytes };
    });
    if (swept.count) {
      removed += swept.count;
      addSpaceBytes(userId, swept.bytes);
      // Open tabs drop the swept ink now rather than at their next catch-up.
      const page = await db.drawingPage.findUnique({ where: { id: pageId }, select: { seq: true } });
      if (page) await publishPageChange(db, pageId, page.seq);
    }
  }
  return removed;
}

/**
 * Removes this space's tombstones older than `before` and moves each page's `swept_through_seq` past them, so a
 * catch-up from before the sweep gets 410 and reads the page again. Seq only rises, so the removed rows are the
 * oldest of their page. One page at a time, page row locked first like the element write, so the two never
 * deadlock.
 */
export async function sweepTombstones(db: PrismaClient, userId: string, before: Date): Promise<number> {
  const pages = await db.$queryRaw<Array<{ page_id: string }>>`
    SELECT DISTINCT page_id FROM drawing_elements WHERE user_id = ${userId} AND is_deleted AND updated_at < ${before} ORDER BY page_id`;
  let removed = 0;
  for (const { page_id: pageId } of pages) {
    removed += await db.$transaction(async (tx) => {
      const [page] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM drawing_pages WHERE id = ${pageId} FOR UPDATE`;
      if (!page) return 0;
      const [gone] = await tx.$queryRaw<Array<{ removed: number; through: number | null; bytes: number }>>`
        WITH gone AS (
          DELETE FROM drawing_elements WHERE page_id = ${pageId} AND is_deleted AND updated_at < ${before}
          RETURNING seq, size
        )
        SELECT COUNT(*)::int AS removed, MAX(seq) AS through, COALESCE(SUM(size), 0)::int AS bytes FROM gone`;
      if (!gone?.removed) return 0;
      addSpaceBytes(userId, -gone.bytes);
      await tx.$executeRaw`
        UPDATE drawing_pages SET swept_through_seq = GREATEST(swept_through_seq, ${gone.through}::int),
          approx_bytes = GREATEST(0, approx_bytes - ${gone.bytes}::int)
        WHERE id = ${pageId}`;
      return gone.removed;
    });
  }
  return removed;
}
