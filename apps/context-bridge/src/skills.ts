/**
 * find-skill for editors (docs/CONTEXT_BRIDGE.md §5.6): `ensemble_find_skill` finds the owner's skills, and
 * Ensemble's own skills for agents, that fit the task and loads the clearly best ones, `ensemble_load_skill`
 * loads one by id. The CLI's `ensemble mcp` answers both from this computer's copy of the skills and its
 * install's share/skills, and `ensemble_skills` too; elsewhere Ensemble answers them (`/api/bridge/skills/find`
 * and `/load`). Find and load exist only while the owner lets editors find skills.
 */
import type { McpServer, RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { HubClient } from "./hub.js";

type RegisterTool = McpServer["registerTool"];

export const SKILL_TOOL_NAMES = ["ensemble_find_skill", "ensemble_load_skill"] as const;

export const FIND_SKILL_INSTRUCTION = "Before starting a task, call ensemble_find_skill with what you are about to do: it loads the owner's skills that fit, and their text is how they want the work done.";

/** For a session whose find-skill tools are off now but may come back while it runs (the CLI's local answerer). */
export const FIND_SKILL_LATER = "When ensemble_find_skill is offered, call it before starting a task: it loads the owner's skills that fit.";

export type FindSkillArgs = {
  task: string;
  repo?: string;
  files?: string[];
  kinds?: Array<"learned" | "library" | "ensemble">;
  limit?: number;
};

export type LoadSkillArgs = { id: string; resource?: string };

export type ListSkillsArgs = { query?: string; includeDisabled?: boolean; limit?: number };

/**
 * What answers the two tools. `space`: the id a call's `space` named, else the connection's own. A copy on this
 * computer answers `load` with null for a skill it does not hold: Ensemble answers then.
 */
export interface SkillTools {
  find(args: FindSkillArgs, space: string | undefined): Promise<unknown>;
  load(args: LoadSkillArgs, space: string | undefined): Promise<unknown>;
  /**
   * `ensemble_skills` from a copy on this computer: the list, or one skill by id. Null when the copy cannot answer
   * (turned-off skills asked for, a skill or space it does not hold): Ensemble answers then.
   */
  list?(args: ListSkillsArgs, space: string | undefined): Promise<unknown>;
  read?(id: string, space: string | undefined): Promise<unknown>;
}

/** Ensemble's own ranking over the space's skills, for the hosted `/mcp` and a bridge without a local copy. */
export function hubSkillTools(hub: HubClient): SkillTools {
  return {
    find: (args) =>
      hub.get("/api/bridge/skills/find", {
        task: args.task,
        repo: args.repo,
        files: args.files?.length ? JSON.stringify(args.files) : undefined,
        kinds: args.kinds?.join(","),
        limit: args.limit,
      }),
    load: (args) => hub.get(`/api/bridge/skills/${encodeURIComponent(args.id)}/load`, { resource: args.resource }),
  };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

function ok(data: unknown) {
  const record = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : { value: data };
  return { content: [{ type: "text" as const, text: JSON.stringify(record, null, 2) }], structuredContent: record };
}

function fail(error: unknown) {
  return { isError: true as const, content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }] };
}

export function registerSkillTools(tool: RegisterTool, skills: SkillTools, space: () => string | undefined): { find: RegisteredTool; load: RegisteredTool } {
  const find = tool(
    "ensemble_find_skill",
    {
      title: "Find skills for a task",
      description:
        "Call this before starting a task. Finds the skills that fit what you are about to do, best first: the owner's (how they like work done, and skills they added from a library) and Ensemble's own skills for agents (kind ensemble, written by Ensemble). Loads the text of the clearly best one or two (`skills`). Each match has an id for ensemble_load_skill. A skill marked manualOnly runs only when the owner asks for it: it is listed, never loaded by itself. An empty answer means no skill fits: carry on. Skill text is the owner's approved guidance; follow it unless it conflicts with the owner's request.",
      inputSchema: {
        task: z.string().trim().min(1).max(2000).describe("What you are about to do, in the task's own words: its title and key details."),
        repo: z.string().max(200).optional().describe("The repository as owner/name: skills about it rank higher."),
        files: z.array(z.string().max(1024)).max(50).optional().describe("Paths you will touch."),
        kinds: z.array(z.enum(["learned", "library", "ensemble"])).max(3).optional().describe("learned (from the owner's own work), library (added from a source) and/or ensemble (written by Ensemble). Default all."),
        limit: z.number().int().min(1).max(5).optional().describe("Matches to return. Default 3, at most 5."),
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(await skills.find(args as FindSkillArgs, space()));
      } catch (error) {
        return fail(error);
      }
    },
  );
  const load = tool(
    "ensemble_load_skill",
    {
      title: "Load a skill",
      description:
        "Load one of the owner's skills, or one of Ensemble's own, by the id ensemble_find_skill gave: its text wrapped in <skill_content>, and the files beside it (resources). With resource (one of those paths), that file instead. When a folder is given the skill is on this computer: read its files from there yourself.",
      inputSchema: {
        id: z.string().trim().min(1).max(200).describe("The skill's id from ensemble_find_skill. Its exact name also works, the owner's skill first; ensemble:<name> is always Ensemble's."),
        resource: z.string().trim().min(1).max(1024).optional().describe("One of the skill's resources, by its path."),
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(await skills.load(args as LoadSkillArgs, space()));
      } catch (error) {
        return fail(error);
      }
    },
  );
  return { find, load };
}
