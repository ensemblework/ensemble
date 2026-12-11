/**
 * Text comments and inline @ensemble replies.
 * Humans cannot reply to a comment. The only nested row is Ensemble.
 */
import { z } from "zod";
import { assistantHeaders } from "../assistant/request.js";
import type { Prisma } from "@prisma/client";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { ownsOpenSpace } from "../lib/auth.js";
import { displayName, initialsOf } from "../sharing/store.js";
import { ActAs, PageDocument, PageMention, documentMentions, isSubscriptionProvider } from "@ensemble/shared-types";
import { ASK_KEEP_DAYS, askAnswered, askHistory, askInLine, askSessionKey, askSessionTitle, askStarted } from "../assistant/ask-sessions.js";
import { diagramSources } from "../pages/agent-context.js";
import { pageText as documentText } from "../pages/markdown.js";
import { runAssistantTurn, typedWords } from "../assistant/agent.js";
import { isBrowserOrPhone } from "../bridge/auth.js";
import { resolveTypedMentions } from "../assistant/mentions.js";
import { loadSettings } from "../lib/settings.js";
import { sseHub } from "../lib/sse.js";
import { streamCorsHeaders } from "../lib/cors-origin.js";
import { hubCorsPolicy } from "../lib/hub-cors.js";
import { truncateText } from "../lib/text.js";
import { assertOwned } from "../services/records.js";
import { actorFor, nodeActingIn } from "../sharing/context.js";
import { guardedSave, lockSave, saveBase } from "../lib/save-conflict.js";

const Body = z.object({
  type: z.literal("doc").optional(),
  content: z.array(z.unknown()).optional(),
  text: z.string().optional(),
});

async function assertCommentPage(prisma: Prisma.TransactionClient, userId: string, kind: string, id: string): Promise<void> {
  if (kind === "task" || kind === "project" || kind === "deliverable") {
    await assertOwned(prisma, userId, kind, id);
    return;
  }
  if (kind === "page") {
    const page = await prisma.taskPage.findFirst({ where: { id, userId, taskId: null, deletedAt: null }, select: { id: true } });
    if (!page) throw Object.assign(new Error("Page not found."), { statusCode: 404 });
    return;
  }
  // Meeting notes take inline @ensemble requests (their editor shows no comments).
  if (kind === "meeting") {
    const session = await prisma.meetingSession.findFirst({ where: { id, userId, deletedAt: null }, select: { id: true } });
    if (!session) throw Object.assign(new Error("Meeting notes not found."), { statusCode: 404 });
    return;
  }
  throw Object.assign(new Error("Unsupported comment page kind."), { statusCode: 400 });
}

