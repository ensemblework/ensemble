import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { PageSettings } from "@ensemble/drawing";
import { sniffImage } from "../files/model-input.js";
import { blobStore, FileStorageError, storageUnreachable } from "../lib/blob-store.js";
import { sseHub } from "../lib/sse.js";
import { displayName } from "../sharing/store.js";
import { DrawingError, NOT_FOUND, createWhiteboard, documentPages } from "./store.js";

// Whiteboards (docs/stylus-drawing-build.md, D4): a drawing document of kind `whiteboard` with one page, listed,
// made, renamed and archived here. Its elements go through the drawing routes (`/api/drawings/whiteboard/:id`).
// The pictures it holds, inserted images and the page's thumbnail, are drawing blobs, never Files rows.

export const WHITEBOARD_TITLE_MAX = 200;
/** A list's thumbnail: WebP (JPEG where the browser cannot encode WebP, as iPad Safari), made in the browser (`exportToBlob`, 480 px). */
export const THUMBNAIL_MAX_BYTES = 256 * 1024;
/** One inserted picture: Excalidraw's own cap on a file it inserts (`MAX_ALLOWED_FILE_BYTES`). */
export const IMAGE_MAX_BYTES = 4 * 1024 * 1024;
/** Pictures one whiteboard may hold in all. */
export const WHITEBOARD_IMAGE_BYTES = 64 * 1024 * 1024;
/** Pictures and thumbnails one space's drawings may hold in all. */
export const SPACE_DRAWING_BLOB_BYTES = 512 * 1024 * 1024;
/** Whiteboards one list answer holds, newest first. */
export const WHITEBOARD_LIST_MAX = 500;
/** Blob keys: drawings/<space>/<document>/<sha256> for pictures, …/thumbnail-<sha256> for thumbnails. */
export const DRAWING_BLOBS_PREFIX = "drawings/";
/** A picture's id is the SHA-256 of its bytes, so the same picture inserted twice is stored once. */
export const FILE_ID_RE = /^[a-f0-9]{64}$/;
/** A background colour the editor's picker can produce. */
export const BACKGROUND_RE = /^(#[0-9a-fA-F]{3,8}|transparent)$/;
/** Longer than any upload takes to reach its row, so a blob whose row is still being written stays. */
const SWEEP_GRACE_MS = 60 * 60_000;

type Db = PrismaClient;
type DocumentRow = Awaited<ReturnType<PrismaClient["drawingDocument"]["findFirst"]>> & object;
type PageRow = Awaited<ReturnType<typeof documentPages>>[number];

export type WhiteboardPerson = { id: string; name: string };

export type WhiteboardView = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  createdBy: WhiteboardPerson | null;
  updatedBy: WhiteboardPerson | null;
  /** The whiteboard's one drawing page. */
  pageId: string | null;
  seq: number;
  elementCount: number;
  /** The page seq the stored thumbnail was made from, or null when there is none yet. */
  thumbnailSeq: number | null;
  /** The shared background colour, or null for the editor's default. */
  background: string | null;
};

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function people(db: Db, ids: Array<string | null>): Promise<Map<string, WhiteboardPerson>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!wanted.length) return new Map();
  const rows = await db.user.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true, email: true } });
  return new Map(rows.map((row) => [row.id, { id: row.id, name: displayName(row.name, row.email) }]));
}

function view(document: DocumentRow, page: PageRow | undefined, names: Map<string, WhiteboardPerson>): WhiteboardView {
  const settings = (page?.settings ?? {}) as PageSettings;
  return {
    id: document.id,
    title: document.title,
    createdAt: document.createdAt.toISOString(),
    // A write to the page moves the page; a rename or archive moves the document.
    updatedAt: new Date(Math.max(document.updatedAt.getTime(), page?.updatedAt.getTime() ?? 0)).toISOString(),
    archivedAt: document.archivedAt?.toISOString() ?? null,
    createdBy: (document.createdBy && names.get(document.createdBy)) || null,
    updatedBy: ((page?.updatedBy ?? document.updatedBy) && names.get((page?.updatedBy ?? document.updatedBy)!)) || null,
    pageId: page?.id ?? null,
    seq: page?.seq ?? 0,
    elementCount: page?.elementCount ?? 0,
    thumbnailSeq: page?.thumbnailSeq ?? null,
    background: typeof settings.viewBackgroundColor === "string" ? settings.viewBackgroundColor : null,
  };
}

