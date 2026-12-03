import { CATALOG, SkillImportError, parseSkillMd, skillFlags, spdxId, type CatalogSkill, type SkillCandidate, type SkillInput } from "@ensemble/skill-library";
import type { SkillSource } from "@ensemble/shared-types";
import { SKILL_BODY_MAX } from "@ensemble/shared-types";
import type { SkillSummary } from "@/lib/api";
import { busyNote, librarySource } from "./library";

/** Short chip labels for the catalog's categories (their full labels head the grid). */
export const CATEGORY_CHIPS: Record<string, string> = {
  coding: "Coding", "code-review": "Code review", "pr-review": "PR review", "pr-authoring": "Commits and PRs", testing: "Testing",
  debugging: "Debugging", planning: "Planning", orchestration: "Orchestration", docs: "Docs", research: "Research", papers: "Papers",
  "ui-ux": "UI and UX", frontend: "Frontend", security: "Security", diagrams: "Diagrams", writing: "Writing",
};

const installs = (skill: CatalogSkill) => skill.popularity?.installs ?? 0;

/** Catalog skills for the field's words and the chosen category, most installed first. */
export function filterCatalog(search: string, category: string | null): CatalogSkill[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const labels = new Map(CATALOG.categories.map((row) => [row.id, row.label]));
  return CATALOG.skills
    .filter((skill) => !category || skill.category === category)
    .filter((skill) => {
      const text = `${skill.name}\n${skill.description}\n${skill.source.repo}\n${labels.get(skill.category) ?? ""}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => installs(b) - installs(a));
}

/** Catalog skills from one repository, most installed first. */
export function catalogFrom(repo: string): CatalogSkill[] {
  return CATALOG.skills.filter((skill) => skill.source.repo.toLowerCase() === repo.toLowerCase()).sort((a, b) => installs(b) - installs(a));
}

/** The Library skill that holds this source already: the same repository and folder, or the same link. */
export function inLibrary<T extends Pick<SkillSummary, "source">>(library: T[], source: SkillSource | { kind: "github"; repo: string; path: string; catalogId?: string }): T | undefined {
  if (source.kind === "text") return undefined;
  return library.find((skill) => {
    const held = skill.source;
    if (!held || held.kind !== source.kind) return false;
    if (held.kind === "url" && source.kind === "url") return held.url === source.url;
    if (held.kind !== "github" || source.kind !== "github") return false;
    if (source.catalogId && held.catalogId === source.catalogId) return true;
    return held.repo.toLowerCase() === source.repo.toLowerCase() && held.path === source.path;
  });
}

export function catalogInLibrary<T extends Pick<SkillSummary, "source">>(library: T[], skill: CatalogSkill): T | undefined {
  return inLibrary(library, { kind: "github", repo: skill.source.repo, path: skill.source.path, catalogId: skill.id });
}

/** The skill already using this name, if any (Learned or Library). */
export function nameTaken<T extends Pick<SkillSummary, "slug">>(skills: T[], slug: string): T | undefined {
  return skills.find((skill) => skill.slug === slug);
}

/** `code-review-2`: the first free name after `slug`. */
export function freeSlug(skills: Array<Pick<SkillSummary, "slug">>, slug: string): string {
  const taken = new Set(skills.map((skill) => skill.slug));
  let at = 2;
  while (taken.has(`${slug}-${at}`)) at += 1;
  return `${slug}-${at}`;
}

export const tooLong = (candidate: Pick<SkillCandidate, "body">) => candidate.body.length > SKILL_BODY_MAX;

/** One add request carries at most 50 skills and 4 MiB (hub-api `LIBRARY_ITEMS_MAX`, `LIBRARY_REQUEST_BYTES_MAX`). */
export const ADD_BATCH_ITEMS = 50;
const ADD_BATCH_BYTES = 3_500_000;
const encoder = new TextEncoder();

/** Skills to add, in requests under the server's caps, in order. */
export function addBatches<T>(items: T[]): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let bytes = 0;
  for (const item of items) {
    const size = encoder.encode(JSON.stringify(item)).length + 1;
    if (current.length && (current.length >= ADD_BATCH_ITEMS || bytes + size > ADD_BATCH_BYTES)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(item);
    bytes += size;
  }
  if (current.length) batches.push(current);
  return batches;
}

/** "obra/superpowers", "obra/superpowers/skills/brainstorming", or the site of a link. */
export function inputLabel(input: SkillInput): string {
  if (input.kind === "url") {
    try {
      return new URL(input.url).hostname.replace(/^www\./, "");
    } catch {
      return input.url;
    }
  }
  return input.path ? `${input.repo}/${input.path}` : input.repo;
}

/** The CLI command that adds what the browser cannot read. */
export function cliCommand(input: SkillInput): string {
  return `ensemble skills add ${input.kind === "url" ? input.url : input.repo}`;
}

/** The note under the field for a source that could not be read. */
export type ReadNote =
  | { kind: "error"; text: string }
  | { kind: "cli"; text: string; command: string; lock: boolean };

export function readFailure(error: unknown, input: SkillInput): ReadNote {
  const kind = error instanceof SkillImportError ? error.kind : error instanceof TypeError ? "network" : null;
  if (kind === "no_skills" || kind === "not_a_skill" || kind === "not_found") return { kind: "error", text: "No SKILL.md found at this link." };
  if (kind === "rate_limited") return { kind: "error", text: busyNote(error instanceof SkillImportError ? error.resetAt : undefined) };
  // The browser sends no GitHub token, so a refused one reads like a private repository.
  if (kind === "private_or_missing" || kind === "bad_token") return { kind: "cli", text: "Can't read this repository. If it is private, add it with the CLI:", command: cliCommand(input), lock: true };
  if (kind === "network") {
    return input.kind === "url"
      ? { kind: "cli", text: "This site does not let your browser read the file. Add it with the CLI:", command: cliCommand(input), lock: false }
      : { kind: "error", text: "Could not reach GitHub. Check your connection and try again." };
  }
  return { kind: "error", text: error instanceof Error && error.message ? error.message : "Could not read this link. Try again." };
}

/** Where an added skill came from, for the note: "obra/superpowers", or the site. */
export function sourceLabel(source: SkillSource): string {
  return librarySource({ source }).label;
}

/** A dropped SKILL.md read into a candidate, or why it cannot be added. */
export function candidateFromText(text: string, fileName: string): SkillCandidate | { error: string } {
  const folder = fileName.replace(/\.(?:md|markdown|mdc)$/i, "");
  const parsed = parseSkillMd(text, /^skill$/i.test(folder) ? undefined : folder);
  if (!parsed.ok) return { error: parsed.reason };
  return {
    path: ".",
    name: parsed.display.name ?? parsed.name,
    slug: parsed.slug,
    description: parsed.description,
    body: text,
    license: spdxId(parsed.license) ?? parsed.license,
    files: [],
    flags: skillFlags(text),
    warnings: parsed.warnings,
    manualOnly: parsed.manualOnly,
    copies: [],
    source: { kind: "text" },
  };
}
