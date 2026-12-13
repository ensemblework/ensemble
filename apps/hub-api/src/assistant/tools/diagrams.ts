import { AGENT, madeAfter } from "../../diagrams/authorship.js";
import { startOf } from "../../diagrams/started-from.js";
import { z } from "zod";
import { judgeDiagramInk } from "../../drawings/store.js";
import { applyDiagramEdits, explainDiagram, looksLikeMermaid, parseDiagram, patchDiagram, withoutOverlappingLayout, type DiagramModel, type DiagramOp } from "@ensemble/block-diagrams";
import { rememberRevision } from "../../diagrams/history.js";
import { defineTool, inTransaction, toolOk, type ToolContext } from "../types.js";

const LINK_KINDS = ["page", "task", "deliverable", "project", "repo"] as const;

const linkSchema = z.object({
  kind: z.enum(LINK_KINDS),
  id: z.string().min(1).max(80),
});

function missing(id: string): Error {
  return Object.assign(new Error("That diagram is not on your account."), { statusCode: 404 });
}

export function diagnosticsOf(text: string) {
  const parsed = parseDiagram(text);
  const diagnostics = parsed.diagnostics.map((item) => ({
    line: item.line,
    severity: item.severity,
    message: item.message,
  }));
  const errors = diagnostics.filter((item) => item.severity === "error").length;
  const warnings = diagnostics.filter((item) => item.severity === "warning").length;
  return { parsed, diagnostics, errors, warnings, ok: errors === 0 && warnings === 0 };
}

/**
 * The text to save for what the agent wrote: as written when it reads clean, so its comments, order
 * and short forms stay. Mermaid becomes Ensemble text; a dropped layout loses only its rows.
 */
function writtenText(text: string, laid: { model: DiagramModel; dropped: boolean }): string {
  return laid.dropped || looksLikeMermaid(text) ? patchDiagram(text, laid.model) : text;
}

/** A written `layout` that stacks blocks or group frames on top of each other is dropped (locked positions stay), so the editor lays the diagram out. */
function tidyLayout(model: DiagramModel): { model: DiagramModel; dropped: boolean; note: string } {
  const tidy = withoutOverlappingLayout(model);
  const dropped = tidy !== model;
  return { model: tidy, dropped, note: dropped ? " Its layout had overlapping blocks, so the editor lays it out when it opens." : "" };
}

async function ownedDiagram(ctx: ToolContext, id: string) {
  const row = await ctx.prisma.blockDiagram.findFirst({ where: { id, userId: ctx.userId, deletedAt: null } });
  if (!row) throw missing(id);
  return row;
}

async function assertLinkTarget(ctx: ToolContext, kind: (typeof LINK_KINDS)[number], id: string) {
  const db = ctx.tx ?? ctx.prisma;
  if (kind === "page") {
    const page = await db.taskPage.findFirst({ where: { id, userId: ctx.userId, taskId: null, deletedAt: null }, select: { id: true } });
    if (page) return;
  }
  if (kind === "task" || kind === "page") {
    const row = await db.task.findFirst({ where: { id, userId: ctx.userId, deletedAt: null }, select: { id: true } });
    if (!row) throw Object.assign(new Error("That task is not on your account."), { statusCode: 404 });
    return;
  }
  if (kind === "project") {
    const row = await db.project.findFirst({ where: { id, userId: ctx.userId, deletedAt: null }, select: { id: true } });
    if (!row) throw Object.assign(new Error("That project is not on your account."), { statusCode: 404 });
    return;
  }
  if (kind === "repo") {
    const row = await db.repo.findFirst({ where: { id, userId: ctx.userId, deletedAt: null }, select: { id: true } });
    if (!row) throw Object.assign(new Error("That repo is not on your account."), { statusCode: 404 });
    return;
  }
  const row = await db.deliverable.findFirst({ where: { id, userId: ctx.userId, deletedAt: null }, select: { id: true } });
  if (!row) throw Object.assign(new Error("That deliverable is not on your account."), { statusCode: 404 });
}

