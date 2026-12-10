import { z } from "zod";
import { DrawingError, ROUTE_KINDS, findTarget, type RouteKind, type Target } from "../../drawings/store.js";
import { takePicture } from "../../drawings/transcribe.js";
import { drawingView } from "../../drawings/view.js";
import { refOf, hubPath } from "../../context/graph/refs.js";
import { currentScope } from "../../sharing/context.js";
import { defineTool, toolOk, type ToolContext } from "../types.js";

// Reading ink (docs/stylus-drawing-build.md, D6 "Reading"; the plan's "Search and agents"): what is drawn on
// pages, task pages, project pages, meeting notes, diagrams, files and whiteboards, as text. Read-only, and only
// what the caller can open: a target is resolved in this space as the drawing routes resolve it (not in Trash,
// diagrams only with that module on), and a single shared item reaches its own ink only.

/** Target kinds a list can filter by: the stored kinds (a task's page is a `page`). */
const LIST_KINDS = ["page", "project", "meeting", "diagram", "file", "whiteboard"] as const;
/** Documents a list looks through, newest first, before it filters out targets the caller cannot open. */
const LIST_SCAN = 120;
const LIST_MAX = 30;

const SHARED_ROUTES: Readonly<Record<string, readonly RouteKind[]>> = { page: ["page"], task: ["task"], diagram: ["diagram"], meeting: ["meeting"] };

/**
 * Whether this call may open `route`/`id`: anyone in the space (the owner or a member), or a single-item share
 * for that very item. A public link, or a share of anything else, reaches no ink through these tools.
 */
export function mayOpen(route: RouteKind, id: string, target?: Target | null): boolean {
  const access = currentScope()?.access;
  if (!access || access.kind === "owner" || access.kind === "member") return true;
  if (access.kind !== "share") return false;
  if (!(SHARED_ROUTES[access.resource] ?? []).includes(route)) {
    // A task share reaches its task's page, asked for as a page.
    return access.resource === "task" && route === "page" && Boolean(target?.taskId) && target!.taskId === access.resourceId;
  }
  return access.resourceId === id;
}

/** The kind and id a person and a link name a target by: a task's page by its task. */
function named(target: Target): { kind: string; id: string } {
  if (target.kind === "whiteboard") return { kind: "whiteboard", id: target.documentId! };
  if (target.kind === "page" && target.taskId) return { kind: "task", id: target.taskId };
  return { kind: target.kind, id: target.id! };
}

function pathOf(kind: string, id: string): string | null {
  if (kind === "whiteboard") return `/whiteboard/${encodeURIComponent(id)}`;
  if (kind === "meeting") return hubPath("session", id);
  return hubPath(kind, id);
}

function missing(): Error {
  return Object.assign(new Error("That is not in this space, or it is not something you can open."), { statusCode: 404 });
}

function accountOf(ctx: ToolContext): string {
  return currentScope()?.accountId ?? ctx.userId;
}

