import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { accountIdOf } from "../lib/auth.js";
import { declareModule } from "../lib/module-gate.js";
import { DrawingError } from "../drawings/store.js";
import {
  BACKGROUND_RE,
  IMAGE_MAX_BYTES,
  THUMBNAIL_MAX_BYTES,
  WHITEBOARD_TITLE_MAX,
  changeWhiteboard,
  listWhiteboards,
  makeWhiteboard,
  putImage,
  putThumbnail,
  readImage,
  readThumbnail,
  whiteboardView,
} from "../drawings/whiteboards.js";

// Whiteboards (docs/stylus-drawing-build.md, D4). A whiteboard is a drawing document of kind `whiteboard`: its
// elements are written and read through `/api/drawings/whiteboard/:id`, and these routes list, make, rename and
// archive whiteboards and keep the pictures they hold. Class `shared` in sharing/policy.ts, like diagrams.

const Id = z.string().uuid();
/** Base64 bytes. The route's body limit bounds the length; the store refuses what is over its cap with a 413 that says so. */
const Base64 = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/);
const Change = z
  .object({
    title: z.string().max(WHITEBOARD_TITLE_MAX * 2).optional(),
    archived: z.boolean().optional(),
    background: z.string().regex(BACKGROUND_RE).nullable().optional(),
  })
  .strict();

/** Room for a little over the cap, so a slightly larger picture gets the store's 413 and its message. */
const bodyLimit = (bytes: number) => Math.ceil((bytes * 2 * 4) / 3) + 64 * 1024;

function bytesOf(data: string): Buffer<ArrayBuffer> {
  const buffer = Buffer.from(data, "base64");
  return Buffer.from(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)) as Buffer<ArrayBuffer>;
}

export async function whiteboardRoutes(app: FastifyInstance): Promise<void> {
  declareModule(app, "drawings");
  const db = app.prisma;

  app.get("/api/whiteboards", async (request) => {
    const { archived } = z.object({ archived: z.enum(["0", "1"]).optional() }).parse(request.query);
    return { whiteboards: await listWhiteboards(db, request.userId, { archived: archived === "1" }) };
  });

  app.post("/api/whiteboards", async (request, reply) => {
    const { title } = z.object({ title: z.string().max(WHITEBOARD_TITLE_MAX * 2).optional() }).strict().parse(request.body ?? {});
    const whiteboard = await makeWhiteboard(db, { space: request.userId, account: accountIdOf(request), title });
    return reply.code(201).send({ whiteboard });
  });

  app.get("/api/whiteboards/:id", async (request) => {
    const { id } = z.object({ id: Id }).parse(request.params);
    const whiteboard = await whiteboardView(db, request.userId, id);
    if (!whiteboard) throw new DrawingError(404, "That whiteboard is not in this space.");
    return { whiteboard };
  });

  /** Rename, archive (`archived: true`), restore (`archived: false`), or set the shared background colour. */
  app.patch("/api/whiteboards/:id", async (request) => {
    const { id } = z.object({ id: Id }).parse(request.params);
    const body = Change.parse(request.body ?? {});
    return { whiteboard: await changeWhiteboard(db, { space: request.userId, account: accountIdOf(request), id, ...body }) };
  });

  app.put("/api/whiteboards/:id/thumbnail", { bodyLimit: bodyLimit(THUMBNAIL_MAX_BYTES) }, async (request) => {
    const { id } = z.object({ id: Id }).parse(request.params);
    const body = z.object({ seq: z.number().int().min(0), data: Base64 }).strict().parse(request.body ?? {});
    return putThumbnail(db, { space: request.userId, account: accountIdOf(request), id, seq: body.seq, bytes: bytesOf(body.data) });
  });

  app.get("/api/whiteboards/:id/thumbnail", async (request, reply) => {
    const { id } = z.object({ id: Id }).parse(request.params);
    const thumbnail = await readThumbnail(db, { space: request.userId, id });
    const etag = `"${thumbnail.sha256}"`;
    reply.header("Cache-Control", "private, no-cache").header("ETag", etag).header("X-Content-Type-Options", "nosniff");
    if (request.headers["if-none-match"] === etag) return reply.code(304).send();
    return reply.type(thumbnail.mimeType).send(thumbnail.bytes);
  });

  /** A picture inserted on the whiteboard: its bytes, base64, under the SHA-256 that is its id. */
  app.put("/api/whiteboards/:id/files/:fileId", { bodyLimit: bodyLimit(IMAGE_MAX_BYTES) }, async (request, reply) => {
    const { id, fileId } = z.object({ id: Id, fileId: z.string().max(100) }).parse(request.params);
    const body = z.object({ data: Base64 }).strict().parse(request.body ?? {});
    const stored = await putImage(db, { space: request.userId, account: accountIdOf(request), id, fileId, bytes: bytesOf(body.data) });
    return reply.code(stored.created ? 201 : 200).send({ fileId: stored.fileId, mimeType: stored.mimeType });
  });

  app.get("/api/whiteboards/:id/files/:fileId", async (request, reply) => {
    const { id, fileId } = z.object({ id: Id, fileId: z.string().max(100) }).parse(request.params);
    const image = await readImage(db, { space: request.userId, id, fileId });
    // The id is the content's hash: the bytes under it never change.
    reply.header("Cache-Control", "private, max-age=31536000, immutable").header("X-Content-Type-Options", "nosniff");
    reply.header("Content-Security-Policy", "default-src 'none'; sandbox");
    return reply.type(image.mimeType).send(image.bytes);
  });
}
