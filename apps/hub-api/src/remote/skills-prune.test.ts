/**
 * `POST /api/remote/skills/prune` (`ensemble skills prune`, docs/04 §2.3): on this computer only, it takes out the skill
 * folders an older Ensemble wrote, in the folder given or in every folder its runs used, and refuses anything else.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import Fastify from "fastify";

process.env.DATABASE_URL ??= "postgresql://ensemble:unused@127.0.0.1:1/ensemble_desktop";
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "ensemble-prune-route-")));
process.env.ENSEMBLE_REMOTE_STATE_DIR = join(scratch, "state");
after(() => rmSync(scratch, { recursive: true, force: true }));
const { remoteRoutes } = await import("./routes.js");

/** A folder with one skill folder an older release wrote, and its record. */
function leftover(folder: string) {
  const text = "---\nname: ensemble-planning\n---\n\nPlan.\n";
  mkdirSync(join(folder, ".agents/skills/ensemble-planning"), { recursive: true });
  writeFileSync(join(folder, ".agents/skills/ensemble-planning/SKILL.md"), text);
  mkdirSync(join(folder, ".ensemble"), { recursive: true });
  writeFileSync(join(folder, ".ensemble/skills.json"), JSON.stringify({ schema: "ensemble.skills.v1", folders: { ".agents/skills": { "ensemble-planning": createHash("sha256").update(text).digest("hex") } } }));
}

test("prune takes out an older release's skill folders in the folder given or in every run's folder, on this computer only", async () => {
  const given = join(scratch, "given");
  const known = join(scratch, "known");
  leftover(given);
  leftover(known);
  const app = Fastify();
  app.decorate("prisma", { workspaceJob: { findMany: async () => [{ repoPath: known }] } } as never);
  await app.register(remoteRoutes);
  const prune = (payload: unknown, remoteAddress = "127.0.0.1") => app.inject({ method: "POST", url: "/api/remote/skills/prune", payload: payload as object, remoteAddress });

  assert.equal((await prune({}, "10.0.0.2")).statusCode, 403, "never from another computer");
  assert.ok(existsSync(join(known, ".agents")));
  const one = await prune({ path: given });
  assert.equal(one.statusCode, 200, one.body);
  assert.deepEqual(one.json().folders.map((row: { folder: string; removed: string[] }) => [row.folder, row.removed]), [[given, [".agents/skills/ensemble-planning"]]]);
  assert.ok(!existsSync(join(given, ".agents")) && existsSync(join(known, ".agents")), "only the folder given");
  assert.deepEqual((await prune({ path: given })).json().folders, [], "nothing left there");
  const all = await prune({});
  assert.deepEqual(all.json().folders.map((row: { folder: string }) => row.folder), [known]);
  assert.ok(!existsSync(join(known, ".agents")));
  assert.equal((await prune({ path: join(scratch, "missing") })).statusCode, 400);
  assert.equal((await prune({ path: "" })).statusCode >= 400, true, "a path must name something");
  await app.close();
});
