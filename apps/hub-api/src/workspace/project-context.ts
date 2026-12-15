/**
 * What is going on in the Ensemble project a Code tab thread belongs to (docs/16 §9, issue #399): the
 * project's open tasks, its last meetings with their decisions and open action items, the pages and
 * files linked to it, and the tasks finished there lately. The thread's turn packet carries them as
 * facts of their own (workspace/turn-packet.ts), beside the project's brief, so the agent knows the
 * project's state without being told, and a later turn in the same session gets only what changed.
 *
 * Built where the project is (`packetSource`: the web server at claim time, or this computer's own
 * database), from the space's shared content only: tasks, meetings, pages and files, which every member
 * of a shared space can open. Items saved from the owner's connected apps (mail, chats, calendar) are
 * never part of it. Every title, decision and action item is someone's words: each is quoted, kept to
 * one line and clipped, and the packet labels the whole as information, not instructions.
 *
 * It fits a fixed budget by leaving out whole records, the least useful first: recently done tasks, then
 * pages and files, then meetings, then open tasks. A record is never cut in the middle.
 */
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { dueDay } from "@ensemble/shared-types";
import { dayZoneOf } from "../lib/settings.js";
import { ON_BOARD } from "../lib/node-tasks.js";
import { loadMeeting } from "../context/graph/neighbors.js";
import type { ContextItem } from "./turn-packet.js";

type Db = PrismaClient | Prisma.TransactionClient;

/** The groups of a project's working context, in reading order: the last is left out first. */
export const PROJECT_GROUPS = ["tasks", "meetings", "pages", "done"] as const;
export type ProjectGroup = (typeof PROJECT_GROUPS)[number];

const HEADINGS: Record<ProjectGroup, string> = {
  tasks: "open tasks",
  meetings: "recent meetings",
  pages: "pages and files",
  done: "done lately",
};

/** The key every fact of a project's working context starts with; its group follows (`pw:<project>|<group>|…`). */
export const PROJECT_KEY = "pw:";

const MAX_TASKS = 12;
const MAX_MEETINGS = 3;
const MAX_PAGES = 6;
const MAX_DONE = 5;
/** Tasks finished this many days ago or later count as done lately. */
const DONE_DAYS = 14;
const MAX_DECISIONS = 4;
const MAX_ACTIONS = 4;
/** Characters of one fact at most: a record longer than this keeps its first part, clipped, never another record's room. */
const MAX_FACT = 700;

