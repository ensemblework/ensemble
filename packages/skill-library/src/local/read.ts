/**
 * Reading the local copy: the skills of one space as find-skill cards, a body, one of a library
 * skill's files, and how often each was used here (`usage.json`). No network.
 */
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { catalogSkill, CATALOG_CATEGORIES } from "../catalog.js";
import { skillContent, skillFinder, type LoadedSkill, type SkillCard, type SkillFinder } from "../find.js";
import { frontMatterValue } from "../rank.js";
import { manualOnlyIn } from "../skill-md.js";
import { INDEX_FILE, readJson, STORE_SCHEMA, USAGE_FILE, writeJsonInStore, type LocalCredential, type LocalIndex, type LocalSkill, type LocalSpace, type LocalUsage } from "./store.js";
import { readLocalSpaces } from "./sync.js";

/** One file of a skill answered as text, at most this many characters. */
export const RESOURCE_CHARS = 200_000;

export type LocalCopy = {
  root: string;
  index: LocalIndex | null;
  spaces: ReadonlyMap<string, LocalSpace>;
  /** Changes whenever a sync wrote the copy: read the copy again when it differs. */
  stamp: string;
};

export async function copyStamp(root: string): Promise<string> {
  const info = await stat(join(root, INDEX_FILE)).catch(() => null);
  return info ? `${info.mtimeMs}:${info.size}` : "";
}

export async function readLocalCopy(root: string): Promise<LocalCopy> {
  const stamp = await copyStamp(root);
  const index = await readJson<LocalIndex>(join(root, INDEX_FILE));
  if (index?.schema !== STORE_SCHEMA || !Array.isArray(index.spaces) || typeof index.credentials !== "object" || index.credentials === null) return { root, index: null, spaces: new Map(), stamp };
  return { root, index, spaces: await readLocalSpaces(root, index.spaces), stamp };
}

/** What one credential last listed in the copy, or null when it has not synced it (`credentialKey`). */
export function credentialIn(copy: LocalCopy, key: string): LocalCredential | null {
  return copy.index?.credentials[key] ?? null;
}

