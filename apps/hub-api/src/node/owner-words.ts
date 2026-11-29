/**
 * The owner's own words a mission answers (node_missions.owner_words, docs/35 §6.3): the request that
 * started it, verbatim, and each change the owner sent while it ran (node_plan_revise `amend`). Every
 * task packet and step note carries them (node/packet.ts), within `crew.ownerWordsChars`, so a member
 * works from what the owner said, not only from its lead's summary. Pure.
 */

/**
 * One change of the owner's: their words, when it was taken, the steps it reached, and where it came from (`source`:
 * `message:<id>` for the owner's message that started the turn, `quote:<turn>` for words a lead quoted in a turn they did
 * not start). One message is one change, however many tools pass it on (node/plans.ts revisePlan).
 */
export type OwnerChange = { text: string; at: string; steps: string[]; source?: string };
export type OwnerWords = { request: string | null; at: string | null; changes: OwnerChange[] };

/** What is stored: the request and each change are kept up to these lengths, and the newest changes up to this many. */
export const OWNER_WORDS_STORED = { request: 4_000, change: 2_000, changes: 20 } as const;

const text = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

/** The mission's owner words, or none. */
export function ownerWordsOf(mission: { ownerWords?: unknown } | null | undefined): OwnerWords {
  const raw = (mission?.ownerWords ?? null) as { request?: unknown; at?: unknown; changes?: unknown } | null;
  const changes = Array.isArray(raw?.changes) ? raw.changes : [];
  return {
    request: text(raw?.request, OWNER_WORDS_STORED.request),
    at: typeof raw?.at === "string" ? raw.at : null,
    changes: changes.flatMap((row) => {
      const said = text((row as { text?: unknown } | null)?.text, OWNER_WORDS_STORED.change);
      const at = (row as { at?: unknown }).at;
      const steps = (row as { steps?: unknown }).steps;
      const source = (row as { source?: unknown }).source;
      return said ? [{ text: said, at: typeof at === "string" ? at : "", steps: Array.isArray(steps) ? steps.filter((id): id is string => typeof id === "string") : [], ...(typeof source === "string" && source ? { source } : {}) }] : [];
    }),
  };
}

/** The words a new mission starts with: the owner's request as they wrote it. */
export function requestWords(request: string | null | undefined, at: string): OwnerWords {
  return { request: text(request, OWNER_WORDS_STORED.request), at, changes: [] };
}

/** The words with one more change of the owner's (the newest kept). */
export function withChange(words: OwnerWords, change: OwnerChange): OwnerWords {
  const said = text(change.text, OWNER_WORDS_STORED.change);
  if (!said) return words;
  return { ...words, changes: [...words.changes, { ...change, text: said }].slice(-OWNER_WORDS_STORED.changes) };
}

const cut = (value: string, max: number) => (value.length <= max ? value : `${value.slice(0, Math.max(1, max - 1)).trimEnd()}…`);

/**
 * The words as a packet carries them, within about `chars` characters: the newest changes whole while they fit
 * (each at least 200 characters), the rest of the room for the request; a change left out is counted.
 */
export function boundedWords(words: OwnerWords, chars: number): { request: string | null; changes: string[]; times: string[]; left: number } {
  const changes: string[] = [];
  const times: string[] = [];
  let room = chars;
  const reserve = words.request ? Math.min(words.request.length, Math.max(300, Math.floor(chars / 3))) : 0;
  for (const change of [...words.changes].reverse()) {
    const space = room - reserve;
    if (space < 200) break;
    const kept = cut(change.text, space);
    changes.unshift(kept);
    times.unshift(change.at);
    room -= kept.length;
  }
  return { request: words.request ? cut(words.request, Math.max(200, room)) : null, changes, times, left: words.changes.length - changes.length };
}

/** When the newest of these changes was sent, or null when there is none. */
export function newestChange(words: Pick<OwnerWords, "changes">): string | null {
  return words.changes.reduce<string | null>((newest, change) => (change.at && (!newest || change.at > newest) ? change.at : newest), null);
}
