/**
 * Skills for a node's turn (docs/35 §5.6): Ensemble's bundled skills (skills/<name>/SKILL.md at the repository
 * root, embedded by packages/prompts) and its owner's own enabled personal skills, as one catalogue. No model
 * call chooses them: `scoreSkill` weighs the words of the request and the task against each skill (its
 * keywords and name found there, the request's words in its description, the first part of an owner's skill,
 * a read in this conversation's last replies, and a small weight for the process skills), with the weights of
 * the versioned config (context/config.ts). The best few go into the turn's context, one line each with when
 * to use it (`node/56-skills`); a skill whose tools the turn lacks is not offered. The node reads one in full
 * with `node_skill`; when the request has the best one's own words, its guidance comes in full with the turn
 * too (`inlineGuidance`, `node/56-skill-guidance`), as small models need.
 *
 * The tool tiers (which browser and capture tools a conversation turn offers) are here too: `tieredTools`.
 */
import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { SKILLS } from "@ensemble/prompts";
import { hasModule } from "@ensemble/shared-types";
import { defineTool, toolOk, ToolBlockedError, type AnyHubTool } from "../assistant/types.js";
import { activeContextConfig, DEFAULT_TOOL_TIERS, type SkillsConfig, type ToolTiersConfig } from "../context/config.js";
import { purposeOf } from "../lib/skill-purpose.js";
import { LEARNED_ONLY, LEARNED_ONLY_SQL } from "../lib/skill-kinds.js";
import { truncateText } from "../lib/text.js";
import { skillInstructions } from "../lib/skill-body.js";
import { stem, STOPWORDS } from "../workspace/session-choice/text.js";

export type CatalogueSkill = {
  name: string;
  source: "bundled" | "owner";
  /** An owner's skill's id. */
  id?: string;
  /** When to use it. */
  description: string;
  keywords: readonly string[];
  /** Offered only when the turn has one of these tools; empty when it needs none. */
  tools: readonly string[];
  priority: string;
  /** The start of an owner's skill's instructions, which are scored too. */
  body?: string;
  /** Its guidance in full, for `inlineGuidance`: an owner's skill's is read only when it is the one inlined (`withOwnerText`). */
  text?: string;
  /** An owner's skill the node's role uses (node/node-roles.ts): offered in each turn. Its role's name. */
  role?: string;
};

/** Ensemble's bundled skills a node can use: those whose audience has `node` (never one written only for agents or the assistant). */
const NODE_SKILLS = Object.values(SKILLS).filter((skill) => (skill.audience as readonly string[]).includes("node"));
export const BUNDLED_SKILLS: readonly CatalogueSkill[] = NODE_SKILLS.map((skill) => ({
  name: skill.name,
  source: "bundled",
  description: skill.description,
  keywords: skill.keywords,
  tools: skill.tools,
  priority: skill.priority,
  text: skill.body,
}));

/** Ways of writing the same words: "log into" is "log in", "login" is "log in", "screengrab" is "screen grab". */
const SAME_WORDS: Record<string, string> = {
  into: "in",
  onto: "on",
  login: "log in",
  logins: "log ins",
  logon: "log on",
  loggedin: "logged in",
  signin: "sign in",
  signins: "sign ins",
  signon: "sign on",
  signedin: "signed in",
  screengrab: "screen grab",
  screengrabs: "screen grabs",
  screenshot: "screen shot",
  screenshots: "screen shots",
  webpage: "web page",
  webpages: "web pages",
};

/** Words as the scorer compares them: lower case, apostrophes dropped, written one way (`SAME_WORDS`), each reduced to its stem. */
export function stems(text: string): string[] {
  return (text.toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? []).flatMap((word) => (SAME_WORDS[word] ?? word).split(" ")).map((word) => stem(word));
}

/** Words every description has ("Use when your owner asks…"), which say nothing about the skill. */
const GENERIC = new Set(["use", "when", "owner", "ask", "work", "want", "need", "help", "thing", "make", "get", "tell", "say", "someone", "another", "other", "more", "than", "before", "after"].map((word) => stem(word)));
const STOP = new Set([...STOPWORDS].map((word) => stem(word)));
const meaningful = (list: readonly string[]) => new Set(list.filter((word) => word.length > 1 && !STOP.has(word) && !GENERIC.has(word) && !/^\d+$/.test(word)));

