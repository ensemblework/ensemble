import { z } from "zod";
import { parseDiagram, patchDiagram, renderDiagramSvg } from "@ensemble/block-diagrams";
import { placeMissing } from "@ensemble/block-diagrams/layout";
import type { DiagramHabits } from "@ensemble/drawing";
import { hasModule } from "@ensemble/shared-types/modules";
import { defineTool, type ToolContext } from "../types.js";
import { diagnosticsOf, diagramTools } from "./diagrams.js";
import { handOf, refusal } from "./write-like-me.js";

// "Draw this like me" (docs/stylus-drawing-build.md D6): a block diagram created the way the person draws, from the
// diagram habits in their style profile: the ones the person set on Settings › Handwriting, and the ones learned from
// diagrams they made themselves (drawings/diagram-habits.ts). A set habit wins over what the text says and over what
// was learned; one neither set nor learned is left as the text says. Only when the person asks for it, always held
// for their confirmation, and applied only as that proposal (`asProposed`), as writing in their hand is. Colours
// stay as the diagram text has them (docs/22).

const create = diagramTools.find((tool) => tool.name === "hub_create_diagram")!;
const input = (create.input as z.AnyZodObject).extend({
  /** Set by prepare: the habits the preview showed, so Apply refuses when they changed since. */
  habits: z.string().max(500).optional().describe("Set by Ensemble when it prepares the call; leave out."),
  /** Set by prepare: the text with those habits in it, which the held card's picture draws. */
  styled: z.string().max(200_000).optional().describe("Set by Ensemble when it prepares the call; leave out."),
});
type Input = { title: string; text: string; links?: unknown[]; habits?: string; styled?: string };

/** The diagram text as it was sent, refused unless it parses clean: patching rewrites what the parser skipped. */
function checkedText(text: string): string {
  const report = diagnosticsOf(text);
  if (!report.ok) throw refusal(`That diagram text has problems: ${report.diagnostics.map((item) => `line ${item.line}: ${item.message}`).join("; ")}. Fix it with hub_validate_diagram first.`, 400);
  return text;
}

/** Both modules on: drawing (the profile) and diagrams (what is made). */
function checkModules(ctx: ToolContext): void {
  if (!hasModule(ctx.modules ?? null, "diagrams")) throw refusal("Diagrams are turned off in this space.", 403);
}

/** Habits the person set, or that were learned from their diagrams: the ones "like me" uses. */
const known = (habits: DiagramHabits) => new Set([...(habits.set ?? []), ...(habits.learned ?? [])]);

/** What diagram text can carry: direction, edge curve, and the shape a plain block takes. */
function chosen(habits: DiagramHabits): { direction?: DiagramHabits["direction"]; curve?: DiagramHabits["edge"]; block?: string } {
  const use = known(habits);
  // The person's blocks are seldom plain rectangles: a block the text leaves plain takes the shape they use most.
  const block = use.has("shapes") && habits.shapes.length && !habits.shapes.includes("rectangle") ? habits.shapes[0] : undefined;
  return { ...(use.has("direction") ? { direction: habits.direction } : {}), ...(use.has("edge") ? { curve: habits.edge } : {}), ...(block ? { block } : {}) };
}

/** The diagram text with the person's habits in it, its own formatting kept. */
export function styledText(text: string, habits: DiagramHabits): string {
  const parsed = parseDiagram(text);
  const { block, ...meta } = chosen(habits);
  const nodes = block
    ? Object.fromEntries(Object.entries(parsed.model.nodes).map(([id, node]) => [id, node.shape === "rectangle" ? { ...node, shape: block as typeof node.shape } : node]))
    : parsed.model.nodes;
  return patchDiagram(text, { ...parsed.model, meta: { ...parsed.model.meta, ...meta }, nodes });
}

/** Labels the person writes by hand: the diagram's notes are added in their hand afterwards. */
const handLabels = (habits: DiagramHabits) => known(habits).has("labels") && habits.labels === "handwritten";

