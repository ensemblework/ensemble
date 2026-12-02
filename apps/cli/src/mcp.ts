import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { buildServer, keyGrants } from "@ensemble/context-bridge/server";
import { createHubClient } from "@ensemble/context-bridge/hub";
import { SKILL_TOOL_NAMES } from "@ensemble/context-bridge/skills";
import { skillsRoot } from "@ensemble/skill-library/local";
import { loadConfig, loadToken, normalizeApiBase } from "./config.js";
import { resolveCliPaths } from "./paths.js";
import { localSkills } from "./skills/local.js";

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
  const grants = await keyGrants(hub);
  // The owner's skills are found and loaded from this computer's copy, kept in step in the background.
  const skills = token ? localSkills({ root: skillsRoot(paths.dataHome), apiBase, token, spaceId: grants.spaceId }) : null;
  const findSkills = grants.reached ? grants.findSkills : ((await skills?.findSkills()) ?? false);
  const tools = new Map<string, RegisteredTool>();
  const server = buildServer({ hub, canWrite: grants.canWrite, canUseApps: grants.canUseApps, apps: grants.apps, findSkills, ...(skills ? { skills } : {}), onTool: (name, tool) => tools.set(name, tool) });
  skills?.onChange((on) => {
    for (const name of SKILL_TOOL_NAMES) {
      const tool = tools.get(name);
      if (tool && tool.enabled !== on) {
        if (on) tool.enable();
        else tool.disable();
      }
    }
  });
  await server.connect(new StdioServerTransport());
  void skills?.sync();
  console.error("ensemble MCP server listening on stdio");
}
