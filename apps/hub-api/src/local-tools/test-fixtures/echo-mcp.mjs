// A tiny stdio MCP server for local-tools.test.ts: `echo` reads, `note` writes, and `secret` shows its environment's GREETING.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "echo", version: "1.0.0" });
server.registerTool("echo", { description: "Says the text back.", inputSchema: { text: z.string() }, annotations: { readOnlyHint: true } }, async ({ text }) => ({ content: [{ type: "text", text: `echo: ${text}` }] }));
server.registerTool("note", { description: "Writes a note.", inputSchema: { body: z.string() }, annotations: { destructiveHint: false } }, async ({ body }) => ({ content: [{ type: "text", text: `noted ${body.length} characters` }] }));
server.registerTool("greeting", { description: "Says its greeting.", inputSchema: {}, annotations: { readOnlyHint: true } }, async () => ({ content: [{ type: "text", text: process.env.GREETING ?? "none" }] }));
await server.connect(new StdioServerTransport());
