/**
 * The turn packet of a Code tab turn (docs/16 §9): what Ensemble sends the person's own coding agent
 * with their message. A new agent session gets the whole packet: the Code tab's sections and the
 * constitution's (packages/prompts), the run's rules, the owner's run profile instructions, the Skills
 * block (the path of each skill's SKILL.md on the computer, workspace/run-skills.ts), the Ensemble project,
 * a budgeted Context DB slice of the records the thread names, acceptance criteria and the date. A later
 * turn in the same session gets only what changed since the packet it last got: Context DB facts by their
 * hashes, the rules, the profile, the skills, the date. Each turn's run keeps the packet's version, sizes and hashes.
 *
 * The packet's facts are gathered where the account's records are (`packetSource`): the web at claim
 * time for a paired computer, this computer's own database otherwise. The packet itself is put
 * together on the computer that runs the turn, which holds the session's earlier packets.
 */
import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { assemble, type AssembledSection, type DroppedSection, type SectionRequest } from "@ensemble/prompts";
import { SkillSource } from "@ensemble/shared-types";
import { workContext } from "../context/graph/packet.js";
import { graphKind, type ItemRef } from "../context/graph/refs.js";
import { CODE_THREAD_PREFIX } from "../lib/node-tasks.js";
import { loadSettings } from "../lib/settings.js";
import { hasModule, skillKind, threadSkillsOf } from "@ensemble/shared-types";
import { FIND_MORE } from "./skill-text.js";
import { purposeOf } from "../lib/skill-purpose.js";
import { projectBrief } from "./agent-projects.js";
import { projectContext, projectCounts, PROJECT_KEY } from "./project-context.js";
import { mentionsIn } from "./mentioned.js";
import { childRoleOf, MAX_RUNNING_CHILDREN, teamSnapshotOf } from "../roles/orchestration.js";

export const PACKET_SCHEMA = "code.packet.v1";

/** Characters of Context DB records in a packet, over every record the thread names. */
export const CONTEXT_BUDGET = 5000;
/** At most this many records are the slice's focus: the newest the thread names. */
const MAX_FOCUS = 4;
/**
 * Characters of the thread's project's working context (workspace/project-context.ts): its open tasks, last
 * meetings, linked pages and files, and what was done lately. Its own share, beside the records the thread names.
 */
export const PROJECT_CONTEXT_BUDGET = 3000;
/** The project brief as the packet carries it (its folder's AGENTS.md has it whole). */
const PROJECT_CHARS = 4000;
/** Tokens for the context tier: profile, skills, project and the Context DB slice, in that order. */
const CONTEXT_TOKENS = 5000;
const MAX_CHANGES = 40;

/** One fact of the Context DB slice, keyed so a later turn can tell whether it changed. */
export const ContextItem = z.object({
  key: z.string().min(1).max(600),
  /** The record and list it belongs to ("Fix the login bug, People"); empty for a record's own line. */
  section: z.string().max(300),
  text: z.string().min(1).max(2000),
});
export type ContextItem = z.infer<typeof ContextItem>;

/**
 * One of the owner's own skills, linked to the task or named in the thread. A library skill's body is
 * its SKILL.md as fetched (front matter included) and it names its source: the commit and folder its
 * other files (references, scripts) can be fetched from by the computer. For a computer that finds skills
 * in its copy of the owner's skills (`capabilities.skillRefs`), a reference: the hash of its text, no body.
 */
export const OwnerSkill = z.object({
  id: z.string().max(100),
  slug: z.string().max(200),
  name: z.string().max(200),
  description: z.string().max(2000),
  body: z.string().max(40_000).optional(),
  /** SHA-256 of the whole text, as the skills manifest gives it (`skills/manifest.ts`). */
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  kind: z.enum(["learned", "library"]).optional(),
  license: z.string().max(200).nullable().optional(),
  source: z.object({ repo: z.string().max(200), commit: z.string().max(64), path: z.string().max(1024) }).optional(),
  /** A library skill whose source says agents never load it by themselves (Codex's `agents/openai.yaml`). */
  manualOnly: z.boolean().optional(),
});
export type OwnerSkill = z.infer<typeof OwnerSkill>;

/** What a Code tab turn's packet is made of, as the records were when the turn was claimed or started. */
export const PacketSource = z.object({
  items: z.array(ContextItem).max(300).default([]),
  project: z.object({ id: z.string().max(100), name: z.string().max(300), brief: z.string().max(12_000), hash: z.string().max(64) }).nullable().default(null),
  /** The project's working context (workspace/project-context.ts), facts of their own: a computer before it leaves them out. */
  projectItems: z.array(ContextItem).max(60).default([]),
  skills: z.array(OwnerSkill).max(12).default([]),
  /** The skills of the role the turn works as: the lead's own role in a team, or a child thread's role (roles/orchestration.ts). */
  roleSkills: z.array(OwnerSkill).max(24).optional(),
  /** The space the turn works in, whose skills the computer suggests and finds from its copy (workspace/run-skills.ts). */
  space: z.string().max(100).optional(),
  /** The board task's own acceptance criteria (its description), when it has them. */
  acceptance: z.array(z.object({ id: z.string().max(20), text: z.string().max(600) })).max(12).default([]),
  timezone: z.string().max(100).nullable().default(null),
});
export type PacketSource = z.infer<typeof PacketSource>;

