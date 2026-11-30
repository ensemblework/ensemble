/**
 * The numbers Ensemble Node decides with (docs/35 §4, §5.7, §6.2-6.3), in one versioned config: the
 * router's brakes, the group modes' deadline, how big a plan may be, how far a stuck step climbs before its
 * owner is asked, the watchdog's stall rules, the crew's posting budget and how long a turn waits for an
 * offline computer. None is a limit of Ensemble's own on work: they are brakes
 * on runaway planning and waiting, with generous defaults. Every decision it records (`node_decisions`,
 * node/trace.ts) names the config's version and hash, so a decision can be judged again under other numbers.
 *
 * Tuning without a release: `ENSEMBLE_NODE_HEURISTICS_CONFIG` holds a JSON object with only the fields
 * to change, or the path of a file with one (read again at most once a minute). An invalid override is
 * ignored (the defaults apply) and logged.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";

const limit = (value: number) => z.number().int().min(1).max(1_000).default(value);

export const NodeHeuristics = z.object({
  /** Change it with every change of the defaults; recorded on each decision. */
  version: z.string().max(40).default("2026-12-01.1"),
  router: z
    .object({
      /** Node messages in a row in a room (not a helper's room) after which a node's message wakes nobody. */
      botStreak: limit(8),
      /** How deep a chain of node messages under one person's message goes before a node's message wakes nobody. */
      botDepth: limit(12),
      /** Nodes one person's message wakes at most. */
      humanFanout: limit(6),
      /** Nodes one node's message wakes at most. */
      nodeFanout: limit(3),
      /**
       * Node messages of one request (since the last person's message) that the loop brakes read: two nodes
       * saying the same things back and forth (`cycle`), or a node saying the same thing twice at once
       * (`duplicate`), wakes nobody.
       */
      loopWindow: limit(12),
      /** A message of at most this many words is an acknowledgement ("Done.", "ok"): it never counts as a repeat. */
      loopAckWords: z.number().int().min(0).max(20).default(3),
    })
    .default({}),
  groups: z
    .object({
      /** Independent views (node/groups.ts): how long the nodes asked have to answer before their answers are brought together anyway. */
      independentDeadlineSeconds: z.number().int().min(30).max(86_400).default(600),
    })
    .default({}),
  /** How big one plan may be (node/plan-contract.ts `validatePlan`, node/plans.ts `addStep`). */
  plans: z
    .object({
      /** Steps in one plan. */
      maxSteps: limit(100),
      /** Requirements in one plan. */
      maxRequirements: limit(60),
      /** Failed agent runs one attempt of a step may have; then its node reports instead of starting another (node/sessions.ts). */
      maxStepFailures: limit(8),
      /**
       * A member's first build or writing in a new plan continues its latest coding session in the same folder on the same
       * computer when that session ran within this many hours and nothing runs in it now (a follow-up to work it just did,
       * node/dispatch.ts `recentSession`). 0: always a new session.
       */
      continueSessionHours: z.number().int().min(0).max(168).default(6),
      /**
       * Steps a crew plan's lead may add on its own after the plan started (re-plan, unblock and report turns; steps added
       * in a turn its owner's message started do not count). Past it `node_plan_revise` refuses more, and a stuck step its
       * lead leaves goes into the report instead of a card (node/missions-core.ts `settle`).
       */
      maxAddedSteps: z.number().int().min(0).max(100).default(4),
      /**
       * Checks of one kind (verify or review) one piece of work gets in a crew plan, counted along its replacements:
       * replaced and fresh checks, retests and retries (not a retest its owner's change caused). Past it a failed check is
       * not repaired again, no further check of that work starts, and `node_plan_revise` refuses one (`checkAttempts`).
       */
      maxChecks: z.number().int().min(1).max(20).default(2),
      /** A crew plan's budget (a crew's `planBudget` overrides each): its lead's turns for it (re-plan, unblock, report and the like). */
      maxLeadTurns: limit(8),
      /** Ensemble credits its turns report (models Ensemble bills; the owner's own AI plan reports none). 0: no limit. */
      maxCredits: z.number().min(0).max(100_000).default(100),
      /**
       * Tokens in and out of its node turns and agent runs (what the owner's own AI plan reports), as reported: input read
       * again from the agent's cache counts in full, so it sits well above a plan's usual 2-4M (a long coding session alone
       * can pass 6M). 0: no limit.
       */
      maxTokens: z.number().int().min(0).max(1_000_000_000).default(20_000_000),
    })
    .default({}),
  /** The escalation ladder for a stuck step (node/missions-core.ts `settle`): turns of its lead before its owner gets a card. */
  escalation: z
    .object({
      /** With `unblock` off: re-plan turns the lead gets for one step that is blocked, failed the same way twice, or holds a conflict, counted along the steps that replaced it. */
      replanTurns: z.number().int().min(0).max(20).default(1),
      /** A step that ends stuck while other steps still work wakes its lead at once, once per attempt (an `unblock` turn, node/escalation.ts). */
      unblock: z.boolean().default(true),
      /**
       * The lead's turns for one stuck step (unblock turns that ran and re-plan turns together), counted along the step and
       * the steps that replaced it, before its owner gets the step's one card: a replacement or retry stuck again gets a second chance.
       */
      unblockTurns: z.number().int().min(0).max(20).default(2),
      /** How long the ladder waits for an unblock turn that started and never said it ended, before it takes the next rung anyway. */
      unblockMinutes: limit(30),
    })
    .default({}),
  /** The crew's posting budget (node/budget.ts): node texts in a crew that reach the owner's chat as messages. */
  posting: z
    .object({
      /** Node texts in a row, with no owner message in between, after which the next folds into the plan card's note (or is dropped when no plan runs). */
      streak: limit(2),
    })
    .default({}),
  /** A node turn whose model runs on its owner's paired computer while none is online (node/queue.ts `parkOffline`). */
  offline: z
    .object({
      /** How long the turn waits for the computer to come back before its step ends blocked (its plan's lead decides then). */
      waitMinutes: limit(30),
      /** How often a waiting turn checks whether the computer is back. */
      checkSeconds: z.number().int().min(5).max(3_600).default(30),
    })
    .default({}),
  /** A crew's lead (docs/35 §6.1; node/lead-tier.ts, node/board.ts, node/packet.ts). */
  crew: z
    .object({
      /**
       * read: a lead whose crew has members coordinates, with read-only hands: no computer writes, coding sessions,
       * helpers or own work, and no build, writing, check or review steps of its own. full: it keeps every tool a solo node has.
       */
      leadHands: z.enum(["read", "full"]).default("read"),
      /** About how many tokens the crew board a lead's turns read may take. */
      boardTokens: z.number().int().min(100).max(4_000).default(600),
      /** Characters of the owner's own words every task packet and step note carries: the request first, then the newest changes. */
      ownerWordsChars: z.number().int().min(200).max(6_000).default(1_500),
    })
    .default({}),
  /** The watchdog's rules for work that stopped moving (node/watchdog.ts `checkWork`). */
  stall: z
    .object({
      /** A working step with no agent run, card or turn of its own, unchanged for this long: its worker is asked once, then it ends blocked. */
      stepMinutes: limit(15),
      /** A mission with nothing working and nothing changed for this long: its next move (or its lead's turn) is made again. */
      missionMinutes: limit(15),
      /** The same failure this many times in one mission: its owner gets the card at once. */
      sameError: limit(3),
      /** A card waiting for its owner this long gets one reminder. */
      cardMinutes: limit(30),
    })
    .default({}),
});
export type NodeHeuristics = z.infer<typeof NodeHeuristics>;
export type RouterBrakes = NodeHeuristics["router"];
export type StallRules = NodeHeuristics["stall"];
export type CrewRules = NodeHeuristics["crew"];
export type PostingRules = NodeHeuristics["posting"];

