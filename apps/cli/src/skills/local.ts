/**
 * find-skill answered on this computer (docs/CONTEXT_BRIDGE.md §5.6, docs/26 §3.1): `ensemble mcp` keeps
 * the copy of the owner's skills in `<data>/skills` in step with one conditional request when it starts (unless
 * this key synced a moment ago) and when the copy is half an hour old and an editor asks, and answers
 * `ensemble_find_skill`, `ensemble_load_skill` and `ensemble_skills` from the files, with Ensemble's own skills for
 * agents from this install's `share/skills` ranked beside the owner's for find and load. No server call per find,
 * load, list or read.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { FindSkillArgs, ListSkillsArgs, LoadSkillArgs, SkillTools } from "@ensemble/context-bridge/skills";
import { EDITOR_SKILLS_OFF, SKILL_TRUST, type SkillSource } from "@ensemble/shared-types";
import { cardFor, findSkill, type SkillCard, type SkillFinder } from "@ensemble/skill-library";
import {
  copyStamp,
  credentialIn,
  readSharedSkills,
  sharedSkillCards,
  sharedSkillsDir,
  credentialKey,
  loadLocalSkill,
  localBody,
  localFinder,
  localResource,
  readLocalCopy,
  readUsage,
  recordUse,
  reportUsage,
  servedLocalSkills,
  servedSharedSkills,
  skillFolderPath,
  spaceOf,
  syncSkills,
  type LocalCopy,
  type LocalSkill,
  type LocalSpace,
  type ServedSkill,
  type SharedSkills,
  type SyncResult,
} from "@ensemble/skill-library/local";

/** How long a copy is trusted before a find asks Ensemble again (one conditional request). */
export const STALE_MS = 30 * 60_000;
/** At start a copy this key synced this recently is used as it is: several editor sessions starting together ask once. */
export const START_FRESH_MS = 2 * 60_000;

/** What Ensemble's `whoami` said when `ensemble mcp` started: the switch in the key's space (when it answered), and whether it refused the key. */
export type Live = { findSkills?: boolean; refused?: boolean };
/** How long a find waits for the first copy on a computer that has none. */
const FIRST_WAIT_MS = 4_000;

/** The switch is off in that space: refused as Ensemble refuses it. */
export const FIND_OFF = EDITOR_SKILLS_OFF;
const NO_COPY = "Ensemble has not copied the owner's skills to this computer yet. Try again in a moment, or run `ensemble skills sync`.";

export type LocalSkillsOptions = {
  root: string;
  apiBase: string;
  token: string;
  /** The key's own space: calls that name none look there. */
  spaceId?: string;
  fetch?: typeof fetch;
  rawBase?: string;
  now?: () => Date;
  /** This install's `share/skills` (Ensemble's own skills); found from the CLI's own place when not given, none when null. */
  shared?: string | null;
};

export type LocalSkills = Required<SkillTools> & {
  /** Brings the copy up to date now; a call while one runs waits for it. */
  sync(): Promise<SyncResult>;
  /**
   * When `ensemble mcp` starts: one conditional request, unless this key synced in the last `START_FRESH_MS` and
   * its copy says what Ensemble's `whoami` just did about the switch.
   */
  start(live?: Live): Promise<void>;
  /** Told when the key's space starts or stops letting editors find skills (a sync here, or the runtime's). */
  onChange(listener: (findSkills: boolean) => void): void;
  /** Whether the copy says editors may find skills in the key's space; null when this key has not synced it. */
  findSkills(): Promise<boolean | null>;
  /**
   * Looks at the copy again (one `stat`; the runtime may have synced it), tells the listeners when the switch
   * changed, and syncs when this key's copy is older than `STALE_MS`: less often while syncing fails, and
   * never again in this process once Ensemble answered that it has no skills manifest.
   */
  check(): Promise<void>;
  /** Runs `check` every `everyMs` (5 minutes) without keeping the process alive. Returns the stop. */
  watch(everyMs?: number): () => void;
  /**
   * The skills the MCP skills extension serves (`skills/list`): the key's own space's from the copy, then Ensemble's
   * own for agents. None while the switch is off there, or before the copy holds the space.
   */
  served(): Promise<ServedSkill[]>;
};