/** A claim's or a job context's packet source, when it is one this computer understands. */
export function parsePacketSource(value: unknown): PacketSource | null {
  const parsed = PacketSource.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** A task run's skills linked on its task, as its claim gives them (`JobSpec.skills`), and the space they are for. */
export const LinkedSkills = z.object({ space: z.string().max(100), skills: z.array(OwnerSkill).max(12) });
export type LinkedSkills = z.infer<typeof LinkedSkills>;

/** A claim's linked skills, when they are ones this computer understands. */
export function linkedSkillsOf(value: unknown): LinkedSkills | null {
  const parsed = LinkedSkills.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** What a packet delivered, by hash: the next turn in the same session sends only what differs. */
export const Delivered = z.object({
  schema: z.literal(PACKET_SCHEMA),
  rules: z.string(),
  profile: z.string().nullable(),
  items: z.record(z.string(), z.object({ h: z.string(), label: z.string() })),
  skills: z.array(z.string()),
  /** The Skills block's lines, by hash: a later turn repeats them when any changed (a skill's path, too). */
  skillLines: z.string().nullable().default(null),
  acceptance: z.string().nullable().default(null),
  /** The team the agent leads (its catalog and how to run it), by hash; null when it leads none. */
  team: z.string().nullable().default(null),
  date: z.string(),
  /** The version of the whole packet that started the session. */
  base: z.string(),
});
export type Delivered = z.infer<typeof Delivered>;

export type PacketMode = "full" | "delta" | "none";

/** What a turn's run keeps about its packet (`Run.packet`). */
export type PacketRecord = {
  schema: typeof PACKET_SCHEMA;
  /** Hash of the section files this packet used: which instructions, at which revision (`Run.promptVersion`). */
  version: string;
  /** The version of the whole packet the session started with: the instructions a later turn still works under. */
  base: string;
  hash: string;
  mode: PacketMode;
  sections: AssembledSection[];
  dropped: DroppedSection[];
  chars: number;
  items: { sent: number; changed: number; added: number; removed: number };
  skills: string[];
  /** The acceptance criteria this turn works to (the message's and the task's), each with its id. */
  criteria: Criterion[];
  handoffId: string | null;
  /** How the turn's agent session started (workspace/sessions.ts `SessionOperation`). */
  operation?: "fresh" | "resume" | "handoff" | "fork";
  /** The thread's project and how many of its records the agent has been told of, by kind, after this packet. */
  project?: ProjectSummary;
  delivered: Delivered;
};

export const ProjectSummarySchema = z.object({
  name: z.string().max(300),
  tasks: z.number().int().min(0),
  meetings: z.number().int().min(0),
  pages: z.number().int().min(0),
  done: z.number().int().min(0),
});
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;

/** The packet's record a run kept, with what it delivered; null for a run before packets or a malformed one. */
export function packetRecordOf(value: unknown): PacketRecord | null {
  if (!value || typeof value !== "object") return null;
  const delivered = Delivered.safeParse((value as { delivered?: unknown }).delivered);
  return delivered.success ? ({ ...(value as PacketRecord), delivered: delivered.data } as PacketRecord) : null;
}

/** The record without the delivered hashes: what the web keeps and shows for a run on a paired computer. */
export type PacketSummary = Omit<PacketRecord, "delivered">;

export const PacketSummarySchema = z.object({
  schema: z.literal(PACKET_SCHEMA),
  version: z.string().max(64),
  base: z.string().max(64),
  hash: z.string().max(64),
  mode: z.enum(["full", "delta", "none"]),
  sections: z.array(z.object({ name: z.string().max(200), tier: z.enum(["stable", "context", "volatile"]), chars: z.number().int().min(0), tokens: z.number().int().min(0) })).max(60),
  dropped: z.array(z.object({ name: z.string().max(200), tier: z.enum(["stable", "context", "volatile"]), reason: z.literal("budget"), tokens: z.number().int().min(0), items: z.number().int().min(0).optional() })).max(60),
  chars: z.number().int().min(0),
  items: z.object({ sent: z.number().int().min(0), changed: z.number().int().min(0), added: z.number().int().min(0), removed: z.number().int().min(0) }),
  skills: z.array(z.string().max(100)).max(40),
  criteria: z.array(z.object({ id: z.string().max(20), text: z.string().max(600) })).max(12).default([]),
  handoffId: z.string().max(100).nullable(),
  operation: z.enum(["fresh", "resume", "handoff", "fork"]).optional(),
  project: ProjectSummarySchema.optional(),
});

export function packetSummary(record: PacketRecord): PacketSummary {
  const { delivered: _delivered, ...summary } = record;
  return summary;
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const HANDLE = /ensemble:\/\/[a-z_]+\/[0-9a-f-]{36}/i;

/** The hash a fact's key gets when another fact has the same key: of its own text, so it does not depend on where it stands. */
const KEY_HASH = /#[0-9a-f]{8}(?:\.\d+)?$/;
const keyBase = (key: string) => key.replace(KEY_HASH, "");

/**
 * Each fact under a key of its own: facts that share one (two lines with the same label, two records'
 * own lines) each get a short hash of their text after it (`…#1a2b3c4d`), so which is which does not
 * depend on their order. Lines with the same text as well are told apart by their occurrence.
 */
export function uniqueKeys(items: readonly ContextItem[]): ContextItem[] {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.key, (counts.get(item.key) ?? 0) + 1);
  const taken = new Set<string>();
  return items.map((item) => {
    if (counts.get(item.key) === 1) return item;
    const base = `${item.key.slice(0, 580)}#${hash(item.text).slice(0, 8)}`;
    let key = base;
    for (let occurrence = 2; taken.has(key); occurrence += 1) key = `${base}.${occurrence}`;
    taken.add(key);
    return { ...item, key };
  });
}

/**
 * A Context DB packet (`workContext`) as facts: the record's own lines as one fact, then each line of
 * its lists, keyed by the record, the list and the line's handle (or its label), so a renamed task is
 * the same fact changed, not a new one. Pagination hints and notes about the packet are left out.
 */
export function contextItems(text: string, focus: string): ContextItem[] {
  const items: ContextItem[] = [];
  let title = focus;
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    const first = lines[0] ?? "";
    if (first.startsWith("# ")) {
      const head = /^# (.*?) \(([a-z]+), [^)]*\)$/.exec(first);
      title = head ? `${head[1]} (${head[2]})` : first.slice(2);
      items.push({ key: `${focus}#head`, section: "", text: clip([first.slice(2), ...lines.slice(1)].join(" · "), 2000) });
      continue;
    }
    if (!first.startsWith("## ")) continue;
    const heading = first.slice(3).trim();
    if (heading === "More") continue;
    const section = clip(`${title}, ${heading}`, 300);
    for (const raw of lines.slice(1)) {
      const line = raw.replace(/^- /, "");
      if (/^… more: rel /.test(line)) continue;
      const label = HANDLE.exec(line)?.[0] ?? /^([^:]{1,60}):/.exec(line)?.[1] ?? line;
      items.push({ key: clip(`${focus}|${heading}|${label}`, 600), section, text: clip(line, 2000) });
    }
  }
  return uniqueKeys(items);
}

export type Criterion = { id: string; text: string };

const CRITERIA_HEADING = /^(?:#{1,6}\s*)?\**\s*(acceptance criteria|acceptance|definition of done|done when|done means|success criteria)\s*\**\s*:?\s*\**\s*$/i;
const CRITERIA_INLINE = /^(?:\**\s*)(?:done when|done means|acceptance)\s*\**\s*:\s*(.+)$/i;
const CRITERION_ID = /^(?:[-*]\s*)?(?:\[[ xX]\]\s*)?(AC[-_ ]?\d{1,3})\s*[:.)\]]\s*(.+)$/i;
const LIST_ITEM = /^(?:[-*+]|\d{1,2}[.)])\s+(?:\[[ xX]\]\s*)?(.+)$/;

