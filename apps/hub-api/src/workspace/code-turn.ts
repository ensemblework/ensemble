/**
 * The harness around a Code tab turn (docs/16 §9): how the turn's agent session starts (fresh, resume,
 * handoff or fork, workspace/sessions.ts), the handoff record a new session gets, the skills written
 * into the agent's own skill folder, and the turn packet (turn-packet.ts) that goes with the owner's
 * message. A session's later turns get only what changed since the packet it last got; the run keeps
 * what it delivered (`Run.packet`), its version (`Run.promptVersion`) and the skills (`Run.skillIds`,
 * `Run.skillSignatures`).
 */
import { hostname } from "node:os";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { CompletionSchema, parseCompletion, saveCompletion, type Completion } from "./completion.js";
import { steerPrompt } from "./engine-watch.js";
import { bundledSkillName, codingSkills, skillsToWrite, withStoredFiles, writeSkillFolder, type SkillFolder, type WrittenSkill } from "./engines/skill-folders.js";
import { skillInstructions } from "../lib/skill-body.js";
import { deviceSkillsRoot } from "../remote/skills.js";
import { buildHandoff, HandoffRecord, renderHandoff, saveHandoff, writeHandoffFile, type HandoffReason } from "./handoff-record.js";
import { ownWords } from "./mentioned.js";
import { continuesSessionOf, handoffReasonOf, sessionOperation, type SessionOperation } from "./sessions.js";
import { isCodeAgentTurn, steerOf } from "./trust.js";
import { acceptanceOf, buildPacket, packetRecordOf, packetSkills, packetSource, packetSummary, PacketSummarySchema, parsePacketSource, type Criterion, type Delivered, type PacketRecord, type PacketSource } from "./turn-packet.js";
import type { JobContext } from "./tools.js";
import { contextPart, keepRunContext, RUN_SKILLS, runContextOf, type RunSkill } from "./run-context.js";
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
  skills: SkillFolder | null;
  /** A read-only turn's skills, which came in its whole packet (`code/16-role-skills`), for the run's record. */
  inline?: RunSkill[];
  /** What the skill folder keeps once the turn ends: its skills without the role's own, so no later run loads them (`settleCodeTurnSkills`). */
  afterTurn?: WrittenSkill[] | null;
};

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

/** Everything the turn sends with the owner's message, and how its session starts. Writes the skills and the handoff record. */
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

  // A lead's own role and a child thread's role bring their skills, after the ones the thread links.
  const role = childRoleOf(job.context);
  const roleOnly = (source.roleSkills ?? []).filter((skill) => !source.skills.some((linked) => linked.id === skill.id));
  const ownSkills = [...source.skills, ...roleOnly];
  // A read-only turn writes nothing in its folder, not even the skill folder: read-only runs read one folder side by side
  // (workspace/assign.ts `readOnlyKeys`), so its skills come in the packet instead (`inline`).
  const folderReadOnly = ctx.accessMode === "review";
  const bundled = codingSkills();
  // A library skill's files beside its SKILL.md come from this computer's copy of the owner's skills.
  const toWrite = await withStoredFiles(skillsToWrite(bundled, ownSkills), deviceSkillsRoot()).catch(() => skillsToWrite(bundled, ownSkills));
  const written = await writeSkillFolder(ctx.root, job.provider ?? "", toWrite, { readOnly: folderReadOnly }).catch(skipped("could not write the skills for the agent"));
  const skills = written?.skills.length ? written : null;
  const inline = folderReadOnly ? inlineSkills(toWrite, bundled, roleOnly, source.skills) : [];
  // A role's own skills stay in the folder for its turn only, so a run after it (a read-only role's agent loading the
  // folder's skills by itself) never gets them: what stays is the thread's and Ensemble's, the same for every role.
  const roleNames = new Set(toWrite.filter((skill) => skill.id && roleOnly.some((own) => own.id === skill.id)).map((skill) => skill.name));
  const afterTurn = written && skills?.skills.some((skill) => roleNames.has(skill.name)) ? toWrite.filter((skill) => !roleNames.has(skill.name)) : null;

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
    // No folder written to (a read-only turn, nothing to do there, or it failed): the skills are as the session last had them.
    skills: !written ? "unchanged" : skills ? { folder: skills.rel, list: skills.skills.map((skill) => ({ name: skill.name, description: skill.description })) } : null,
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
    inlineSkills: inline,
    from: role && teamStepOf(job.context) ? "lead" : teamWakeOf(job.context) ? "team" : "owner",
  });
  // A steer leads with the note that the turn at work was cut off for it, before what changed and the message.
  return { prompt: steer && resumed ? steerPrompt(built.prompt) : built.prompt, record: { ...built.record, operation }, operation, handoff, skills, inline: built.record.mode === "full" ? inline.map((skill) => skill.run) : [], afterTurn };
}

/**
 * A read-only turn's skills for its packet, bounded (`packetSkills`): its role's own first, then the ones the thread
 * links, then Ensemble's bundled ones; each with what the run's record keeps of it.
 */
function inlineSkills(written: readonly WrittenSkill[], bundled: ReturnType<typeof codingSkills>, roleOnly: PacketSource["skills"], linked: PacketSource["skills"]): Array<{ name: string; body: string; run: RunSkill }> {
  const runOf = (skill: WrittenSkill | undefined): RunSkill | null => (skill ? { id: skill.id, name: skill.name, source: skill.source, sha256: skill.sha256 } : null);
  const owner = [...roleOnly, ...linked].map((skill) => ({ name: skill.name, body: skillInstructions(skill.body), run: runOf(written.find((row) => row.id === skill.id)) }));
  const ours = bundled.map((skill) => ({ name: skill.name, body: skill.body, run: runOf(written.find((row) => row.source === "ensemble" && row.name === bundledSkillName(skill))) }));
  return packetSkills([...owner, ...ours].filter((skill): skill is { name: string; body: string; run: RunSkill } => skill.run !== null));
}

/** As a turn ends: the skill folder without the role's own skills it held for the turn (`CodeTurn.afterTurn`). */
export async function settleCodeTurnSkills(ctx: Pick<JobContext, "root" | "job">, turn: CodeTurn | null): Promise<void> {
  if (!turn?.afterTurn) return;
  await writeSkillFolder(ctx.root, ctx.job.provider ?? "", turn.afterTurn);
}

/**
 * The turn's provenance on its run (`workspace/run-context.ts`): its version, the skills it gave the agent and
 * its prompt's fingerprint, kept before the agent gets the turn. Never the packet: `lastDelivered` takes a kept
 * packet for one the session has, so a turn that fails before the agent gets it must not leave one.
 */
export async function keepCodeTurnContext(db: Db, runId: string, turn: CodeTurn): Promise<void> {
  let skills: RunSkill[] = turn.skills?.skills.map(({ id, name, source, sha256 }) => ({ id, name, source, sha256 })) ?? (turn.inline?.length ? turn.inline : []);
  if (!turn.skills && !turn.inline?.length && turn.operation === "resume" && turn.record.skills.length) {
    const job = await db.workspaceJob.findUnique({ where: { runId }, select: { continueFromJobId: true } });
    const parent = job?.continueFromJobId ? await db.workspaceJob.findUnique({ where: { id: job.continueFromJobId }, select: { runId: true } }) : null;
    const previous = await runContextOf(db, parent?.runId ?? null);
    if (previous) skills = previous.skills;
  }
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
