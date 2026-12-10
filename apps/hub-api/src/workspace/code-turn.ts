/**
 * The harness around a Code tab turn (docs/16 §9): how the turn's agent session starts (fresh, resume,
 * handoff or fork, workspace/sessions.ts), the handoff record a new session gets, the skills the agent is
 * pointed to on this computer (workspace/run-skills.ts; nothing is written into its folder), and the turn
 * packet (turn-packet.ts) that goes with the owner's message. A session's later turns get only what changed since the packet it last got; the run keeps
 * what it delivered (`Run.packet`), its version (`Run.promptVersion`) and the skills (`Run.skillIds`,
 * `Run.skillSignatures`).
 */
import { hostname } from "node:os";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { CompletionSchema, parseCompletion, saveCompletion, type Completion } from "./completion.js";
import { steerPrompt } from "./engine-watch.js";
import { ownerSkillsHere, recordLabel, skillBlock, skillLines, skillReadsOf, type NamedSkill, type PointedSkill } from "./run-skills.js";
import { pruneSkillLeftovers } from "./skill-leftovers.js";
import { buildHandoff, HandoffRecord, renderHandoff, saveHandoff, writeHandoffFile, type HandoffReason } from "./handoff-record.js";
import { ownWords } from "./mentioned.js";
import { continuesSessionOf, handoffReasonOf, sessionOperation, type SessionOperation } from "./sessions.js";
import { isCodeAgentTurn, steerOf } from "./trust.js";
import { acceptanceOf, buildPacket, packetRecordOf, packetSource, packetSummary, PacketSummarySchema, parsePacketSource, type Criterion, type Delivered, type OwnerSkill, type PacketRecord, type PacketSource } from "./turn-packet.js";
import type { JobContext } from "./tools.js";
import { contextPart, keepRunContext, RUN_SKILLS, type RunSkill } from "./run-context.js";
import { childRoleOf, isTeamLeadTurn, teamPacket, teamSnapshotOf, teamStepOf, teamWaitingOf, teamWakeOf, waitingLines } from "../roles/orchestration.js";
import { jobOrigin } from "../remote/origin.js";
import { TEAM_WORKTREES_EVENT } from "../roles/team-worktrees.js";

/** The owner's run profile instructions for Code tab turns, as the composer sent them (`context.profileInstructions`). */
export function profileInstructionsOf(context: unknown): string | null {
  const value = typeof context === "object" && context !== null ? (context as { profileInstructions?: unknown }).profileInstructions : undefined;
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 4000) : null;
}

/** The message's acceptance criteria, then the task's, with ids that do not clash; at most 12. */
export function turnCriteria(message: string, task: readonly Criterion[]): Criterion[] {
  const own = acceptanceOf(ownWords(message));
  const out = [...own];
  const ids = new Set(own.map((row) => row.id));
  const texts = new Set(own.map((row) => row.text.toLowerCase()));
  let next = 1;
  for (const row of task) {
    if (out.length >= 12 || texts.has(row.text.toLowerCase())) continue;
    let id = row.id;
    if (ids.has(id)) {
      while (ids.has(`AC-${next}`)) next += 1;
      id = `AC-${next}`;
    }
    ids.add(id);
    texts.add(row.text.toLowerCase());
    out.push({ id, text: row.text });
  }
  return out;
}

type Db = PrismaClient | Prisma.TransactionClient;
type Link = { id: string; provider: string | null; model: string; context: unknown; continueFromJobId: string | null; runId: string | null };
const LINK = { id: true, provider: true, model: true, context: true, continueFromJobId: true, runId: true } as const;

/** What the session's packets delivered last: back from `from` while the runs are in the same session. */
export async function lastDelivered(db: Db, job: { provider: string | null; model: string; context: unknown }, from: string | null): Promise<Delivered | null> {
  let child: { provider: string | null; model: string; context: unknown } = job;
  let id = from;
  for (let hops = 0; id && hops < 30; hops += 1) {
    const run: Link | null = await db.workspaceJob.findUnique({ where: { id }, select: LINK });
    if (!run || !continuesSessionOf(child, run)) return null;
    const record = run.runId ? packetRecordOf((await db.run.findUnique({ where: { id: run.runId }, select: { packet: true } }))?.packet) : null;
    if (record) return record.delivered;
    child = run;
    id = run.continueFromJobId;
  }
  return null;
}

export type CodeTurn = {
  prompt: string;
  record: PacketRecord;
  operation: SessionOperation;
  handoff: { record: HandoffRecord; reason: HandoffReason; file: string | null } | null;
  /** The skills the turn's Skills block points to, in its order (workspace/run-skills.ts). */
  skills: PointedSkill[];
  /** The folders its agent may read skills in (`JobContext.skillReads`). */
  reads: string[];
};

