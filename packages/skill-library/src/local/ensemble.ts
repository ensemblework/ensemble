/**
 * Ensemble's own skills as a release ships them (docs/04 §2.1): `share/skills/<name>/SKILL.md`, its
 * `references/*.md` and `manifest.json`, written by packages/prompts/scripts/generate.mjs into the CLI's
 * archives, its npm package and the sidecar. Found from where the running code is installed and read with no
 * network: nothing about them is fetched or synced.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isSkillPath } from "@ensemble/shared-types/skills";
import { ensembleCard, type SkillCard } from "../find.js";

/** manifest.json's shape (generate.mjs `SHARE_SCHEMA`); any other is not read. */
export const SHARED_SKILLS_SCHEMA = "ensemble.skills.share.v1";
const MANIFEST = "manifest.json";
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export type SharedSkillFile = { path: string; size: number; sha256: string };

/** One skill in manifest.json. `audience`: who reads it (`node`, `assistant`, `agent`). */
export type SharedSkill = {
  name: string;
  description: string;
  audience: string[];
  keywords: string[];
  /** The skill's identity: the same as the compiled module's `sha256`. */
  sha256: string;
  files: SharedSkillFile[];
};

export type SharedSkills = {
  /** The folder: `<install>/share/skills`. */
  dir: string;
  release: string;
  skills: SharedSkill[];
};

function parsed(text: string, dir: string): SharedSkills | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const manifest = value as { schema?: unknown; release?: unknown; skills?: unknown };
  if (manifest?.schema !== SHARED_SKILLS_SCHEMA || typeof manifest.release !== "string" || !Array.isArray(manifest.skills)) return null;
  const strings = (list: unknown) => (Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : []);
  const skills = manifest.skills.flatMap((row): SharedSkill[] => {
    const skill = row as Partial<SharedSkill> | null;
    if (!skill || typeof skill.name !== "string" || !NAME.test(skill.name) || typeof skill.description !== "string" || typeof skill.sha256 !== "string") return [];
    const files = (Array.isArray(skill.files) ? skill.files : []).filter(
      (file): file is SharedSkillFile => typeof file?.path === "string" && file.path !== "." && isSkillPath(file.path) && typeof file.size === "number" && typeof file.sha256 === "string",
    );
    if (!files.some((file) => file.path === "SKILL.md")) return [];
    return [{ name: skill.name, description: skill.description, audience: strings(skill.audience), keywords: strings(skill.keywords), sha256: skill.sha256, files }];
  });
  return { dir, release: manifest.release, skills };
}

/** The one place a known layout keeps its `share/skills`, from the folder the running code is in; null for any other layout. */
function layoutFolder(code: string): string | null {
  // lib/ensemble.mjs of an archive (Homebrew, Scoop, winget, the install scripts), dist/ensemble.mjs of the npm package.
  if (["lib", "dist"].includes(basename(code))) return join(dirname(code), "share", "skills");
  // The nearest src/ above decides: <sidecar>/app/src/… of a sidecar, apps/cli/src/… of a checkout (once the CLI is built),
  // and the API run from the same checkout (apps/hub-api/src/…, a runner started from source) reads that build's too.
  for (let at = code; dirname(at) !== at; at = dirname(at)) {
    if (basename(at) !== "src") continue;
    const owner = dirname(at);
    if (basename(owner) === "app") return join(dirname(owner), "share", "skills");
    if (basename(dirname(owner)) !== "apps") return null;
    if (basename(owner) === "cli") return join(owner, "share", "skills");
    if (basename(owner) === "hub-api") return join(dirname(owner), "cli", "share", "skills");
    return null;
  }
  return null;
}

/**
 * The `share/skills` folder of the install the code at `from` runs in (its `import.meta.url` or path), in its known
 * layout only: `<install>/share/skills` beside an archive's `lib/` or the npm package's `dist/`, `<sidecar>/share/skills`
 * for a sidecar's `app/src/…`, `apps/cli/share/skills` for a checkout's CLI and API. Never another folder above it, so another install's
 * skills are never picked up. Null when that folder is missing; a folder whose manifest is broken is still the answer
 * (`readSharedSkills` then reads nothing).
 */
export function sharedSkillsDir(from: string | URL): string | null {
  const code = dirname(typeof from === "string" && !from.startsWith("file:") ? from : fileURLToPath(from));
  const dir = layoutFolder(code);
  return dir && existsSync(dir) ? dir : null;
}

/** The skills in `dir` (a `share/skills` folder), from its manifest; null when it has none of this shape. */
export async function readSharedSkills(dir: string): Promise<SharedSkills | null> {
  const text = await readFile(join(dir, MANIFEST), "utf8").catch(() => null);
  return text === null ? null : parsed(text, dir);
}

/** A skill's folder in `share/skills`. */
export const sharedSkillFolder = (shared: Pick<SharedSkills, "dir">, skill: Pick<SharedSkill, "name">): string => join(shared.dir, skill.name);

/**
 * The skills of `shared` that `reader` reads (find-skill: `agent`) as find-skill cards, from their files: kind
 * `ensemble`, their references as resources, their folder so an agent opens them itself. A skill whose SKILL.md
 * is missing is left out.
 */
export async function sharedSkillCards(shared: SharedSkills, reader = "agent"): Promise<SkillCard[]> {
  const cards: SkillCard[] = [];
  for (const skill of shared.skills.filter((row) => row.audience.includes(reader))) {
    const folder = sharedSkillFolder(shared, skill);
    const text = await readFile(join(folder, "SKILL.md"), "utf8").catch(() => null);
    if (text === null) continue;
    const references = skill.files.map((file) => file.path).filter((path) => path !== "SKILL.md");
    cards.push(ensembleCard({ name: skill.name, description: skill.description, keywords: skill.keywords, body: text, references }, folder));
  }
  return cards;
}
