/**
 * A crew lead's tools (docs/35 §6.1): in a crew with at least one member, its lead coordinates and the
 * members work. Its turns there (a conversation turn, its plan's report and re-plan turns) keep the
 * coordination tools (node_assign, node_plan, node_plan_revise, node_crew_add, node_crew_rules), its memory, skills, the
 * overview of its owner's nodes and the files it is shown, and read-only computer files; Ensemble's own
 * tools come for reading, and for writing only on the owner's board (tasks and reminders); web search stays. It has no
 * computer writes or browser, no coding sessions, helpers, own background work, routines or secrets, and
 * on the owner's AI plan none of the agent's own shell or files. A plan of its never gives it build,
 * writing, check or review steps (node/plan-contract.ts `selfWorkProblems`). The heuristics switch
 * `crew.leadHands` (node/heuristics.ts) turns this off ("full"). DMs, rooms with people and nodes outside
 * a crew are unchanged. Pure: node/brain.ts and node/instructions.ts decide with it.
 */
import type { AssistantToolArea } from "@ensemble/shared-types";
import type { CrewRules } from "./heuristics.js";

/** The node tools a coordinating lead keeps; every other node tool is left out of its turns. */
export const LEAD_NODE_TOOLS: ReadonlySet<string> = new Set([
  "node_assign",
  "node_plan",
  "node_plan_revise",
  "node_crew_add",
  "node_remember",
  "node_skill",
  "node_overview",
  "node_show",
  "node_computer_files",
  "node_answer_question",
  "node_crew_rules",
]);

/** Ensemble's tools a coordinating lead may write with: the owner's board and reminders. Reads are always offered. */
export const LEAD_WRITE_AREAS: readonly AssistantToolArea[] = ["tasks", "reminders"];

/** Tools only a coordinating lead is offered: elsewhere a delegation goes through node_delegate or node_plan. */
export const LEAD_ONLY_TOOLS: ReadonlySet<string> = new Set(["node_assign"]);

/** Tools a coordinating lead hands work over with instead (node_delegate stays for DMs and rooms). */
export const NOT_FOR_LEADS: ReadonlySet<string> = new Set(["node_delegate"]);

export type LeadSituation = {
  roomKind: string;
  /** The room's leads (node/store.ts roomSettings). */
  leadNodeIds: readonly string[];
  /** Node members of the room that can take work (active, not helpers: node/crew.ts `workingNodes`), the lead included. */
  memberNodeIds: ReadonlyArray<string | null>;
  nodeId: string;
  /** A plan step's turn, or a helper's: never a lead's. */
  step: boolean;
  helper: boolean;
  rules: Pick<CrewRules, "leadHands">;
};

/** Whether this turn is a crew lead's that coordinates: it leads this crew, the crew has another node, and `crew.leadHands` is read. */
export function coordinates(situation: LeadSituation): boolean {
  if (situation.roomKind !== "crew" || situation.step || situation.helper || situation.rules.leadHands !== "read") return false;
  if (!situation.leadNodeIds.includes(situation.nodeId)) return false;
  return situation.memberNodeIds.some((id) => id && id !== situation.nodeId);
}

/** The node tools a turn is offered: a coordinating lead's own set; anyone else, everything but the lead-only tools. */
export function tierTools<T extends { name: string }>(tools: readonly T[], coordinating: boolean): T[] {
  return coordinating ? tools.filter((tool) => LEAD_NODE_TOOLS.has(tool.name) && !NOT_FOR_LEADS.has(tool.name)) : tools.filter((tool) => !LEAD_ONLY_TOOLS.has(tool.name));
}

/** The write areas a turn's Ensemble tools keep: a coordinating lead's are the board's, within what its owner allows. */
export function leadWriteAreas(allowed: readonly AssistantToolArea[], coordinating: boolean): AssistantToolArea[] {
  return coordinating ? allowed.filter((area) => LEAD_WRITE_AREAS.includes(area)) : [...allowed];
}