/** A skill the thread or its role names, as the computer finds it: by its id and text (workspace/run-skills.ts). */
const namedSkill = (skill: OwnerSkill): NamedSkill => ({
  id: skill.id,
  slug: skill.slug,
  name: skill.name,
  description: skill.description,
  ...(skill.kind ? { kind: skill.kind } : {}),
  ...(skill.body !== undefined ? { body: skill.body } : {}),
  ...(skill.manualOnly ? { manualOnly: true } : {}),
});

export type CodeTurnInput = {
  /** How the packet names the owner. */
  owner: string;
  /** The run's rules, one "- …" line each. */
  rules: string[];
  /** The agent session the turn resumes, if it does. */
  resume: string | null;
  /** The agent no longer had that session: start a new one with a handoff record. */
  sessionGone?: boolean;
  /** The folder's commit when the turn started. */
  head: string | null;
  /** The owner's time zone, when the packet's facts do not carry one. */
  timezone: string;
  /** Tests give the facts; otherwise the claim's (a paired computer) or this computer's records. */
  source?: PacketSource;
  now?: Date;
  /** Where a part of the harness that could not be made is logged (the turn goes on without it). */
  warn?: (error: unknown, message: string) => void;
};

/** Everything the turn sends with the owner's message, and how its session starts. Writes the handoff record. */
export async function prepareCodeTurn(ctx: Pick<JobContext, "prisma" | "job" | "userId" | "root" | "secretEnv" | "accessMode">, input: CodeTurnInput): Promise<CodeTurn> {
  const { prisma, job } = ctx;
  const skipped = (message: string) => (error: unknown) => {
    input.warn?.(error, message);
    return null;
  };
  const parent = job.continueFromJobId ? await prisma.workspaceJob.findUnique({ where: { id: job.continueFromJobId }, select: LINK }) : null;
  let operation = sessionOperation(job, parent);
  let reason: HandoffReason | null = operation === "handoff" ? handoffReasonOf(job, parent!) : operation === "fork" ? "fork" : null;
  // Same agent, but its session is gone (or never started): a new session that gets a record of the earlier one.
  if (parent && (input.sessionGone || (operation === "resume" && !input.resume))) {
    operation = "handoff";
    reason = "session_gone";
  }
  const resumed = operation === "resume" && Boolean(input.resume);
  const source = input.source ?? parsePacketSource((job.context as { codePacket?: unknown } | null)?.codePacket) ?? (await packetSource(prisma, ctx.userId, job));

  const role = childRoleOf(job.context);
  // A read-only turn writes nothing in its folder: read-only runs read one folder side by side (workspace/assign.ts `readOnlyKeys`).
  const folderReadOnly = ctx.accessMode === "review";
  // Skill folders an older Ensemble wrote here go, while they are as it left them (workspace/skill-leftovers.ts).
  if (!folderReadOnly) await pruneSkillLeftovers(ctx.root).catch(skipped("could not take out the skill folders an older Ensemble wrote in this folder"));
  // The skills the thread names (linked on its tasks, @mentioned), then its role's: a lead's own role or a child thread's.
  const roleOnly = (source.roleSkills ?? []).filter((skill) => !source.skills.some((linked) => linked.id === skill.id));
  const fromWeb = jobOrigin(job.context) === "web";
  const named = (await ownerSkillsHere([...source.skills, ...roleOnly].map(namedSkill)).catch(skipped("could not find the thread's skills on this computer"))) ?? [];
  const space = fromWeb ? (source.space ?? null) : null;
  const skills = (await skillBlock({ named, work: ownWords(job.instructions), space, fromWeb, ensembleTools: true }).catch(skipped("could not list the skills for the turn"))) ?? named;
  const reads = (await skillReadsOf(skills, { space, fromWeb }).catch(skipped("could not list the folders the turn's skills are in"))) ?? [];

  let handoff: CodeTurn["handoff"] = null;
  if (reason && parent) {
    const record = await buildHandoff(prisma, {
      userId: ctx.userId,
      to: { agent: job.provider ?? "unknown" },
      reason,
      sourceJobId: parent.id,
      computer: hostname(),
      head: input.head,
      secrets: Object.values(ctx.secretEnv ?? {}),
      now: input.now,
    }).catch(skipped("could not make the handoff record"));
    if (record) {
      await saveHandoff(prisma, record, { userId: ctx.userId, jobId: job.id, sourceJobId: parent.id, reason });
      // A read-only turn writes nothing in its folder: the record comes in the packet alone.
      const file = folderReadOnly ? null : await writeHandoffFile(ctx.root, record).catch(skipped("could not write the handoff record to the folder"));
      handoff = { record, reason, file };
    }
  }

  const steer = steerOf(job.context);
  const leads = isTeamLeadTurn(job.context) ? teamSnapshotOf(job.context) : null;
  // A lead hears which of its roles wait for the owner: as the web said when this computer took the turn, else read here.
  const waiting = !leads ? [] : jobOrigin(job.context) === "web" ? teamWaitingOf(job.context) : await import("../roles/team-run.js").then(({ waitingRoles }) => waitingRoles(prisma, ctx.userId, job.taskId)).catch(skipped("could not read the team's waiting roles"));
  const built = buildPacket({
    owner: input.owner,
    root: ctx.root,
    rules: input.rules,
    source,
    profile: profileInstructionsOf(job.context),
    skills: skillLines(skills).map((line, at) => ({ name: recordLabel(skills[at]!), line })),
    acceptance: turnCriteria(job.instructions, source.acceptance),
    timezone: source.timezone ?? input.timezone,
    now: input.now,
    handoff: handoff ? { id: handoff.record.id, text: renderHandoff(handoff.record) } : null,
    // The message as queued, with what it mentions read in full (`withMentionedContent`), not the composer's words alone.
    message: job.instructions,
    previous: resumed ? await lastDelivered(prisma, job, job.continueFromJobId) : null,
    // A team's lead gets its roles and how to run the work; a role's thread, its role (roles/orchestration.ts).
    team: leads ? teamPacket(leads, input.owner) : null,
    waiting: waitingLines(waiting ?? []),
    role: role ? { name: role.name, instructions: role.instructions, branch: role.worktree?.branch ?? null } : null,
    from: role && teamStepOf(job.context) ? "lead" : teamWakeOf(job.context) ? "team" : "owner",
  });
  // A steer leads with the note that the turn at work was cut off for it, before what changed and the message.
  return { prompt: steer && resumed ? steerPrompt(built.prompt) : built.prompt, record: { ...built.record, operation }, operation, handoff, skills, reads };
}