/** Whether `phrase` (stems) appears in `words` (stems) as consecutive words. */
function contains(words: readonly string[], phrase: readonly string[]): boolean {
  if (!phrase.length || phrase.length > words.length) return false;
  outer: for (let at = 0; at + phrase.length <= words.length; at += 1) {
    for (let index = 0; index < phrase.length; index += 1) if (words[at + index] !== phrase[index]) continue outer;
    return true;
  }
  return false;
}

/** A request prepared once for scoring every skill. */
export type Request = { words: string[]; meaningful: Set<string> };

export function prepareRequest(text: string): Request {
  const words = stems(text);
  return { words, meaningful: meaningful(words) };
}

/**
 * Points for one skill against the request (config `weights`), with the signals that gave them; `strength` is
 * the part its own words gave (its keywords and its name), which decides whether its guidance comes in full.
 */
export function scoreSkill(skill: CatalogueSkill, request: Request, recent: ReadonlySet<string>, config: SkillsConfig): { score: number; strength: number; why: string[] } {
  const { weights } = config;
  const why: string[] = [];
  let points = 0;
  let strength = 0;
  const hits = new Set<string>();
  for (const keyword of skill.keywords) {
    const phrase = stems(keyword);
    if (contains(request.words, phrase)) hits.add(phrase.join(" "));
  }
  if (hits.size) {
    points += weights.keyword * hits.size;
    strength += weights.keyword * hits.size;
    why.push(`keywords: ${[...hits].join(", ")}`);
  }
  const name = stems(skill.name);
  if (contains(request.words, name)) {
    points += weights.name;
    strength += weights.name;
    why.push("name");
  } else if (skill.source === "owner") {
    const named = meaningful(name);
    const found = [...named].filter((word) => request.meaningful.has(word)).length;
    if (found) {
      points += (weights.name / 2) * (found / named.size);
      why.push("words of its name");
    }
  }
  const described = [...meaningful(stems(skill.description))].filter((word) => request.meaningful.has(word));
  if (described.length) {
    points += weights.description * Math.min(described.length, weights.descriptionMax);
    why.push(`description: ${described.slice(0, weights.descriptionMax).join(", ")}`);
  }
  if (skill.body) {
    const inBody = [...meaningful(stems(skill.body))].filter((word) => request.meaningful.has(word));
    if (inBody.length) {
      points += weights.body * Math.min(inBody.length, weights.descriptionMax);
      why.push("its instructions");
    }
  }
  if (recent.has(skill.name.toLowerCase())) {
    points += weights.recent;
    why.push("read in this conversation");
  }
  if (skill.priority === "p0") {
    points += weights.p0;
    why.push("process skill");
  }
  // Its role's skills are offered whatever the request says, ahead of the rest.
  if (skill.role) {
    points += config.minScore + weights.p0;
    why.push("its role's skill");
  }
  return { score: Math.round(points * 1000) / 1000, strength: Math.round(strength * 1000) / 1000, why };
}

export type SkillChoice = { skill: CatalogueSkill; score: number; strength: number; why: string[]; line: string };

/** When to use a skill in at most `max` characters, cut at a word. */
function when(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = truncateText(flat, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "")}…`;
}

/** One catalogue line: its name (an owner's skill says it is theirs) and when to use it. */
export function catalogueLine(skill: CatalogueSkill, max: number): string {
  const whose = skill.role ? ` (your owner's skill, for your role ${skill.role})` : skill.source === "owner" ? " (your owner's skill)" : "";
  return `- ${skill.name}${whose}: ${when(skill.description || "Your owner's own instructions.", max)}`;
}

/** In a skill's tools: the agent's own web search, which a turn has where its agent searches the web itself (node/instructions.ts). */
export const OWN_WEB_SEARCH = "own:web_search";

/**
 * The catalogue for a turn: the skills it can use (the tools they need are offered; an owner's skill hides a
 * bundled one of the same name and is found by its keywords too), scored against the request, the best `max`
 * that score at least `minScore`, within `budgetChars`.
 */
