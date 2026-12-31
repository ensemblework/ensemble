/**
 * The skills a run on this computer is pointed to (docs/04 §2.3): one line per skill in its brief or packet with
 * the path of its SKILL.md here (`skillBlock`, `skillLines`), and the run MCP's ensemble_find_skill and
 * ensemble_load_skill answered from the same files (`answerSkillTool`), with no call to Ensemble per find or load.
 * The agent opens the files with its own tools; nothing is written into the run's folder.
 *
 * Where the files are:
 * - Ensemble's own skills for agents (`metadata.audience` agent): this install's `share/skills`. A runtime without
 *   one (run from source before the CLI is built) keeps the compiled module's text in `<data>/run-skills` instead.
 * - The owner's: the copy in `<data>/skills` (remote/skills.ts), found by the skill's id and the hash of its text, synced
 *   once when a run needs one it does not hold yet. A skill the copy cannot hold (a space shared with the person, this
 *   computer's own database, an older server's claim with the text) is kept in `<data>/run-skills` by its text's hash.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, realpath, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { SKILLS, type BundledSkill } from "@ensemble/prompts";
import { threadSkillOff, type ThreadSkills } from "@ensemble/shared-types";
import { cardFor, ensembleCard, findSkill, FIND_LIMIT_MAX, rankSkills, skillFinder, type SkillCard, type SkillFinder } from "@ensemble/skill-library";
import {
  credentialIn,
  localBody,
  localFinder,
  localResource,
  loadLocalSkill,
  readLocalCopy,
  readSharedSkills,
  readUsage,
  recordUse,
  sharedSkillCards,
  sharedSkillsDir,
  skillFolderPath,
  spaceOf,
  type LocalCopy,
  type LocalSkill,
  type LocalSpace,
} from "@ensemble/skill-library/local";
import { stateDirOf } from "../lib/state-dir.js";
import { deviceSkillBody, deviceSkillsRoot, syncDeviceSkillsNow } from "../remote/skills.js";
import type { RunSkill } from "./run-context.js";

/** `<data>/run-skills`: skill texts kept for runs that the copy of the owner's skills does not hold. */
export const runSkillsRoot = (): string => join(stateDirOf(), "run-skills");

/** Suggested skills a block lists after the ones the work names: the finder's best few. */
export const SUGGESTED_SKILLS = 6;
/** A suggestion scores at least this, and at least half the best one's: a weak match is left to ensemble_find_skill. */
const SUGGEST_SCORE = 1;
/** Every skill a block lists, at most (`Run.skillIds`, workspace/run-context.ts). */
const BLOCK_SKILLS = 40;
/** A line's "when to use", at most this many characters. */
const WHEN_CHARS = 240;
/** The work text the finder ranks for, at most (find-skill's own limit). */
const WORK_CHARS = 2000;
/**
 * How long a run waits for the copy's sync when a skill it needs is missing or older there: a sync also fetches library
 * skills' files from GitHub, so past this the run takes the one text from Ensemble's body route instead.
 */
export const SYNC_WAIT_MS = 4000;
/** A kept text nothing has pointed to for this long goes when the runtime starts (`pruneRunSkills`). */
const KEPT_DAYS = 30;

/** One skill the agent is pointed to: what its line says, the path of its SKILL.md here, and what the run's record keeps. */
export type PointedSkill = { name: string; slug: string; description: string; path: string; run: RunSkill; manualOnly?: boolean };

const slugOf = (text: string) =>
  text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 56).replace(/-+$/, "") || "skill";

/**
 * How a turn's packet record names a skill (`PacketRecord.skills`): `ensemble-<name>`, `owner-<slug>` or `library-<slug>`,
 * the names the Code tab's session panel links to the Skills page by (hub-web `skillFolderHref`), as earlier turns' records do.
 */
export const recordLabel = (skill: Pick<PointedSkill, "slug" | "run">): string => `${skill.run.source}-${slugOf(skill.slug)}`;

/**
 * A skill a run names (linked on its task, @mentioned, its role's): by reference (its id and its text's hash), and with
 * its text when an older server's claim or this computer's own database gave it.
 */
export type NamedSkill = { id: string; slug?: string; name: string; description: string; kind?: "learned" | "library"; sha256?: string; body?: string; manualOnly?: boolean };

