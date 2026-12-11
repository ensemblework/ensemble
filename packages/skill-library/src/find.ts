/**
 * find-skill's answer, the same for the CLI's local copy and the hosted `/mcp` (docs/CONTEXT_BRIDGE.md §5.6):
 * the skills that fit a task, with the bodies of the clearly best one or two loaded at once, within a
 * character budget. A skill run by hand only (`manualOnly`) is listed but never loaded by itself.
 */
import { SKILL_TRUST } from "@ensemble/shared-types/skills";
import { buildSkillIndex, indexedText, rankSkills, withoutFrontMatter, type FinderKind, type RankDoc, type RankedSkill, type SkillIndex } from "./rank.js";

export const FIND_LIMIT = 3;
export const FIND_LIMIT_MAX = 5;
/** Bodies loaded with a find answer, together. */
export const AUTO_LOAD_CHARS = 12_000;

/** What the skills found weigh, by kind: the one sentence every surface uses (@ensemble/shared-types SKILL_TRUST). */
export const FIND_NOTE = SKILL_TRUST.kinds;
export const FIND_NONE = "No matching skills; carry on.";

export type FindSkillInput = {
  task: string;
  repo?: string;
  files?: readonly string[];
  kinds?: readonly FinderKind[];
  limit?: number;
};

/** What the source of a library skill says about it, for the answer. */
export type SkillOrigin = { repo: string; commit: string; path?: string; license?: string | null };

/** A skill as find-skill knows it: what ranking reads, plus where it came from and where it is on disk. */
export type SkillCard = RankDoc & {
  description: string;
  origin?: SkillOrigin;
  /** The skill's folder on this computer; absent on the hosted server. */
  folder?: string;
  /** Files beside SKILL.md the agent may read (`references/a.md`). */
  resources?: readonly string[];
};

export type FindSkillMatch = {
  id: string;
  name: string;
  kind: FinderKind;
  description: string;
  score: number;
  why: string[];
  manualOnly: boolean;
  source?: { repo: string; commit: string; license: string | null };
  load: { tool: "ensemble_load_skill"; id: string };
};

export type LoadedSkill = {
  id: string;
  name: string;
  kind: FinderKind;
  /** The body without front matter, wrapped in `<skill_content>` with its resources listed. */
  content: string;
  folder?: string;
  resources: string[];
};

export type FindSkillResult = {
  matches: FindSkillMatch[];
  loadedAutomatically: string[];
  skills: LoadedSkill[];
  note: string;
};

/** An Ensemble skill's id in find-skill: `ensemble:<name>` (the owner's skills have database ids). */
export const ENSEMBLE_SKILL_ID = (name: string): string => `ensemble:${name}`;

/** What an Ensemble skill gives the index, from the compiled module (hosted) or share/skills (local): the same fields either way. */
export type EnsembleSkillText = { name: string; description: string; keywords: readonly string[]; body: string; references: readonly string[] };

/**
 * One of Ensemble's own skills as a card: what the index reads of its text (not the text: a load reads it from the
 * module or the file), its references as resources, its folder when it is on this computer.
 */
export function ensembleCard(skill: EnsembleSkillText, folder?: string): SkillCard {
  const body = withoutFrontMatter(skill.body).trim();
  return {
    id: ENSEMBLE_SKILL_ID(skill.name),
    name: skill.name,
    slug: skill.name,
    kind: "ensemble",
    description: skill.description,
    keywords: skill.keywords,
    indexed: indexedText(body).indexed,
    size: body.length,
    resources: skill.references,
    ...(folder ? { folder } : {}),
  };
}

const attr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
/** A closing tag of the wrapper inside a skill's text or a file name would end the wrapper early. */
const inert = (text: string) => text.replace(/<\/(skill_content|skill_resources)\s*>/gi, "&lt;/$1>");

/** One skill's text as an agent gets it: wrapped, with the folder and resources it may read itself. */
export function skillContent(card: SkillCard, body: string): LoadedSkill {
  const resources = (card.resources ?? []).map(inert);
  const source = card.origin ? ` source="${attr(`${card.origin.repo}@${card.origin.commit.slice(0, 7)}`)}"` : "";
  const license = card.origin?.license ? ` license="${attr(card.origin.license)}"` : "";
  const listed = resources.length
    ? `\n<skill_resources${card.folder ? ` folder="${attr(card.folder)}"` : ""}>\n${resources.join("\n")}\n</skill_resources>`
    : "";
  return {
    id: card.id,
    name: card.name,
    kind: card.kind,
    content: `<skill_content name="${attr(card.name)}" kind="${card.kind}"${source}${license}>\n${inert(withoutFrontMatter(body).trim())}\n</skill_content>${listed}`,
    ...(card.folder ? { folder: card.folder } : {}),
    resources,
  };
}

