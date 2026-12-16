import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { hasModule } from "@ensemble/shared-types";
import { newsSearch, searchMarket, webSearchFrom, type SearchFilters } from "../../workspace/research.js";
import { includedWebSearch } from "../../runtime/search.js";
import { IncludedLimitError } from "../../included/errors.js";
import {
  createDeliverable,
  createPerson,
  linkRepo,
  softDelete,
  unlinkRepo,
  updateDeliverable,
  updatePerson,
} from "../../services/records.js";
import { defineTool, inTransaction, toolOk } from "../types.js";
import { isGuestIn } from "../../sharing/context.js";
import { zonedParts } from "../../lib/clock.js";
import { dueDay } from "../../context/retrieve.js";
import { noteProjectDeleted } from "../../workspace/project-delete.js";
import { trustForIngested } from "../../bridge/text.js";
import { askComputerWeb, COMPUTER_FOUND, computerNothing, computerSearchInput, computerSearchResults, LOCAL_ONLY_NOTHING, webLocalOnly } from "./computer-web.js";
import { refuseLibrarySkill } from "../../lib/skill-kinds.js";

/** Searches one Hub chat turn may make for a quick question; then the model reads what it found or answers (research playbook). */
export const WEB_SEARCHES_PER_TURN = 3;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A YYYY-MM-DD that names a day of the calendar (not 2026-13-45 or 2026-02-30). */
const realDay = (day: string) => {
  const time = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day;
};
/** ...and for a research request: several things, sources, papers, the news, a comparison or a briefing. */
export const RESEARCH_SEARCHES_PER_TURN = 8;
const RESEARCH_ASK =
  /\b(?:research|compare|comparison|versus|vs\.?|sources|papers?|studies|literature|survey|review of|pros and cons|deep[- ]dive|in[- ]depth|thorough(?:ly)?|brief(?:ing)?|overview|timeline|history of|news|stories|headlines|latest on|what'?s new|options for|alternatives)\b|\b(?:top|best|biggest|\d{1,2}|three|four|five|six|seven|eight|nine|ten)\s+(?:\w+\s+){0,3}(?:papers|stories|articles|tools|options|libraries|products|companies|sites|sources|repos|repositories|examples|ways|ideas|things)\b/i;

/** How many searches a Hub chat turn may make: more when the person's message asks for research. */
export function webSearchLimit(message: string): number {
  return RESEARCH_ASK.test(message) ? RESEARCH_SEARCHES_PER_TURN : WEB_SEARCHES_PER_TURN;
}
const SEARCHES_USED =
  "That is the most searches one turn may make. Read the most promising page you already have with hub_read_web_page, or the official site directly (its address), or answer now with what you found and say what you could not verify.";

export const graphTools = [
  defineTool({
    name: "hub_create_person",
    area: "context",
    description: "Add a person to the graph. Do not use this to edit an existing person.",
    input: z.object({
      name: z.string().min(1),
      email: z.string().email().optional(),
      role: z.string().optional(),
      team: z.string().optional(),
      relationship: z.string().max(120).optional().describe("How they relate to the person: my manager, reports to me, client…"),
    }),
    isWrite: true,
    risk: "low",
    undoable: true,
    preview(_ctx, input) {
      const bits = [input.name];
      if (input.role) bits.push(input.role);
      if (input.team) bits.push(input.team);
      if (input.relationship) bits.push(`to you: ${input.relationship}`);
      return `Add person ${bits.join(", ")}`;
    },
    async run(ctx, input) {
      const person = await inTransaction(ctx, (tx) => createPerson(tx, ctx.userId, input, "agent"));
      return toolOk(`Added ${person.name}.`, { person: { id: person.id, name: person.name, email: person.email } }, { invalidate: ["people"] });
    },
  }),
  defineTool({
    name: "hub_update_person",
    area: "context",
    description: "Update a person's name, role, team, email, or how they relate to the person (relationship: my manager, reports to me, client…). The id comes from hub_list_people.",
    input: z.object({
      personId: z.string().uuid(),
      name: z.string().min(1).optional(),
      email: z.string().email().nullable().optional(),
      role: z.string().nullable().optional(),
      team: z.string().nullable().optional(),
      relationship: z.string().max(120).nullable().optional(),
    }),
    isWrite: true,
    risk: "low",
    undoable: true,
    async preview(ctx, input) {
      const person = await ctx.prisma.person.findFirst({ where: { id: input.personId, userId: ctx.userId }, select: { name: true, role: true } });
      const changes = [
        input.role !== undefined ? `role ${person?.role ?? "none"} → ${input.role ?? "none"}` : null,
        input.team !== undefined ? `team → ${input.team ?? "none"}` : null,
        input.relationship !== undefined ? `to you → ${input.relationship ?? "none"}` : null,
        input.name ? `name → ${input.name}` : null,
      ].filter(Boolean);
      return `Update ${person?.name ?? "person"}${changes.length ? `: ${changes.join(", ")}` : ""}`;
    },
    async run(ctx, input) {
      const { personId, ...patch } = input;
      const person = await inTransaction(ctx, (tx) => updatePerson(tx, ctx.userId, personId, patch, "agent"));
      return toolOk(`Updated ${person.name}.`, { id: person.id }, { invalidate: ["people"] });
    },
  }),
  defineTool({
    name: "hub_delete_person",
    area: "context",
    description: "Move a person to Trash. Tasks that mention them keep the id and show the person again after restore.",
    input: z.object({ personId: z.string().uuid() }),
    isWrite: true,
    risk: "medium",
    undoable: true,
    async preview(ctx, input) {
      const person = await ctx.prisma.person.findFirst({ where: { id: input.personId, userId: ctx.userId }, select: { name: true } });
      return `Move ${person?.name ?? "person"} to Trash`;
    },
    async run(ctx, input) {
      const result = await inTransaction(ctx, (tx) => softDelete(tx, ctx.userId, "person", input.personId, "agent"));
      return toolOk(`Moved ${result.label} to Trash.`, { ok: true }, { invalidate: ["people"] });
    },
  }),
  defineTool({
    name: "hub_link_repo",
    area: "context",
    description: "Link a GitHub repo (owner/name) to a project. Creates the repo row if it is new. Do not update an unrelated task to do this.",
    input: z.object({
      fullName: z.string().min(3),
      projectId: z.string().uuid().optional(),
      projectName: z.string().min(1).optional(),
    }),
    isWrite: true,
    risk: "low",
    undoable: true,
    preview(_ctx, input) {
      return `Link ${input.fullName} to ${input.projectName ?? "the project"}`;
    },
    async run(ctx, input) {
      const linked = await inTransaction(ctx, (tx) => linkRepo(tx, ctx.userId, input, "agent"));
      return toolOk(`Linked ${linked.repo.fullName} to “${linked.project.name}”.`, {
        projectId: linked.project.id,
        repoId: linked.repo.id,
      }, { invalidate: ["repos", "projects"], href: `/projects/${linked.project.id}` });
    },
  }),
  defineTool({
    name: "hub_unlink_repo",
    area: "context",
    description: "Remove the link between a project and a repo. The repo row stays.",
    input: z.object({ projectId: z.string().uuid(), repoId: z.string().uuid() }),
    isWrite: true,
    risk: "low",
    undoable: true,
    async run(ctx, input) {
      await inTransaction(ctx, (tx) => unlinkRepo(tx, ctx.userId, input));
      return toolOk("Unlinked the repo.", { ok: true }, { invalidate: ["repos", "projects"] });
    },
  }),
  defineTool({
    name: "hub_create_deliverable",
    area: "projects",
    description: "Add a deliverable to a project. due is YYYY-MM-DD.",
    input: z.object({
      title: z.string().min(1),
      projectId: z.string().uuid().optional(),
      projectName: z.string().min(1).optional(),
      due: z.string().optional(),
      notes: z.string().optional(),
      owner: z.string().optional(),
    }),
    isWrite: true,
    risk: "low",
    undoable: true,
    preview(_ctx, input) {
      return `Add deliverable “${input.title}”${input.projectName ? ` to ${input.projectName}` : ""}${input.due ? `, due ${input.due.slice(0, 10)}` : ""}`;
    },
    async run(ctx, input) {
      const row = await inTransaction(ctx, (tx) => createDeliverable(tx, ctx.userId, input, "agent"));
      return toolOk(`Added deliverable “${row.title}”.`, { id: row.id, projectId: row.projectId }, { invalidate: ["deliverables"] });
    },
  }),
  defineTool({
    name: "hub_update_deliverable",
    area: "projects",
    description: "Update a deliverable's title, notes, due date, or owner.",
    input: z.object({
      deliverableId: z.string().uuid(),
      title: z.string().min(1).optional(),
      notes: z.string().optional(),
      due: z.string().nullable().optional(),
      owner: z.string().nullable().optional(),
    }),
    isWrite: true,
    risk: "low",
    undoable: true,
    async preview(ctx, input) {
      const row = await ctx.prisma.deliverable.findFirst({ where: { id: input.deliverableId, userId: ctx.userId }, select: { title: true } });
      if (!row) throw Object.assign(new Error("That deliverable is not in this space. Call hub_list_deliverables and use an id it returns."), { statusCode: 404 });
      return `Update deliverable “${row.title}”${input.title ? `: title → ${input.title}` : ""}`;
    },
    async run(ctx, input) {
      const { deliverableId, ...patch } = input;
      const row = await inTransaction(ctx, (tx) => updateDeliverable(tx, ctx.userId, deliverableId, patch, "agent"));
      return toolOk(`Updated “${row.title}”.`, { id: row.id }, { invalidate: ["deliverables"] });
    },
  }),
  defineTool({
    name: "hub_complete_deliverable",
    area: "projects",
    description: "Mark a deliverable completed.",
    input: z.object({ deliverableId: z.string().uuid() }),
    isWrite: true,
    risk: "low",
    undoable: true,
    async preview(ctx, input) {
      const row = await ctx.prisma.deliverable.findFirst({ where: { id: input.deliverableId, userId: ctx.userId }, select: { title: true, status: true } });
      return `Complete “${row?.title ?? "deliverable"}”: ${row?.status ?? "upcoming"} → completed`;
    },
    async run(ctx, input) {
      const row = await inTransaction(ctx, (tx) => updateDeliverable(tx, ctx.userId, input.deliverableId, { status: "completed" }, "agent"));
      return toolOk(`Completed “${row.title}”.`, { id: row.id }, { invalidate: ["deliverables"] });
    },
  }),
  defineTool({
    name: "hub_delete_deliverable",
    area: "projects",
    description: "Move a deliverable to Trash.",
    input: z.object({ deliverableId: z.string().uuid() }),
    isWrite: true,
    risk: "medium",
    undoable: true,
    async run(ctx, input) {
      const result = await inTransaction(ctx, (tx) => softDelete(tx, ctx.userId, "deliverable", input.deliverableId, "agent"));
      return toolOk(`Moved “${result.label}” to Trash.`, { ok: true }, { invalidate: ["deliverables"] });
    },
  }),
  defineTool({
    name: "hub_delete_entity",
    area: "context",
    description: "Move a project, repo, skill, or document to Trash. Tasks use hub_delete_task. People use hub_delete_person.",
    input: z.object({
      kind: z.enum(["project", "repo", "skill", "document"]),
      id: z.string().uuid(),
    }),
    isWrite: true,
    risk: "medium",
    undoable: true,
    async run(ctx, input) {
      if (input.kind === "skill" && ctx.modules !== undefined && !hasModule(ctx.modules, "skills")) {
        throw new Error("Not part of this template.");
      }
      if (input.kind === "skill") await refuseLibrarySkill(ctx.prisma, ctx.userId, input.id);
      const result = await inTransaction(ctx, (tx) => softDelete(tx, ctx.userId, input.kind, input.id, "agent"));
      // A project's Codex projects on the person's computers go once it has stayed in Trash 10 minutes.
      if (input.kind === "project") void noteProjectDeleted(ctx.prisma, ctx.userId, input.id).catch(() => undefined);
      // Its Code threads went to the Bin with it: the roles at work of one that led a team stop, once this change is saved.
      if (input.kind === "project") {
        setTimeout(() => {
          void import("../../roles/team-run.js").then(({ afterProjectDeleted }) => afterProjectDeleted(ctx.app, ctx.userId, input.id)).catch(() => undefined);
        }, 0);
      }
      return toolOk(`Moved “${result.label}” to Trash.`, { ok: true }, { invalidate: [input.kind] });
    },
  }),
  defineTool({
    name: "hub_restore_entity",
    area: "context",
    description: "Restore a trashed task, project, person, repo, deliverable, reminder, skill, document, or comment.",
    input: z.object({
      kind: z.enum(["task", "project", "person", "skill", "document", "repo", "deliverable", "reminder", "comment"]),
      id: z.string().uuid(),
    }),
    isWrite: true,
    risk: "low",
    undoable: false,
    async run(ctx, input) {
      if (input.kind === "skill" && ctx.modules !== undefined && !hasModule(ctx.modules, "skills")) {
        throw new Error("Not part of this template.");
      }
      if (input.kind === "skill") await refuseLibrarySkill(ctx.prisma, ctx.userId, input.id);
      const { restoreOne } = await import("../../services/records.js");
      await restoreOne(ctx.prisma, ctx.userId, input.kind, input.id);
      return toolOk(`Restored the ${input.kind}.`, { ok: true }, { invalidate: [input.kind] });
    },
  }),
  defineTool({
    name: "hub_list_due",
    area: "tasks",
    description: "What is due between two dates (YYYY-MM-DD, inclusive), across open tasks, upcoming deliverables, and active reminders. When the dates include today, the result also counts the open tasks already overdue (due before from) and names the most recent ones, which belong in today's plan.",
    input: z.object({
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    isWrite: false,
    risk: "low",
    async run(ctx, input) {
      const from = new Date(`${input.from}T00:00:00.000Z`);
      const to = new Date(`${input.to}T23:59:59.999Z`);
      // A task's day is the owner's: a due with a time falls on its date in their time zone (context/retrieve.ts `dueDay`).
      const zone = ctx.settings.timezone || "UTC";
      const day = (date: string, offset: number) => new Date(Date.parse(`${date}T00:00:00.000Z`) + offset * 86_400_000);
      const open: Prisma.TaskWhereInput = { userId: ctx.userId, deletedAt: null, status: { notIn: ["done", "dropped"] } };
      const select = { id: true, title: true, status: true, due: true, priority: true } as const;
      const [tasks, deliverables, reminders] = await Promise.all([
        ctx.prisma.task
          .findMany({ where: { ...open, due: { gte: day(input.from, -1), lt: day(input.to, 2) } }, select, orderBy: { due: "asc" }, take: 120 })
          .then((rows) => rows.filter((row) => row.due && dueDay(row.due, zone) >= input.from && dueDay(row.due, zone) <= input.to).slice(0, 40)),
        ctx.prisma.deliverable.findMany({
          where: { userId: ctx.userId, deletedAt: null, status: "upcoming", due: { gte: from, lte: to } },
          select: { id: true, title: true, due: true, projectId: true },
          take: 40,
        }),
        // Reminders are private to the space's owner.
        isGuestIn(ctx.userId)
          ? Promise.resolve([] as Array<{ id: string; title: string; dueDate: string; dueTime: string | null }>)
          : ctx.prisma.reminder.findMany({
              where: { userId: ctx.userId, deletedAt: null, dismissedAt: null, dueDate: { gte: input.from, lte: input.to } },
              select: { id: true, title: true, dueDate: true, dueTime: true },
              take: 40,
            }),
      ]);
      // A day plan asked for today alone would miss what is late: the overdue tasks come with it, counted in full and
      // the most recently overdue first. A due within a day of `from` falls on either side of it by the owner's zone.
      const today = zonedParts(zone).date;
      let late: Array<{ id: string; title: string; status: string; due: Date | null; priority: string }> = [];
      let lateCount = 0;
      if (input.from <= today && today <= input.to) {
        const [edge, older, olderCount] = await Promise.all([
          ctx.prisma.task.findMany({ where: { ...open, due: { gte: day(input.from, -1), lt: day(input.from, 1) } }, select, orderBy: { due: "desc" }, take: 200 }),
          ctx.prisma.task.findMany({ where: { ...open, due: { lt: day(input.from, -1) } }, select, orderBy: [{ due: "desc" }, { id: "asc" }], take: 40 }),
          ctx.prisma.task.count({ where: { ...open, due: { lt: day(input.from, -1) } } }),
        ]);
        const edgeLate = edge.filter((row) => row.due && dueDay(row.due, zone) < input.from);
        late = [...edgeLate, ...older].slice(0, 40);
        lateCount = edgeLate.length + olderCount;
      }
      const overdue = lateCount
        ? ` ${lateCount} more task(s) overdue, the most recent first: ${late.slice(0, 5).map((task) => `“${task.title.slice(0, 80)}” (due ${dueDay(task.due!, zone)})`).join(", ")}${lateCount > 5 ? ", …" : ""}.`
        : "";
      return toolOk(
        `${tasks.length} task(s), ${deliverables.length} deliverable(s), ${reminders.length} reminder(s) due ${input.from} to ${input.to}.${overdue}`,
        { tasks, deliverables, reminders, ...(lateCount ? { overdue: { count: lateCount, mostRecent: late } } : {}) },
      );
    },
  }),
  defineTool({
    name: "hub_web_search",
    area: "context",
    description:
      "Search the live web: facts, prices, news, comparisons. Returns sources (title, link, snippet) and, when it can, a short answer written from them. Cite the returned links. " +
      "news: true for news stories (today's news, the latest on a company or event): each with its publisher and published date, newest first. " +
      "freshness (day, week or month) keeps only results from that time, for anything that must be current; news without it covers the past week. " +
      "date_after and date_before (YYYY-MM-DD) keep results published in those days; site keeps one site's results (nodejs.org) or a few. " +
      "If this returns nothing, say you could not verify it. Never invent a citation.",
    input: z.object({
      query: z.string().min(2).max(300),
      market: z.string().max(10).optional().describe("A market such as en-US (US stores and prices in dollars) or en-IN, when the results depend on the country."),
      news: z.boolean().optional().describe("true for news stories, with their dates."),
      freshness: z.enum(["day", "week", "month"]).optional().describe("Only results from the past day, week or month."),
      date_after: z.string().regex(ISO_DAY).optional().describe("Only results published on or after this day, YYYY-MM-DD."),
      date_before: z.string().regex(ISO_DAY).optional().describe("Only results published on or before this day, YYYY-MM-DD."),
      site: z.union([z.string().min(3).max(200), z.array(z.string().min(3).max(200)).min(1).max(5)]).optional().describe("Only results from this site (a domain such as nodejs.org; its subdomains count), or up to 5 sites."),
    }),
    isWrite: false,
    risk: "low",
    async run(ctx, input) {
      // A small model with poor results searches again and again until its steps run out, and never reads a page.
      const sites = siteList(input.site);
      if (sites === null) return toolOk("site must be a domain such as nodejs.org (or a link on it). Call again with one, or without site.", { results: [] });
      for (const day of [input.date_after, input.date_before]) {
        if (day && !realDay(day)) return toolOk(`${day} is not a day of the calendar. Call again with a real date (YYYY-MM-DD).`, { results: [] });
      }
      if (input.date_after && input.date_before && input.date_before < input.date_after) {
        return toolOk(`date_before (${input.date_before}) is before date_after (${input.date_after}): no day is in both. Call again with the range the right way round.`, { results: [] });
      }
      if (ctx.turn && ++ctx.turn.webSearches > (ctx.turn.webSearchLimit ?? WEB_SEARCHES_PER_TURN)) {
        return toolOk("No more searches in this turn.", { results: [], note: SEARCHES_USED });
      }
      // The person's own computer first: free and keyless, in its own browser (computer-web.ts). News stays on the feeds.
      const local = computerSearchInput({ ...input, ...(sites.length ? { site: sites } : {}) });
      if (local) {
        const answer = await askComputerWeb(ctx, "web_search", local);
        const results = answer ? computerSearchResults(answer.result, input) : [];
        if (answer && (results.length || webLocalOnly())) {
          return toolOk(results.length ? COMPUTER_FOUND(results.length) : computerNothing(answer.summary), { results, provider: "computer", computer: answer.computer, tried: answer.result.tried, note: answer.summary, ...trustForIngested("web") });
        }
        if (webLocalOnly()) return toolOk(LOCAL_ONLY_NOTHING, { results: [], provider: "unavailable" });
      }
      const market = searchMarket(input.market);
      const filters: SearchFilters = { freshness: input.freshness, after: input.date_after, before: input.date_before, ...(sites.length ? { sites } : {}), timeZone: ctx.settings?.timezone || "UTC" };
      // News, fresh results, a day range and sites need what the grounded and included searches do not give: the engines and feeds answer them.
      if (input.news || input.freshness || input.date_after || input.date_before || sites.length) return freshSearch(ctx, input.query, market, input.news === true, filters);
      const tier = ctx.settings.models[ctx.settings.assistant.defaultTier] ?? ctx.settings.models.medium;
      let note: string | undefined;
      if (GROUNDING.has(tier.provider)) {
        const grounded = await groundedSearch(ctx, input.query);
        if (grounded.length) return toolOk(`Found ${grounded.length} source(s).`, { results: grounded, provider: "grounding", ...trustForIngested("web") });
      }
      // Included models, and a provider that found nothing here (no key of the person's, say): Azure Foundry's web search, on included credits.
      // A turn on the person's own plan, and any node's turn, spends none of them: the free search below answers it.
      try {
        const found = ctx.ownPlan || ctx.nodeTurn ? null : await includedWebSearch(ctx.userId, input.query, { tier, market });
        if (found && (found.hits.length || found.answer)) {
          return toolOk(found.hits.length ? `Found ${found.hits.length} source(s).` : "Answered from a web search, with no source cited.", { results: found.hits, answer: found.answer, provider: "web_search", ...trustForIngested("web") });
        }
      } catch (error) {
        if (error instanceof IncludedLimitError) note = `${error.message} These results come from a free web search instead.`;
        else ctx.app.log.warn({ err: error }, "included web search unavailable");
      }
      try {
        const { hits, engine, failed } = await webSearchFrom(input.query, { market });
        if (failed?.length) ctx.app.log.warn({ failed }, "the server's own search service did not answer");
        return toolOk(hits.length ? `Found ${hits.length} source(s).${note ? ` ${note}` : ""}` : `The search returned nothing.${note ? ` ${note}` : ""}`, { results: hits, provider: "fallback", engine, ...(note ? { note } : {}), ...trustForIngested("web") });
      } catch (error) {
        ctx.app.log.warn({ err: error }, "web search unavailable");
        return toolOk(`Web search is unavailable.${note ? ` ${note}` : ""}`, { results: [], provider: "unavailable", error: "search unavailable", ...(note ? { note } : {}) });
      }
    },
  }),
];

const FRESH_WORDS = { day: "the past day", week: "the past week", month: "the past month" } as const;

/** `site` as bare domains (nodejs.org from https://www.nodejs.org/en), or null when one is not a domain. */
function siteList(site: string | string[] | undefined): string[] | null {
  const out: string[] = [];
  for (const raw of site === undefined ? [] : Array.isArray(site) ? site : [site]) {
    let host = raw.trim().toLowerCase().replace(/^site:/, "");
    try {
      host = new URL(/^[a-z]+:\/\//.test(host) ? host : `https://${host}`).hostname;
    } catch {
      return null;
    }
    host = host.replace(/^www\./, "");
    if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return null;
    if (!out.includes(host)) out.push(host);
  }
  return out;
}

/** What the results keep to, in words: "from the past day", "from nodejs.org", "on or after 2026-11-01". */
function filterWords(filters: SearchFilters, news: boolean): string {
  const parts: string[] = [];
  if (filters.after && filters.before) parts.push(`from ${filters.after} to ${filters.before}`);
  else if (filters.after) parts.push(`on or after ${filters.after}`);
  else if (filters.before) parts.push(`on or before ${filters.before}`);
  else if (filters.freshness || news) parts.push(`from ${FRESH_WORDS[filters.freshness ?? "week"]}`);
  if (filters.sites?.length) parts.push(`from ${filters.sites.join(", ")}`);
  return parts.join(", ");
}

/** hub_web_search with `news`, `freshness`, a day range or sites: the server's own search service or the free engines and news feeds (workspace/research.ts). */
async function freshSearch(ctx: { app: { log: { warn: (obj: unknown, msg?: string) => void } } }, query: string, market: string | null, news: boolean, filters: SearchFilters) {
  const words = filterWords(filters, news);
  const shown = { ...(filters.freshness || news ? { freshness: filters.freshness ?? "week" } : {}), ...(filters.after ? { dateAfter: filters.after } : {}), ...(filters.before ? { dateBefore: filters.before } : {}), ...(filters.sites?.length ? { sites: filters.sites } : {}) };
  try {
    if (news) {
      const found = await newsSearch(query, { market, ...filters, freshness: filters.freshness ?? (filters.after || filters.before ? undefined : "week") });
      if (found.failed?.length) ctx.app.log.warn({ failed: found.failed }, "the server's own search service did not answer");
      return toolOk(
        found.hits.length ? `Found ${found.hits.length} news stories ${words}${found.hits.some((hit) => hit.big) ? `, the day's ${found.hits.filter((hit) => hit.big).length} main ones first (big)` : ""}.` : `No news stories ${words}. Try other words, or a longer time.`,
        {
          results: found.hits,
          provider: "news",
          engine: found.engine,
          ...shown,
          // The answer names each story's date and publisher: one row per story, those more outlets carry first.
          note: `${found.note ? `${found.note} ` : ""}Give each story's date and source with its link; one row per story, the stories more outlets carry first, major ones counting twice (outlets: who carries each); cite the original publisher, not an aggregator.`,
          ...trustForIngested("web"),
        },
      );
    }
    const { hits, engine, failed } = await webSearchFrom(query, { market, ...filters });
    if (failed?.length) ctx.app.log.warn({ failed }, "the server's own search service did not answer");
    // Nothing from the site asked: its own page is the source, read by its address, not a third-party guide.
    const onSite = filters.sites?.length ? ` Read the site's own page by its address (hub_read_web_page, or browser_extract when the site refuses scripts), or search again with fewer words.` : "";
    return toolOk(hits.length ? `Found ${hits.length} source(s) ${words}.` : `The search found nothing ${words}.${onSite}`, { results: hits, provider: "fallback", engine, ...shown, ...trustForIngested("web") });
  } catch (error) {
    ctx.app.log.warn({ err: error }, news ? "news search unavailable" : "web search unavailable");
    return toolOk(`${news ? "News search" : "Web search"} is unavailable.`, { results: [], provider: "unavailable", error: "search unavailable" });
  }
}

/** Providers whose own models search the web on the person's key (runtime/search.ts). */
const GROUNDING = new Set(["google", "openai", "anthropic"]);

async function groundedSearch(
  ctx: { app: { log: { warn: (obj: unknown, msg?: string) => void } }; userId: string; settings: { models: { easy: { provider: string; model: string }; medium: { provider: string; model: string }; high: { provider: string; model: string }; max: { provider: string; model: string } }; assistant: { defaultTier: "easy" | "medium" | "high" | "max" } } },
  query: string,
): Promise<Array<{ title: string; url: string; snippet: string }>> {
  const tier = ctx.settings.models[ctx.settings.assistant.defaultTier] ?? ctx.settings.models.medium;
  try {
    const { runtime } = await import("../../lib/runtime.js");
    const result = await runtime<{ results: Array<{ title: string; url: string; snippet: string }>; error?: string }>("/api/search", {
      method: "POST",
      timeoutMs: 20_000,
      json: { userId: ctx.userId, provider: tier.provider, model: tier.model, query },
    });
    if (result.error) ctx.app.log.warn({ error: result.error, provider: tier.provider }, "grounded search unavailable");
    return Array.isArray(result.results) ? result.results.filter((row) => row.url) : [];
  } catch (error) {
    ctx.app.log.warn({ err: error }, "grounded search unavailable");
    return [];
  }
}
