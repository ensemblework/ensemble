import { parseDiagram, patchDiagram } from "@ensemble/block-diagrams";
import type { DiagramHabits } from "@ensemble/drawing";
import { hasModule } from "@ensemble/shared-types/modules";
import { defineTool } from "../types.js";
import { diagramTools } from "./diagrams.js";
import { profileOf } from "./write-like-me.js";

// "Draw this like me" (docs/stylus-drawing-build.md D6): a block diagram created the way the person draws, from the
// diagram habits in their style profile: the ones the person set on Settings › Handwriting, and the ones learned from
// diagrams they made themselves (drawings/diagram-habits.ts). A set habit wins; one neither set nor learned is left
// as the diagram text says. Only when the person asks for it, and always held for their confirmation, as writing in
// their hand is. Colours stay as the diagram text has them (docs/22).

const create = diagramTools.find((tool) => tool.name === "hub_create_diagram")!;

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
    "Create a block diagram the way the person draws, only when they ask for that (\"like I draw\", \"in my style\"): the same input as hub_create_diagram (validate the text first), drawn with the habits they set on Settings › Handwriting or that Ensemble learned from diagrams they made (layout direction, edge curve, the shape of plain blocks). Always waits for the person to confirm. Labels stay typed; add handwritten notes afterwards with hub_write_like_me.",
  input: create.input,
  isWrite: true,
  risk: "low",
  undoable: true,
  alwaysHold: true,
  async prepare(ctx, value) {
    if (!hasModule(ctx.modules ?? null, "diagrams")) throw new Error("Diagrams are turned off in this space.");
    const profile = await profileOf(ctx, ctx.prisma);
    if (!described(profile.diagram)) {
      throw new Error("Ensemble does not know how the person draws diagrams yet: none set on Settings › Handwriting, and none learned from diagrams they made. Use hub_create_diagram, or ask them to set it.");
    }
    return value;
  },
  async preview(ctx, value) {
    const profile = await profileOf(ctx, ctx.prisma);
    const links = value.links?.length ? ` linked to ${value.links.length} item${value.links.length === 1 ? "" : "s"}` : "";
    return `Create diagram “${value.title}”${links} the way you draw: ${described(profile.diagram)}.`;
  },
  async run(ctx, value) {
    const profile = await profileOf(ctx, ctx.tx ?? ctx.prisma);
    const made = await create.run(ctx, { ...value, text: styledText(value.text, profile.diagram) });
    // The person writes labels by hand: the agent adds the diagram's notes in their hand next.
    return handLabels(profile.diagram) ? { ...made, summary: `${made.summary} The person writes diagram labels by hand: add its notes with hub_write_like_me (route diagram), under their blocks.` } : made;
  },
});
