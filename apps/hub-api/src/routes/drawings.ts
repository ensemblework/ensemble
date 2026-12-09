import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { BATCH_MAX_BYTES, BatchError, validateBatch } from "@ensemble/drawing";
import {
  DrawingError,
  FILE_PAGES_MAX,
  NOT_FOUND,
  NO_TARGET,
  ROUTE_KINDS,
  changesSince,
  documentForTarget,
  documentOf,
  documentPages,
  documentView,
  findTarget,
  pageOf,
  pageView,
  readPage,
  writeElements,
  type RouteKind,
  type Target,
} from "../drawings/store.js";
import { accountIdOf } from "../lib/auth.js";
import { declareModule } from "../lib/module-gate.js";
import { sseHub } from "../lib/sse.js";

// Ink on a target (docs/stylus-drawing-build.md, "Data model and routes"). Every route names its target by kind
// and id, so a single shared item binds the routes of its own ink (`SHARE_RULES` in sharing/policy.ts), and
// resolves the target in this space before anything else: whoever can read the target reads its ink, whoever
// can edit it writes its ink. The route classes in policy.ts are the targets' own.

const id = z.string().min(1).max(100);
const size = z.number().finite().positive().max(1_000_000);

const openBody = z.object({ pages: z.array(z.object({ width: size, height: size })).max(FILE_PAGES_MAX).optional() });
const writeBody = z.object({
  /** The sending tab, so it can skip its own notices. */
  clientId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  elements: z.unknown(),
  lastInput: z.enum(["pen", "pointer"]).optional(),
});

/** A write's body: the batch cap plus room for the envelope. */
const WRITE_BODY_LIMIT = BATCH_MAX_BYTES + 64 * 1024;

/**
 * `drawing.changed`: rows were written on a page of the target's ink. It carries no elements; clients with the
 * target open fetch what changed. `about` names the target, and `taskId` the task when the target is a task's
 * page, so single-item shares hear about their own item only (`shareSees` in lib/sse.ts).
 */
export function drawingNotice(space: string, target: Target, change: { documentId: string; pageId: string; seq: number; clientId: string | null }): void {
  const kind = target.kind;
  const targetId = target.id ?? change.documentId;
  sseHub.publish(space, {
    event: "drawing.changed",
    data: { kind, id: targetId, taskId: target.taskId, ...change },
    about: { kind, id: targetId },
  });
}

export async function drawingRoutes(app: FastifyInstance): Promise<void> {
  declareModule(app, "drawings");
  const db = app.prisma;

  async function open(request: FastifyRequest, kind: RouteKind) {
    const params = z.object({ id, pageId: id.optional() }).parse(request.params);
    const target = await findTarget(db, request.userId, kind, params.id, request.modules);
    if (!target) throw new DrawingError(404, NO_TARGET, "no_target");
    return { target, pageId: params.pageId };
  }

  async function openPage(request: FastifyRequest, kind: RouteKind) {
    const { target, pageId } = await open(request, kind);
    const document = await documentOf(db, request.userId, target);
    const page = document && pageId ? await pageOf(db, document, pageId) : null;
    if (!document || !page) throw new DrawingError(404, NOT_FOUND);
    return { target, document, page };
  }

  for (const kind of ROUTE_KINDS) {
    const base = `/api/drawings/${kind}/:id`;

    app.get(base, async (request) => {
      const { target } = await open(request, kind);
      const document = await documentOf(db, request.userId, target);
      return { document: document ? documentView(document, await documentPages(db, document.id), target) : null };
    });

    app.post(base, async (request, reply) => {
      const { target } = await open(request, kind);
      const body = openBody.parse(request.body ?? {});
      const { document, pages, created } = await documentForTarget(db, { space: request.userId, account: accountIdOf(request), target, pages: body.pages });
      return reply.code(created ? 201 : 200).send({ document: documentView(document, pages, target) });
    });

    app.get(`${base}/pages/:pageId`, async (request) => {
      const { target, document, page } = await openPage(request, kind);
      const read = await readPage(db, page.id);
      return { document: documentView(document, await documentPages(db, document.id), target), page: pageView(read.page), seq: read.page.seq, elements: read.elements };
    });

    app.get(`${base}/pages/:pageId/elements`, async (request) => {
      const { since } = z.object({ since: z.coerce.number().int().min(0) }).parse(request.query);
      const { page } = await openPage(request, kind);
      const changes = await changesSince(db, page.id, since);
      if (!changes) throw new DrawingError(410, "This page changed too much while you were away. Reload it.", "reload");
      return changes;
    });

    app.post(`${base}/pages/:pageId/elements`, { bodyLimit: WRITE_BODY_LIMIT }, async (request) => {
      const body = writeBody.parse(request.body ?? {});
      const { target, document, page } = await openPage(request, kind);
      if (document.archivedAt || page.archivedAt) throw new DrawingError(404, "This drawing was archived.", "archived");
      let batch;
      try {
        batch = validateBatch(body.elements, { bytes: Number(request.headers["content-length"] ?? 0) || undefined });
      } catch (error) {
        if (error instanceof BatchError) throw new DrawingError(error.code === "too_large" ? 413 : 400, error.message, error.code);
        throw error;
      }
      const result = await writeElements(db, {
        space: request.userId,
        account: accountIdOf(request),
        pageId: page.id,
        documentId: document.id,
        targetKind: target.kind,
        elements: batch.elements,
        refused: batch.refused,
        lastInput: body.lastInput,
      });
      if (result.wrote) drawingNotice(request.userId, target, { documentId: document.id, pageId: page.id, seq: result.seq, clientId: body.clientId });
      return { seq: result.seq, accepted: result.accepted, superseded: result.superseded, refused: result.refused };
    });
  }
}
