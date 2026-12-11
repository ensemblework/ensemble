import { z } from "zod";
import { allPlaybooks, appMap, findPlaybook, playbooksFor, type Playbook } from "../skills/index.js";
import { defineTool, ToolBlockedError, toolOk, type AnyHubTool } from "../types.js";

const MAP_LINE = "map: what lives where in Ensemble, how to find and change things, and every guide";

type Offer = { description: string; input: z.ZodObject<{ name: z.ZodEnum<[string, ...string[]]> }> };

/** The tool's description and input for these guides: each guide's name and what it covers, so the model picks from here. */
function offer(playbooks: readonly Playbook[]): Offer {
  const names = ["map", ...playbooks.map((playbook) => playbook.name)] as [string, ...string[]];
  const index = [...playbooks.map((playbook) => `${playbook.name}: ${playbook.when}`), MAP_LINE].join("\n");
  return {
    description: `How one area of Ensemble works: its steps, rules and examples, and that area's tools for the rest of this turn. Call it before work in an area you have no tools for yet (skip it when a guide for the area is already in the message).\n${index}`,
    input: z.object({ name: z.enum(names) }),
  };
}

export const howToTools = [
  defineTool({
    name: "hub_how_to",
    area: "context",
    // Every guide, for the tool catalog; a turn and an editor get `howToFor` their space instead (registry.ts).
    ...offer(allPlaybooks()),
    isWrite: false,
    risk: "low",
    async run(ctx, input) {
      if (input.name === "map") return toolOk("Loaded the map of Ensemble.", { name: "map", title: "Map of Ensemble", steps: appMap(), tools: [] });
      const playbook = findPlaybook(input.name, ctx.modules);
      if (!playbook) throw new ToolBlockedError(`The ${input.name} playbook is not available here.`, "That part of Ensemble is switched off for this space (Settings → Features).");
      return toolOk(`Loaded the ${playbook.title} playbook.`, { name: playbook.name, title: playbook.title, steps: playbook.body, tools: playbook.tools });
    },
  }),
];

const offers = new Map<string, Offer>();

/**
 * hub_how_to as a space has it: only the guides it can use (`playbooksFor`: its modules, and the tools this
 * build has) in its names and description. Built when first asked, once the tool catalog is known.
 */
export function howToFor(tool: AnyHubTool, modules?: string | null): AnyHubTool {
  const playbooks = playbooksFor(modules);
  const key = playbooks.map((playbook) => playbook.name).join(",");
  let fitted = offers.get(key);
  if (!fitted) {
    fitted = offer(playbooks);
    offers.set(key, fitted);
  }
  return { ...tool, ...fitted };
}