/** A skill is loaded by itself only when it matched this well and at least half of the task's words. */
export const AUTO_LOAD_SCORE = 1.5;

/** The best one or two when they are clearly ahead of the rest; none when the field is close. */
export function autoLoadIds(ranked: readonly RankedSkill[], cards: ReadonlyMap<string, SkillCard>, budget = AUTO_LOAD_CHARS): string[] {
  const [first, second, third] = ranked;
  if (!first || cards.get(first.id)?.manualOnly || first.score < AUTO_LOAD_SCORE || first.coverage < 0.5) return [];
  let picked: RankedSkill[] = [];
  if (second && second.score >= 0.6 * first.score && (!third || second.score >= 1.5 * third.score)) picked = [first, second];
  else if (!second || first.score >= 1.5 * second.score) picked = [first];
  let spent = 0;
  const out: string[] = [];
  for (const row of picked) {
    const card = cards.get(row.id);
    if (!card || card.manualOnly || row.coverage < 0.5) continue;
    const size = card.size ?? card.body?.length ?? 0;
    if (spent + size > budget) continue;
    spent += size;
    out.push(row.id);
  }
  return out;
}

export type SkillFinder = {
  index: SkillIndex;
  cards: ReadonlyMap<string, SkillCard>;
};

export function skillFinder(cards: readonly SkillCard[]): SkillFinder {
  return { index: buildSkillIndex(cards), cards: new Map(cards.map((card) => [card.id, card])) };
}

/**
 * Ranks the skills for the task and loads the clearly best bodies through `bodies` (the local files, or
 * one database read). An empty answer is an answer: nothing fits, carry on.
 */
export async function findSkill(
  finder: SkillFinder,
  input: FindSkillInput,
  bodies: (ids: string[]) => Promise<ReadonlyMap<string, string>>,
  options: { now?: number; budget?: number } = {},
): Promise<FindSkillResult> {
  const limit = Math.min(FIND_LIMIT_MAX, Math.max(1, input.limit ?? FIND_LIMIT));
  const ranked = rankSkills(finder.index, { task: input.task, repo: input.repo, files: input.files, kinds: input.kinds, now: options.now });
  const top = ranked.slice(0, limit);
  const matches = top.map((row): FindSkillMatch => {
    const card = finder.cards.get(row.id)!;
    return {
      id: card.id,
      name: card.name,
      kind: card.kind,
      description: card.description,
      score: Math.round(row.score * 100) / 100,
      why: row.why,
      manualOnly: Boolean(card.manualOnly),
      ...(card.origin ? { source: { repo: card.origin.repo, commit: card.origin.commit.slice(0, 7), license: card.origin.license ?? null } } : {}),
      load: { tool: "ensemble_load_skill", id: card.id },
    };
  });
  const wanted = autoLoadIds(ranked, finder.cards, options.budget ?? AUTO_LOAD_CHARS).filter((id) => top.some((row) => row.id === id));
  const texts = wanted.length ? await bodies(wanted) : new Map<string, string>();
  const skills = wanted.flatMap((id) => {
    const text = texts.get(id);
    return text === undefined ? [] : [skillContent(finder.cards.get(id)!, text)];
  });
  return { matches, loadedAutomatically: skills.map((skill) => skill.id), skills, note: matches.length ? FIND_NOTE : FIND_NONE };
}

/**
 * A skill by id, or by its exact name or slug when an agent passes that instead. A name is the owner's skill
 * first: one of Ensemble's of the same name answers only to its id (`ensemble:<name>`) or when the owner has none.
 */
export function cardFor(finder: SkillFinder, wanted: string): SkillCard | undefined {
  const exact = finder.cards.get(wanted);
  if (exact) return exact;
  const key = wanted.trim().toLowerCase();
  const named = [...finder.cards.values()].filter((card) => card.name.toLowerCase() === key || card.slug?.toLowerCase() === key);
  const own = named.filter((card) => card.kind !== "ensemble");
  const pick = own.length ? own : named;
  return pick.length === 1 ? pick[0] : undefined;
}