/**
 * The turn's provenance on its run (`workspace/run-context.ts`): its version, the skills it gave the agent and
 * its prompt's fingerprint, kept before the agent gets the turn. Never the packet: `lastDelivered` takes a kept
 * packet for one the session has, so a turn that fails before the agent gets it must not leave one.
 */
export async function keepCodeTurnContext(db: Db, runId: string, turn: CodeTurn): Promise<void> {
  const skills: RunSkill[] = turn.skills.slice(0, RUN_SKILLS).map((skill) => skill.run);
  await keepRunContext(db, runId, { schema: "ensemble.run-context/1", promptVersion: turn.record.version, skills, parts: [contextPart("prompt", turn.prompt)] });
}

/** Keeps what the turn sent on its run once the agent has it: the packet and its version. */
export async function keepCodeTurn(db: Db, runId: string, turn: CodeTurn): Promise<void> {
  await db.run.update({
    where: { id: runId },
    data: {
      packet: turn.record as unknown as Prisma.InputJsonValue,
      promptVersion: turn.record.version,
    },
  });
}

const TURN_WORKTREES = 50;

/** What a paired computer sends about a Code tab turn with its end, for the web to keep on its own run. */
export const CodeTurnResult = z.object({
  completion: CompletionSchema.optional(),
  packet: PacketSummarySchema.optional(),
  skillIds: z.array(z.string().max(100)).max(RUN_SKILLS).optional(),
  skills: z.array(z.object({ name: z.string().max(100), source: z.enum(["ensemble", "owner", "library"]), sha256: z.string().max(80) })).max(RUN_SKILLS).optional(),
  handoff: z.object({ reason: z.enum(["agent", "subscription", "fork", "session_gone"]), record: HandoffRecord }).optional(),
  /** A team lead's turn: what became of its roles' worktrees as it ended (roles/team-worktrees.ts). */
  worktrees: z.array(z.object({ name: z.string().max(100), branch: z.string().max(200).nullable(), state: z.enum(["removed", "kept"]), reason: z.string().max(300).nullable() })).max(TURN_WORKTREES).optional(),
});
export type CodeTurnResult = z.infer<typeof CodeTurnResult>;

const LIST_CAPS: Partial<Record<keyof CodeTurnResult, number>> = { skillIds: RUN_SKILLS, skills: RUN_SKILLS, worktrees: TURN_WORKTREES };

/** The fields of a turn's result that were left out because they did not fit, and the lists cut to their cap. */
export type CodeTurnLoss = { dropped: string[]; cut: string[] };

/**
 * A Code tab turn's result from anything (what this computer kept, what a computer sent), read one field at
 * a time: a list is cut to its cap, and a field that still does not fit is left out, never the whole result.
 * `onLoss` hears which, once, when anything was cut or left out. Null when no field fits.
 */