/** How often `ensemble mcp` looks at the copy while it runs: a `stat`, and a conditional request at most every `STALE_MS`. */
export const CHECK_MS = 5 * 60_000;

/** One skill's text in an `ensemble_skills` read, as Ensemble pages it. */
const READ_CHARS = 8_000;
const FROM_COPY = "Answered from this computer's copy of the owner's skills: the ones turned on.";

/** Where a library skill came from, as Ensemble's `ensemble_skills` says it. */
function originOf(source: SkillSource | undefined) {
  if (!source) return null;
  if (source.kind === "github") return { kind: "github" as const, repo: source.repo, commit: source.commit, path: source.path, url: source.url };
  return source.kind === "url" ? { kind: "url" as const, url: source.url } : { kind: "text" as const };
}

/** A skill as `ensemble_skills` lists it, from the copy: Ensemble's fields (its page and how it came to be when the manifest has them), and its folder here. */
function listed(copy: LocalCopy, space: LocalSpace, skill: LocalSkill) {
  return {
    id: skill.id,
    slug: skill.slug,
    name: skill.name,
    description: skill.description,
    version: skill.version,
    enabled: true,
    ...(skill.provenance ? { provenance: skill.provenance } : {}),
    kind: "skill" as const,
    skillKind: skill.kind,
    source: originOf(skill.source),
    license: skill.license ?? null,
    ...(skill.url ? { url: skill.url } : {}),
    folder: skillFolderPath(copy, space, skill),
    ...(skill.kind === "library" ? { trust: "untrusted" as const, trustLabel: SKILL_TRUST.library } : { trust: "trusted" as const, trustLabel: SKILL_TRUST.learnedListed }),
  };
}
/** While syncing keeps failing, the wait before the next try doubles from `CHECK_MS` up to this. */
export const BACKOFF_MAX_MS = 60 * 60_000;

