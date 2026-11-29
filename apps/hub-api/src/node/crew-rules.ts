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

/** Whether a rule is the owner's words: it says something (two words or more) and one of their messages has it word for word. */
export function ownersWords(rule: string, said: readonly string[]): boolean {
  const wanted = normal(rule).replace(/^["'\-•*\s]+|["'.,;:!?\s]+$/g, "");
  if (wanted.length < 6 || wanted.split(" ").filter(Boolean).length < 2) return false;
  return said.some((text) => normal(text).includes(wanted));
}

/**
 * The rules after a change: `add` appends the new ones (a rule already there, in other case or spacing, is kept once),
 * `set` replaces them, `clear` empties them. Problems when the result is over the limits; nothing is cut silently.
 */
export function changeRules(current: readonly string[], action: "add" | "set" | "clear", given: readonly string[] = []): { rules: string[]; problems: string[] } {
  if (action === "clear") return { rules: [], problems: [] };
  const rules: string[] = [];
  const seen = new Set<string>();
  for (const rule of [...(action === "add" ? current : []), ...given].map(clean)) {
    const key = normal(rule).replace(/["'.,;:!?]+$/g, "");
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