/** A skill a packet or claim gives (turn-packet.ts `OwnerSkill`) as the computer finds it: by its id, and its text or its hash. */
export const namedSkill = (skill: { id: string; slug: string; name: string; description: string; kind?: "learned" | "library"; body?: string; sha256?: string; manualOnly?: boolean }): NamedSkill => ({
  id: skill.id,
  slug: skill.slug,
  name: skill.name,
  description: skill.description,
  ...(skill.kind ? { kind: skill.kind } : {}),
  ...(skill.body !== undefined ? { body: skill.body } : {}),
  ...(skill.sha256 ? { sha256: skill.sha256 } : {}),
  ...(skill.manualOnly ? { manualOnly: true } : {}),
});

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const folderSlug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "skill";
const exists = (path: string) => stat(path).then((info) => info.isFile(), () => false);

/** A file in a folder of `run-skills`, written once through a new file renamed over it; the folder's time marks it used. */
async function keep(folder: string, path: string, text: string): Promise<void> {
  const target = join(folder, ...path.split("/"));
  if (await exists(target)) return;
  await mkdir(join(target, ".."), { recursive: true });
  const temporary = `${target}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporary, text, { mode: 0o644 });
  await rename(temporary, target);
}

/** A text kept for runs by its hash: `<run-skills>/<name>-<hash>/SKILL.md`, the same path for the same text. */
async function keptSkill(root: string, name: string, text: string): Promise<string> {
  const folder = join(root, `${folderSlug(name)}-${sha256(text).slice(0, 12)}`);
  await keep(folder, "SKILL.md", text);
  const now = new Date();
  await utimes(folder, now, now).catch(() => undefined);
  return join(folder, "SKILL.md");
}

type EnsembleHere = { cards: SkillCard[]; skills: Map<string, PointedSkill> };
let ensembleHere: Promise<EnsembleHere> | null = null;

/**
 * Ensemble's own skills for agents on this computer, read once per process: from this install's `share/skills`, else the
 * compiled module's text kept in `run-skills` (a runtime without `share/skills`).
 */
export function ensembleSkillsHere(options: { shared?: string | null; root?: string } = {}): Promise<EnsembleHere> {
  if (options.shared !== undefined || options.root !== undefined) return loadEnsemble(options.shared === undefined ? sharedSkillsDir(import.meta.url) : options.shared, options.root ?? runSkillsRoot());
  return (ensembleHere ??= loadEnsemble(sharedSkillsDir(import.meta.url), runSkillsRoot()).catch((error: unknown) => {
    ensembleHere = null;
    throw error;
  }));
}

async function loadEnsemble(dir: string | null, root: string): Promise<EnsembleHere> {
  const skills = new Map<string, PointedSkill>();
  const shared = dir ? await readSharedSkills(dir) : null;
  if (shared) {
    const cards = await sharedSkillCards(shared, "agent");
    for (const card of cards) {
      const listed = shared.skills.find((skill) => skill.name === card.name);
      if (!listed || !card.folder) continue;
      skills.set(card.name, { name: card.name, slug: card.name, description: card.description, path: join(card.folder, "SKILL.md"), run: { id: null, name: card.name, source: "ensemble", sha256: listed.sha256 } });
    }
    return { cards: cards.filter((card) => skills.has(card.name)), skills };
  }
  const cards: SkillCard[] = [];
  for (const skill of (Object.values(SKILLS) as BundledSkill[]).filter((row) => row.audience.includes("agent"))) {
    const folder = join(root, `${skill.name}-${skill.sha256.slice(0, 12)}`);
    await keep(folder, "SKILL.md", `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.body.trim()}\n`);
    for (const ref of skill.references) await keep(folder, ref.path, `${ref.text.trim()}\n`);
    cards.push(ensembleCard({ name: skill.name, description: skill.description, keywords: skill.keywords, body: skill.body, references: skill.references.map((ref) => ref.path) }, folder));
    skills.set(skill.name, { name: skill.name, slug: skill.name, description: skill.description, path: join(folder, "SKILL.md"), run: { id: null, name: skill.name, source: "ensemble", sha256: skill.sha256 } });
  }
  return { cards, skills };
}

export type HereOptions = {
  /** `<data>/skills`, the copy of the owner's skills. */
  copy?: string;
  /** `<data>/run-skills`. */
  kept?: string;
  /** Brings the copy up to date and waits; false when it cannot (not paired). */
  sync?: () => Promise<boolean>;
  /** One skill's text from Ensemble by its id (the device's body route); null when it cannot be had. */
  body?: (id: string) => Promise<string | null>;
  /** How long to wait for the sync (`SYNC_WAIT_MS`). */
  syncWaitMs?: number;
};

/** The sync, waited for at most `ms`: false when it cannot run, true once it ran or the wait is over (the copy is read again). */
async function syncFor(sync: () => Promise<boolean>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  // Not unref'd: the turn is waiting on it, and it is cleared as soon as the sync ends.
  const waited = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(true), ms);
  });
  try {
    return await Promise.race([sync().catch(() => false), waited]);
  } finally {
    clearTimeout(timer);
  }
}

type Found = { space: LocalSpace; skill: LocalSkill; path: string };

/**
 * The copy's skills by id and by the hash of their text, each with the path of its SKILL.md: only the spaces this
 * computer's own credential synced (the device's), never those an editor's key of another account keeps in the same copy.
 */
function indexOf(copy: LocalCopy): { byId: Map<string, Found>; bySha: Map<string, Found> } {
  const byId = new Map<string, Found>();
  const bySha = new Map<string, Found>();
  const own = new Set(credentialIn(copy, "device")?.spaces ?? []);
  for (const space of copy.spaces.values()) {
    if (!own.has(space.spaceId)) continue;
    for (const skill of space.skills) {
      const found = { space, skill, path: join(skillFolderPath(copy, space, skill), "SKILL.md") };
      if (!byId.has(skill.id)) byId.set(skill.id, found);
      if (!bySha.has(skill.sha256)) bySha.set(skill.sha256, found);
    }
  }
  return { byId, bySha };
}

const sourceOf = (kind: string | undefined): RunSkill["source"] => (kind === "library" ? "library" : "owner");
/** A skill's name as a run keeps it: what a paired computer sends of a turn's skills takes 100 characters (code-turn.ts `CodeTurnResult`). */
const runName = (name: string) => clip(name, 100);

/**
 * The skills a run names, each with the path of its SKILL.md on this computer, in their order: the copy's when it holds
 * that text (by id, else by the text's hash), after one sync when a skill it needs is missing or older there; else
 * the text the run carries, or Ensemble's for that id, kept in `run-skills`. A skill none of these has is left out.
 */
export async function ownerSkillsHere(named: readonly NamedSkill[], options: HereOptions = {}): Promise<PointedSkill[]> {
  if (!named.length) return [];
  const root = options.copy ?? deviceSkillsRoot();
  const kept = options.kept ?? runSkillsRoot();
  const wanted = named.filter((skill, index) => named.findIndex((other) => other.id === skill.id) === index);
  const hashOf = (skill: NamedSkill) => skill.sha256 ?? (skill.body !== undefined ? sha256(skill.body) : undefined);
  const lookup = (index: ReturnType<typeof indexOf>, skill: NamedSkill): Found | null => {
    const hash = hashOf(skill);
    const byId = index.byId.get(skill.id);
    if (byId && (!hash || byId.skill.sha256 === hash)) return byId;
    return hash ? (index.bySha.get(hash) ?? null) : null;
  };
  const read = async () => indexOf(await readLocalCopy(root).catch(() => ({ root, index: null, spaces: new Map(), stamp: "" }) as LocalCopy));
  let index = await read();
  const usable = async (found: Found | null) => (found && (await exists(found.path)) ? found : null);
  let found = await Promise.all(wanted.map(async (skill) => usable(lookup(index, skill))));
  // A skill the run carries no text of, missing or older here: one sync (waited for a few seconds at most), then the copy again.
  if (found.some((row, at) => !row && wanted[at]!.body === undefined) && (await syncFor(options.sync ?? syncDeviceSkillsNow, options.syncWaitMs ?? SYNC_WAIT_MS))) {
    index = await read();
    found = await Promise.all(wanted.map(async (skill, at) => found[at] ?? usable(lookup(index, skill))));
  }
  const out: PointedSkill[] = [];
  for (const [at, skill] of wanted.entries()) {
    const here = found[at];
    if (here) {
      out.push({
        name: skill.name || here.skill.name,
        slug: skill.slug || here.skill.slug,
        description: oneLine(skill.description || here.skill.description),
        path: here.path,
        run: { id: skill.id, name: runName(skill.name || here.skill.name), source: sourceOf(skill.kind ?? here.skill.kind), sha256: here.skill.sha256 },
        ...(skill.manualOnly || here.skill.manualOnly ? { manualOnly: true } : {}),
      });
      continue;
    }
    const text = skill.body ?? (await (options.body ?? deviceSkillBody)(skill.id).catch(() => null));
    if (text === null || !text.trim()) continue;
    const path = await keptSkill(kept, skill.slug || skill.name, text).catch(() => null);
    if (!path) continue;
    out.push({ name: skill.name, slug: skill.slug || skill.name, description: oneLine(skill.description), path, run: { id: skill.id, name: runName(skill.name), source: sourceOf(skill.kind), sha256: sha256(text) }, ...(skill.manualOnly ? { manualOnly: true } : {}) });
  }
  return out;
}

/**
 * The space of the copy whose skills a run is suggested and finds: the one its claim names (a run from the web), else,
 * for a run made here, this computer's own (the device's home space). A run from the web whose space the copy does not
 * hold (one shared with the person) gets none, never this computer's own in its place.
 */
export function runSpace(copy: LocalCopy, input: { space?: string | null; fromWeb: boolean }): LocalSpace | undefined {
  const device = credentialIn(copy, "device");
  if (input.space) return device?.spaces.includes(input.space) ? spaceOf(copy, input.space, undefined, device.spaces) : undefined;
  if (input.fromWeb || !device?.home) return undefined;
  return spaceOf(copy, undefined, device.home, device.spaces);
}

const finders = new Map<string, SkillFinder>();

/** A finder card switched off by a thread's skills choice: Ensemble's by name, the owner's by id. */
const cardOff = (choice: ThreadSkills | null | undefined, card: SkillCard) => threadSkillOff(choice, { source: card.kind === "ensemble" ? "ensemble" : "owner", id: card.id, name: card.name });

/**
 * The finder for a run: Ensemble's skills for agents, with the owner's of the run's space while it lets agents find them,
 * less those the thread switched off (`off`). `all` keeps every one, to tell an off skill from a missing one.
 */
async function runFinder(input: { space?: string | null; fromWeb: boolean; off?: ThreadSkills | null }, root = deviceSkillsRoot()): Promise<{ finder: SkillFinder; all: SkillFinder; copy: LocalCopy; space?: LocalSpace; ensemble: EnsembleHere }> {
  const ensemble = await ensembleSkillsHere();
  const copy = await readLocalCopy(root).catch(() => ({ root, index: null, spaces: new Map(), stamp: "" }) as LocalCopy);
  const space = runSpace(copy, input);
  const owner = space?.findSkills ? space : undefined;
  const key = `${root}\0${owner?.spaceId ?? ""}\0${copy.stamp}`;
  let finder = finders.get(key);
  if (!finder) {
    finder = owner ? await localFinder(copy, owner, await readUsage(root), ensemble.cards) : skillFinder(ensemble.cards);
    if (finders.size > 20) finders.clear();
    finders.set(key, finder);
  }
  const all = finder;
  if (input.off?.off?.length) {
    const offKey = `${key}\0${[...input.off.off].sort().join("\0")}`;
    let narrowed = finders.get(offKey);
    if (!narrowed) {
      narrowed = skillFinder([...all.cards.values()].filter((card) => !cardOff(input.off, card)));
      if (finders.size > 20) finders.clear();
      finders.set(offKey, narrowed);
    }
    finder = narrowed;
  }
  return { finder, all, copy, space: owner, ensemble };
}

/** A finder card as a pointed skill, with what the run's record keeps of it. */
function pointedCard(card: SkillCard, ensemble: EnsembleHere, space?: LocalSpace): PointedSkill | null {
  if (!card.folder) return null;
  if (card.kind === "ensemble") return ensemble.skills.get(card.name) ?? null;
  const row = space?.skills.find((skill) => skill.id === card.id);
  if (!row) return null;
  return { name: card.name, slug: card.slug || card.name, description: oneLine(card.description), path: join(card.folder, "SKILL.md"), run: { id: card.id, name: runName(card.name), source: sourceOf(card.kind), sha256: row.sha256 }, ...(card.manualOnly ? { manualOnly: true } : {}) };
}

export type SkillBlockInput = {
  /** The skills the work names, in their order: linked on its task, @mentioned, its role's (`ownerSkillsHere`). */
  named: readonly PointedSkill[];
  /** What the work is about, for the finder: the message or the task's title and text. */
  work: string;
  /** The space the run is for (its claim's), and whether it came from the web (`runSpace`). */
  space?: string | null;
  fromWeb: boolean;
  /** The agent has Ensemble's tools (the run's MCP server): the `ensemble` skill is listed, unless the thread switched it off. */
  ensembleTools: boolean;
  /**
   * A Code thread's skills choice (thread-skills.ts): Ensemble's or the owner's skills it switched off are neither listed
   * nor suggested (a skill the work names still is), and `suggest: false` lists no suggestions.
   */
  choice?: ThreadSkills | null;
  limit?: number;
  root?: string;
};

/**
 * The Skills block's skills: the ones the work names, then Ensemble's `ensemble` skill for an agent with Ensemble's tools,
 * then the finder's best few for the work (never a manual-only one), each once. A thread's choice switches some off.
 */
export async function skillBlock(input: SkillBlockInput): Promise<PointedSkill[]> {
  const { finder, space, ensemble } = await runFinder({ space: input.space, fromWeb: input.fromWeb, off: input.choice }, input.root);
  const out: PointedSkill[] = [];
  const add = (skill: PointedSkill | null | undefined) => {
    if (!skill || out.some((row) => row.path === skill.path || (row.run.id && row.run.id === skill.run.id))) return;
    out.push(skill);
  };
  for (const skill of input.named) add(skill);
  if (input.ensembleTools && !threadSkillOff(input.choice, { source: "ensemble", id: null, name: "ensemble" })) add(ensemble.skills.get("ensemble"));
  const limit = input.choice?.suggest === false ? 0 : (input.limit ?? SUGGESTED_SKILLS);
  const work = clip(oneLine(input.work), WORK_CHARS);
  let suggested = 0;
  const ranked = work ? rankSkills(finder.index, { task: work, now: Date.now() }) : [];
  const floor = Math.max(SUGGEST_SCORE, Math.max(0, ...ranked.map((row) => row.score)) / 2);
  for (const row of ranked) {
    if (suggested >= limit) break;
    if (row.score < floor) continue;
    const card = finder.cards.get(row.id);
    if (!card || card.manualOnly) continue;
    const before = out.length;
    add(pointedCard(card, ensemble, space));
    if (out.length > before) suggested += 1;
  }
  return out.slice(0, BLOCK_SKILLS);
}

/**
 * The folders a run may read skills in (`JobContext.skillReads`), as real paths: Ensemble's skills for agents, its own
 * space in the copy while that space lets agents find its skills (what ensemble_find_skill may give it), and the folder
 * of each skill it was pointed to. Never another space's skills, nor texts kept for other runs.
 */
export async function skillReadsOf(skills: readonly PointedSkill[], run: { space?: string | null; fromWeb: boolean }, root = deviceSkillsRoot()): Promise<string[]> {
  const ensemble = await ensembleSkillsHere();
  const copy = await readLocalCopy(root).catch(() => ({ root, index: null, spaces: new Map(), stamp: "" }) as LocalCopy);
  const space = runSpace(copy, run);
  const folders = [
    ...[...ensemble.skills.values()].map((skill) => dirname(skill.path)),
    ...(space?.findSkills ? [join(copy.root, space.spaceId)] : []),
    ...skills.map((skill) => dirname(skill.path)),
  ];
  return [...new Set(await Promise.all(folders.map((folder) => realpath(folder).catch(() => folder))))];
}

/** The block's lines: `- name: when to use → path`. */
export function skillLines(skills: readonly PointedSkill[]): string[] {
  return skills.map((skill) => `- ${skill.name}: ${clip(skill.description, WHEN_CHARS)} → ${skill.path}`);
}

export const SKILL_TOOLS = ["ensemble_find_skill", "ensemble_load_skill"] as const;
export type SkillToolName = (typeof SKILL_TOOLS)[number];
export const isSkillTool = (name: string): name is SkillToolName => (SKILL_TOOLS as readonly string[]).includes(name);

const FindInput = z.object({
  task: z.string().trim().min(1).max(WORK_CHARS),
  repo: z.string().max(200).optional(),
  files: z.array(z.string().max(1024)).max(50).optional(),
  kinds: z.array(z.enum(["learned", "library", "ensemble"])).max(3).optional(),
  limit: z.number().int().min(1).max(FIND_LIMIT_MAX).optional(),
});
const LoadInput = z.object({ id: z.string().trim().min(1).max(200), resource: z.string().trim().min(1).max(1024).optional() });

/** Why a skill tool's input was refused, in the agent's terms. */
export class SkillToolError extends Error {}

/**
 * The run MCP's ensemble_find_skill and ensemble_load_skill (scripts/ensemble-ask-mcp.mjs), answered from this computer's
 * files with the finder `ensemble mcp` uses (apps/cli/src/skills/local.ts): Ensemble's skills for agents, and the
 * owner's of the run's space while that space lets agents find them. Each skill comes with the path of its SKILL.md, for
 * the agent to read with its own tools. A manual-only skill is listed, never loaded by find.
 */
export async function answerSkillTool(name: SkillToolName, input: unknown, run: { space?: string | null; fromWeb: boolean; off?: ThreadSkills | null }, root = deviceSkillsRoot()): Promise<string> {
  const { finder, all, space } = await runFinder(run, root);
  const pathOf = (card: SkillCard | undefined) => (card?.folder ? join(card.folder, "SKILL.md") : undefined);
  if (name === "ensemble_find_skill") {
    const parsed = FindInput.safeParse(input);
    if (!parsed.success) throw new SkillToolError(`ensemble_find_skill needs task (what you are about to do): ${parsed.error.issues.map((issue) => issue.message).join("; ")}`);
    const answer = await findSkill(finder, parsed.data, async (ids) => {
      const out = new Map<string, string>();
      for (const id of ids) {
        const text = await localBody(finder.cards.get(id)!);
        if (text !== null) out.set(id, text);
      }
      return out;
    }, { now: Date.now() });
    await recordUse(root, answer.loadedAutomatically.filter((id) => finder.cards.get(id)?.kind !== "ensemble")).catch(() => undefined);
    return JSON.stringify({ ...answer, matches: answer.matches.map((match) => ({ ...match, path: pathOf(finder.cards.get(match.id)) })) }, null, 2);
  }
  const parsed = LoadInput.safeParse(input);
  if (!parsed.success) throw new SkillToolError("ensemble_load_skill needs id: one ensemble_find_skill returned, or the skill's name.");
  const off = finder === all ? undefined : cardFor(all, parsed.data.id);
  if (off && cardOff(run.off, off)) throw new SkillToolError(`The skill ${off.name} is switched off for this thread. Work without it, or ask the owner to switch it on.`);
  const card = cardFor(finder, parsed.data.id);
  if (!card) throw new SkillToolError(`No skill here has that id or name${space ? "" : " (the owner's skills are not found from this run)"}. Call ensemble_find_skill and use an id it returns.`);
  if (parsed.data.resource) {
    const file = await localResource(card, parsed.data.resource);
    if ("error" in file) throw new SkillToolError(file.error);
    return JSON.stringify({ id: card.id, name: card.name, resource: { path: parsed.data.resource, ...file }, folder: card.folder }, null, 2);
  }
  const loaded = await loadLocalSkill(card);
  if (!loaded) throw new SkillToolError("That skill's text is missing on this computer.");
  if (card.kind !== "ensemble") await recordUse(root, [card.id]).catch(() => undefined);
  return JSON.stringify({ ...loaded, path: pathOf(card), ...(card.folder ? { paths: loaded.resources.map((path) => join(card.folder!, ...path.split("/"))) } : {}) }, null, 2);
}

/** As the runtime starts: texts kept in `run-skills` that no run pointed to for `KEPT_DAYS` go. Ensemble's own stay. */
export async function pruneRunSkills(root = runSkillsRoot(), now = Date.now()): Promise<number> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const ours = new Set((Object.values(SKILLS) as BundledSkill[]).map((skill) => `${skill.name}-${skill.sha256.slice(0, 12)}`));
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || ours.has(entry.name)) continue;
    const info = await stat(join(root, entry.name)).catch(() => null);
    if (!info || now - info.mtimeMs < KEPT_DAYS * 86_400_000) continue;
    await rm(join(root, entry.name), { recursive: true, force: true });
    removed += 1;
  }
  return removed;
}