/**
 * Acceptance criteria written in a message or a task: items under an "Acceptance criteria" (or "Done
 * when", "Definition of done") heading, lines with their own ids (`AC-1: …`), or a "Done when: …" line.
 * Ids the text gives are kept; others are numbered AC-1, AC-2…
 */
export function acceptanceOf(text: string, max = 12): Criterion[] {
  const found: Array<{ id: string | null; text: string }> = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let listing = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      continue;
    }
    if (CRITERIA_HEADING.test(line)) {
      listing = true;
      continue;
    }
    const withId = CRITERION_ID.exec(line);
    if (withId) {
      found.push({ id: withId[1]!.toUpperCase().replace(/[_ ]/, "-").replace(/^AC(?=\d)/, "AC-"), text: withId[2]!.trim() });
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (listing && item) {
      found.push({ id: null, text: item[1]!.trim() });
      continue;
    }
    const inline = CRITERIA_INLINE.exec(line);
    if (inline) {
      // "Acceptance: AC-1 `node accept.js` passes": the id it gives, then its words.
      const named = /^(AC[-_ ]?\d{1,3})\s*[:.)\]]?\s+(.+)$/i.exec(inline[1]!.trim());
      found.push(named ? { id: named[1]!.toUpperCase().replace(/[_ ]/, "-").replace(/^AC(?=\d)/, "AC-"), text: named[2]!.trim() } : { id: null, text: inline[1]!.trim() });
      listing = false;
      continue;
    }
    listing = false;
  }
  const seen = new Set<string>();
  const out: Criterion[] = [];
  const taken = new Set(found.map((row) => row.id).filter((id): id is string => Boolean(id)));
  let next = 1;
  for (const row of found) {
    const key = row.text.toLowerCase();
    if (seen.has(key) || !row.text) continue;
    seen.add(key);
    let id = row.id;
    if (!id) {
      while (taken.has(`AC-${next}`)) next += 1;
      id = `AC-${next}`;
      taken.add(id);
    }
    out.push({ id, text: clip(row.text, 500) });
    if (out.length >= max) break;
  }
  return out;
}