export const drawingTools = [
  defineTool({
    name: "hub_list_drawings",
    area: "context",
    description:
      "List what has ink on it in this space (pen strokes on pages, task pages, project pages, meeting notes, diagrams and files, and whiteboards), newest first, with stroke counts. Optional kind and a query on the title. Read one with hub_get_drawing. Read-only.",
    input: z.object({ kind: z.enum(LIST_KINDS).optional(), query: z.string().max(200).optional() }),
    isWrite: false,
    risk: "low",
    async run(ctx, input) {
      const documents = await ctx.prisma.drawingDocument.findMany({
        where: { userId: ctx.userId, archivedAt: null, targetKind: input.kind ? input.kind : { in: [...LIST_KINDS] } },
        orderBy: { updatedAt: "desc" },
        take: LIST_SCAN,
        select: { id: true, targetKind: true, targetId: true, updatedAt: true, pages: { select: { elementCount: true } } },
      });
      const needle = input.query?.trim().toLowerCase() ?? "";
      const drawings: Array<{ kind: string; id: string; title: string; strokes: number; pages: number; updatedAt: string; ref: string; path: string | null }> = [];
      for (const document of documents) {
        if (drawings.length >= LIST_MAX) break;
        const route = document.targetKind as RouteKind;
        const id = route === "whiteboard" ? document.id : document.targetId;
        if (!id || !(ROUTE_KINDS as readonly string[]).includes(route)) continue;
        const target = await findTarget(ctx.prisma, ctx.userId, route, id, ctx.modules ?? null);
        if (!target || !mayOpen(route, id, target)) continue;
        if (needle && !target.title.toLowerCase().includes(needle)) continue;
        const strokes = document.pages.reduce((sum, page) => sum + page.elementCount, 0);
        if (!strokes) continue;
        const name = named(target);
        drawings.push({ ...name, title: target.title || "Untitled", strokes, pages: document.pages.length, updatedAt: document.updatedAt.toISOString(), ref: refOf(name.kind, name.id), path: pathOf(name.kind, name.id) });
      }
      return toolOk(drawings.length ? `${drawings.length} item${drawings.length === 1 ? "" : "s"} with ink.` : "Nothing has ink on it yet.", { drawings });
    },
  }),
  defineTool({
    name: "hub_get_drawing",
    area: "context",
    description:
      "Read the ink on one item as text: a page, task (its page), project page, meeting note, diagram, file or whiteboard, by kind and id. Pages read as their typed text with each mark under the words it marks (circled, underlined, struck through, highlighted) and handwriting under the block it was written by; diagrams as blocks and lines with the ink in each block; files page by page; whiteboards as their text, shapes with labels, and arrows as \"A → B\". Handwriting is read (and marked uncertain) only for writers who let Ensemble's AI read their handwriting. `page` picks one page of a file (1-based). `picture: true` also attaches a picture of the ink that may be read (handwriting whose writer has not allowed it is left out) for the Hub assistant; through ensemble_act no picture comes back. Read-only.",
    input: z.object({
      kind: z.enum(ROUTE_KINDS),
      id: z.string().min(1).max(100),
      page: z.number().int().min(1).max(10_000).optional(),
      handwriting: z.boolean().optional(),
      picture: z.boolean().optional(),
    }),
    isWrite: false,
    risk: "low",
    async run(ctx, input) {
      if (!mayOpen(input.kind, input.id)) {
        // A task share asks for its task's page by the page's id: resolve it before refusing.
        const target = input.kind === "page" ? await findTarget(ctx.prisma, ctx.userId, input.kind, input.id, ctx.modules ?? null) : null;
        if (!mayOpen(input.kind, input.id, target)) throw missing();
      }
      const target = await findTarget(ctx.prisma, ctx.userId, input.kind, input.id, ctx.modules ?? null);
      if (!target) throw missing();
      // Pictures have an hourly limit per account: drawing one is real work, even in the worker.
      const pictureWait = input.picture ? takePicture(accountOf(ctx)) : null;
      let view;
      try {
        view = await drawingView(ctx.prisma, ctx.userId, target, { account: accountOf(ctx), handwriting: input.handwriting === false ? "none" : "read", picture: Boolean(input.picture) && pictureWait === null, page: input.page });
      } catch (error) {
        if (error instanceof DrawingError) throw Object.assign(new Error(error.message), { statusCode: error.statusCode });
        throw error;
      }
      const name = named(target.kind === "whiteboard" || target.id ? target : { ...target, id: input.id });
      const base = { ...name, title: target.title, ref: refOf(name.kind, name.id), path: pathOf(name.kind, name.id) };
      if (!view) return toolOk(`Nothing is drawn on “${target.title || "this"}” yet.`, { ...base, strokes: 0, text: "" });
      const read = view.handwriting;
      if (pictureWait !== null) view = { ...view, pictureNote: `No picture: the hourly limit for pictures is reached; try again in ${Math.ceil(pictureWait / 60_000)} min.` };
      const note = input.picture && view.pictureNote ? ` ${view.pictureNote}` : "";
      const summary = `${view.strokes} ink stroke${view.strokes === 1 ? "" : "s"} on “${target.title || "Untitled"}”${read.groups ? `; handwriting: ${read.read} of ${read.groups} piece${read.groups === 1 ? "" : "s"} read` : ""}.${note}`;
      return toolOk(
        summary,
        { ...base, strokes: view.strokes, marks: view.marks, handwriting: read, text: view.text, ...(input.picture ? { pictureNote: view.pictureNote } : {}) },
        view.picture ? { pictures: [{ type: "image_url", image_url: { url: `data:image/png;base64,${Buffer.from(view.picture.png).toString("base64")}` } }] } : undefined,
      );
    },
  }),
];