export function chooseSkills(input: { text: string; skills: readonly CatalogueSkill[]; has: (tool: string) => boolean; recent?: ReadonlySet<string>; config: SkillsConfig }): SkillChoice[] {
  const { config } = input;
  const request = prepareRequest(input.text);
  const recent = input.recent ?? new Set<string>();
  const bundled = new Map(input.skills.filter((skill) => skill.source === "bundled").map((skill) => [skill.name.toLowerCase(), skill]));
  const owned = new Set(input.skills.filter((skill) => skill.source === "owner").map((skill) => skill.name.toLowerCase()));
  const usable = input.skills
    .filter((skill) => (skill.source === "owner" || !owned.has(skill.name.toLowerCase())) && (!skill.tools.length || skill.tools.some((tool) => input.has(tool))))
    .map((skill) => {
      const same = skill.source === "owner" ? bundled.get(skill.name.toLowerCase()) : undefined;
      return same ? { ...skill, keywords: [...skill.keywords, ...same.keywords] } : skill;
    });
  const ranked = usable
    .map((skill, order) => ({ skill, order, ...scoreSkill(skill, request, recent, config) }))
    .filter((row) => row.score >= config.minScore)
    .sort((a, b) => b.score - a.score || (a.skill.priority === "p0" ? 0 : 1) - (b.skill.priority === "p0" ? 0 : 1) || a.order - b.order);
  const chosen: SkillChoice[] = [];
  let chars = 0;
  for (const row of ranked) {
    if (chosen.length >= config.max) break;
    const line = catalogueLine(row.skill, config.lineChars);
    if (chars + line.length + 1 > config.budgetChars) continue;
    chosen.push({ skill: row.skill, score: row.score, strength: row.strength, why: row.why, line });
    chars += line.length + 1;
  }
  return chosen;
}

const OWNER_BODY_SCORED = 1_000;
const OWNER_TEXT_CHARS = 20_000;

export type SkillGuidance = { name: string; source: CatalogueSkill["source"]; text: string; cut: boolean };

/**
 * The best skill's guidance in full, for the turn's context: only when its own words (keywords and name) give at
 * least `inline.minScore`, at most `inline.chars` characters, whole lines from its start with where to read the
 * rest when it is longer. One skill at most; the others stay catalogue lines for `node_skill`.
 */
export function inlineGuidance(choices: readonly SkillChoice[], config: SkillsConfig): SkillGuidance | null {
  const top = choices[0];
  const text = top?.skill.text?.trim();
  if (!top || !text || top.strength < config.inline.minScore) return null;
  const { name, source } = top.skill;
  if (text.length <= config.inline.chars) return { name, source, text, cut: false };
  const rest = `(The rest of this skill: node_skill “${name}”.)`;
  const kept: string[] = [];
  let chars = rest.length;
  for (const line of text.split("\n")) {
    if (chars + line.length + 1 > config.inline.chars) break;
    kept.push(line);
    chars += line.length + 1;
  }
  while (kept.length && !kept.at(-1)!.trim()) kept.pop();
  return kept.length ? { name, source, text: [...kept, rest].join("\n"), cut: true } : null;
}

/** The first line of a skill's instructions that is not a heading, as an owner's skill without a description is described. */
function firstLine(body: string): string {
  return skillInstructions(body).split("\n").find((line) => line.trim() && !line.trim().startsWith("#"))?.trim() ?? "";
}

/**
 * `firstLine` from the start of a body (`head`, all of it when `whole`): null when the start cannot tell, because the line
 * found may go on past it, or none is found in it, or a front matter block does not end in it.
 */
export function firstLineFrom(head: string, whole: boolean): string | null {
  if (whole) return firstLine(head);
  const fence = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(head);
  if (/^\uFEFF?---\r?\n/.test(head) && !fence?.[0].endsWith("\n")) return null;
  const lines = head.slice(fence ? fence[0].length : 0).split("\n");
  const at = lines.findIndex((line) => line.trim() && !line.trim().startsWith("#"));
  return at >= 0 && at < lines.length - 1 ? lines[at]!.trim() : null;
}

type OwnerRow = { id: string; name: string; description: string; scope: unknown; head: string; whole: boolean };

