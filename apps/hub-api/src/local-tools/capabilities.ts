/**
 * What this computer tells the web about its local MCP servers (store.ts), with its heartbeat: that it answers
 * `localmcp.request` (`localMcp`), and each server's id, name, status and tools (`localMcpServers`). Never a
 * command, a folder or an environment. Past LOCAL_REPORT_CHARS, schemas are left out (each tool says so) so the
 * heartbeat stays small.
 */
import { LOCAL_MCP_API, type LocalMcpServer } from "@ensemble/shared-types";
import { loadLocalServers, type LocalServerRecord } from "./store.js";

/** The most the servers take of a heartbeat, as JSON. */
export const LOCAL_REPORT_CHARS = 200_000;

export function reportedServer(row: LocalServerRecord): LocalMcpServer {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    ...(row.error ? { error: row.error } : {}),
    tools: row.tools,
    ...(row.more ? { more: row.more } : {}),
    ...(row.checkedAt ? { checkedAt: row.checkedAt } : {}),
  };
}

export function localToolCapabilities(servers: readonly LocalServerRecord[] = loadLocalServers()): { localMcp: number; localMcpServers: LocalMcpServer[] } {
  let report = servers.map(reportedServer);
  if (JSON.stringify(report).length > LOCAL_REPORT_CHARS) {
    report = report.map((server) => ({ ...server, tools: server.tools.map((tool) => ({ ...tool, inputSchema: { type: "object" }, schemaCut: true })) }));
  }
  return { localMcp: LOCAL_MCP_API, localMcpServers: report };
}
