/**
 * Ensemble's own web search and page reading for nodes, a beta that is off unless the owner turns it on (Node's
 * Settings › Browsing; `node.ensembleWeb`, docs/35 §5.6). These tools are the beta:
 * - the computer's `web_search`, `web_read` and `web_map`;
 * - the Hub's `hub_web_search` and `hub_read_web_page`, news included;
 * - deep research.
 * Off, a node and its crew steps search and read with their connected agent's own web tools, on the owner's subscription.
 * A node whose agent has none says so and points to the setting (packages/prompts node/10-facts-no-web). The browser
 * tools that act on sites, and the Hub's data tools (papers, quotes), stay either way.
 */
import type { Settings } from "@ensemble/shared-types";

/** The setting's name, as the owner sees it in Node. */
export const ENSEMBLE_WEB_SETTING = "Ensemble web search and reading (beta)";

/** The tools the beta adds to a node's turn. */
export const ENSEMBLE_WEB_TOOLS: ReadonlySet<string> = new Set(["web_search", "web_read", "web_map", "hub_web_search", "hub_read_web_page", "hub_deep_research"]);

/** Whether the owner turned the beta on: never unless they did. */
export const ensembleWebOn = (settings: { node?: Partial<Settings["node"]> | null } | null | undefined): boolean => settings?.node?.ensembleWeb === true;

/** A node turn's tools without the beta's while it is off. */
export function withoutEnsembleWeb<T extends { name: string }>(tools: readonly T[], on: boolean): T[] {
  return on ? [...tools] : tools.filter((tool) => !ENSEMBLE_WEB_TOOLS.has(tool.name));
}

/** Whether a coding run's owner has the beta off (`webOff` in its job's context: remote/accept.ts, workspace/assign.ts). */
export const webOffOf = (context: unknown): boolean => typeof context === "object" && context !== null && (context as { webOff?: unknown }).webOff === true;