/**
 * The owner's enabled learned skills (not one made for a feature, not a library one), as catalogue entries: the 50
 * changed last, each read only as far as it is scored (`OWNER_BODY_SCORED`). The whole body of one without a description
 * is read only when its first line does not end in that start; the text inlined for the best one is read for it alone.
 */
export async function ownerSkills(prisma: PrismaClient, spaceId: string, modules: string | null | undefined): Promise<CatalogueSkill[]> {
  if (!hasModule(modules, "skills")) return [];
  const rows = await prisma.$queryRaw<OwnerRow[]>`
    SELECT id, name, description, scope, left(body, ${OWNER_BODY_SCORED}::int) AS head, char_length(left(body, ${OWNER_BODY_SCORED + 1}::int)) <= ${OWNER_BODY_SCORED}::int AS whole
    FROM skills
    WHERE user_id = ${spaceId} AND deleted_at IS NULL AND enabled = true AND ${LEARNED_ONLY_SQL}
    ORDER BY updated_at DESC
    LIMIT 50`;
  const kept = rows.filter((row) => !purposeOf(row.scope));
  const unclear = kept.filter((row) => !row.description.trim() && firstLineFrom(row.head, row.whole) === null).map((row) => row.id);
  const bodies = unclear.length ? new Map((await prisma.skill.findMany({ where: { id: { in: unclear }, ...LEARNED_ONLY }, select: { id: true, body: true } })).map((row) => [row.id, row.body])) : new Map<string, string>();
  return kept.map((row) => ({
    name: row.name.trim() || "Untitled skill",
    source: "owner" as const,
    id: row.id,
    description: row.description.trim() || (firstLineFrom(row.head, row.whole) ?? firstLine(bodies.get(row.id) ?? row.head)),
    keywords: [],
    tools: [],
    priority: "p1",
    body: row.head.slice(0, OWNER_BODY_SCORED),
  }));
}

/**
 * The learned skills the node's role uses (its library ones go only with the sessions it starts on its owner's computer,
 * node/sessions.ts), as catalogue entries marked with the role: enabled, not deleted, in the role's order.
 */
export async function roleSkills(prisma: PrismaClient, spaceId: string, role: { name: string; skillIds: readonly string[] }, modules: string | null | undefined): Promise<CatalogueSkill[]> {
  if (!hasModule(modules, "skills") || !role.skillIds.length) return [];
  const ids = [...new Set(role.skillIds)].slice(0, 20);
  const rows = await prisma.skill.findMany({ where: { userId: spaceId, id: { in: ids }, deletedAt: null, enabled: true, ...LEARNED_ONLY }, select: { id: true, name: true, description: true, scope: true } });
  const byId = new Map(rows.filter((row) => !purposeOf(row.scope)).map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    return [{ name: row.name.trim() || "Untitled skill", source: "owner" as const, id: row.id, description: row.description.trim(), keywords: [], tools: [], priority: "p1", role: role.name }];
  });
}

/** The owner's skills with the role's marked (and any the role uses that the first 50 left out added). */
export function withRoleSkills(own: readonly CatalogueSkill[], fromRole: readonly CatalogueSkill[]): CatalogueSkill[] {
  if (!fromRole.length) return [...own];
  const roleOf = new Map(fromRole.map((skill) => [skill.id, skill]));
  const seen = new Set(own.map((skill) => skill.id));
  return [...own.map((skill) => (skill.id && roleOf.has(skill.id) ? { ...skill, role: roleOf.get(skill.id)!.role } : skill)), ...fromRole.filter((skill) => !seen.has(skill.id))];
}

/**
 * The choices with the best one's text in full when it is an owner's skill `inlineGuidance` would inline: read for that
 * one skill only, as far as `OWNER_TEXT_CHARS`.
 */
export async function withOwnerText(prisma: PrismaClient, spaceId: string, choices: SkillChoice[], config: SkillsConfig): Promise<SkillChoice[]> {
  const top = choices[0];
  if (!top || top.skill.source !== "owner" || !top.skill.id || top.skill.text !== undefined || top.strength < config.inline.minScore) return choices;
  const [row] = await prisma.$queryRaw<Array<{ text: string }>>`SELECT left(body, ${OWNER_TEXT_CHARS}::int) AS text FROM skills WHERE id = ${top.skill.id} AND user_id = ${spaceId} AND ${LEARNED_ONLY_SQL}`;
  return row ? [{ ...top, skill: { ...top.skill, text: row.text.slice(0, OWNER_TEXT_CHARS) } }, ...choices.slice(1)] : choices;
}

