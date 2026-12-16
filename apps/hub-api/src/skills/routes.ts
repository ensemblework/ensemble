/**
 * The skills manifest and bodies a computer keeps its local copy by, for an editor key (`ensemble mcp`)
 * and for the computer's own runtime (docs/26 §3.1); and find-skill for the hosted `/mcp`
 * (docs/CONTEXT_BRIDGE.md §5.6). All reads but one, owner-only (sharing/policy.ts lists none of them):
 * `ensemble skills add` adds library skills the CLI read on its computer, with a key that may make changes.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { FIND_LIMIT_MAX } from "@ensemble/skill-library";
import { env } from "../config.js";
import { bridgeAuthRejected, bridgeWriteRejected } from "../bridge/auth.js";
import { addLibrarySkills, LIBRARY_ITEMS_MAX, LIBRARY_REQUEST_BYTES_MAX } from "./library.js";
import { keyNameOf } from "../bridge/write-routes.js";
import { ownDevice } from "../devices/routes.js";
import { hostedFind, hostedLoad } from "./find.js";
import { FIND_SKILLS_OFF, findSkillsOn, keyScopes, manifestTag, ownedScopes, skillBody, skillManifest, tagMatches, type ManifestScope } from "./manifest.js";
import { recordComputerUses, UsesReport } from "./uses.js";

/** A report of up to `USES_REPORT_MAX` skills fits well inside this. */
const USES_REQUEST_BYTES_MAX = 128 * 1024;

/** One computer's skill counts (skills/uses.ts), for the credential's spaces with Skills on. */
const reportUses = (app: FastifyInstance, request: FastifyRequest, scopes: readonly ManifestScope[]) =>
  recordComputerUses(app.prisma, scopes.filter((scope) => scope.skills).map((scope) => scope.id), UsesReport.parse(request.body));

/** A `304` from the spaces alone (`manifestTag`): the skills are read only when something changed. */
async function sendManifest(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, scopes: readonly ManifestScope[]) {
  const etag = manifestTag(scopes);
  reply.header("etag", `"${etag}"`).header("cache-control", "private, no-cache");
  if (tagMatches(request.headers["if-none-match"], etag)) return reply.code(304).send();
  return skillManifest(app.prisma, scopes);
}

async function sendBody(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, scopes: readonly ManifestScope[]) {
  const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
  const found = await skillBody(app.prisma, scopes.filter((scope) => scope.skills).map((scope) => scope.id), id);
  if (!found) return reply.code(404).send({ error: "Skill not found." });
  reply.header("etag", `"${found.sha256}"`).header("cache-control", "private, no-cache");
  if (tagMatches(request.headers["if-none-match"], found.sha256)) return reply.code(304).send();
  return reply.type("text/markdown; charset=utf-8").send(found.body);
}

const FindQuery = z.object({
  task: z.string().trim().min(1).max(2000),
  repo: z.string().trim().max(200).optional(),
  /** A JSON array of paths, or one path per line. */
  files: z.string().max(20_000).optional(),
  kinds: z.string().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(FIND_LIMIT_MAX).optional(),
});

function pathsOf(value: string | undefined): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === "string").slice(0, 50);
  } catch {
    // One path per line.
  }
  return value.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 50);
}

/** Read with an editor's key (bridge auth, as bridge/routes.ts). */
export async function bridgeSkillRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", async (request, reply) => {
    const message = bridgeAuthRejected(request.authVia, env.ENSEMBLE_INTERNAL_TOKEN);
    if (message) return reply.code(401).send({ error: message });
  });

  app.get("/api/bridge/skills/manifest", async (request, reply) => sendManifest(app, request, reply, await keyScopes(app.prisma, request)));

  app.get("/api/bridge/skills/:id/body", async (request, reply) => sendBody(app, request, reply, await keyScopes(app.prisma, request)));

  /** `ensemble mcp`'s counts after a sync (docs/04 §2.4): a read-only key reports them too, as they are its own use. */
  app.post("/api/bridge/skills/usage", { bodyLimit: USES_REQUEST_BYTES_MAX }, async (request) => reportUses(app, request, await keyScopes(app.prisma, request)));

  app.get("/api/bridge/skills/find", async (request, reply) => {
    if (!(await findSkillsOn(app.prisma, request.userId))) return reply.code(403).send({ error: FIND_SKILLS_OFF });
    const query = FindQuery.parse(request.query);
    const kinds = (query.kinds ?? "").split(",").map((kind) => kind.trim()).filter((kind): kind is "learned" | "library" | "ensemble" => kind === "learned" || kind === "library" || kind === "ensemble");
    return hostedFind(app.prisma, request.userId, { task: query.task, repo: query.repo, files: pathsOf(query.files), kinds, limit: query.limit });
  });

  /**
   * `ensemble skills add` (docs/26 §2.2): skills the CLI read from their source on the person's computer
   * (private repositories with the computer's own GitHub credentials, never sent here), added to the
   * key's space as the Skills page adds them: `{items: [{body, source, license?, name?}]}`.
   */
  app.post("/api/bridge/write/skills", { bodyLimit: LIBRARY_REQUEST_BYTES_MAX }, async (request, reply) => {
    const refused = bridgeWriteRejected(request);
    if (refused) return reply.code(403).send({ error: refused });
    const { items } = z.object({ items: z.array(z.unknown()).min(1).max(LIBRARY_ITEMS_MAX, `Add at most ${LIBRARY_ITEMS_MAX} skills at a time.`) }).parse(request.body);
    // Logged as the other bridge writes are: an agent, with the key's name.
    return addLibrarySkills(app.prisma, { spaceId: request.userId, actor: "agent", key: await keyNameOf(app.prisma, request) }, items);
  });

  app.get("/api/bridge/skills/:id/load", async (request, reply) => {
    if (!(await findSkillsOn(app.prisma, request.userId))) return reply.code(403).send({ error: FIND_SKILLS_OFF });
    const { id } = z.object({ id: z.string().trim().min(1).max(200) }).parse(request.params);
    const { resource } = z.object({ resource: z.string().trim().min(1).max(1024).optional() }).parse(request.query);
    const loaded = await hostedLoad(app.prisma, request.userId, id, resource);
    if (!loaded) return reply.code(404).send({ error: "No enabled skill has that id or name here. Call ensemble_find_skill and use an id it returns." });
    if ("error" in loaded) return reply.code(404).send(loaded);
    return loaded;
  });
}

/** Read by the paired computer's runtime (device token): every space its account owns. */
export async function deviceSkillRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/devices/self/skills/manifest", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    return sendManifest(app, request, reply, await ownedScopes(app.prisma, device.userId));
  });

  app.get("/api/devices/self/skills/:id/body", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    return sendBody(app, request, reply, await ownedScopes(app.prisma, device.userId));
  });

  /** The runtime's counts after a sync (docs/04 §2.4), up to `USES_REPORT_MAX` skills. */
  app.post("/api/devices/self/skills/usage", { bodyLimit: USES_REQUEST_BYTES_MAX }, async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    return reportUses(app, request, await ownedScopes(app.prisma, device.userId));
  });
}