export function codeTurnResultFrom(value: unknown, onLoss?: (loss: CodeTurnLoss) => void): CodeTurnResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const kept: Record<string, unknown> = {};
  const loss: CodeTurnLoss = { dropped: [], cut: [] };
  for (const [key, field] of Object.entries(CodeTurnResult.shape) as Array<[keyof CodeTurnResult, z.ZodTypeAny]>) {
    if (raw[key] === undefined) continue;
    const cap = LIST_CAPS[key];
    const long = cap !== undefined && Array.isArray(raw[key]) && (raw[key] as unknown[]).length > cap;
    const parsed = field.safeParse(long ? (raw[key] as unknown[]).slice(0, cap) : raw[key]);
    if (!parsed.success) loss.dropped.push(key);
    else {
      kept[key] = parsed.data;
      if (long) loss.cut.push(key);
    }
  }
  if (loss.dropped.length || loss.cut.length) onLoss?.(loss);
  return Object.keys(kept).length ? (kept as CodeTurnResult) : null;
}

/** The turn's facts this computer kept (its run's packet, skills and completion, and its handoff record), to send with its end. */
export async function codeTurnResultOf(db: Db, job: { id: string; runId: string | null; context: unknown }, scrub: (text: string) => string, onLoss?: (loss: CodeTurnLoss) => void): Promise<CodeTurnResult | null> {
  if (!isCodeAgentTurn(job.context) || !job.runId) return null;
  const run = await db.run.findUnique({ where: { id: job.runId }, select: { completion: true, packet: true, skillIds: true, skillSignatures: true } });
  const completion = parseCompletion(run?.completion);
  const record = packetRecordOf(run?.packet);
  const handoff = await db.sessionHandoff.findFirst({ where: { jobId: job.id }, orderBy: { createdAt: "desc" }, select: { reason: true, record: true } });
  const trees = await db.workspaceEvent.findFirst({ where: { jobId: job.id, kind: TEAM_WORKTREES_EVENT }, orderBy: { sequence: "desc" }, select: { data: true } });
  const worktrees = (trees?.data as { worktrees?: unknown } | null)?.worktrees;
  const deep = <T>(value: T): T => {
    if (typeof value === "string") return scrub(value) as T;
    if (Array.isArray(value)) return value.map(deep) as T;
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, deep(item)])) as T;
    return value;
  };
  return codeTurnResultFrom({
    ...(completion ? { completion: deep(completion) } : {}),
    ...(record ? { packet: packetSummary(record) } : {}),
    ...(run?.skillIds.length ? { skillIds: run.skillIds } : {}),
    ...(Array.isArray(run?.skillSignatures) && run.skillSignatures.length ? { skills: run.skillSignatures } : {}),
    ...(handoff ? { handoff: { reason: handoff.reason, record: deep(handoff.record) } } : {}),
    ...(Array.isArray(worktrees) && worktrees.length ? { worktrees } : {}),
  }, onLoss);
}

/** Keeps what a computer sent about a Code tab turn on the web's run, and its handoff record with the web's ids. */
export async function keepCodeTurnResult(db: Db, job: { id: string; userId: string; taskId: string; continueFromJobId: string | null }, runId: string, result: CodeTurnResult): Promise<void> {
  if (result.completion) await saveCompletion(db, runId, result.completion as Completion);
  if (result.worktrees?.length) await db.workspaceEvent.create({ data: { jobId: job.id, kind: TEAM_WORKTREES_EVENT, data: { worktrees: result.worktrees } } });
  await db.run.update({
    where: { id: runId },
    data: {
      ...(result.packet ? { packet: result.packet as unknown as Prisma.InputJsonValue, promptVersion: result.packet.version } : {}),
      ...(result.skillIds ? { skillIds: result.skillIds } : {}),
      ...(result.skills ? { skillSignatures: result.skills as Prisma.InputJsonValue } : {}),
    },
  });
  if (!result.handoff) return;
  const source = job.continueFromJobId ? await db.workspaceJob.findFirst({ where: { id: job.continueFromJobId, userId: job.userId }, select: { id: true, runId: true } }) : null;
  const record: HandoffRecord = {
    ...result.handoff.record,
    task: { ...result.handoff.record.task, id: job.taskId },
    from: { ...result.handoff.record.from, jobId: source?.id ?? result.handoff.record.from.jobId, runId: source?.runId ?? null },
  };
  const exists = await db.sessionHandoff.findUnique({ where: { id: record.id }, select: { id: true } });
  if (!exists) await saveHandoff(db, record, { userId: job.userId, jobId: job.id, sourceJobId: source?.id ?? null, reason: result.handoff.reason });
}