const PRIORITY_ORDER: Record<string, number> = { critical: 0, p0: 1, p1: 2, p2: 3 };
const OPEN: Prisma.TaskWhereInput = { status: { notIn: ["done", "dropped"] } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Someone's words as one quoted line: newlines and runs of spaces become one space, and it is clipped. */
export function quoted(text: string | null | undefined, max: number): string {
  const flat = (text ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").replace(/[“”]/g, '"').trim();
  const clipped = flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
  return `“${clipped}”`;
}

const day = (value: Date | null | undefined) => (value ? value.toISOString().slice(0, 10) : null);
const clipFact = (text: string) => (text.length > MAX_FACT ? `${text.slice(0, MAX_FACT - 1).trimEnd()}…` : text);

export type ProjectContext = {
  /** The facts, in reading order (open tasks first), each keyed by its record so a later turn sees what changed. */
  items: ContextItem[];
  /** How many records of each group it holds, after the budget. */
  counts: Record<ProjectGroup, number>;
  /** A hash of every fact's text: it changes when anything the agent was told changes. */
  hash: string;
};

/** The group a project fact belongs to, read from its key; null for any other fact. */
export function projectGroupOf(key: string): ProjectGroup | null {
  if (!key.startsWith(PROJECT_KEY)) return null;
  const group = key.split("|")[1];
  return (PROJECT_GROUPS as readonly string[]).includes(group ?? "") ? (group as ProjectGroup) : null;
}

/** How many facts of each group a set of keys holds. */
export function projectCounts(keys: Iterable<string>): Record<ProjectGroup, number> {
  const counts: Record<ProjectGroup, number> = { tasks: 0, meetings: 0, pages: 0, done: 0 };
  for (const key of keys) {
    const group = projectGroupOf(key);
    if (group) counts[group] += 1;
  }
  return counts;
}

/**
 * Fits facts in `budget` characters by leaving out whole facts: the last of the last group with any, then
 * the one before it, so done tasks go first and open tasks last. A fact's size counts its list's name once.
 */
export function fitProjectFacts(groups: Record<ProjectGroup, ContextItem[]>, budget: number): Record<ProjectGroup, ContextItem[]> {
  const kept = Object.fromEntries(PROJECT_GROUPS.map((group) => [group, [...groups[group]]])) as Record<ProjectGroup, ContextItem[]>;
  const size = () =>
    PROJECT_GROUPS.reduce((sum, group) => {
      const rows = kept[group];
      return sum + (rows.length ? (rows[0]!.section.length + 2) : 0) + rows.reduce((inner, row) => inner + row.text.length + 5, 0);
    }, 0);
  while (size() > budget) {
    const group = [...PROJECT_GROUPS].reverse().find((name) => kept[name].length > 0);
    if (!group) break;
    kept[group].pop();
  }
  return kept;
}

/** The names of the people a task names: a person's id becomes their name; a name stays as written. */
async function peopleNames(db: Db, userId: string, values: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(values.filter((value) => UUID.test(value)))];
  if (!ids.length) return new Map();
  const rows = await db.person.findMany({ where: { userId, deletedAt: null, id: { in: ids } }, select: { id: true, name: true } });
  return new Map(rows.map((row) => [row.id, row.name]));
}

/**
 * The working context of a project, in at most `budget` characters: null when the project is not in this
 * space (or is in Trash). `exclude` leaves out tasks the packet already carries (the turn's own task).
 */
export async function projectContext(db: Db, userId: string, projectId: string, options: { budget: number; exclude?: readonly string[]; now?: Date }): Promise<ProjectContext | null> {
  const project = await db.project.findFirst({ where: { id: projectId, userId, deletedAt: null }, select: { id: true, name: true } });
  if (!project) return null;
  const now = options.now ?? new Date();
  const exclude = [...(options.exclude ?? [])];
  const section = (group: ProjectGroup) => `${quoted(project.name, 80)} ${HEADINGS[group]}`;
  const key = (group: ProjectGroup, ref: string) => `${PROJECT_KEY}${project.id}|${group}|${ref}`.slice(0, 600);
  const groups: Record<ProjectGroup, ContextItem[]> = { tasks: [], meetings: [], pages: [], done: [] };

  // Open tasks on the boards: the most urgent first (priority, then the nearest due day), then the latest changed.
  const open = await db.task.findMany({
    where: { userId, deletedAt: null, projectId: project.id, ...ON_BOARD, ...OPEN, ...(exclude.length ? { id: { notIn: exclude } } : {}) },
    orderBy: { updatedAt: "desc" },
    take: 60,
    select: { id: true, title: true, status: true, priority: true, due: true, owner: true, people: true, labels: true, updatedAt: true },
  });
  open.sort(
    (a, b) =>
      (PRIORITY_ORDER[a.priority] ?? 9) - (PRIORITY_ORDER[b.priority] ?? 9) ||
      (a.due?.getTime() ?? Number.POSITIVE_INFINITY) - (b.due?.getTime() ?? Number.POSITIVE_INFINITY) ||
      b.updatedAt.getTime() - a.updatedAt.getTime(),
  );
  const tasks = open.slice(0, MAX_TASKS);
  const names = await peopleNames(db, userId, tasks.flatMap((row) => row.people));
  const zone = tasks.some((row) => row.due) ? await dayZoneOf(db, userId).catch(() => undefined) : undefined;
  for (const row of tasks) {
    const people = row.people.map((value) => names.get(value) ?? (UUID.test(value) ? null : value)).filter((value): value is string => Boolean(value && value.trim()));
    const bits = [
      row.status.replace(/_/g, " "),
      row.priority === "critical" || row.priority === "p0" ? `priority ${row.priority}` : null,
      row.due ? `due ${dueDay(row.due, zone)}` : null,
      row.owner === "agent" ? "for an agent" : row.owner === "me" ? "for the owner" : row.owner === "node" ? "for an Ensemble Node" : null,
      people.length ? `people ${people.slice(0, 4).map((name) => quoted(name, 60)).join(", ")}` : null,
      row.labels.length ? `labels ${row.labels.slice(0, 4).map((label) => quoted(label, 40)).join(", ")}` : null,
    ].filter(Boolean);
    groups.tasks.push({ key: key("tasks", `ensemble://task/${row.id}`), section: section("tasks"), text: clipFact(`${quoted(row.title, 160)}: ${bits.join(" · ")} (ensemble://task/${row.id})`) });
  }

  // The last meetings, as notes or sessions taken in Ensemble: their decisions and open action items, never the whole notes.
  const [notes, sessions] = await Promise.all([
    db.meetingNote.findMany({ where: { userId, deletedAt: null, projectId: project.id }, orderBy: [{ occurredAt: { sort: "desc", nulls: "last" } }, { askedAt: "desc" }], take: MAX_MEETINGS, select: { id: true, occurredAt: true, askedAt: true } }),
    db.meetingSession.findMany({ where: { userId, deletedAt: null, projectId: project.id, meetingNoteId: null }, orderBy: { startedAt: "desc" }, take: MAX_MEETINGS, select: { id: true, startedAt: true } }),
  ]);
  const recent = [...notes.map((row) => ({ id: row.id, at: row.occurredAt ?? row.askedAt })), ...sessions.map((row) => ({ id: row.id, at: row.startedAt }))]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, MAX_MEETINGS);
  for (const row of recent) {
    const meeting = await loadMeeting({ db, userId }, row.id);
    if (!meeting) continue;
    const decisions = meeting.decisions.slice(0, MAX_DECISIONS).map((text) => quoted(text, 160));
    const actions = meeting.actionItems
      .filter((item) => typeof item.text === "string" && item.text.trim() && !item.completed)
      .slice(0, MAX_ACTIONS)
      .map((item) => `${item.owner?.name ? `${quoted(item.owner.name, 60)}: ` : ""}${quoted(item.text, 160)}`);
    const parts = [
      `${quoted(meeting.title, 120)}${day(meeting.at) ? ` on ${day(meeting.at)}` : ""}`,
      decisions.length ? `decisions ${decisions.join("; ")}` : null,
      actions.length ? `open action items ${actions.join("; ")}` : null,
      !decisions.length && !actions.length && meeting.summary.trim() ? `summary ${quoted(meeting.summary, 240)}` : null,
    ].filter(Boolean);
    groups.meetings.push({ key: key("meetings", `ensemble://meeting/${meeting.id}`), section: section("meetings"), text: clipFact(`${parts.join(" · ")} (ensemble://meeting/${meeting.id})`) });
  }

  // Pages that mention the project, outside any task, and files tagged with it: titles and handles; ensemble_context reads them.
  const [mentions, files] = await Promise.all([
    db.taskPageMention.findMany({
      where: { kind: "project", entityId: project.id, page: { userId, deletedAt: null, taskId: null } },
      orderBy: { page: { updatedAt: "desc" } },
      take: MAX_PAGES * 2,
      select: { page: { select: { id: true, title: true, updatedAt: true } } },
    }),
    db.document.findMany({ where: { userId, deletedAt: null, projectIds: { has: project.id } }, orderBy: { updatedAt: "desc" }, take: MAX_PAGES, select: { id: true, filename: true, updatedAt: true } }),
  ]);
  const pages = [...new Map(mentions.map(({ page }) => [page.id, page])).values()];
  const linked = [
    ...pages.map((page) => ({ at: page.updatedAt, ref: `ensemble://page/${page.id}`, text: `${quoted(page.title || "Untitled page", 140)}: page, changed ${day(page.updatedAt)}` })),
    ...files.map((file) => ({ at: file.updatedAt, ref: `ensemble://file/${file.id}`, text: `${quoted(file.filename, 140)}: file, changed ${day(file.updatedAt)}` })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, MAX_PAGES);
  for (const row of linked) groups.pages.push({ key: key("pages", row.ref), section: section("pages"), text: clipFact(`${row.text} (${row.ref})`) });

  // What changed lately: tasks finished in the last two weeks. A later turn in the session also hears of every change by itself.
  const done = await db.task.findMany({
    where: { userId, deletedAt: null, projectId: project.id, ...ON_BOARD, status: "done", completedAt: { gte: new Date(now.getTime() - DONE_DAYS * 86_400_000) } },
    orderBy: { completedAt: "desc" },
    take: MAX_DONE,
    select: { id: true, title: true, completedAt: true },
  });
  for (const row of done) groups.done.push({ key: key("done", `ensemble://task/${row.id}`), section: section("done"), text: clipFact(`${quoted(row.title, 160)}: done ${day(row.completedAt)} (ensemble://task/${row.id})`) });

  const fitted = fitProjectFacts(groups, options.budget);
  const items = PROJECT_GROUPS.flatMap((group) => fitted[group]);
  const counts = Object.fromEntries(PROJECT_GROUPS.map((group) => [group, fitted[group].length])) as Record<ProjectGroup, number>;
  const hash = createHash("sha256").update(items.map((item) => `${item.key}\n${item.text}`).join("\n\n")).digest("hex").slice(0, 16);
  return { items, counts, hash };
}