/** Tells the space's open lists and boards that a whiteboard changed (made, renamed, archived, recoloured, thumbnailed). */
export function publishWhiteboard(space: string, id: string): void {
  sseHub.publish(space, { event: "whiteboard", data: { id }, about: { kind: "whiteboard", id } });
}

/** The space's whiteboards, newest first: the active ones, or with `archived` the archived ones. */
export async function listWhiteboards(db: Db, space: string, options: { archived?: boolean } = {}): Promise<WhiteboardView[]> {
  const documents = await db.drawingDocument.findMany({
    where: { userId: space, targetKind: "whiteboard", archivedAt: options.archived ? { not: null } : null },
    orderBy: { updatedAt: "desc" },
    take: WHITEBOARD_LIST_MAX,
    include: { pages: { orderBy: { createdAt: "asc" }, take: 1 } },
  });
  const names = await people(db, documents.flatMap((row) => [row.createdBy, row.updatedBy, row.pages[0]?.updatedBy ?? null]));
  return documents.map((row) => view(row, row.pages[0], names)).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

/** One whiteboard of the space, archived or not, or null. */
export async function findWhiteboard(db: Db, space: string, id: string): Promise<{ document: DocumentRow; page: PageRow | undefined } | null> {
  const document = await db.drawingDocument.findFirst({ where: { id, userId: space, targetKind: "whiteboard" } });
  if (!document) return null;
  const [page] = await documentPages(db, document.id);
  return { document, page };
}

export async function whiteboardView(db: Db, space: string, id: string): Promise<WhiteboardView | null> {
  const found = await findWhiteboard(db, space, id);
  if (!found) return null;
  const names = await people(db, [found.document.createdBy, found.document.updatedBy, found.page?.updatedBy ?? null]);
  return view(found.document, found.page, names);
}

async function requireWhiteboard(db: Db, space: string, id: string) {
  const found = await findWhiteboard(db, space, id);
  if (!found) throw new DrawingError(404, "That whiteboard is not in this space.");
  return found;
}

export function cleanTitle(title: string | undefined): string {
  return (title ?? "").replace(/\s+/g, " ").trim().slice(0, WHITEBOARD_TITLE_MAX);
}

export async function makeWhiteboard(db: Db, input: { space: string; account: string; title?: string }): Promise<WhiteboardView> {
  const { document } = await createWhiteboard(db, { space: input.space, account: input.account, title: cleanTitle(input.title) });
  publishWhiteboard(input.space, document.id);
  return (await whiteboardView(db, input.space, document.id))!;
}

/** Renames, archives or restores a whiteboard, or sets its shared background colour. */
export async function changeWhiteboard(
  db: Db,
  input: { space: string; account: string; id: string; title?: string; archived?: boolean; background?: string | null },
): Promise<WhiteboardView> {
  const { document, page } = await requireWhiteboard(db, input.space, input.id);
  // Checked before anything is written: an archived board's background changes only with its restore.
  const archivedAfter = input.archived ?? Boolean(document.archivedAt);
  if (input.background !== undefined && archivedAfter) throw new DrawingError(404, "This whiteboard was archived.", "archived");
  const data: { title?: string; archivedAt?: Date | null; updatedBy?: string } = {};
  if (input.title !== undefined) data.title = cleanTitle(input.title);
  if (input.archived !== undefined) data.archivedAt = input.archived ? (document.archivedAt ?? new Date()) : null;
  if (Object.keys(data).length) await db.drawingDocument.update({ where: { id: document.id }, data: { ...data, updatedBy: input.account } });
  if (input.background !== undefined && page) {
    const settings = { ...((page.settings ?? {}) as PageSettings) };
    if (input.background === null) delete settings.viewBackgroundColor;
    else settings.viewBackgroundColor = input.background;
    await db.drawingPage.update({ where: { id: page.id }, data: { settings, updatedBy: input.account } });
  }
  publishWhiteboard(input.space, document.id);
  return (await whiteboardView(db, input.space, document.id))!;
}

// ── Pictures and thumbnails ─────────────────────────────────────────────

type BlobRow = { bytes: Uint8Array | null; blobKey: string | null };

/** Puts bytes where this server keeps them: on the row, or in the blob store under `drawings/<space>/<document>/<name>`. */
async function storeBytes(space: string, documentId: string, name: string, bytes: Buffer<ArrayBuffer>, mime: string): Promise<{ bytes: Buffer<ArrayBuffer> | null; blobKey: string | null }> {
  const store = await blobStore();
  if (!store) return { bytes, blobKey: null };
  const blobKey = `${DRAWING_BLOBS_PREFIX}${space}/${documentId}/${name}`;
  try {
    await store.put(blobKey, bytes, mime);
  } catch (error) {
    throw storageUnreachable(error);
  }
  return { bytes: null, blobKey };
}

async function readBytes(row: BlobRow): Promise<Buffer> {
  if (row.bytes) return Buffer.from(row.bytes.buffer, row.bytes.byteOffset, row.bytes.byteLength);
  if (!row.blobKey) throw new DrawingError(404, "That picture is missing.");
  const store = await blobStore();
  if (!store) throw new FileStorageError("This picture is kept in blob storage, which this server is not set up to read.");
  let bytes: Buffer | null;
  try {
    bytes = await store.get(row.blobKey);
  } catch (error) {
    throw storageUnreachable(error);
  }
  if (!bytes) throw new DrawingError(404, "That picture is missing from storage.");
  return bytes;
}

async function discard(blobKey: string | null | undefined): Promise<void> {
  if (!blobKey) return;
  const store = await blobStore().catch(() => null);
  await store?.delete(blobKey).catch(() => undefined);
}

async function blobBytesIn(db: Db, where: { userId: string; documentId?: string }): Promise<number> {
  const sum = await db.drawingBlob.aggregate({ where, _sum: { size: true } });
  return sum._sum.size ?? 0;
}

/**
 * Stores a picture inserted on a whiteboard, so its `image` element can be saved. The id is the SHA-256 of the
 * bytes, checked here; the type is sniffed from the bytes: PNG, JPEG, GIF or WebP, never SVG (the editor turns
 * an SVG into a PNG first). Storing the same picture again is a no-op.
 */
export async function putImage(db: Db, input: { space: string; account: string; id: string; fileId: string; bytes: Buffer<ArrayBuffer> }): Promise<{ fileId: string; mimeType: string; created: boolean }> {
  const { document } = await requireWhiteboard(db, input.space, input.id);
  if (document.archivedAt) throw new DrawingError(404, "This whiteboard was archived.", "archived");
  if (!FILE_ID_RE.test(input.fileId)) throw new DrawingError(400, "A picture's id is the SHA-256 of its bytes.", "file_id");
  if (input.bytes.byteLength === 0) throw new DrawingError(400, "That picture is empty.");
  if (input.bytes.byteLength > IMAGE_MAX_BYTES) throw new DrawingError(413, "A picture on a whiteboard can be up to 4 MB.", "too_large");
  if (sha256(input.bytes) !== input.fileId) throw new DrawingError(400, "The picture's bytes do not match its id.", "file_id");
  const mime = sniffImage(input.bytes);
  if (!mime) throw new DrawingError(415, "Whiteboards take PNG, JPEG, GIF and WebP pictures.", "file_type");
  const existing = await db.drawingBlob.findFirst({ where: { documentId: document.id, fileId: input.fileId, role: "image" }, select: { mime: true } });
  if (existing) return { fileId: input.fileId, mimeType: existing.mime, created: false };
  if ((await blobBytesIn(db, { userId: input.space, documentId: document.id })) + input.bytes.byteLength > WHITEBOARD_IMAGE_BYTES) {
    throw new DrawingError(413, "This whiteboard holds as many pictures as it can (64 MB). Remove some to add more.", "budget");
  }
  if ((await blobBytesIn(db, { userId: input.space })) + input.bytes.byteLength > SPACE_DRAWING_BLOB_BYTES) {
    throw new DrawingError(413, "This space's drawings hold as many pictures as they can. Remove some to add more.", "budget");
  }
  const stored = await storeBytes(input.space, document.id, input.fileId, input.bytes, mime);
  try {
    await db.drawingBlob.create({
      data: { userId: input.space, documentId: document.id, role: "image", fileId: input.fileId, mime, size: input.bytes.byteLength, sha256: input.fileId, createdBy: input.account, ...stored },
    });
  } catch (error) {
    // Two tabs stored the same picture at once: the first row stands, on the same blob key. Any other failure
    // leaves a blob no row points at, which the hourly sweep removes.
    if ((error as { code?: string }).code !== "P2002") throw error;
    return { fileId: input.fileId, mimeType: mime, created: false };
  }
  return { fileId: input.fileId, mimeType: mime, created: true };
}

/** A whiteboard's stored picture, by its id. */
export async function readImage(db: Db, input: { space: string; id: string; fileId: string }): Promise<{ bytes: Buffer; mimeType: string }> {
  const { document } = await requireWhiteboard(db, input.space, input.id);
  if (!FILE_ID_RE.test(input.fileId)) throw new DrawingError(404, "That picture is not on this whiteboard.");
  const row = await db.drawingBlob.findFirst({ where: { documentId: document.id, fileId: input.fileId, role: "image" }, select: { bytes: true, blobKey: true, mime: true } });
  if (!row) throw new DrawingError(404, "That picture is not on this whiteboard.");
  return { bytes: await readBytes(row), mimeType: row.mime };
}

function thumbnailType(bytes: Uint8Array): "image/webp" | "image/jpeg" | null {
  const type = sniffImage(bytes);
  return type === "image/webp" || type === "image/jpeg" ? type : null;
}

/**
 * Stores the list's thumbnail of a whiteboard, made from the page at `seq`. One per page, replaced in place. A
 * thumbnail of an older seq than the stored one is ignored, and one of a seq the page has not reached is refused.
 */
export async function putThumbnail(db: Db, input: { space: string; account: string; id: string; seq: number; bytes: Buffer<ArrayBuffer> }): Promise<{ thumbnailSeq: number; stored: boolean }> {
  const { document, page } = await requireWhiteboard(db, input.space, input.id);
  if (!page) throw new DrawingError(404, NOT_FOUND);
  if (document.archivedAt) throw new DrawingError(404, "This whiteboard was archived.", "archived");
  if (input.bytes.byteLength === 0 || input.bytes.byteLength > THUMBNAIL_MAX_BYTES) throw new DrawingError(413, "A thumbnail can be up to 256 KB.", "too_large");
  const mime = thumbnailType(input.bytes);
  if (!mime) throw new DrawingError(415, "A thumbnail is a WebP or JPEG picture.", "file_type");
  if (input.seq > page.seq) throw new DrawingError(409, "This thumbnail is of a newer page than the server has.", "seq");
  if (page.thumbnailSeq !== null && input.seq < page.thumbnailSeq) return { thumbnailSeq: page.thumbnailSeq, stored: false };
  const sha = sha256(input.bytes);
  const old = await db.drawingBlob.findFirst({ where: { documentId: document.id, pageId: page.id, role: "thumbnail" }, select: { id: true, blobKey: true, size: true } });
  if ((await blobBytesIn(db, { userId: input.space })) - (old?.size ?? 0) + input.bytes.byteLength > SPACE_DRAWING_BLOB_BYTES) {
    throw new DrawingError(413, "This space's drawings hold as many pictures as they can.", "budget");
  }
  const stored = await storeBytes(input.space, document.id, `thumbnail-${sha}`, input.bytes, mime);
  const data = { mime, size: input.bytes.byteLength, sha256: sha, createdBy: input.account, ...stored };
  // Under the page's row lock (as the element write takes it), checked again: two tabs sending thumbnails of seq 5
  // and, late, seq 4 leave the seq-5 picture.
  const replaced = await db.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<Array<{ thumbnail_seq: number | null }>>`SELECT thumbnail_seq FROM drawing_pages WHERE id = ${page.id} FOR UPDATE`;
    if (locked?.thumbnail_seq != null && input.seq < locked.thumbnail_seq) return { stored: false, thumbnailSeq: locked.thumbnail_seq, old: null };
    const current = await tx.drawingBlob.findFirst({ where: { documentId: document.id, pageId: page.id, role: "thumbnail" }, select: { id: true, blobKey: true } });
    if (current) await tx.drawingBlob.update({ where: { id: current.id }, data });
    else await tx.drawingBlob.create({ data: { userId: input.space, documentId: document.id, pageId: page.id, role: "thumbnail", fileId: null, ...data } });
    // The thumbnail never moves the page's own updatedAt: it is not an edit.
    await tx.$executeRaw`UPDATE drawing_pages SET thumbnail_seq = ${input.seq} WHERE id = ${page.id}`;
    return { stored: true, thumbnailSeq: input.seq, old: current };
  });
  if (!replaced.stored) {
    if (stored.blobKey && stored.blobKey !== old?.blobKey) await discard(stored.blobKey);
    return { thumbnailSeq: replaced.thumbnailSeq, stored: false };
  }
  if (replaced.old?.blobKey && replaced.old.blobKey !== stored.blobKey) await discard(replaced.old.blobKey);
  publishWhiteboard(input.space, document.id);
  return { thumbnailSeq: input.seq, stored: true };
}

