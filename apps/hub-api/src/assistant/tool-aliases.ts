/**
 * A tool called by another name (docs/11 §4): models that also know Ensemble's Context Bridge
 * (`ensemble_context`, `ensemble_read`, `ensemble_act`…) or that write a namespace before the name
 * (`functions.hub_list_tasks`, `mcp__ensemble__ensemble_search`) reach the tool of this turn that does
 * the same thing. Only a tool the turn offers can be reached, so nothing becomes callable that was not.
 */

type Requested = { id: string; name: string; arguments: string };

/** What a Context Bridge tool is called here, and how its input reads as that tool's. */
type Alias = { to: string; input?: (given: Record<string, unknown>) => Record<string, unknown> };

const asItem = (given: Record<string, unknown>): Record<string, unknown> => {
  const { ref, task, ...rest } = given;
  const item = given.item ?? ref ?? task;
  return item === undefined ? rest : { ...rest, item };
};

/** The bridge's tools (bridge/service.ts, apps/context-bridge) by the tool that does the same in a turn. */
const BRIDGE: Record<string, Alias | ((given: Record<string, unknown>) => Alias)> = {
  ensemble_brief: (given) =>
    given.task || given.item || given.ref
      ? { to: "hub_item_context", input: (input) => asItem({ item: input.task ?? input.item ?? input.ref }) }
      : typeof given.query === "string" && given.query.trim()
        ? { to: "hub_search_work", input: (input) => ({ query: input.query }) }
        : { to: "" },
  ensemble_context: { to: "hub_item_context", input: asItem },
  ensemble_read: { to: "hub_item_context", input: asItem },
  ensemble_search: { to: "hub_search_work" },
  ensemble_tasks: { to: "hub_list_tasks" },
  ensemble_people: { to: "hub_list_people" },
  ensemble_projects: { to: "hub_list_projects" },
  ensemble_repos: { to: "hub_list_repos" },
  ensemble_deliverables: { to: "hub_list_deliverables" },
  ensemble_meetings: { to: "hub_list_events" },
  ensemble_files: { to: "hub_list_files" },
  ensemble_get_file: { to: "hub_view_file" },
  ensemble_skills: { to: "hub_list_skills" },
  ensemble_diagrams: { to: "hub_list_diagrams" },
  ensemble_plots: { to: "hub_list_plots" },
  ensemble_decisions: { to: "hub_list_approvals" },
  // ensemble_docs searches the public documentation by words; no tool of a turn does that (hub_how_to loads a guide by name), so it has no alias.
  ensemble_update_task: { to: "hub_update_task" },
  ensemble_create_task: { to: "hub_create_tasks", input: (given) => (Array.isArray(given.tasks) ? given : { tasks: [given] }) },
  // The bridge's general door: its `action` is a tool of this turn, its `input` that tool's input.
  ensemble_act: (given) => ({ to: typeof given.action === "string" ? given.action : "", input: (input) => (input.input && typeof input.input === "object" && !Array.isArray(input.input) ? (input.input as Record<string, unknown>) : {}) }),
};

/** The name without a namespace, in the tools' own form. */
export function plainToolName(name: string): string {
  return name
    .trim()
    .replace(/^(?:functions|default_api|tools?)[.:]/i, "")
    // A server's prefix, Ensemble's by any name it has in the turn (mcp__ensemble__, mcp__ensemble_run__).
    .replace(/^mcp__[a-z0-9_-]+?__/i, "")
    .replace(/^(?:ensemble|hub)[.:/]/i, "")
    .replace(/[\s-]+/g, "_")
    .toLowerCase();
}

function parsedArguments(raw: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(raw || "{}") as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The call as the turn's own tool, when `requested.name` is not one but plainly means one it offers, with a
 * note for the model; else the call unchanged.
 */
export function resolveToolCall(requested: Requested, offered: ReadonlyMap<string, unknown>): { requested: Requested; note?: string } {
  if (offered.has(requested.name)) return { requested };
  const plain = plainToolName(requested.name);
  if (offered.has(plain)) return { requested: { ...requested, name: plain } };
  const entry = BRIDGE[plain];
  if (!entry) return { requested };
  const given = parsedArguments(requested.arguments);
  if (!given) return { requested };
  const alias = typeof entry === "function" ? entry(given) : entry;
  const name = plainToolName(alias.to);
  if (!name || !offered.has(name)) return { requested };
  const input = alias.input ? alias.input(given) : given;
  return {
    requested: { ...requested, name, arguments: JSON.stringify(input) },
    note: `${requested.name} is the Context Bridge's name; here it is ${name}, which ran instead. Call ${name} directly next time.`,
  };
}

const words = (name: string) => new Set(plainToolName(name).split("_").filter((word) => word && !["hub", "node", "ensemble", "browser"].includes(word)));

/** What to say for a tool the turn does not have: the Context Bridge's equivalent, or the closest names offered. */
export function unknownToolHint(name: string, offered: Iterable<string>): string | null {
  const plain = plainToolName(name);
  if (plain === "ensemble_brief") return "Your task and its context are in your instructions; for a record's context call hub_item_context with its ensemble:// ref, or find work with hub_search_work.";
  const wanted = words(name);
  if (!wanted.size) return null;
  const scored = [...offered]
    .map((candidate) => {
      const have = words(candidate);
      const shared = [...wanted].filter((word) => have.has(word)).length;
      return { candidate, score: shared / Math.max(wanted.size, have.size) };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.candidate.localeCompare(b.candidate))
    .slice(0, 3)
    .map((row) => row.candidate);
  return scored.length ? `The closest tools you have: ${scored.join(", ")}.` : null;
}