const nameKey = (name: string) => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * A space of the copy by id or exact name, among `within` (a credential's spaces) when given. Without a
 * name: `fallback` (the key's own space) when known, and never another space in its place, so a key is
 * never answered from a space, or an account, it does not reach; else the one marked default.
 */
export function spaceOf(copy: LocalCopy, wanted?: string, fallback?: string, within?: readonly string[]): LocalSpace | undefined {
  const list = [...copy.spaces.values()].filter((space) => !within || within.includes(space.spaceId));
  if (wanted) return list.find((space) => space.spaceId === wanted) ?? list.find((space) => space.name && nameKey(space.name) === nameKey(wanted));
  if (fallback) return list.find((space) => space.spaceId === fallback);
  return list.find((space) => space.default) ?? list[0];
}

export const skillFolderPath = (copy: LocalCopy, space: LocalSpace, skill: LocalSkill) => join(copy.root, space.spaceId, ...skill.folder.split("/"));

async function readText(path: string, max: number): Promise<string | null> {
  try {
    const bytes = await readFile(path);
    if (bytes.includes(0)) return null;
    return bytes.toString("utf8").slice(0, max);
  } catch {
    return null;
  }
}

function keywordsOf(skill: LocalSkill): string[] {
  const id = skill.source?.kind === "github" ? skill.source.catalogId : undefined;
  const category = id ? catalogSkill(id)?.category : undefined;
  const label = category ? CATALOG_CATEGORIES.find((row) => row.id === category)?.label : undefined;
  return [category, label].filter((word): word is string => Boolean(word));
}

export async function readUsage(root: string): Promise<LocalUsage> {
  return (await readJson<LocalUsage>(join(root, USAGE_FILE))) ?? {};
}

/** The cards find-skill ranks for one space, read from its files. */
export async function localCards(copy: LocalCopy, space: LocalSpace, usage: LocalUsage = {}): Promise<SkillCard[]> {
  const cards: SkillCard[] = [];
  for (const skill of space.skills) {
    const folder = skillFolderPath(copy, space, skill);
    const text = await readText(join(folder, "SKILL.md"), 120_000);
    if (text === null) continue;
    const github = skill.source?.kind === "github" ? skill.source : null;
    const used = usage[skill.id]?.lastAt ? Date.parse(usage[skill.id]!.lastAt) : undefined;
    cards.push({
      id: skill.id,
      name: skill.name,
      slug: skill.slug,
      kind: skill.kind,
      description: skill.description,
      whenToUse: frontMatterValue(text, "when_to_use"),
      keywords: keywordsOf(skill),
      body: text,
      size: skill.size ?? text.length,
      // The manifest says so for its source; the text, whatever its source (a copy an older Ensemble listed too).
      manualOnly: skill.manualOnly === true || manualOnlyIn(text),
      ...(used ? { usedAt: used } : {}),
      ...(github ? { origin: { repo: github.repo, commit: github.commit, path: github.path, license: skill.license ?? null } } : {}),
      repos: [...new Set([...(skill.repos ?? []), ...(github ? [github.repo] : [])])],
      folder,
      resources: (skill.files ?? []).filter((file) => file.ok).map((file) => file.path),
    });
  }
  return cards;
}

/** The finder for one space of the copy; `ensemble`: Ensemble's own skills ranked with them (`sharedSkillCards`). */
export async function localFinder(copy: LocalCopy, space: LocalSpace, usage?: LocalUsage, ensemble: readonly SkillCard[] = []): Promise<SkillFinder> {
  return skillFinder([...(await localCards(copy, space, usage ?? (await readUsage(copy.root)))), ...ensemble]);
}

/** A skill's whole text from the copy. */
export async function localBody(card: SkillCard): Promise<string | null> {
  return card.folder ? readText(join(card.folder, "SKILL.md"), 400_000) : null;
}

export async function loadLocalSkill(card: SkillCard): Promise<LoadedSkill | null> {
  const text = await localBody(card);
  return text === null ? null : skillContent(card, text);
}

/** One file listed for the skill, as text; anything else is refused with why. */
export async function localResource(card: SkillCard, path: string): Promise<{ text: string; truncated: boolean } | { error: string }> {
  if (!card.folder || !card.resources?.includes(path)) return { error: `${path} is not one of this skill's files on this computer.${card.resources?.length ? ` Its files: ${card.resources.slice(0, 20).join(", ")}.` : ""}` };
  const text = await readText(join(card.folder, ...path.split("/")), RESOURCE_CHARS + 1);
  if (text === null) return { error: `${path} is not a text file; read it from ${card.folder}.` };
  return { text: text.slice(0, RESOURCE_CHARS), truncated: text.length > RESOURCE_CHARS };
}

/** Counts a use of each skill here (the Skills page can show it later); losing one count to a race is fine. */
export async function recordUse(root: string, ids: readonly string[], now = new Date()): Promise<void> {
  if (!ids.length) return;
  const usage = await readUsage(root);
  for (const id of ids) usage[id] = { count: (usage[id]?.count ?? 0) + 1, lastAt: now.toISOString() };
  await writeJsonInStore(root, [USAGE_FILE], usage).catch(() => undefined);
}

/**
 * A library skill's files on this computer, by the skill's id in any space of the copy: what the
 * Agents tab copies beside the SKILL.md it writes for a turn. Null when the copy has none.
 */
export async function storedSkillFiles(root: string, skillId: string): Promise<{ folder: string; files: Array<{ path: string; sha: string; size: number }> } | null> {
  const copy = await readLocalCopy(root);
  for (const space of copy.spaces.values()) {
    const skill = space.skills.find((row) => row.id === skillId);
    const files = skill?.files?.filter((file) => file.ok) ?? [];
    if (skill && files.length) return { folder: skillFolderPath(copy, space, skill), files: files.map(({ path, sha, size }) => ({ path, sha, size })) };
  }
  return null;
}