export async function readThumbnail(db: Db, input: { space: string; id: string }): Promise<{ bytes: Buffer; mimeType: string; sha256: string; seq: number | null }> {
  const { document, page } = await requireWhiteboard(db, input.space, input.id);
  const row = page ? await db.drawingBlob.findFirst({ where: { documentId: document.id, pageId: page.id, role: "thumbnail" }, select: { bytes: true, blobKey: true, sha256: true, mime: true } }) : null;
  if (!row) throw new DrawingError(404, "This whiteboard has no thumbnail yet.");
  return { bytes: await readBytes(row), mimeType: row.mime, sha256: row.sha256, seq: page?.thumbnailSeq ?? null };
}

/** Removes drawing blobs no row points at any more (a replaced thumbnail, a deleted whiteboard or account), once they are an hour old. */
export async function sweepOrphanDrawingBlobs(db: Db, options: { now?: number } = {}): Promise<number> {
  const store = await blobStore();
  if (!store) return 0;
  const now = options.now ?? Date.now();
  let removed = 0;
  let batch: string[] = [];
  const flush = async () => {
    const kept = await db.drawingBlob.findMany({ where: { blobKey: { in: batch } }, select: { blobKey: true } });
    const keep = new Set(kept.map((row) => row.blobKey));
    for (const key of batch) {
      if (keep.has(key)) continue;
      await store.delete(key);
      removed += 1;
    }
    batch = [];
  };
  for await (const blob of store.list(DRAWING_BLOBS_PREFIX)) {
    if (now - blob.modifiedAt.getTime() < SWEEP_GRACE_MS) continue;
    batch.push(blob.key);
    if (batch.length >= 200) await flush();
  }
  if (batch.length) await flush();
  return removed;
}
