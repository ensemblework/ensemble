/**
 * A crew's standing rules (docs/35 §6.1): what its owner told the whole crew to keep doing ("keep commits small,
 * run the tests before saying done, never push"), kept on the crew room's settings (`crewRules`) in the owner's
 * own words, as the lead saved them with node_crew_rules (node/plan-tools.ts). Every task packet and step note of
 * the crew's plans (node/packet.ts) and every turn of its lead and members in the crew (node/instructions.ts) carry
 * them, so a rule said once reaches every member's work. Bounded by `CREW_RULES_LIMIT`. Pure: no database.
 */

/** At most this many rules, each at most `chars` characters and all of them together at most `total`. */
export const CREW_RULES_LIMIT = { rules: 12, chars: 300, total: 1_200 } as const;

/** What the crew room's settings hold: the rules, in the owner's words, and when they were last changed. */
export type StoredCrewRules = { rules: string[]; at: string | null };

const clean = (text: string) => text.replace(/\s+/g, " ").trim();

/** The crew's rules from its room's settings, or none. */
export function crewRulesOf(room: { settings?: unknown } | null | undefined): string[] {
  const settings = room?.settings && typeof room.settings === "object" && !Array.isArray(room.settings) ? (room.settings as Record<string, unknown>) : {};
  const stored = settings.crewRules as { rules?: unknown } | null | undefined;
  const rules = Array.isArray(stored?.rules) ? stored.rules : [];
  return rules.filter((rule): rule is string => typeof rule === "string" && Boolean(clean(rule))).map(clean).slice(0, CREW_RULES_LIMIT.rules);
}

/** Text compared word for word: letter case, quote marks, runs of white space and the punctuation around it do not matter. */
function normal(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[“”«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** A text's words, in order, without its punctuation: how two units are compared. */
const key = (text: string): string => (normal(text).match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu) ?? []).join(" ");

/** Words a list item never ends with: "do not, under any circumstances, delete it" is one sentence, not a list. */
const DANGLING = /\b(?:not|never|no|nor|don't|dont|cannot|can't|won't|shouldn't|mustn't)$/;

/**
 * A text in the units its owner wrote it in: lines, list items (their markers dropped) and sentences or clauses (ended
 * by . ! ? ; or a colon), in order. `lists`: the items of a list written after a colon on one line ("Rules: keep commits
 * small, run the tests, never push"), each of two words or more.
 */
function unitsOf(text: string): { units: string[]; lists: string[][] } {
  const units: string[] = [];
  const lists: string[][] = [];
  for (const raw of text.split(/\r?\n/)) {
    // A list marker, and the mentions a crew message starts with ("@manager, @tester:"), are not words of the rule.
    const line = raw.replace(/^\s*(?:[-*•+]|\d+[.)])\s+/, "").replace(/^(?:@[\w.-]+[,:]?\s+)+/, "").trim();
    if (!line) continue;
    const parts = line.split(/(?<=[.!?;:])\s+/).filter((part) => key(part));
    units.push(...parts);
    for (const [index, part] of parts.entries()) {
      if (index === 0 || !parts[index - 1]!.trimEnd().endsWith(":")) continue;
      const items = part.split(/,\s+/).map((item) => item.replace(/^(?:and|or)\s+/i, ""));
      if (items.length > 1 && items.every((item) => key(item).split(" ").length >= 2 && !DANGLING.test(key(item)))) lists.push(items);
    }
  }
  return { units, lists };
}

/** Whether `wanted` (by its words) is a run of consecutive units. */
function isRun(units: readonly string[], wanted: string): boolean {
  const keys = units.map(key);
  for (let start = 0; start < keys.length; start += 1) {
    let joined = "";
    for (let end = start; end < keys.length; end += 1) {
      joined = joined ? `${joined} ${keys[end]}` : keys[end]!;
      if (joined === wanted) return true;
      if (joined.length >= wanted.length || !wanted.startsWith(`${joined} `)) break;
    }
  }
  return false;
}

/**
 * Whether a rule is the owner's words: it says something (two words or more) and is, word for word, a whole sentence,
 * line or list item of one of their messages, or a run of them. A part of a sentence never is ("delete the old tests"
 * of "Do not delete the old tests").
 */
export function ownersWords(rule: string, said: readonly string[]): boolean {
  const wanted = key(rule);
  if (wanted.length < 6 || wanted.split(" ").length < 2) return false;
  return said.some((text) => {
    const { units, lists } = unitsOf(text.slice(0, 8_000));
    return isRun(units, wanted) || lists.some((items) => isRun(items, wanted));
  });
}

/** The rules there are that a change leaves out (in other case or punctuation, a rule is the same). */
export function droppedRules(before: readonly string[], after: readonly string[]): string[] {
  const kept = new Set(after.map(ruleKey));
  return before.filter((rule) => !kept.has(ruleKey(rule)));
}

const ruleKey = (rule: string) => normal(clean(rule)).replace(/["'.,;:!?]+$/g, "");

/**
 * The rules after a change: `add` appends the new ones (a rule already there, in other case or spacing, is kept once),
 * `set` replaces them, `clear` empties them. Problems when the result is over the limits; nothing is cut silently.
 */
export function changeRules(current: readonly string[], action: "add" | "set" | "clear", given: readonly string[] = []): { rules: string[]; problems: string[] } {
  if (action === "clear") return { rules: [], problems: [] };
  const rules: string[] = [];
  const seen = new Set<string>();
  for (const rule of [...(action === "add" ? current : []), ...given].map(clean)) {
    const key = ruleKey(rule);
    if (!rule || seen.has(key)) continue;
    seen.add(key);
    rules.push(rule);
  }
  const problems: string[] = [];
  for (const rule of rules) if (rule.length > CREW_RULES_LIMIT.chars) problems.push(`“${rule.slice(0, 60)}…” is longer than ${CREW_RULES_LIMIT.chars} characters: save the rule itself, one per item.`);
  if (rules.length > CREW_RULES_LIMIT.rules) problems.push(`A crew keeps at most ${CREW_RULES_LIMIT.rules} rules; this would make ${rules.length}. Replace them with set, keeping those that still hold.`);
  const total = rules.reduce((sum, rule) => sum + rule.length, 0);
  if (total > CREW_RULES_LIMIT.total) problems.push(`The crew's rules would take ${total} characters; at most ${CREW_RULES_LIMIT.total}. Keep each to the rule itself.`);
  return { rules, problems };
}

/** The rules as a packet, a step's update or a turn's context shows them: one per line, quoted as the owner wrote them. */
export function rulesList(rules: readonly string[]): string[] {
  return rules.map((rule) => `- “${rule}”`);
}

/** The "Crew rules" section of a task packet or a step's update; empty when the crew has none. */
export function crewRulesText(rules: readonly string[] | null | undefined): string {
  if (!rules?.length) return "";
  return [`Your owner's standing rules for everyone in this crew, in their words. Keep them in this task unless your owner's words for it say otherwise:`, ...rulesList(rules)].join("\n");
}

/** Two lists of rules are the same rules, in the same order. */
export function sameRules(a: readonly string[] | null | undefined, b: readonly string[] | null | undefined): boolean {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((rule, index) => rule === right[index]);
}
