import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { McpServer, RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { buildServer, keyGrants } from "@ensemble/context-bridge/server";
import { createHubClient, type HubClient } from "@ensemble/context-bridge/hub";
import { SKILL_TOOL_NAMES } from "@ensemble/context-bridge/skills";
import { skillsRoot } from "@ensemble/skill-library/local";
import { loadConfig, loadToken, normalizeApiBase } from "./config.js";
import { resolveCliPaths } from "./paths.js";
import { listLocalServers, registerLocalTools } from "./local-mcp.js";
import { runningRunner } from "./sidecar.js";
import { localSkills, type Live, type LocalSkills, type LocalSkillsOptions } from "./skills/local.js";

/**
 * The MCP server `ensemble mcp` runs: the Context Bridge over Ensemble with this key, with find-skill and
 * `ensemble_skills` answered from this computer's copy of the skills. The copy is synced in the background when
 * it is not fresh and looked at every few minutes, and the two find-skill tools come and go with the owner's
 * switch while the session runs. `live`: what Ensemble's `whoami` said just now about the switch and the key.
 */
export async function buildMcp(input: { hub: HubClient; dataHome: string; apiBase: string; token: string | null; skills?: Partial<LocalSkillsOptions>; checkMs?: number }): Promise<{ server: McpServer; skills: LocalSkills | null; stop: () => void; live: Live }> {
  const grants = await keyGrants(input.hub);
  const skills = input.token ? localSkills({ root: skillsRoot(input.dataHome), apiBase: input.apiBase, token: input.token, spaceId: grants.spaceId, ...input.skills }) : null;
  const findSkills = grants.reached ? grants.findSkills : ((await skills?.findSkills()) ?? false);
  const tools = new Map<string, RegisteredTool>();
  const server = buildServer({ hub: input.hub, canWrite: grants.canWrite, canUseApps: grants.canUseApps, apps: grants.apps, findSkills, ...(skills ? { skills, skillCatalog: skills } : {}), onTool: (name, tool) => tools.set(name, tool) });
  skills?.onChange((on) => {
    for (const name of SKILL_TOOL_NAMES) {
      const tool = tools.get(name);
      if (tool && tool.enabled !== on) {
        if (on) tool.enable();
        else tool.disable();
      }
    }
  });
  const stop = skills ? skills.watch(input.checkMs) : () => undefined;
  return { server, skills, stop, live: { ...(grants.reached ? { findSkills: grants.findSkills } : {}), ...(grants.refused ? { refused: true } : {}) } };
}

export async function runMcp(input: { api?: string } = {}): Promise<void> {
  const paths = resolveCliPaths();
  const config = await loadConfig(paths);
  const token = await loadToken(paths);
  const apiBase = normalizeApiBase(input.api || config.apiBase);
  const auth = token ? ({ kind: "bearer" as const, token }) : ({ kind: "missing" as const, message: "Run `ensemble login` first." });
  const hub = createHubClient({
    hubUrl: apiBase,
    auth,
    httpHost: "127.0.0.1",
    httpPort: 0,
    httpToken: null,
  });
  const { server, skills, live } = await buildMcp({ hub, dataHome: paths.dataHome, apiBase, token });
  // This computer's local MCP servers (`ensemble mcp add`), called here through its running Ensemble: offered when it
  // has any as this starts (an editor restarts its MCP servers to see one added later).
  const runner = await runningRunner(paths).catch(() => null);
  if (runner && (await listLocalServers(runner).catch(() => [])).length) registerLocalTools(server, () => runningRunner(paths).catch(() => null));
  await server.connect(new StdioServerTransport());
  void skills?.start(live);
  console.error("ensemble MCP server listening on stdio");
}