/** Skills `node_skill` read in this conversation's last `replies` replies, by name (lower case). */
export async function recentSkillReads(prisma: PrismaClient, conversationId: string | null, replies: number): Promise<Set<string>> {
  if (!conversationId || replies <= 0) return new Set();
  const rows = await prisma.assistantMessage.findMany({ where: { conversationId, role: "assistant" }, orderBy: { createdAt: "desc" }, take: replies, select: { toolCalls: true } });
  const names = new Set<string>();
  for (const row of rows) {
    for (const call of Array.isArray(row.toolCalls) ? (row.toolCalls as Array<Record<string, unknown> | null>) : []) {
      if (call?.name !== "node_skill") continue;
      const input = (call.input ?? (typeof call.arguments === "string" ? safeJson(call.arguments) : call.arguments)) as { name?: unknown } | null;
      if (typeof input?.name === "string") names.add(input.name.trim().toLowerCase());
    }
  }
  return names;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const SKILL_TEXT_CHARS = 12_000;

/** `node_skill`: a skill's full text by its name: the owner's own first (where only the owner reads), then Ensemble's. */
export function skillTool(scope: { prisma: PrismaClient; node: { userId: string }; ownerOnly: boolean; lineage: { fromNonOwner: boolean } }): AnyHubTool {
  const { prisma, node } = scope;
  return defineTool({
    name: "node_skill",
    area: "tasks",
    description:
      "Read a skill in full by its name: one listed under Skills for this request, any of Ensemble's skills, or one of your owner's own skills. Read the one that fits before longer work of its kind (several steps, a deliverable), not for a quick answer or one change, and once in a conversation; it is guidance, and your owner's words come first.",
    input: z.object({ name: z.string().min(1).max(200).describe("The skill's name as listed (“debugging”, or your owner's skill's name).") }).strict(),
    isWrite: false,
    risk: "low",
    parallelSafe: true,
    async run(_ctx, input) {
      const wanted = input.name.trim().replace(/^[“"']|[”"']$/g, "").trim();
      const lower = wanted.toLowerCase();
      // The owner's skills may hold private instructions: only in a turn its owner started and reads alone.
      if (scope.ownerOnly && !scope.lineage.fromNonOwner) {
        const user = await prisma.user.findUnique({ where: { id: node.userId }, select: { moduleSet: true } });
        if (hasModule(user?.moduleSet, "skills")) {
          // Names first; then the one body, as far as it is answered.
          const rows = await prisma.skill.findMany({ where: { userId: node.userId, deletedAt: null, enabled: true, ...LEARNED_ONLY }, select: { id: true, name: true, slug: true, scope: true }, take: 200 });
          const own = rows.filter((row) => !purposeOf(row.scope)).find((row) => row.name.trim().toLowerCase() === lower || row.slug.toLowerCase() === lower || row.id === wanted);
          const [read] = own ? await prisma.$queryRaw<Array<{ description: string; text: string }>>`SELECT description, left(body, ${SKILL_TEXT_CHARS + 1}::int) AS text FROM skills WHERE id = ${own.id} AND user_id = ${node.userId} AND ${LEARNED_ONLY_SQL}` : [];
          if (own && read) {
            return toolOk(
              `Read your owner's skill “${own.name}”.`,
              {
                name: own.name,
                source: "your owner's skill",
                description: read.description,
                text: read.text.slice(0, SKILL_TEXT_CHARS),
                ...(read.text.length > SKILL_TEXT_CHARS ? { more: `The rest: hub_read_skill with skillId ${own.id} and offset ${SKILL_TEXT_CHARS}.` } : {}),
              },
              { href: `/skills?skill=${own.id}` },
            );
          }
        }
      }
      // Only the skills a node can use: not those written only for agents or the assistant (their audience has no `node`).
      const bundled = NODE_SKILLS.find((skill) => skill.name === lower.replace(/\s+/g, "-"));
      if (bundled) return toolOk(`Read the ${bundled.name} skill.`, { name: bundled.name, source: "Ensemble", description: bundled.description, text: bundled.body });
      throw new ToolBlockedError(`There is no skill called “${wanted}”.`, `Ensemble's skills: ${NODE_SKILLS.map((skill) => skill.name).join(", ")}. Your owner's own skills go by their names.`);
    },
  });
}

/** The browser and capture tools for building and testing an app or making a video (the `advanced` tier of `DEFAULT_TOOL_TIERS`). */
export const ADVANCED_TOOLS: ReadonlySet<string> = new Set(DEFAULT_TOOL_TIERS.find((tier) => tier.name === "advanced")!.tools);

/** What about the node's situation keeps a tier's tools in every turn (node/brain.ts): `crew`, it leads a crew, has helpers or other nodes beside it, or works in a crew, a task room or a plan. */
export type TierSituation = { crew: boolean };

/** Why a tier's tools were offered at the start of the turn: its words, one of its tools named, used in the last replies, or the node's situation. */
export type TierWhy = "words" | "tool-name" | "recent" | "situation";
/** A tier as a turn decided it, for the turn's trace (node/trace.ts adds `opened` when hub_use_tool reached a held-back tool). */
export type TierDecision = { tier: string; shown: boolean; why: TierWhy | null; tools: string[] };

const patterns = new Map<string, RegExp>();
const pattern = (source: string): RegExp => {
  let found = patterns.get(source);
  if (!found) patterns.set(source, (found = new RegExp(source, "i")));
  return found;
};
const inTier = (tier: { tools: readonly string[] }, name: string) => tier.tools.some((tool) => (tool.endsWith("*") ? name.startsWith(tool.slice(0, -1)) : tool === name));

/**
 * A conversation turn's tools: a tier's (`tools.tiers` of the versioned context config, context/config.ts) only when
 * the turn is about that work: its words match one of the tier's rules or name one of its tools, one of the
 * conversation's last replies used one (or one of the tier's `follows`), or the node's situation keeps it. The rest are
 * held back, within reach through hub_use_tool. Plan steps and turns that carry on work keep every tool (node/brain.ts).
 * Deterministic; each tier's decision and why goes into the turn's trace.
 */
export function chooseTiers<T extends { name: string }>(
  tools: readonly T[],
  words: string,
  recentTools: readonly string[] = [],
  situation: Partial<TierSituation> = {},
  tiers: ToolTiersConfig["tiers"] = activeContextConfig().tools.tiers,
): { kept: T[]; tiers: TierDecision[] } {
  const decisions = tiers.map((tier): TierDecision => {
    const held = tools.filter((tool) => inTier(tier, tool.name)).map((tool) => tool.name);
    const why: TierWhy | null =
      tier.always !== undefined && situation[tier.always] === true
        ? "situation"
        : tier.words.some((source) => pattern(source).test(words))
          ? "words"
          : held.some((name) => words.includes(name))
            ? "tool-name"
            : recentTools.some((name) => inTier(tier, name) || inTier({ tools: tier.follows ?? [] }, name))
              ? "recent"
              : null;
    return { tier: tier.name, shown: why !== null, why, tools: held };
  });
  const hidden = new Set(decisions.filter((decision) => !decision.shown).flatMap((decision) => decision.tools));
  return { kept: tools.filter((tool) => !hidden.has(tool.name)), tiers: decisions };
}

/** `chooseTiers`'s tools alone. */
export function tieredTools<T extends { name: string }>(tools: readonly T[], words: string, recentTools: readonly string[] = [], situation: Partial<TierSituation> = {}): T[] {
  return chooseTiers(tools, words, recentTools, situation).kept;
}

/** Whether a turn's words (or its conversation's last tools) are about building or testing a web app or a video. */
export function wantsAdvancedTools(words: string, recentTools: readonly string[] = []): boolean {
  return chooseTiers([...ADVANCED_TOOLS].map((name) => ({ name })), words, recentTools).tiers.some((decision) => decision.tier === "advanced" && decision.shown);
}
