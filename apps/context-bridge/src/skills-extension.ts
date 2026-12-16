/**
 * The MCP skills extension (`io.modelcontextprotocol/skills`, SEP-2640; docs/CONTEXT_BRIDGE.md §5.6) for hosts that
 * support it: `skills/list` and `skills/get` give each skill's `skill://` address, front matter and files with their
 * SHA-256, and `resources/read` gives the files. `ensemble_find_skill` stays the main path: the extension only lets
 * a host that lists MCP skills show the same ones, from the same copy. Served on the 2025-11-25 protocol as the
 * extension's backport: no `ttlMs`, `cacheScope` or `resultType` in the answers.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ServedSkill } from "@ensemble/skill-library/local";

export const SKILLS_EXTENSION = "io.modelcontextprotocol/skills";

/** Skills in one `skills/list` page; a skill's files are never split across pages. */
export const SKILLS_PAGE = 100;

/** What the extension serves: the skills as they are now, none while the owner does not let editors find skills. */
export interface SkillCatalog {
  served(): Promise<readonly ServedSkill[]>;
}

type Resource = { uri: string; digest: string; size: number };
type Entry = { uri: string; frontmatter: Record<string, unknown>; resources: Resource[] };

/** A skill file's address: `skill://<skill path>/<file path>`, each part percent-encoded, as a URL reads it back. */
export function skillUri(skill: Pick<ServedSkill, "path">, file: string): string {
  const parts = [...skill.path.split("/"), ...file.split("/")].map((part) => encodeURIComponent(part));
  return new URL(`skill://${parts.join("/")}`).href;
}

function entryOf(skill: ServedSkill): Entry {
  return {
    uri: skillUri(skill, "SKILL.md"),
    frontmatter: { ...skill.frontmatter },
    resources: skill.files.map((file) => ({ uri: skillUri(skill, file.path), digest: `sha256:${file.sha256}`, size: file.bytes.byteLength })),
  };
}

const Meta = z.object({ _meta: z.record(z.unknown()).optional() }).passthrough();
const ListSkillsRequest = z.object({ method: z.literal("skills/list"), params: Meta.extend({ cursor: z.string().optional() }).optional() });
const GetSkillRequest = z.object({ method: z.literal("skills/get"), params: Meta.extend({ uri: z.string() }) });

function pageOf(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const at = /^[0-9]{1,6}$/.test(cursor) ? Number(cursor) : NaN;
  if (!Number.isInteger(at)) throw new McpError(ErrorCode.InvalidParams, "Unknown cursor for skills/list.");
  return at;
}

function decoded(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Declares the extension and answers it from `catalog`. Call before the server connects: capabilities are fixed then.
 * Every request reads the catalog again, so a skill changed or the switch turned off shows at once.
 */
export function serveSkillsExtension(server: McpServer, catalog: SkillCatalog): void {
  server.server.registerCapabilities({ extensions: { [SKILLS_EXTENSION]: {} } });

  const files = async () => {
    const skills = await catalog.served();
    const byUri = new Map<string, { skill: ServedSkill; file: ServedSkill["files"][number] }>();
    for (const skill of skills) for (const file of skill.files) byUri.set(skillUri(skill, file.path), { skill, file });
    return { skills, byUri };
  };

  server.server.setRequestHandler(ListSkillsRequest, async (request) => {
    const from = pageOf(request.params?.cursor);
    const skills = await catalog.served();
    const page = skills.slice(from, from + SKILLS_PAGE).map(entryOf);
    const next = from + SKILLS_PAGE < skills.length ? { nextCursor: String(from + SKILLS_PAGE) } : {};
    return { skills: page, ...next };
  });

  server.server.setRequestHandler(GetSkillRequest, async (request) => {
    const { skills } = await files();
    let wanted: string;
    try {
      wanted = new URL(request.params.uri).href;
    } catch {
      throw new McpError(ErrorCode.InvalidParams, `Unknown skill: ${request.params.uri}`);
    }
    const skill = skills.find((row) => skillUri(row, "SKILL.md") === wanted);
    if (!skill) throw new McpError(ErrorCode.InvalidParams, `Unknown skill: ${request.params.uri}`);
    return { skill: entryOf(skill) };
  });

  // Every file of every skill is readable; only each SKILL.md is listed, named and described as its front matter says.
  server.registerResource(
    "skill-file",
    new ResourceTemplate("skill://{+path}", {
      list: async () => ({
        resources: (await catalog.served()).map((skill) => ({
          uri: skillUri(skill, "SKILL.md"),
          name: skill.name,
          ...(typeof skill.frontmatter.description === "string" ? { description: skill.frontmatter.description } : {}),
          mimeType: "text/markdown",
        })),
      }),
    }),
    { description: "A skill's files (the MCP skills extension): skill://<kind>/<name>/SKILL.md and the files beside it.", mimeType: "text/markdown" },
    async (uri) => {
      const found = (await files()).byUri.get(uri.href);
      if (!found) throw new McpError(ErrorCode.InvalidParams, `Resource ${uri.href} not found`);
      const { file } = found;
      const text = file.mimeType.startsWith("text/") || file.mimeType.endsWith("json") || file.mimeType.endsWith("yaml") ? decoded(file.bytes) : null;
      return {
        contents: [
          text === null
            ? { uri: uri.href, mimeType: file.mimeType, blob: Buffer.from(file.bytes).toString("base64") }
            : { uri: uri.href, mimeType: file.mimeType, text },
        ],
      };
    },
  );
}