async function withCommentPage<T>(
  prisma: FastifyInstance["prisma"],
  userId: string,
  kind: string,
  id: string,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    if (kind === "page") {
      await tx.$queryRaw`SELECT id FROM task_pages WHERE id = ${id} AND user_id = ${userId} AND task_id IS NULL FOR UPDATE`;
    } else if (kind === "task") {
      await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${id} AND user_id = ${userId} AND deleted_at IS NULL FOR UPDATE`;
    } else if (kind === "meeting") {
      await tx.$queryRaw`SELECT id FROM meeting_sessions WHERE id = ${id} AND user_id = ${userId} AND deleted_at IS NULL FOR UPDATE`;
    }
    await assertCommentPage(tx, userId, kind, id);
    return write(tx);
  });
}

export async function commentPageText(prisma: FastifyInstance["prisma"], userId: string, kind: string, id: string, live?: PageDocument): Promise<string> {
  const text = async (content: unknown, notes: string) => {
    const doc = live ?? (content ? PageDocument.parse(content) : null);
    const references = doc ? documentMentions(doc).slice(0, 40).map((mention) => `${mention.kind}:${mention.id} (${mention.label.slice(0, 200)})`).join("\n") : "";
    const diagrams = await diagramSources(prisma, userId, content, 12_000);
    return [references ? `Page references:\n${references}` : "", diagrams ? `Embedded diagram source:\n${diagrams}` : "", documentText(doc, notes)].filter(Boolean).join("\n\n");
  };
  if (kind === "page") {
    const page = await prisma.taskPage.findFirst({ where: { id, userId, taskId: null, deletedAt: null }, select: { title: true, content: true, notesSnapshot: true } });
    return page ? [page.title, await text(page.content, page.notesSnapshot)].join("\n\n").slice(0, 24_000) : "";
  }
  if (kind === "task") {
    const [task, page] = await Promise.all([
      prisma.task.findFirst({ where: { id, userId, deletedAt: null }, select: { title: true, description: true, notes: true } }),
      prisma.taskPage.findFirst({ where: { taskId: id, userId }, select: { content: true } }),
    ]);
    return [task?.title, task?.description, await text(page?.content, task?.notes ?? "")]
      .filter((part) => part && part.trim())
      .join("\n")
      .slice(0, 24_000);
  }
  if (kind === "project") {
    const project = await prisma.project.findFirst({
      where: { id, userId, deletedAt: null },
      select: { name: true, summary: true, content: true },
    });
    return [project?.name, project?.summary, live ? documentText(live, "") : textOf((project?.content ?? {}) as { text?: string; content?: unknown[] })]
      .filter((part) => part && part.trim())
      .join("\n")
      .slice(0, 24_000);
  }
  if (kind === "meeting") {
    const session = await prisma.meetingSession.findFirst({ where: { id, userId, deletedAt: null }, select: { title: true, notes: true, recap: true } });
    return session ? [`Meeting notes: ${session.title}`, live ? await text(null, "") : session.notes, session.recap ? `Recap:\n${session.recap}` : ""].filter((part) => part.trim()).join("\n\n").slice(0, 24_000) : "";
  }
  if (kind === "deliverable") {
    const deliverable = await prisma.deliverable.findFirst({ where: { id, userId, deletedAt: null }, select: { title: true, notes: true } });
    return deliverable ? [deliverable.title, live ? documentText(live, "") : deliverable.notes].join("\n\n").slice(0, 24_000) : "";
  }
  return "";
}

function textOf(body: { text?: string; content?: unknown[] }): string {
  if (body.text) return body.text;
  const parts: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const record = node as { text?: string; content?: unknown[] };
    if (record.text) parts.push(record.text);
    for (const child of record.content ?? []) walk(child);
  };
  for (const node of body.content ?? []) walk(node);
  return parts.join(" ").trim();
}

/** Who wrote each human comment: the space owner (null) or someone it is shared with. */
async function withAuthors<T extends { authorKind: string; authorAccountId: string | null }>(prisma: FastifyInstance["prisma"], spaceId: string, rows: T[]) {
  const space = await prisma.user.findUnique({ where: { id: spaceId }, select: { id: true, ownerId: true } });
  const ownerId = space?.ownerId ?? spaceId;
  const ids = [...new Set([ownerId, ...rows.map((row) => row.authorAccountId).filter((id): id is string => Boolean(id))])];
  const people = new Map(
    (await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true, avatar: true } })).map((row) => [
      row.id,
      { id: row.id, name: displayName(row.name, row.email), initials: initialsOf(row.name, row.email), avatar: row.avatar ?? null },
    ]),
  );
  return rows.map((row) => ({ ...row, author: row.authorKind === "human" ? (people.get(row.authorAccountId ?? ownerId) ?? null) : null }));
}

/** A comment you may change: your own; the space owner may also remove anyone's. A shared page reaches only its own. */
function commentRefusal(request: FastifyRequest, existing: { authorKind: string; authorAccountId: string | null; pageId: string }, action: "edit" | "delete"): string | null {
  const access = request.access;
  if (access?.kind === "share" && existing.pageId !== access.resourceId) return "Comment not found.";
  if (existing.authorKind !== "human") return action === "edit" ? "You can only edit your own comments." : "You can only delete your own comments.";
  const mine = existing.authorAccountId === actorFor(request.userId);
  if (mine || (action === "delete" && ownsOpenSpace(request))) return null;
  return action === "edit" ? "You can only edit your own comments." : "You can only delete your own comments.";
}

export async function commentRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/pages/:kind/:id/comments", async (request) => {
    const { kind, id } = request.params as { kind: string; id: string };
    await assertCommentPage(app.prisma, request.userId, kind, id);
    const rows = await app.prisma.pageDiscussion.findMany({
      where: { userId: request.userId, pageKind: kind, pageId: id, deletedAt: null },
      orderBy: { createdAt: "asc" },
    });
    return { comments: await withAuthors(app.prisma, request.userId, rows) };
  });

  app.post("/api/pages/:kind/:id/comments", async (request, reply) => {
    const { kind, id } = request.params as { kind: string; id: string };
    const body = z
      .object({
        markId: z.string().min(1).optional(),
        quote: z.string().default(""),
        body: Body,
        mentions: z.array(PageMention).optional(),
        anchor: z.record(z.unknown()).optional(),
      })
      .parse(request.body);
    await assertCommentPage(app.prisma, request.userId, kind, id);
    const row = await withCommentPage(app.prisma, request.userId, kind, id, (tx) => tx.pageDiscussion.create({
      data: {
        userId: request.userId,
        pageKind: kind,
        pageId: id,
        sourceKind: kind,
        sourceId: id,
        taskId: kind === "task" ? id : null,
        projectId: kind === "project" ? id : null,
        deliverableId: kind === "deliverable" ? id : null,
        kind: "comment",
        authorKind: "human",
        authorAccountId: actorFor(request.userId),
        authorNodeId: nodeActingIn(request.userId),
        markId: body.markId,
        quote: body.quote,
        anchor: { markId: body.markId, quote: body.quote, ...(body.anchor ?? {}) },
        body: body.body as never,
        mentions: (body.mentions ?? []) as never,
      },
    }));
    const [comment] = await withAuthors(app.prisma, request.userId, [row]);
    return reply.code(201).send({ comment });
  });

  app.patch("/api/comments/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z
      .object({
        body: Body.optional(),
        status: z.enum(["open", "resolved"]).optional(),
      })
      .parse(request.body);
    const existing = await app.prisma.pageDiscussion.findFirst({ where: { id, userId: request.userId, deletedAt: null } });
    if (!existing) return reply.code(404).send({ error: "Comment not found." });
    if (request.access?.kind === "share" && existing.pageId !== request.access.resourceId) return reply.code(404).send({ error: "Comment not found." });
    const refusal = body.body ? commentRefusal(request, existing, "edit") : null;
    if (refusal) return reply.code(403).send({ error: refusal });
    const row = await app.prisma.$transaction(async (tx) => {
      await lockSave(tx, "page_discussions", request.userId, id);
      const current = await tx.pageDiscussion.findFirstOrThrow({ where: { id, userId: request.userId, deletedAt: null } });
      const changed = guardedSave(current, body, saveBase(request));
      return tx.pageDiscussion.update({
      where: { id },
      data: {
        body: changed.body as never,
        status: changed.status,
        resolved: changed.status === "resolved" ? true : changed.status === "open" ? false : undefined,
      },
      });
    });
    return { comment: row };
  });

  app.delete("/api/comments/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = await app.prisma.pageDiscussion.findFirst({ where: { id, userId: request.userId, deletedAt: null } });
    if (!existing) return reply.code(404).send({ error: "Comment not found." });
    const refusal = commentRefusal(request, existing, "delete");
    if (refusal) return reply.code(refusal === "Comment not found." ? 404 : 403).send({ error: refusal });
    await app.prisma.pageDiscussion.update({ where: { id }, data: { deletedAt: new Date() } });
    return reply.code(204).send();
  });

  app.post("/api/comments/:id/reply", async (request, reply) => {
    return reply.code(400).send({ error: "People can't reply to a comment. Ask @ensemble if you want a reply." });
  });

  app.post("/api/pages/:kind/:id/ensemble", async (request, reply) => {
    const { kind, id } = request.params as { kind: string; id: string };
    // Asks on one page by one person are answered in the order they were made (ask-sessions.ts).
    const place = askInLine(`${request.userId}\n${actorFor(request.userId) ?? request.userId}\n${kind}\n${id}`);
    try {
      const abort = new AbortController();
      reply.raw.on("close", () => { if (!reply.raw.writableEnded) abort.abort(); });
      if (reply.raw.destroyed) abort.abort();
      const body = z
        .object({
          prompt: z.string().min(1).max(4000),
          content: PageDocument.optional(),
          mentions: z.array(PageMention).max(40).optional(),
          parentId: z.string().uuid().optional(),
          markId: z.string().optional(),
          quote: z.string().optional(),
          tier: z.enum(["easy", "medium", "high", "max"]).optional(),
          actAs: ActAs.optional(),
          /** "Write this like me" or "Draw this like me", picked where the person asked (assistant/agent.ts `likeMeOf`). */
          asks: z.enum(["write", "draw"]).optional(),
        })
        .parse(request.body);
      await assertCommentPage(app.prisma, request.userId, kind, id);
      if (body.parentId) {
        const parent = await app.prisma.pageDiscussion.findFirst({
          where: { id: body.parentId, userId: request.userId, pageKind: kind, pageId: id, deletedAt: null },
        });
        if (!parent) return reply.code(404).send({ error: "Comment not found." });
        if (parent.authorKind === "human" && parent.kind === "comment") {
          // allowed: ensemble replies to a human comment
        }
      }
      const since = new Date(Date.now() - 60_000);
      const recent = await app.prisma.pageDiscussion.count({
        where: { userId: request.userId, authorKind: "ensemble", createdAt: { gte: since } },
      });
      if (recent >= 20) return reply.code(429).send({ error: "Too many Ensemble replies in a minute. Wait and try again." });

      const settings = await loadSettings(app.prisma, request.userId);
      // Settings › Assistant › Ask Ensemble model (Medium unless changed), not the chat's default.
      const tierName = body.tier ?? settings.assistant.askTier ?? "medium";
      const tier = settings.models[tierName];
      // On an AI plan the page has one short-lived session of the person's agent; asks there continue it (ask-sessions.ts).
      const sessionKey = isSubscriptionProvider(tier.provider) ? askSessionKey(actorFor(request.userId) ?? request.userId, kind, id) : null;
      const conversation = await app.prisma.assistantConversation.create({
        data: { userId: request.userId, accountId: actorFor(request.userId), title: truncateText(body.prompt, 60) || "Comment" },
      });
      const row = await withCommentPage(app.prisma, request.userId, kind, id, (tx) => tx.pageDiscussion.create({
        data: {
          userId: request.userId,
          pageKind: kind,
          pageId: id,
          sourceKind: kind,
          sourceId: id,
          taskId: kind === "task" ? id : null,
          projectId: kind === "project" ? id : null,
          deliverableId: kind === "deliverable" ? id : null,
          kind: "ensemble",
          authorKind: "ensemble",
          // Who asked, so the answer is attributed in a shared space.
          authorAccountId: actorFor(request.userId),
          authorNodeId: nodeActingIn(request.userId),
          parentId: body.parentId,
          markId: body.markId,
          quote: body.quote ?? "",
          anchor: { markId: body.markId, quote: body.quote ?? "" },
          body: { text: "" },
          status: "streaming",
          model: tier.model,
          tier: tierName,
          conversationId: conversation.id,
        },
      }));

      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        // hijack() skips @fastify/cors; the desktop webview calls this cross-origin.
        ...streamCorsHeaders(request.headers.origin, hubCorsPolicy()),
      });
      const send = (event: string, data: unknown) => {
        if (!raw.writableEnded) raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      send("status", { text: "Thinking…", id: row.id, conversationId: conversation.id });
      let text = "";
      let lastFlush = 0;
      if (place.waiting) send("status", { text: "Waiting for the answer before this one…", id: row.id, conversationId: conversation.id });
      await Promise.race([place.ready, new Promise<void>((resolve) => abort.signal.addEventListener("abort", () => resolve(), { once: true }))]);
      if (sessionKey) await askStarted(app, request.userId, sessionKey, { kind, id }).catch((error: unknown) => app.log.warn({ err: error }, "Could not note an Ask Ensemble session"));
      // The page's earlier asks in this session, for a new session when the person deleted the old one in their agent's app.
      const earlier = sessionKey ? await askHistory(app, request.userId, sessionKey, { kind, id, actor: actorFor(request.userId) }).catch(() => "") : "";
      try {
        const result = await runAssistantTurn({
          requestHeaders: assistantHeaders(request),
          app,
          userId: request.userId,
          modules: request.modules,
          conversationId: conversation.id,
          message: body.prompt,
          page: { path: kind === "meeting" ? `/meetings?session=${id}` : `/${kind}s/${id}`, taskId: kind === "task" ? id : undefined, projectId: kind === "project" ? id : undefined, label: kind === "meeting" ? "these meeting notes" : "this page" },
          settings,
          model: tier.model,
          provider: tier.provider,
          reasoningEffort: tier.effort !== "default" ? tier.effort : undefined,
          actAs: body.actAs ?? settings.assistant.actAs,
          preamble: `This is an inline page request. For a requested diagram or plot, create the artifact using the appropriate tool; the page attaches it below your answer. New diagrams and plots are authorized immediately, but other writes still follow the configured approval policy. For plots, read the mentioned dataset's actual columns with hub_get_dataset; never invent data.`,
          inlineArtifacts: true,
          ...(sessionKey ? { subscription: { sessionKey, keepDays: ASK_KEEP_DAYS, title: await askSessionTitle(app.prisma, request.userId, { kind, id }), ...(earlier ? { history: earlier } : {}) } } : {}),
          // Only the person on their own page, desktop app or phone asks for their handwriting (assistant/agent.ts `likeMeOf`).
          ...(isBrowserOrPhone(request) ? { ...(body.asks ? { asks: body.asks } : {}), askText: typedWords(body.prompt) } : {}),
          mentions: await resolveTypedMentions(app.prisma, request.userId, request.modules, body.prompt, [...(body.mentions ?? []), ...(body.content ? documentMentions(body.content) : [])]),
          referenceContext: [
            await commentPageText(app.prisma, request.userId, kind, id, body.content),
            body.quote ? `Selected text:\n${body.quote}` : "",
          ]
            .filter(Boolean)
            .join("\n\n")
            .slice(0, 28_000) || undefined,
          signal: abort.signal,
          emit(frame) {
            if (frame.type === "delta") {
              text += frame.text;
              const now = Date.now();
              if (now - lastFlush > 150) {
                lastFlush = now;
                void app.prisma.pageDiscussion.update({ where: { id: row.id }, data: { body: { text } } }).catch(() => undefined);
              }
            }
            send(frame.type, frame);
          },
        });
        text = result.content || text;
        await app.prisma.pageDiscussion.update({
          where: { id: row.id },
          data: { body: { text }, status: "open", toolCalls: result.toolCalls as never, model: result.model },
        });
        send("done", { id: row.id, content: text, toolCalls: result.toolCalls, model: result.model, tier: tierName, conversationId: conversation.id });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Ensemble could not answer.";
        await app.prisma.pageDiscussion.update({
          where: { id: row.id },
          data: { body: { text: message }, status: "open", error: message },
        });
        send("error", { message });
        send("done", { id: row.id, content: message, toolCalls: [], model: tier.model, tier: tierName });
      }
      // The 30 minutes count from this answer.
      if (sessionKey) await askAnswered(app, request.userId, sessionKey).catch((error: unknown) => app.log.warn({ err: error }, "Could not note an Ask Ensemble answer"));
      sseHub.publish(request.userId, { event: "page", data: { pageId: id } });
      raw.end();
    } finally {
      place.leave();
    }
  });
}