export function localSkills(options: LocalSkillsOptions): LocalSkills {
  const now = options.now ?? (() => new Date());
  const listeners: Array<(on: boolean) => void> = [];
  const credential = credentialKey("bridge", `Bearer ${options.token}`);
  let told: boolean | null = null;
  let running: Promise<SyncResult> | null = null;
  let copy: LocalCopy | null = null;
  let finders = new Map<string, SkillFinder>();
  // Ensemble's own skills ship with this install and never change while it runs: read once.
  let shared: Promise<SharedSkills | null> | null = null;
  const sharedSkills = () =>
    (shared ??= (async () => {
      const dir = options.shared === undefined ? sharedSkillsDir(import.meta.url) : options.shared;
      return dir ? readSharedSkills(dir) : null;
    })());
  let ensemble: Promise<SkillCard[]> | null = null;
  const ensembleCards = () => (ensemble ??= sharedSkills().then((read) => (read ? sharedSkillCards(read) : [])));
  let ensembleServed: Promise<ServedSkill[]> | null = null;
  // The skills extension's answer, read again only when a sync wrote the copy.
  let servedAt: { key: string; skills: Promise<ServedSkill[]> } | null = null;
  // Syncs this process starts by itself: after a failure the next waits twice as long (up to an hour);
  // an Ensemble without the skills manifest (an older server) is not asked again while the process runs.
  let failures = 0;
  let retryAt = 0;
  let unavailable = false;
  const due = () => !running && !unavailable && now().getTime() >= retryAt;
  // What Ensemble last said: the switch in the key's space (whoami at start, then each sync), and whether it refused the key.
  let switchOn: boolean | undefined;
  let refused = false;

  const sync = (): Promise<SyncResult> => {
    running ??= syncSkills({ root: options.root, apiBase: options.apiBase, via: "bridge", headers: { authorization: `Bearer ${options.token}` }, fetch: options.fetch, rawBase: options.rawBase, now })
      .then(async (result) => {
        if (result.status === "updated" || result.status === "unchanged") {
          failures = 0;
          retryAt = 0;
          unavailable = false;
          refused = false;
          if (result.findSkills !== undefined) switchOn = result.findSkills;
          await tell();
          // This computer's counts for the Skills page (docs/04 §2.4): sent in the background, never delaying a find.
          void reportUsage({ root: options.root, apiBase: options.apiBase, via: "bridge", headers: { authorization: `Bearer ${options.token}` }, fetch: options.fetch }).catch(() => undefined);
        } else if (result.status === "unavailable") {
          unavailable = true;
        } else if (result.status === "failed") {
          if (result.refused) refused = true;
          failures += 1;
          retryAt = now().getTime() + Math.min(CHECK_MS * 2 ** failures, BACKOFF_MAX_MS);
        }
        return result;
      })
      .finally(() => {
        running = null;
      });
    return running;
  };

  const current = async (): Promise<LocalCopy> => {
    const stamp = await copyStamp(options.root);
    if (!copy || copy.stamp !== stamp) {
      copy = await readLocalCopy(options.root);
      finders = new Map();
    }
    return copy;
  };

  /** This key's part of the copy: the spaces it listed and its own space. */
  const mine = (read: LocalCopy) => (read.index?.apiBase === options.apiBase ? credentialIn(read, credential) : null);
  const ours = (read: LocalCopy) => mine(read) !== null;
  const home = (read: LocalCopy) => options.spaceId ?? mine(read)?.home;

  /** Tells the listeners when the switch differs from what they were last told. */
  async function tell(): Promise<void> {
    const on = await findSkills();
    if (on === null || on === told) return;
    told = on;
    for (const listener of listeners) listener(on);
  }

  /** The copy to answer from: waits briefly for a first one, and refreshes a stale one in the background. */
  const ready = async (): Promise<LocalCopy> => {
    let read = await current();
    if (!ours(read)) {
      if (!running && !due()) return read;
      const first = sync();
      await Promise.race([first, new Promise((resolve) => setTimeout(resolve, FIRST_WAIT_MS).unref?.())]);
      read = await current();
    } else if (due() && now().getTime() - Date.parse(mine(read)!.at) > STALE_MS) {
      void sync();
    }
    return read;
  };

  async function start(live: Live = {}): Promise<void> {
    switchOn = live.findSkills;
    refused = live.refused === true;
    const at = mine(await current())?.at;
    const fresh = Boolean(at) && now().getTime() - Date.parse(at!) <= START_FRESH_MS && (switchOn === undefined || (await findSkills()) === switchOn);
    if (!fresh && due()) await sync();
    else await tell();
  }

  async function check(): Promise<void> {
    const read = await current();
    await tell();
    const at = mine(read)?.at;
    if (due() && (!at || now().getTime() - Date.parse(at) > STALE_MS)) await sync();
  }

  async function findSkills(): Promise<boolean | null> {
    if (refused) return false;
    const read = await current();
    if (!ours(read)) return null;
    return spaceOf(read, undefined, home(read), mine(read)!.spaces)?.findSkills ?? null;
  }

  /**
   * The space of the copy a list or read is answered from, refused like find while the switch is off. Null, for
   * Ensemble to answer, when the copy cannot: it lacks the space, Ensemble refused the key, or Ensemble last said
   * otherwise about the switch in the key's space than the copy does.
   */
  const listedSpace = async (wanted: string | undefined): Promise<{ read: LocalCopy; space: LocalSpace } | null> => {
    if (refused) return null;
    const read = await ready();
    const space = ours(read) ? spaceOf(read, wanted, home(read), mine(read)!.spaces) : undefined;
    if (!space || (switchOn !== undefined && space.spaceId === home(read) && space.findSkills !== switchOn)) return null;
    if (!space.findSkills) throw new Error(FIND_OFF);
    return { read, space };
  };

  const finderFor = async (wanted: string | undefined) => {
    const read = await ready();
    if (!ours(read)) throw new Error(NO_COPY);
    const space = spaceOf(read, wanted, home(read), mine(read)!.spaces);
    if (!space) throw new Error(wanted ? `This computer has no copy of the skills of that space. Run \`ensemble skills sync\`.` : NO_COPY);
    if (!space.findSkills) throw new Error(FIND_OFF);
    let finder = finders.get(space.spaceId);
    if (!finder) {
      finder = await localFinder(read, space, await readUsage(options.root), await ensembleCards());
      finders.set(space.spaceId, finder);
    }
    return finder;
  };

  return {
    sync,
    start,
    findSkills,
    check,
    watch(everyMs = CHECK_MS) {
      const timer = setInterval(() => void check().catch(() => undefined), everyMs);
      timer.unref?.();
      return () => clearInterval(timer);
    },
    onChange: (listener) => void listeners.push(listener),
    async find(args: FindSkillArgs, space) {
      const finder = await finderFor(space);
      const answer = await findSkill(finder, args, async (ids) => {
        const out = new Map<string, string>();
        for (const id of ids) {
          const text = await localBody(finder.cards.get(id)!);
          if (text !== null) out.set(id, text);
        }
        return out;
      }, { now: now().getTime() });
      await recordUse(options.root, answer.loadedAutomatically, now());
      return answer;
    },
    async load(args: LoadSkillArgs, space) {
      let finder = await finderFor(space);
      let card = cardFor(finder, args.id);
      // One made since the copy was synced (a brief can name it): sync once and look again; Ensemble answers one still missing.
      if (!card && !unavailable) {
        await sync();
        finder = await finderFor(space);
        card = cardFor(finder, args.id);
      }
      if (!card) return null;
      if (args.resource) {
        const file = await localResource(card, args.resource);
        if ("error" in file) throw new Error(file.error);
        return { id: card.id, name: card.name, resource: { path: args.resource, ...file }, folder: card.folder };
      }
      const loaded = await loadLocalSkill(card);
      if (!loaded) throw new Error("That skill's text is missing on this computer. Run `ensemble skills sync`.");
      await recordUse(options.root, [card.id], now());
      // One of Ensemble's own: where its references are on this computer, to open them with the agent's own tools.
      const paths = card.kind === "ensemble" && card.folder ? { paths: loaded.resources.map((path) => join(card.folder!, ...path.split("/"))) } : {};
      return { ...loaded, ...paths, ...(card.origin ? { source: { repo: card.origin.repo, commit: card.origin.commit, path: card.origin.path, license: card.origin.license ?? null } } : {}) };
    },
    async list(args: ListSkillsArgs, wanted) {
      // The copy holds the skills that are on: one turned off is Ensemble's to list.
      if (args.includeDisabled) return null;
      const at = await listedSpace(wanted);
      if (!at) return null;
      const words = args.query?.trim().toLowerCase();
      const skills = at.space.skills
        .filter((skill) => !words || skill.name.toLowerCase().includes(words) || skill.description.toLowerCase().includes(words))
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, args.limit ?? 20);
      return { skills: skills.map((skill) => listed(at.read, at.space, skill)), notes: SKILL_TRUST.listNote, from: FROM_COPY };
    },
    async served() {
      if (refused) return [];
      const read = await ready();
      if (!ours(read)) return [];
      const space = spaceOf(read, undefined, home(read), mine(read)!.spaces);
      // Off in the copy, or off as Ensemble last said: nothing to list.
      if (!space?.findSkills || switchOn === false) return [];
      const key = `${read.stamp}:${space.spaceId}`;
      if (servedAt?.key !== key) {
        ensembleServed ??= sharedSkills().then((list) => (list ? servedSharedSkills(list) : []));
        servedAt = { key, skills: Promise.all([servedLocalSkills(read, space), ensembleServed]).then(([own, ensembles]) => [...own, ...ensembles]) };
      }
      return servedAt.skills;
    },
    async read(id, wanted) {
      const at = await listedSpace(wanted);
      const skill = at?.space.skills.find((row) => row.id === id);
      if (!at || !skill) return null;
      const text = await readFile(join(skillFolderPath(at.read, at.space, skill), "SKILL.md"), "utf8").catch(() => null);
      if (text === null) return null;
      const more = text.length > READ_CHARS;
      return {
        ...listed(at.read, at.space, skill),
        body: { text: text.slice(0, READ_CHARS), offset: 0, limit: READ_CHARS, totalCharacters: text.length, truncated: more, nextOffset: more ? READ_CHARS : null },
        ...(skill.kind === "library" ? { trustLabel: `${SKILL_TRUST.library} Current text only.` } : { trustLabel: SKILL_TRUST.learnedRead }),
        from: FROM_COPY,
      };
    },
  };
}
