import { catalogSkill } from "@ensemble/skill-library";
import type { SkillFile, SkillSource } from "@ensemble/shared-types";
import type { SkillRecord } from "@/lib/api";

/** GitHub reads happen in the browser (DESIGN D2), with its own fetch, looked up on each call. */
export const githubFetch = (input: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => fetch(input, init);

/** Script files an agent may run: marked executable, or a script's extension. */
const SCRIPT = /\.(?:sh|bash|zsh|py|js|cjs|mjs|ts|ps1|rb|pl)$/i;

export const isScriptFile = (file: Pick<SkillFile, "path" | "exec">) => Boolean(file.exec) || SCRIPT.test(file.path);

/** "systematic-debugging" reads "Systematic debugging". */
export function humanSkillName(name: string): string {
  const words = name.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}

/** The name a Library skill shows: the catalog's when it came from the catalog, else its front matter name in words. */
export function libraryName(skill: Pick<SkillRecord, "name" | "source">): string {
  const catalogId = skill.source?.kind === "github" ? skill.source.catalogId : undefined;
  return (catalogId && catalogSkill(catalogId)?.name) || humanSkillName(skill.name);
}

/** The catalog's descriptions end with "Run by hand." for manual-only skills; that shows as a chip instead. */
export const cardDescription = (text: string) => text.replace(/\s*Run by hand\.$/, "");

export function isManualOnly(skill: Pick<SkillRecord, "source">): boolean {
  return skill.source?.kind === "github" && Boolean(skill.source.manualOnly);
}

/** Files beside SKILL.md: references and scripts. */
export function skillFiles(source: SkillSource | null | undefined): { references: SkillFile[]; scripts: SkillFile[] } {
  const files = source?.kind === "github" ? source.files.filter((file) => file.path.toLowerCase() !== "skill.md") : [];
  return { references: files.filter((file) => !isScriptFile(file)), scripts: files.filter(isScriptFile) };
}

/** True when the source has a newer version: the skill's folder changed, or (without folder ids) the commit. */
export function hasUpdate(skill: Pick<SkillRecord, "source" | "upstream">): boolean {
  const { source, upstream } = skill;
  if (source?.kind !== "github" || !upstream) return false;
  if (upstream.treeSha && source.treeSha) return upstream.treeSha !== source.treeSha;
  return upstream.commit !== source.commit;
}

export const shortCommit = (sha: string) => sha.slice(0, 7);

/** Where a Library skill came from, for the list's groups. */
export type LibrarySource = { key: string; kind: "github" | "url" | "text"; label: string };

export function librarySource(skill: Pick<SkillRecord, "source">): LibrarySource {
  const source = skill.source;
  if (source?.kind === "github") return { key: `github:${source.repo.toLowerCase()}`, kind: "github", label: source.repo };
  if (source?.kind === "url") {
    const host = hostOf(source.url);
    return { key: `url:${host}`, kind: "url", label: host };
  }
  return { key: "text", kind: "text", label: "From a file" };
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * Library skills by source: repositories with the most skills first (ties A to Z), so the main sources
 * stay on top; then links, by site; then files.
 */
export function groupLibrary<T extends Pick<SkillRecord, "source">>(skills: T[]): Array<{ source: LibrarySource; skills: T[] }> {
  const groups = new Map<string, { source: LibrarySource; skills: T[] }>();
  for (const skill of skills) {
    const source = librarySource(skill);
    const group = groups.get(source.key) ?? { source, skills: [] };
    group.skills.push(skill);
    groups.set(source.key, group);
  }
  const rank = { github: 0, url: 1, text: 2 } as const;
  return [...groups.values()].sort((a, b) =>
    rank[a.source.kind] - rank[b.source.kind] || b.skills.length - a.skills.length || a.source.label.localeCompare(b.source.label));
}

/** Library skills whose name, description, text or source repository has every search word. */
export function matchLibrary<T extends Pick<SkillRecord, "name" | "description" | "body" | "source">>(skills: T[], search: string): T[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return skills;
  return skills.filter((skill) => {
    const text = `${libraryName(skill)}\n${skill.name}\n${skill.description}\n${skill.body}\n${librarySource(skill).label}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