export const DEFAULT_NODE_HEURISTICS: NodeHeuristics = NodeHeuristics.parse({});

/** `<version>:<hash>`, stored on every decision made with this config. */
export function heuristicsVersion(config: NodeHeuristics): string {
  return `${config.version}:${createHash("sha256").update(JSON.stringify(config)).digest("hex").slice(0, 12)}`;
}

let cached: { raw: string; at: number; config: NodeHeuristics } | null = null;
let warned = "";

/** The config this process decides with: the override when it is set and valid, else the defaults. */
export function activeHeuristics(log?: { warn: (data: unknown, message: string) => void }): NodeHeuristics {
  const raw = process.env.ENSEMBLE_NODE_HEURISTICS_CONFIG?.trim() ?? "";
  if (!raw) return DEFAULT_NODE_HEURISTICS;
  const inline = raw.startsWith("{");
  if (cached && cached.raw === raw && (inline || Date.now() - cached.at < 60_000)) return cached.config;
  let config = DEFAULT_NODE_HEURISTICS;
  try {
    const parsed = NodeHeuristics.safeParse(JSON.parse(inline ? raw : readFileSync(raw, "utf8")));
    if (!parsed.success) throw new Error(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "));
    config = parsed.data;
    warned = "";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (warned !== message) log?.warn({ err: message }, "ENSEMBLE_NODE_HEURISTICS_CONFIG ignored; Ensemble Node uses its defaults");
    warned = message;
  }
  cached = { raw, at: Date.now(), config };
  return config;
}

/** Test seam: forget the cached override. */
export function resetHeuristicsCache(): void {
  cached = null;
  warned = "";
}
