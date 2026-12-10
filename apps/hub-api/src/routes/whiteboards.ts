import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { accountIdOf } from "../lib/auth.js";
import { declareModule } from "../lib/module-gate.js";
import { DrawingError } from "../drawings/store.js";
import { CLIENT_ID } from "../lib/code-watch.js";
import { onMemberRevoked } from "../sharing/revoke.js";
import { WHITEBOARD_LIVE_EDITORS, boardsLive, drawingOn, dropPerson, holdsPlace, isWatching, publishToBoard, watchBoard } from "../drawings/whiteboard-live.js";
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

/** A coordinate in scene units, like an element's (`COORD_LIMIT` in @ensemble/drawing). */
const Coord = z.number().finite().min(-10_000_000).max(10_000_000);
const Client = z.string().regex(CLIENT_ID);
const Pointer = z.object({ x: Coord, y: Coord, tool: z.enum(["pointer", "laser"]).default("pointer"), down: z.boolean().default(false) }).strict();
/** Points of a stroke in progress since the sender's last frame, relative to the stroke's `x`, `y`. */
const LIVE_POINTS_MAX = 600;
const LiveStroke = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
    /** How many points the receiver should already have: the first of `points` is point `from`. */
    from: z.number().int().min(0).max(10_000),
    x: Coord,
    y: Coord,
    points: z.array(z.tuple([Coord, Coord])).max(LIVE_POINTS_MAX),
    pressures: z.array(z.number().finite().min(0).max(1)).max(LIVE_POINTS_MAX).optional(),
    simulatePressure: z.boolean().default(true),
    strokeColor: z.string().regex(/^(#[0-9a-fA-F]{3,8}|transparent)$/),
    strokeWidth: z.number().finite().min(0.1).max(100),
    opacity: z.number().finite().min(0).max(100),
    /** The pen lifted: the finished element follows through the element write. */
    done: z.boolean().default(false),
  })
  .strict()
  .refine((stroke) => !stroke.pressures || stroke.pressures.length === stroke.points.length, { message: "pressures must match points" });

/** Someone removed from a space leaves its boards at once: their place frees and frames stop reaching them. */
const leaveBoards = async (_db: unknown, spaceIds: string[], accountId: string) => dropPerson(spaceIds, accountId);

/** Board presence is chatty (a renewal every 15 s, frames about ten a second): only warnings and errors are logged. */
const QUIET = { logLevel: "warn" } as const;

export async function whiteboardRoutes(app: FastifyInstance): Promise<void> {
  declareModule(app, "drawings");
  const db = app.prisma;
  onMemberRevoked(leaveBoards);

  app.get("/api/whiteboards", async (request) => {
    const { archived } = z.object({ archived: z.enum(["0", "1"]).optional() }).parse(request.query);
    const whiteboards = await listWhiteboards(db, request.userId, { archived: archived === "1" });
    const live = boardsLive(request.userId, whiteboards.map((board) => board.id));
    return { whiteboards: whiteboards.map((board) => ({ ...board, live: live.get(board.id) ?? [] })) };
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

  /**
   * Rename, archive (`archived: true`), restore (`archived: false`), or set the shared background colour. While
   * people are drawing on the board, only one of them may archive it (archiving ends everyone's drawing); the
   * places cap drawing, not renaming or the background.
   */
  app.patch("/api/whiteboards/:id", async (request) => {
    const { id } = z.object({ id: Id }).parse(request.params);
    const body = Change.parse(request.body ?? {});
    if (body.archived === true && drawingOn(request.userId, id) > 0 && !holdsPlace(request.userId, id, accountIdOf(request))) {
      throw new DrawingError(409, "People are drawing on this whiteboard. One of them can archive it, or archive it once they have left.", "drawing_now");
    }
    return { whiteboard: await changeWhiteboard(db, { space: request.userId, account: accountIdOf(request), id, ...body }) };
  });

  /**
   * This screen has the board open (`open: true`, at once and every `renewMs` while it is), or no longer. `edit`
   * asks for one of the board's `WHITEBOARD_LIVE_EDITORS` places; a person's screens share theirs. Answers
   * whether this person may draw and who is on the board. Class `live`: a viewer of the space watches too. Only
   * members of the space: someone shared one item, or holding a public link, gets the 404 a board outside the
   * space gets, and never learns who is on a board.
   */
  app.post("/api/whiteboards/:id/watch", QUIET, async (request) => {
    const { id } = z.object({ id: Id }).parse(request.params);
    const body = z.object({ open: z.boolean().default(true), client: Client, edit: z.boolean().default(false) }).strict().parse(request.body ?? {});
    const access = request.access;
    if (access?.kind === "share" || access?.kind === "link") throw new DrawingError(404, "That whiteboard is not in this space.");
    const board = await whiteboardView(db, request.userId, id);
    if (!board) throw new DrawingError(404, "That whiteboard is not in this space.");
    // A viewer of the space, and an archived board, never take a place.
    const mayDraw = !board.archivedAt && !(access?.kind === "member" && access.role === "viewer");
    return watchBoard(db, { space: request.userId, id, account: accountIdOf(request), client: body.client, open: body.open, edit: body.edit && mayDraw });
  });

  /** Frames come from a screen watching the board (the `client` it names, with its own account) whose person holds a place. */
  const needPlace = (space: string, id: string, account: string, client: string) => {
    if (!isWatching(space, id, account, client)) throw new DrawingError(409, "This screen is not on that whiteboard. Open it again.", "not_watching");
    if (!holdsPlace(space, id, account)) {
      throw new DrawingError(409, `${WHITEBOARD_LIVE_EDITORS} people are drawing on this whiteboard. You can draw once one of them leaves.`, "editor_place");
    }
  };

  /** Where this person's pointer is, in scene coordinates: to the other screens on the board, never stored. */
  app.post("/api/whiteboards/:id/pointer", QUIET, async (request, reply) => {
    const { id } = z.object({ id: Id }).parse(request.params);
    const body = z.object({ client: Client, pointer: Pointer }).strict().parse(request.body ?? {});
    const account = accountIdOf(request);
    needPlace(request.userId, id, account, body.client);
    publishToBoard(request.userId, id, { account, client: body.client }, {
      event: "drawing.pointer",
      data: { kind: "whiteboard", id, accountId: account, client: body.client, ...body.pointer },
      about: { kind: "whiteboard", id },
    });
    return reply.code(204).send();
  });

  /**
   * A stroke in progress: the points drawn since the last frame, about ten a second, to the other screens on the
   * board, which draw it over the canvas until the finished element arrives. Never stored.
   */
  app.post("/api/whiteboards/:id/live", QUIET, async (request, reply) => {
    const { id } = z.object({ id: Id }).parse(request.params);
    const body = z.object({ client: Client, stroke: LiveStroke, pointer: Pointer.optional() }).strict().parse(request.body ?? {});
    const account = accountIdOf(request);
    needPlace(request.userId, id, account, body.client);
    publishToBoard(request.userId, id, { account, client: body.client }, {
      event: "drawing.live",
      data: { kind: "whiteboard", id, accountId: account, client: body.client, stroke: body.stroke, ...(body.pointer ? { pointer: body.pointer } : {}) },
      about: { kind: "whiteboard", id },
    });
    return reply.code(204).send();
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