export const diagramTools = [
  defineTool({
    name: "hub_list_diagrams",
    area: "context",
    description: "List this person's block diagrams. Optional query matches the title. Read-only.",
    input: z.object({ query: z.string().optional() }),
    isWrite: false,
    risk: "low",
    async run(ctx, input) {
      const rows = await ctx.prisma.blockDiagram.findMany({
        where: {
          userId: ctx.userId,
          deletedAt: null,
          ...(input.query ? { title: { contains: input.query, mode: "insensitive" } } : {}),
        },
        orderBy: { updatedAt: "desc" },
        take: 30,
        select: { id: true, title: true, updatedAt: true },
      });
      return toolOk(
        rows.length ? `${rows.length} diagram${rows.length === 1 ? "" : "s"}.` : "No diagrams yet.",
        { diagrams: rows.map((row) => ({ id: row.id, title: row.title, updatedAt: row.updatedAt.toISOString() })) },
      );
    },
  }),
  defineTool({
    name: "hub_get_diagram",
    area: "context",
    description: "Read one diagram's source text. Use this before editing. The diagram must belong to the signed-in person.",
    input: z.object({ diagramId: z.string().uuid() }),
    isWrite: false,
    risk: "low",
    async run(ctx, input) {
      const row = await ownedDiagram(ctx, input.diagramId);
      return toolOk(`Diagram “${row.title}”.`, {
        id: row.id,
        title: row.title,
        version: row.version,
        source: row.source,
        updatedAt: row.updatedAt.toISOString(),
      });
    },
  }),
  defineTool({
    name: "hub_validate_diagram",
    area: "context",
    description:
      "Parse Ensemble diagram text and return diagnostics. Does not save. Call this, fix every error and warning, and call it again until ok is true. Then create or update.",
    input: z.object({ text: z.string().min(1).max(200_000) }),
    isWrite: false,
    risk: "low",
    async run(_ctx, input) {
      const report = diagnosticsOf(input.text);
      return toolOk(report.ok ? "The diagram text is valid." : `${report.errors} error(s), ${report.warnings} warning(s).`, {
        ok: report.ok,
        errors: report.errors,
        warnings: report.warnings,
        diagnostics: report.diagnostics,
      });
    },
  }),
  defineTool({
    name: "hub_create_diagram",
    area: "context",
    description:
      "Create a block diagram from Ensemble diagram text; a first `type` line makes it a flowchart, architecture, current-state, state, sequence, gantt, radar, venn or sankey diagram. Call hub_validate_diagram first and only send text with ok true. links attach it to a task, deliverable, project, repo, or standalone page. Use ids you already read. For diagrams of workspace records, use only their facts. For a conceptual diagram the person explicitly requested, explain that concept. A write normally waits for Apply; inline page requests can authorize creation immediately.",
    input: z.object({
      title: z.string().min(1).max(200),
      text: z.string().min(1).max(200_000),
      links: z.array(linkSchema).max(12).optional(),
    }),
    isWrite: true,
    risk: "low",
    undoable: true,
    preview(_ctx, input) {
      const links = input.links?.length ? ` linked to ${input.links.length} item${input.links.length === 1 ? "" : "s"}` : "";
      return `Create diagram “${input.title}”${links}`;
    },
    async run(ctx, input) {
      const report = diagnosticsOf(input.text);
      if (!report.ok) {
        throw Object.assign(new Error("That diagram text still has problems. Call hub_validate_diagram and fix them first."), { statusCode: 400 });
      }
      const laid = tidyLayout(report.parsed.model);
      const source = writtenText(input.text, laid);
      const row = await inTransaction(ctx, async (tx) => {
        const created = await tx.blockDiagram.create({
          data: {
            userId: ctx.userId,
            title: input.title.trim().slice(0, 200),
            source,
            document: laid.model as object,
            ...madeAfter(null, AGENT, true),
            ...startOf(input.text, source),
          },
        });
        for (const link of input.links ?? []) {
          await assertLinkTarget({ ...ctx, tx }, link.kind, link.id);
          await tx.diagramLink.create({
            data: { userId: ctx.userId, diagramId: created.id, targetKind: link.kind, targetId: link.id },
          });
        }
        return created;
      });
      return toolOk(`Created diagram “${row.title}”.${laid.note}`, { id: row.id, title: row.title, ...(laid.dropped ? { layoutDropped: true } : {}) }, { invalidate: ["diagrams"], href: `/diagrams/${row.id}` });
    },
  }),
  defineTool({
    name: "hub_update_diagram",
    area: "context",
    description:
      "Edit a diagram that belongs to this person. Pass text to replace the whole source, or find and replace for one unique span. Keep ids, locks, and layout unless the person asked to drop them. Validate first. A write waits for Apply.",
    input: z.object({
      diagramId: z.string().uuid(),
      text: z.string().min(1).max(200_000).optional(),
      find: z.string().min(1).max(20_000).optional(),
      replace: z.string().max(20_000).optional(),
    }),
    isWrite: true,
    risk: "low",
    undoable: true,
    async preview(ctx, input) {
      const row = await ctx.prisma.blockDiagram.findFirst({ where: { id: input.diagramId, userId: ctx.userId, deletedAt: null }, select: { title: true } });
      if (!row) throw Object.assign(new Error("That diagram is not in this space. Call hub_list_diagrams and use an id it returns."), { statusCode: 404 });
      return `Update diagram “${row.title}”`;
    },
    async run(ctx, input) {
      const current = await ownedDiagram(ctx, input.diagramId);
      const hasText = input.text !== undefined;
      const hasPatch = input.find !== undefined || input.replace !== undefined;
      if (hasText === hasPatch) {
        throw Object.assign(new Error("Pass either text, or both find and replace, not both and not neither."), { statusCode: 400 });
      }
      let next = input.text ?? "";
      if (!hasText) {
        if (input.find === undefined || input.replace === undefined) {
          throw Object.assign(new Error("A patch needs both find and replace."), { statusCode: 400 });
        }
        const at = current.source.indexOf(input.find);
        if (at < 0 || current.source.indexOf(input.find, at + 1) >= 0) {
          throw Object.assign(new Error("find must match exactly one place in the diagram text."), { statusCode: 400 });
        }
        next = `${current.source.slice(0, at)}${input.replace}${current.source.slice(at + input.find.length)}`;
      }
      const report = diagnosticsOf(next);
      if (!report.ok) {
        throw Object.assign(new Error("That diagram text still has problems. Call hub_validate_diagram and fix them first."), { statusCode: 400 });
      }
      const laid = tidyLayout(report.parsed.model);
      const source = writtenText(next, laid);
      await rememberRevision(ctx.prisma, {
        id: current.id,
        userId: current.userId,
        version: current.version,
        title: current.title,
        source: current.source,
        document: current.document as object,
      });
      const updated = await inTransaction(ctx, async (tx) => {
        const row = await tx.blockDiagram.update({
          where: { id: current.id },
          data: {
            title: laid.model.meta.title.trim().slice(0, 200) || current.title,
            source,
            document: laid.model as object,
            ...madeAfter(current, AGENT),
            version: { increment: 1 },
          },
        });
        // Ink on a block this edit removed is marked lost, with the edit (drawings/store.ts).
        await judgeDiagramInk(tx, { space: current.userId, diagramId: current.id, model: laid.model });
        return row;
      }
      );
      return toolOk(`Updated “${updated.title}”.${laid.note}`, { id: updated.id, version: updated.version, ...(laid.dropped ? { layoutDropped: true } : {}) }, { invalidate: ["diagrams"], href: `/diagrams/${updated.id}` });
    },
  }),
  defineTool({
    name: "hub_edit_diagram",
    area: "context",
    description:
      "Refine a diagram with a few semantic edits: add_node, remove_node, rename_node, add_edge, remove_edge, move_to_group, set_node (shape, colour, align, valign), set_curve, set_edge (an arrow's label, curve, line style, arrows, width, head, lineColor, wrap, autoSides, via waypoints; by id or from/to), or patch (one unique find/replace). Two blocks can have several arrows: add_edge adds one unless the same arrow (same way round, same label) is there, which it then changes; set_edge by from/to needs the id when several join them. set_curve moves the arrows drawn the old default way. Keeps ids, locks, layout and the text's comments. Re-validates. A locked block cannot be removed or moved. A sequence, gantt, radar, venn or sankey diagram takes only patch. A write waits for Apply.",
    input: z.object({
      diagramId: z.string().uuid(),
      ops: z
        .array(
          z.object({
            op: z.enum(["add_node", "remove_node", "rename_node", "add_edge", "remove_edge", "move_to_group", "set_node", "set_curve", "set_edge", "patch"]),
            id: z.string().min(1).max(80).optional(),
            label: z.string().min(1).max(200).optional(),
            shape: z.string().min(1).max(40).optional(),
            color: z.string().max(40).nullable().optional(),
            group: z.string().max(80).nullable().optional(),
            from: z.string().min(1).max(80).optional(),
            to: z.string().min(1).max(80).optional(),
            curve: z.enum(["straight", "curved", "elbow"]).optional(),
            edge: z.string().min(1).max(80).optional(),
            dashed: z.boolean().optional().describe("set_edge: dashed or solid line."),
            line: z.enum(["solid", "dashed", "dotted"]).optional().describe("set_edge: the line's style."),
            lineColor: z.string().max(40).nullable().optional().describe("set_edge: the line's colour, a palette name or hex; null is the usual colour."),
            wrap: z.number().min(40).max(480).nullable().optional().describe("set_edge: how wide the label may get before it wraps, px; null is 160."),
            align: z.enum(["left", "center", "right"]).optional().describe("set_node: the label across the block."),
            valign: z.enum(["top", "middle", "bottom"]).optional().describe("set_node: the label down the block."),
            autoSides: z.boolean().optional().describe("set_edge: true lets both ends pick the sides facing each other again."),
            via: z
              .array(z.object({ x: z.number(), y: z.number() }))
              .max(20)
              .optional()
              .describe("set_edge: points (canvas px) the arrow passes through, in order; [] removes them. Only when the person asks to route an arrow a certain way."),
            arrows: z.enum(["end", "start", "both", "none"]).optional().describe("set_edge: which ends have an arrowhead."),
            width: z.number().min(0.5).max(8).nullable().optional().describe("set_edge: line width in px; null is the default."),
            head: z.number().min(6).max(40).nullable().optional().describe("set_edge: arrowhead length in px; null is the default."),
            find: z.string().min(1).max(20_000).optional(),
            replace: z.string().max(20_000).optional(),
          }),
        )
        .min(1)
        .max(40),
    }),
    isWrite: true,
    risk: "low",
    undoable: true,
    async preview(ctx, input) {
      const row = await ctx.prisma.blockDiagram.findFirst({ where: { id: input.diagramId, userId: ctx.userId, deletedAt: null } });
      if (!row) return "Update a diagram";
      const edited = applyDiagramEdits(row.source, input.ops as DiagramOp[]);
      const lines = edited.changes.slice(0, 12);
      return [`Update diagram “${row.title}”`, ...lines, edited.changes.length > lines.length ? `…and ${edited.changes.length - lines.length} more` : ""]
        .filter(Boolean)
        .join("\n");
    },
    async run(ctx, input) {
      const current = await ownedDiagram(ctx, input.diagramId);
      const edited = applyDiagramEdits(current.source, input.ops as DiagramOp[]);
      await rememberRevision(ctx.prisma, {
        id: current.id,
        userId: current.userId,
        version: current.version,
        title: current.title,
        source: current.source,
        document: current.document as object,
      });
      const updated = await inTransaction(ctx, async (tx) => {
        const row = await tx.blockDiagram.update({
          where: { id: current.id },
          data: {
            title: edited.model.meta.title.trim().slice(0, 200) || current.title,
            source: edited.source,
            document: edited.model as object,
            ...madeAfter(current, AGENT),
            version: { increment: 1 },
          },
        });
        // Ink on a block this edit removed is marked lost, with the edit (drawings/store.ts).
        await judgeDiagramInk(tx, { space: current.userId, diagramId: current.id, model: edited.model });
        return row;
      }
      );
      return toolOk(`Updated “${updated.title}”.`, { id: updated.id, version: updated.version, changes: edited.changes }, {
        invalidate: ["diagrams"],
        href: `/diagrams/${updated.id}`,
      });
    },
  }),
  defineTool({
    name: "hub_explain_diagram",
    area: "context",
    description: "Explain one diagram in plain language for someone who does not write software. Read-only. Does not change the diagram.",
    input: z.object({ diagramId: z.string().uuid() }),
    isWrite: false,
    risk: "low",
    async run(ctx, input) {
      const row = await ownedDiagram(ctx, input.diagramId);
      const parsed = parseDiagram(row.source);
      return toolOk(explainDiagram(parsed.model), { id: row.id, title: row.title, explanation: explainDiagram(parsed.model) });
    },
  }),
];
