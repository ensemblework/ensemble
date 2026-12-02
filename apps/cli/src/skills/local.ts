/**
 * find-skill answered on this computer (docs/CONTEXT_BRIDGE.md §5.6, docs/26 §3.1): `ensemble mcp` keeps
 * the copy of the owner's skills in `<data>/skills` in step with one conditional request when it starts
 * (and when the copy is half an hour old and an editor asks), and answers `ensemble_find_skill` and
 * `ensemble_load_skill` from the files. No server call per find or load.
 */
import type { FindSkillArgs, LoadSkillArgs, SkillTools } from "@ensemble/context-bridge/skills";
import { cardFor, findSkill, type SkillFinder } from "@ensemble/skill-library";
import {
  copyStamp,
  loadLocalSkill,
  localBody,
  localFinder,
  localResource,
  readLocalCopy,
  readUsage,
  recordUse,
  spaceOf,
  syncSkills,
  type LocalCopy,
  type SyncResult,
} from "@ensemble/skill-library/local";

/** How long a copy is trusted before a find asks Ensemble again (one conditional request). */
export const STALE_MS = 30 * 60_000;
/** How long a find waits for the first copy on a computer that has none. */
const FIRST_WAIT_MS = 4_000;

export const FIND_OFF = "The owner turned off “Let editors find my skills” for this space (Settings › Connections › Editors & agents in Ensemble).";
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
};

export type LocalSkills = SkillTools & {
  /** Brings the copy up to date now; a call while one runs waits for it. */
  sync(): Promise<SyncResult>;
  /** Told after each sync whether the key's space lets editors find skills. */
  onChange(listener: (findSkills: boolean) => void): void;
  /** Whether the copy says editors may find skills in the key's space; null without a copy. */
  findSkills(): Promise<boolean | null>;
};

export function localSkills(options: LocalSkillsOptions): LocalSkills {
  const now = options.now ?? (() => new Date());
  const listeners: Array<(on: boolean) => void> = [];
  let running: Promise<SyncResult> | null = null;
  let copy: LocalCopy | null = null;
  let finders = new Map<string, SkillFinder>();

  const sync = (): Promise<SyncResult> => {
    running ??= syncSkills({ root: options.root, apiBase: options.apiBase, via: "bridge", headers: { authorization: `Bearer ${options.token}` }, fetch: options.fetch, rawBase: options.rawBase, now })
      .then(async (result) => {
        if (result.status === "updated" || result.status === "unchanged") {
          const on = await findSkills();
          if (on !== null) for (const listener of listeners) listener(on);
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

  const ours = (read: LocalCopy) => read.index?.apiBase === options.apiBase;

  /** The copy to answer from: waits briefly for a first one, and refreshes a stale one in the background. */
  const ready = async (): Promise<LocalCopy> => {
    let read = await current();
    if (!ours(read)) {
      const first = sync();
      await Promise.race([first, new Promise((resolve) => setTimeout(resolve, FIRST_WAIT_MS).unref?.())]);
      read = await current();
    } else if (!running && now().getTime() - Date.parse(read.index!.checkedAt) > STALE_MS) {
      void sync();
    }
    return read;
  };

  async function findSkills(): Promise<boolean | null> {
    const read = await current();
    if (!ours(read)) return null;
    return spaceOf(read, undefined, options.spaceId)?.findSkills ?? null;
  }

  const finderFor = async (wanted: string | undefined) => {
    const read = await ready();
    if (!ours(read)) throw new Error(NO_COPY);
    const space = spaceOf(read, wanted, options.spaceId);
    if (!space) throw new Error(wanted ? `This computer has no copy of the skills of that space. Run \`ensemble skills sync\`.` : NO_COPY);
    if (!space.findSkills) throw new Error(FIND_OFF);
    let finder = finders.get(space.spaceId);
    if (!finder) {
      finder = await localFinder(read, space, await readUsage(options.root));
      finders.set(space.spaceId, finder);
    }
    return finder;
  };

  return {
    sync,
    findSkills,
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
      const finder = await finderFor(space);
      const card = cardFor(finder, args.id);
      if (!card) throw new Error("No enabled skill has that id or name here. Call ensemble_find_skill and use an id it returns.");
      if (args.resource) {
        const file = await localResource(card, args.resource);
        if ("error" in file) throw new Error(file.error);
        return { id: card.id, name: card.name, resource: { path: args.resource, ...file }, folder: card.folder };
      }
      const loaded = await loadLocalSkill(card);
      if (!loaded) throw new Error("That skill's text is missing on this computer. Run `ensemble skills sync`.");
      await recordUse(options.root, [card.id], now());
      return { ...loaded, ...(card.origin ? { source: { repo: card.origin.repo, commit: card.origin.commit, path: card.origin.path, license: card.origin.license ?? null } } : {}) };
    },
  };
}