function described(habits: DiagramHabits): string {
  const apply = chosen(habits);
  return [
    apply.direction ? `laid out ${apply.direction === "down" ? "top to bottom" : apply.direction === "up" ? "bottom to top" : apply.direction === "right" ? "left to right" : "right to left"}` : null,
    apply.curve ? `${apply.curve} edges` : null,
    apply.block ? `plain blocks drawn ${apply.block}` : null,
    handLabels(habits) ? "notes in your handwriting after" : null,
  ]
    .filter(Boolean)
    .join(", ");
}

export const drawLikeMeTool = defineTool({
  name: "hub_draw_like_me",
  area: "context",
  description:
    "Create a block diagram the way the person draws, only when they ask for that (\"like I draw\", \"in my style\"): the same input as hub_create_diagram (validate the text first), drawn with the habits they set on Settings › Handwriting or that Ensemble learned from diagrams they made (layout direction, edge curve, the shape of plain blocks). Those habits replace what the text says: when the person asks for something else in the same breath (\"like I draw, but left to right\"), use hub_create_diagram. Always waits for the person to confirm. Labels stay typed; add handwritten notes afterwards with hub_write_like_me.",
  input,
  isWrite: true,
  risk: "low",
  undoable: true,
  alwaysHold: true,
  asProposed: true,
  needs: "style",
  async prepare(ctx, raw) {
    const value = raw as Input;
    // Only when the person asked for it: they picked "Draw this like me", or said so in their own words.
    if (!ctx.likeMe?.draw) {
      throw refusal("The person has not asked for a diagram drawn the way they draw. Use hub_create_diagram; to have it drawn like theirs, they pick “Draw this like me” where they ask, or say so in their own words.");
    }
    checkModules(ctx);
    checkedText(value.text);
    const { profile } = await handOf(ctx, ctx.prisma, { glyphs: false });
    const habits = described(profile.diagram);
    if (!habits) {
      throw new Error("Ensemble does not know how the person draws diagrams yet: none set on Settings › Handwriting, and none learned from diagrams they made. Use hub_create_diagram, or ask them to set it.");
    }
    // What the picture draws and the preview says are these habits, read once here.
    return { ...value, habits, styled: styledText(checkedText(value.text), profile.diagram) };
  },
  async picture(_ctx, raw) {
    // The diagram as it will be made: the text with the person's habits in it, as prepared.
    const value = raw as Input;
    if (!value.styled) return null;
    const model = parseDiagram(value.styled).model;
    // Laid out as the diagram's own picture is (its direction, its edges), not stacked.
    const laid = await placeMissing(model).catch(() => model);
    return renderDiagramSvg(laid).replace(/^<\?xml[^>]*\?>\s*/, "");
  },
  async preview(ctx, raw) {
    const value = raw as Input;
    const habits = value.habits ?? described((await handOf(ctx, ctx.prisma, { glyphs: false })).profile.diagram);
    const links = value.links?.length ? ` linked to ${value.links.length} item${value.links.length === 1 ? "" : "s"}` : "";
    return `Create diagram “${value.title}”${links} the way you draw: ${habits}.`;
  },
  async run(ctx, raw) {
    const value = raw as Input;
    // Apply only, with the habits its preview showed: the person confirmed those, not whatever is set now.
    if (!ctx.tx || !value.habits) throw refusal("Drawing a diagram the way the person draws runs only from the Apply of a prepared call.");
    checkModules(ctx);
    const { profile } = await handOf(ctx, ctx.tx, { glyphs: false, hold: true });
    if (described(profile.diagram) !== value.habits) throw refusal("How you draw diagrams changed since the preview. Ask again.");
    const made = await create.run(ctx, create.input.parse({ title: value.title, links: value.links, text: styledText(checkedText(value.text), profile.diagram) }));
    // The person writes labels by hand: the agent adds the diagram's notes in their hand next.
    return handLabels(profile.diagram) ? { ...made, summary: `${made.summary} The person writes diagram labels by hand: add its notes with hub_write_like_me (route diagram), under their blocks.` } : made;
  },
});