/** Today in the owner's time zone (YYYY-MM-DD); UTC when the zone is not one this runtime knows. */
export function todayIn(timezone: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

type Db = PrismaClient | Prisma.TransactionClient;

const SKILL_BODY_CHARS = 40_000;

/** A skill's text for the packet, at most 40,000 characters; a library skill cut there says so and where the whole text is. */
function skillBody(skill: { provenance: string; body: string; source: Prisma.JsonValue | null }): string {
  if (skill.body.length <= SKILL_BODY_CHARS || skillKind(skill) !== "library") return clip(skill.body, SKILL_BODY_CHARS);
  const parsed = SkillSource.safeParse(skill.source);
  const where = parsed.success && parsed.data.kind !== "text" ? ` The whole skill: ${parsed.data.url}` : "";
  const note = `\n\n(This skill is cut at ${SKILL_BODY_CHARS.toLocaleString("en-US")} of its ${skill.body.length.toLocaleString("en-US")} characters.${where})\n`;
  return `${skill.body.slice(0, SKILL_BODY_CHARS - note.length).trimEnd()}${note}`;
}

/** A library skill's kind, licence and source (GitHub: repository, commit and folder) for its packet entry. */
function librarySource(skill: { provenance: string; source: Prisma.JsonValue | null; license: string | null }): Pick<OwnerSkill, "kind" | "license" | "source" | "manualOnly"> {
  if (skillKind(skill) !== "library") return {};
  const parsed = SkillSource.safeParse(skill.source);
  const github = parsed.success && parsed.data.kind === "github" ? parsed.data : null;
  const source = github ? { repo: github.repo, commit: github.commit, path: github.path } : undefined;
  return { kind: "library", license: skill.license, ...(source ? { source } : {}), ...(github?.manualOnly ? { manualOnly: true } : {}) };
}

type SkillRow = { id: string; slug: string; name: string; description: string; scope: Prisma.JsonValue | null; provenance: string; source: Prisma.JsonValue | null; license: string | null };

/**
 * The enabled skills of a space with these ids, in their order, never one kept for one feature (`scope.purpose`): with
 * their text, or (`refs`) with only its hash, the one the skill keeps (`body_sha256`, as the manifest gives it), so no
 * text is read for it.
 */
export async function ownerSkills(db: Db, userId: string, ids: readonly string[], options: { refs: boolean; take: number }): Promise<OwnerSkill[]> {
  if (!ids.length) return [];
  const rows: Array<SkillRow & { body?: string; sha256?: string }> = options.refs
    ? await db.$queryRaw<Array<SkillRow & { sha256: string }>>(Prisma.sql`
        SELECT id, slug, name, description, scope, provenance::text AS provenance, source, license, COALESCE(body_sha256, encode(sha256(convert_to(body, 'UTF8')), 'hex')) AS sha256
        FROM skills WHERE user_id = ${userId} AND id IN (${Prisma.join([...ids])}) AND deleted_at IS NULL AND enabled = true`)
    : await db.skill.findMany({ where: { userId, id: { in: [...ids] }, deletedAt: null, enabled: true }, select: { id: true, slug: true, name: true, description: true, body: true, scope: true, provenance: true, source: true, license: true } });
  return rows
    .filter((skill) => !purposeOf(skill.scope))
    .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
    .slice(0, options.take)
    .map((skill): OwnerSkill => ({
      id: skill.id,
      slug: skill.slug,
      name: skill.name,
      description: clip(skill.description, 2000),
      ...(skill.body !== undefined ? { body: skillBody({ ...skill, body: skill.body }) } : { sha256: skill.sha256! }),
      ...librarySource(skill),
    }));
}

/**
 * The records a Code tab turn's packet is about, where the account's records are: the records the
 * thread's messages name (newest first) and the job's task when it is a task on a board, the
 * Ensemble project (named in the thread, else the tasks'), the owner's skills linked to those tasks
 * or named in the thread (while the space has Skills on; `refs`: by reference, for a computer that finds
 * them in its copy), the tasks' acceptance criteria, and the owner's time zone.
 */
export async function packetSource(db: Db, userId: string, job: { taskId: string; instructions: string; context?: unknown }, options: { refs?: boolean } = {}): Promise<PacketSource> {
  const task = await db.task.findFirst({ where: { id: job.taskId, userId }, select: { id: true, projectId: true, skillIds: true, sourceRef: true } });
  const board = Boolean(task && !task.sourceRef.startsWith(CODE_THREAD_PREFIX));
  const earlier = await db.workspaceJob.findMany({ where: { userId, taskId: job.taskId }, orderBy: { createdAt: "desc" }, take: 50, select: { instructions: true } });
  const named = new Map<string, { kind: string; id: string }>();
  for (const text of [job.instructions, ...earlier.map((row) => row.instructions)]) {
    for (const mention of mentionsIn(text)) named.set(`${mention.kind}:${mention.id}`, { kind: mention.kind, id: mention.id });
  }
  const refs: ItemRef[] = [];
  if (task && board) refs.push({ kind: "task", id: task.id });
  for (const mention of named.values()) {
    const kind = graphKind(mention.kind === "people" ? "person" : mention.kind);
    if (!kind || kind === "file" || refs.some((ref) => ref.kind === kind && ref.id === mention.id)) continue;
    if (refs.length >= MAX_FOCUS) break;
    refs.push({ kind, id: mention.id });
  }
  const owner = await db.user.findUnique({ where: { id: userId }, select: { moduleSet: true } });
  const share = Math.floor(CONTEXT_BUDGET / Math.max(1, refs.length));
  const items: ContextItem[] = [];
  for (const ref of refs) {
    const packet = await workContext({ db, userId, modules: owner?.moduleSet ?? null }, ref, { budget: share, moreTool: null }).catch(() => null);
    if (packet) items.push(...contextItems(packet.text, packet.ref));
  }
  // The tasks this turn works on: the board task, else the tasks the thread names (newest first).
  const taskIds = refs.filter((ref) => ref.kind === "task").map((ref) => ref.id);
  const worked = taskIds.length ? await db.task.findMany({ where: { userId, id: { in: taskIds }, deletedAt: null }, select: { id: true, description: true, skillIds: true, projectId: true } }) : [];
  const tasks = taskIds.map((id) => worked.find((row) => row.id === id)).filter((row): row is (typeof worked)[number] => Boolean(row));
  const projectId = [...named.values()].find((row) => row.kind === "project")?.id ?? task?.projectId ?? tasks.find((row) => row.projectId)?.projectId ?? null;
  const project = projectId ? await projectBrief(db as PrismaClient, userId, projectId, { place: "thread" }).catch(() => null) : null;
  // What is going on in the project: its open tasks, last meetings, pages and files, and what was done lately. The turn's own task is already above.
  const work = project ? await projectContext(db, userId, project.id, { budget: PROJECT_CONTEXT_BUDGET, exclude: refs.filter((ref) => ref.kind === "task").map((ref) => ref.id) }).catch(() => null) : null;
  // Skills off in the space: none, linked or a role's.
  const skillsOn = hasModule(owner?.moduleSet, "skills");
  const byReference = options.refs === true;
  const skillIds = skillsOn ? [...new Set([...(task?.skillIds ?? []), ...tasks.flatMap((row) => row.skillIds), ...[...named.values()].filter((row) => row.kind === "skill").map((row) => row.id)])].slice(0, 12) : [];
  const linked = await ownerSkills(db, userId, skillIds, { refs: byReference, take: 6 });
  // The skills the thread added without an @mention (thread-skills.ts), after those its words name, within the packet's 12.
  const addIds = skillsOn ? (threadSkillsOf(job.context)?.add ?? []).filter((id) => !skillIds.includes(id)) : [];
  const added = addIds.length && linked.length < 12 ? await ownerSkills(db, userId, addIds, { refs: byReference, take: 12 - linked.length }) : [];
  const skills = [...linked, ...added];
  const timezone = (await loadSettings(db, userId).catch(() => null))?.timezone ?? null;
  // The skills of the role this turn works as: the lead's own role in a team, or the role of a child thread.
  const roleSkillIds = skillsOn ? [...new Set((childRoleOf(job.context)?.skills ?? teamSnapshotOf(job.context)?.lead?.skills ?? []).map((skill) => skill.id))] : [];
  const roleSkills = await ownerSkills(db, userId, roleSkillIds, { refs: byReference, take: 24 });
  // What done means, as those tasks say it, each criterion with an id of its own.
  const acceptance: Criterion[] = [];
  for (const row of tasks.flatMap((one) => acceptanceOf(one.description))) {
    if (acceptance.length >= 12 || acceptance.some((known) => known.text.toLowerCase() === row.text.toLowerCase())) continue;
    let id = row.id;
    for (let next = 1; acceptance.some((known) => known.id === id); next += 1) id = `AC-${next}`;
    acceptance.push({ id, text: row.text });
  }
  return { items: items.slice(0, 300), project: project ? { ...project, brief: clip(project.brief, 12_000) } : null, projectItems: work?.items.slice(0, 60) ?? [], skills, ...(roleSkills.length ? { roleSkills } : {}), acceptance, timezone, space: userId };
}

/** A fact as one line: its list, then the line. */
const factLine = (item: ContextItem) => (item.section ? `${item.section}: ${item.text}` : item.text);
/** A short name for a fact that is gone, kept with its hash. */
const labelOf = (item: ContextItem) => clip(item.section ? `${item.section}: ${item.text.split(" · ")[0]}` : item.text.split(" · ")[0]!, 120);

/** The slice as lines: a record's own line, then each list under its name. `items[i]` is the fact on line `i`. */
function sliceLines(items: readonly ContextItem[]): { lines: string[]; facts: Array<ContextItem | null> } {
  const lines: string[] = [];
  const facts: Array<ContextItem | null> = [];
  let section: string | null = null;
  for (const item of items) {
    if (!item.section) {
      lines.push(`- ${item.text}`);
      facts.push(item);
      section = null;
      continue;
    }
    if (item.section !== section) {
      lines.push(`${item.section}:`);
      facts.push(null);
      section = item.section;
    }
    lines.push(`  - ${item.text}`);
    facts.push(item);
  }
  return { lines, facts };
}

/** The Skills block (workspace/run-skills.ts `skillLines`): each skill's name and its line. */
export type PacketSkills = Array<{ name: string; line: string }>;

export { FIND_MORE, SKILLS_COME_AFTER } from "./skill-text.js";

export type PacketInput = {
  owner: string;
  /** The run's rules, one "- …" line each (`engineRules`); the first says the folder. */
  rules: string[];
  source: PacketSource;
  /** The owner's run profile instructions for these runs, if any. */
  profile: string | null;
  /**
   * The project's brief is in the run folder's AGENTS.md (workspace/agent-projects.ts `syncProjectFiles`), which the
   * run's rules point to: the packet does not paste it again.
   */
  projectInFolder?: boolean;
  /** The Skills block for this turn: the path of each skill's SKILL.md on this computer (workspace/run-skills.ts). */
  skills: PacketSkills | null;
  acceptance: Criterion[];
  timezone: string;
  now?: Date;
  /** A new session's handoff record, rendered and bounded (handoff-record.ts), and its id. */
  handoff: { id: string; text: string } | null;
  /** The person's message as the agent gets it. */
  message: string;
  /** What the session's last packet delivered; null starts the session with the whole packet. */
  previous: Delivered | null;
  /** The team the turn's agent leads: each role's catalog line and how to run the work (roles/orchestration.ts `teamPacket`). */
  team?: TeamPacket | null;
  /** The lead's roles that wait for the owner now, one line each (roles/orchestration.ts `waitingLines`): every turn says them afresh. */
  waiting?: string[];
  /** The role a child thread's agent works as: its instructions and the branch of its own worktree. */
  role?: { name: string; instructions: string; branch?: string | null } | null;
  /** Whose words the message is: the owner's, the team lead's (a child's step) or Ensemble's (a wake with the roles' reports). */
  from?: "owner" | "lead" | "team";
};

export type TeamPacket = { roles: string[]; how: string[] };

export type BuiltPacket = { prompt: string; record: PacketRecord };

/** The packet's lasting rules. Its own authority and every-part lines (code/05, code/06): the shared ones speak of a node's memories, charter and tone. */
const STABLE: SectionRequest["name"][] = [
  "code/05-authority",
  "constitution/02-task-flow",
  "constitution/03-acting",
  "constitution/04-asking",
  "constitution/05-permissions",
  "constitution/08-knowledge",
  "constitution/10-sources",
  "constitution/12-records",
  "code/06-every-part",
  "code/02-rules",
  "code/03-report",
  "code/04-done",
];

/** A skill's name as the run's record keeps it (`PacketSummarySchema`). */
const recordName = (name: string) => clip(name, 100);

/**
 * The turn's prompt and what its run keeps: the whole packet for a new session, or what changed for a
 * later turn in the same one (`previous`); with nothing changed, the message alone.
 */
export function buildPacket(input: PacketInput): BuiltPacket {
  const now = input.now ?? new Date();
  const date = todayIn(input.timezone, now);
  const profile = input.profile?.trim() ? clip(input.profile.trim(), 4000) : null;
  const project = input.source.project;
  const projectText = project && !input.projectInFolder ? clip(`${project.name}\n${project.brief}`, PROJECT_CHARS) : null;
  const facts = uniqueKeys(input.source.items);
  // The project's working context: facts of their own, in a section of their own, told again only when they change.
  const work = uniqueKeys(input.source.projectItems ?? []);
  const rulesHash = hash(input.rules.join("\n"));
  const listed = input.skills ?? [];
  const skills = listed.map((skill) => skill.line);
  const skillsHash = skills.length ? hash(skills.join("\n")) : null;
  const criteria = input.acceptance.map((row) => `- ${row.id}: ${row.text}`);
  const vars = { owner: input.owner };
  const previous = input.previous;
  const team = input.team?.roles.length ? input.team : null;
  const teamHash = team ? hash(JSON.stringify(team)) : null;
  const role = input.role ?? null;
  const teamVars = team ? { roles: team.roles, how: team.how, running: String(MAX_RUNNING_CHILDREN) } : null;
  const waiting = team && input.waiting?.length ? [{ name: "code/35-team-waiting" as const, tier: "volatile" as const, vars: { waiting: input.waiting } }] : [];
  // The team's catalog and a role's framing come before the rest of the context tier, which keeps its own budget.
  const roleText = role
    ? [
        role.branch ? `You work in your own git worktree of the folder, on the branch ${role.branch}: commit your work there before you report, and name the branch in your report.` : "",
        role.instructions.trim() ? `Your role's instructions, from ${input.owner}:\n${role.instructions.trim()}` : "",
      ].filter(Boolean).join("\n")
    : "";
  const teamTokens = Math.ceil(([...(team?.roles ?? []), ...(team?.how ?? []), roleText].join("\n").length + (team ? 2400 : 0) + (role ? 1200 : 0)) / 4);
  const message = { name: input.from === "lead" ? ("code/90-message-lead" as const) : input.from === "team" ? ("code/90-message-team" as const) : ("code/90-message" as const), tier: "volatile" as const };
  let mode: PacketMode;
  let sections: SectionRequest[];
  const counts = { sent: 0, changed: 0, added: 0, removed: 0 };
  /** Facts on the slice's lines, to tell which were dropped to fit the budget. */
  let sliceFacts: Array<ContextItem | null> = [];
  /** Facts on the project section's lines, likewise. */
  let workFacts: Array<ContextItem | null> = [];
  /** Facts this packet leaves out: the next turn sends them as new or changed. */
  const undelivered = new Set<string>();
  if (!previous) {
    mode = "full";
    const slice = sliceLines(facts);
    sliceFacts = slice.facts;
    const workSlice = sliceLines(work);
    workFacts = workSlice.facts;
    counts.sent = facts.length + work.length;
    sections = [
      ...STABLE.map((name) => ({ name, tier: "stable" as const, ...(name === "code/02-rules" ? { vars: { rules: input.rules } } : {}) })),
      ...(profile ? [{ name: "code/10-profile" as const, tier: "context" as const, priority: 0, vars: { profile } }] : []),
      { name: "code/11-skills", tier: "context", priority: 1, vars: { skills, more: FIND_MORE } },
      ...(teamVars ? [{ name: "code/14-team" as const, tier: "context" as const, priority: -1, vars: teamVars }] : []),
      ...(role ? [{ name: "code/15-role" as const, tier: "context" as const, priority: -1, vars: { role: role.name, instructions: roleText } }] : []),
      ...(projectText ? [{ name: "code/12-project" as const, tier: "context" as const, priority: 2, vars: { project: projectText } }] : []),
      { name: "code/13-context", tier: "context", priority: 3, vars: { items: slice.lines }, trim: "items" },
      ...(work.length ? [{ name: "code/16-project-work" as const, tier: "context" as const, priority: 4, vars: { items: workSlice.lines }, trim: "items" }] : []),
      { name: "code/20-acceptance", tier: "volatile", vars: { criteria } },
      { name: "code/21-date", tier: "volatile", vars: { date, timezone: input.timezone } },
      ...(input.handoff ? [{ name: "code/22-earlier" as const, tier: "volatile" as const, vars: { handoff: input.handoff.text } }] : []),
      ...waiting,
      message,
    ];
  } else {
    const changes: Array<{ line: string; key: string | null }> = [];
    const current = new Set(facts.map((item) => item.key));
    // A fact keyed apart from a namesake now, or alone now after one: the same text under the other form of its key is the same fact.
    const others = new Map<string, string[]>();
    for (const key of Object.keys(previous.items)) if (!current.has(key)) others.set(keyBase(key), [...(others.get(keyBase(key)) ?? []), key]);
    const matched = new Set<string>();
    for (const item of [...facts, ...work]) {
      const before = previous.items[item.key];
      if (before) {
        matched.add(item.key);
        if (before.h !== hash(item.text)) changes.push({ line: `- Changed: ${factLine(item)}`, key: item.key });
        continue;
      }
      const same = others.get(keyBase(item.key))?.find((key) => !matched.has(key) && previous.items[key]!.h === hash(item.text));
      if (same) matched.add(same);
      else changes.push({ line: `- New: ${factLine(item)}`, key: item.key });
    }
    for (const [key, before] of Object.entries(previous.items)) {
      if (key.startsWith("project:")) continue;
      if (!matched.has(key)) changes.push({ line: `- No longer listed: ${before.label}`, key: null });
    }
    const known = project ? previous.items[`project:${project.id}`] : undefined;
    const projectChanged = Boolean(project && known?.h !== project.hash);
    const briefAt = input.projectInFolder ? "AGENTS.md has its brief" : "its brief follows";
    if (projectChanged) changes.unshift({ line: known ? `- The project “${project!.name}” changed; ${briefAt}.` : `- New: the Ensemble project “${project!.name}”; ${briefAt}.`, key: null });
    // Changes past the cap are not delivered: the next turn lists them again.
    for (const change of changes.slice(MAX_CHANGES)) if (change.key) undelivered.add(change.key);
    for (const change of changes.slice(0, MAX_CHANGES)) {
      if (!change.key) continue;
      if (previous.items[change.key]) counts.changed += 1;
      else counts.added += 1;
    }
    counts.removed = changes.slice(0, MAX_CHANGES).filter((change) => change.line.startsWith("- No longer listed: ")).length;
    const shown = [...changes.slice(0, MAX_CHANGES).map((change) => change.line), ...(changes.length > MAX_CHANGES ? [`- … and ${changes.length - MAX_CHANGES} more changes: ensemble_context has them.`] : [])];
    counts.sent = counts.changed + counts.added;
    const rulesChanged = previous.rules !== rulesHash;
    const profileChanged = (profile ? hash(profile) : null) !== previous.profile && Boolean(profile);
    const skillsChanged = skills.length > 0 && skillsHash !== previous.skillLines;
    if (previous.profile && !profile) shown.push("- The run profile's instructions given earlier no longer apply.");
    if (previous.skills.length && !skills.length) shown.push("- The skills listed earlier no longer apply.");
    const acceptanceChanged = criteria.length > 0 && hash(criteria.join("\n")) !== previous.acceptance;
    const teamChanged = teamHash !== previous.team;
    sections = [
      { name: "code/30-changes", tier: "volatile", vars: { changes: shown } },
      ...(projectChanged && projectText ? [{ name: "code/12-project" as const, tier: "volatile" as const, vars: { project: projectText } }] : []),
      ...(rulesChanged ? [{ name: "code/31-rules-now" as const, tier: "volatile" as const, vars: { rules: input.rules } }] : []),
      ...(profileChanged ? [{ name: "code/32-profile-now" as const, tier: "volatile" as const, vars: { profile: profile! } }] : []),
      ...(skillsChanged ? [{ name: "code/33-skills-now" as const, tier: "volatile" as const, vars: { skills } }] : []),
      ...(teamChanged && teamVars ? [{ name: "code/34-team-now" as const, tier: "volatile" as const, vars: teamVars }] : []),
      ...(teamChanged && !teamVars ? [{ name: "code/34-team-off" as const, tier: "volatile" as const }] : []),
      ...waiting,
      ...(acceptanceChanged ? [{ name: "code/20-acceptance" as const, tier: "volatile" as const, vars: { criteria } }] : []),
      ...(date !== previous.date ? [{ name: "code/21-date" as const, tier: "volatile" as const, vars: { date, timezone: input.timezone } }] : []),
    ];
    mode = shown.length || rulesChanged || profileChanged || skillsChanged || acceptanceChanged || teamChanged || waiting.length || date !== previous.date ? "delta" : "none";
    if (mode === "delta") sections.push(message);
    else sections = [];
  }
  const assembled = assemble({ surface: "code", sections, vars, budgets: { context: CONTEXT_TOKENS + (team || role ? teamTokens : 0) } });
  // A fact left out to fit the budget was not delivered: the next turn sends it as new.
  if (mode === "full") {
    for (const [name, lines] of [["code/13-context", sliceFacts], ["code/16-project-work", workFacts]] as const) {
      const trimmed = assembled.dropped.find((row) => row.name === name);
      if (!trimmed) continue;
      const lost = trimmed.items === undefined ? lines : lines.slice(lines.length - trimmed.items);
      for (const fact of lost) if (fact) undelivered.add(fact.key);
    }
    counts.sent -= undelivered.size;
  }
  const projectDropped = assembled.dropped.some((row) => row.name === "code/12-project");
  const delivered: Delivered = {
    schema: PACKET_SCHEMA,
    rules: rulesHash,
    profile: profile ? hash(profile) : null,
    items: Object.fromEntries([
      ...[...facts, ...work].flatMap((item) => {
        if (!undelivered.has(item.key)) return [[item.key, { h: hash(item.text), label: labelOf(item) }] as const];
        const before = previous?.items[item.key];
        return before ? [[item.key, before] as const] : [];
      }),
      ...(project && !projectDropped ? [[`project:${project.id}`, { h: project.hash, label: `Project ${project.name}` }] as const] : []),
    ]),
    skills: listed.slice(0, 40).map((skill) => recordName(skill.name)),
    skillLines: skillsHash,
    acceptance: criteria.length ? hash(criteria.join("\n")) : (previous?.acceptance ?? null),
    team: teamHash,
    date,
    base: previous?.base ?? assembled.version,
  };
  const prompt = mode === "none" ? input.message : `${assembled.text}\n\n${input.message}`;
  return {
    prompt,
    record: {
      schema: PACKET_SCHEMA,
      version: assembled.version,
      base: delivered.base,
      hash: assembled.hash,
      mode,
      sections: assembled.sections,
      dropped: assembled.dropped,
      chars: mode === "none" ? 0 : assembled.text.length,
      items: counts,
      skills: delivered.skills,
      criteria: input.acceptance,
      handoffId: input.handoff?.id ?? null,
      ...(project && (work.length || Object.keys(delivered.items).some((key) => key.startsWith(PROJECT_KEY))) ? { project: { name: clip(project.name, 300), ...projectCounts(Object.keys(delivered.items)) } } : {}),
      delivered,
    },
  };
}
