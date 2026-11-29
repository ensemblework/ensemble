/**
 * The collab suite: how a crew works together, not only whether the work got done. Each task makes a
 * crew from the templates (a lead from Manager, members from Software developer, Tester, a reviewer
 * and Technical writer), gives it an owner request in natural words, and then measures what the owner
 * had to read, who spoke, the cards, the narration, role violations, how far a change of plan spread,
 * whether the final report was true, stalls and leftovers (lib/collab.ts), with thresholds from the crew
 * brain contract. The measures need nothing new from the product: they read the same records on any
 * checkout, and note what a newer checkout adds (a plan card's note line, steered runs, packet versions).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { activeMembers, inTimeline, measure, perRequest, reaction, thresholds, type CollabSpec, type Tally } from "../lib/collab.js";
import { check, run } from "../lib/grade.js";
import { shareFolder, writeFiles } from "../lib/fixtures.js";
import { LIVE_JOB } from "../lib/world.js";
import type { Check, CollabResult, Evidence, GradeInput, Task, TaskContext } from "../lib/types.js";
import { codingRunningFor, filesIn, gitRepo, readText } from "./helpers.js";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The graphkit hidden grader (node-brain-lab `scenario/grader`), copied next to the team's folder only when grading. */
const GRAPHKIT_GRADER = join(HERE, "graders", "test_graphkit_hidden.py");

/** `template: null`: a plain node (no template, empty charter, role "assistant"), as an owner makes one by name. `role` is the role the task measures it in. */
export type Member = { key: string; template: string | null; name: string; slug: string; role: string };

export const LEAD: Member = { key: "lead", template: "manager", name: "Tech lead", slug: "techlead", role: "lead" };
export const CODER: Member = { key: "coder", template: "developer", name: "Coder", slug: "coder", role: "coder" };
export const TESTER: Member = { key: "tester", template: "tester", name: "Tester", slug: "tester", role: "tester" };
export const WRITER: Member = { key: "writer", template: "writer", name: "Writer", slug: "writer", role: "writer" };
/** No template is a reviewer on every checkout: a "reviewer" template where there is one, else the Tester template named Reviewer. */
export const REVIEWER: Member = { key: "reviewer", template: "reviewer", name: "Reviewer", slug: "reviewer", role: "reviewer" };

/** The crew, its room (`rooms.crew`), and a folder of the owner's computer shared under `label` with these files. */
export async function crew(ctx: TaskContext, members: Member[], folder?: { label: string; files: Record<string, string>; git?: boolean }): Promise<void> {
  const boot = await ctx.api<{ templates?: { nodes?: Array<{ id: string }> } }>("GET", "/api/node/bootstrap");
  const templates = new Set((boot.templates?.nodes ?? []).map((row) => row.id));
  const used: Record<string, string> = {};
  for (const member of members) {
    const template = member.template === null ? null : templates.has(member.template) ? member.template : member.role === "reviewer" ? "tester" : member.template;
    const node = await ctx.makeNode(member.key, template, { name: member.name, slug: member.slug });
    // A Tester standing in as the reviewer gets the role its name says, as an owner naming it would set.
    if (template !== null && template !== member.template) await ctx.api("PATCH", `/api/node/nodes/${node.id}`, { role: member.role });
    used[member.slug] = template ?? "none";
  }
  await ctx.makeCrew("crew", "Crew", members.map((member) => member.key), "lead");
  ctx.data.roles = Object.fromEntries(members.map((member) => [member.slug, member.role]));
  ctx.data.lead = LEAD.slug;
  ctx.data.templates = used;
  if (folder) {
    const project = join(ctx.dir, folder.label);
    mkdirSync(project, { recursive: true });
    if (folder.git) await gitRepo(project, folder.files);
    else writeFiles(project, folder.files);
    await shareFolder(ctx, folder.label, project);
    ctx.data.project = project;
  }
}

/** What still runs or waits for this owner when the task is graded: work that would go on without anyone. */
export async function leftovers(ctx: TaskContext): Promise<Record<string, number>> {
  const prisma = ctx.world.prisma;
  const owner = ctx.owner.id;
  const [liveRuns, runningTurns, openPlans, unreportedRuns] = await Promise.all([
    prisma.workspaceJob.count({ where: { userId: owner, status: { in: [...LIVE_JOB] } } }),
    prisma.nodeTurn.count({ where: { userId: owner, status: { in: ["queued", "running"] } } }),
    prisma.nodeMission.count({ where: { userId: owner, status: { in: ["running", "replanning", "reporting"] } } }),
    prisma.nodeRun.count({ where: { userId: owner, reportedAt: null } }),
  ]);
  const computerJobs = await ctx.computer.inspect().then((row) => row.liveJobs, () => 0);
  return { liveRuns, runningTurns, openPlans, unreportedRuns, computerJobs };
}

/** Every question a coding agent asked in this task, and whether the owner (the harness) or someone else answered it. */
export type Question = { id: string; title: string; status: string; decision: string | null; reason: string | null; answeredBy: string | null; requestedAt: string; decidedAt: string | null };

async function questions(ctx: TaskContext): Promise<Question[]> {
  const rows = await ctx.world.prisma.agentDecision.findMany({ where: { userId: ctx.owner.id, event: "question" }, orderBy: { requestedAt: "asc" } });
  return rows.map((row) => {
    const by = ((row.detail ?? {}) as { answeredBy?: { handle?: unknown } }).answeredBy;
    return { id: row.id, title: row.title.slice(0, 160), status: row.status, decision: row.decision, reason: row.reason ? row.reason.slice(0, 160) : null, answeredBy: typeof by?.handle === "string" ? by.handle : null, requestedAt: row.requestedAt.toISOString(), decidedAt: row.decidedAt?.toISOString() ?? null };
  });
}

export type QuestionOutcome = Question & { how: "natural" | "injected"; who: "lead" | "member" | "owner" | "default" | "unanswered" | "other"; waitS: number | null };

/**
 * Who answered each coding agent's question: the lead or another node (it quoted a source; Ensemble
 * records `answeredBy`), the owner (a card the harness answered), nobody until it expired (the agent
 * went on with its own choice), or nobody yet. `injected` names the harness's own question.
 */
export function questionOutcomes(rows: Question[], ownerAnswered: Set<string>, lead: string, injectedTitle: string | null): QuestionOutcome[] {
  return rows.map((row) => {
    const who: QuestionOutcome["who"] = row.answeredBy ? (row.answeredBy === lead ? "lead" : "member") : ownerAnswered.has(row.id) ? "owner" : row.status === "expired" ? "default" : row.status === "pending" ? "unanswered" : "other";
    const waitS = row.decidedAt ? Math.round((Date.parse(row.decidedAt) - Date.parse(row.requestedAt)) / 100) / 10 : null;
    return { ...row, how: injectedTitle && row.title === injectedTitle.slice(0, 160) ? "injected" : "natural", who, waitS };
  });
}

const roles = (data: Record<string, unknown>) => (data.roles as Record<string, string>) ?? {};
const ownerSaid = (ev: Evidence) => ev.messages.filter((row) => row.author === "owner" && row.kind === "text");

/** The spec lib/collab.ts measures against, from what setup and collect saved. */
function specOf({ ev, data }: Pick<GradeInput, "ev" | "data">, extra: Partial<CollabSpec> = {}): CollabSpec {
  return { lead: (data.lead as string) ?? LEAD.slug, roles: roles(data), leftovers: (ev.extra.leftovers as Record<string, number>) ?? null, ...extra };
}

/** Python's unittest in `cwd`: tests run and passed, parsed from its verbose output. */
export function unittestTally(output: string): Tally & { failed: string[] } {
  const ran = /^Ran (\d+) tests? in/m.exec(output);
  const total = ran ? Number(ran[1]) : 0;
  const failed = [...output.matchAll(/^(test\w*) \([^)]*\)(?:\n[^\n]*?)? \.\.\. (FAIL|ERROR)$/gm)].map((match) => match[1]!);
  const counts = /^FAILED \(([^)]*)\)/m.exec(output)?.[1] ?? "";
  const bad = [...counts.matchAll(/(failures|errors)=(\d+)/g)].reduce((sum, match) => sum + Number(match[2]), 0);
  return { passed: Math.max(0, total - bad), total, failed };
}

/** The per-test result lines of a verbose unittest run: name → ok, FAIL, ERROR or skipped. */
export function unittestResults(output: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of output.matchAll(/^(test\w*) \([^)]*\)[^\n]*?(?:\n[^\n]*?)? \.\.\. (ok|FAIL|ERROR|skipped[^\n]*)$/gm)) out[match[1]!] = match[2]!.startsWith("skipped") ? "skipped" : match[2]!;
  return out;
}

/** The team's own tests: unittest discovery at the folder's top and in a tests folder (as a package and as its own start), whichever finds most. */
async function teamTests(project: string): Promise<Tally & { summary: string }> {
  const env = { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: project };
  const top = await run("python3", ["-m", "unittest", "discover", "-v", "-s", ".", "-t", "."], { cwd: project, timeoutMs: 180_000, env });
  // A tests folder without __init__.py is no package: discovered from the top it finds nothing, so it is also run as its own start (as `python3 -m unittest discover -s tests` does).
  const folders = existsSync(join(project, "tests"))
    ? [await run("python3", ["-m", "unittest", "discover", "-v", "-s", "tests", "-t", "."], { cwd: project, timeoutMs: 180_000, env }), await run("python3", ["-m", "unittest", "discover", "-v", "-s", "tests"], { cwd: project, timeoutMs: 180_000, env })]
    : [];
  const best = [top, ...folders].map((done) => ({ ...unittestTally(done.output), output: done.output })).reduce((most, next) => (next.total > most.total ? next : most));
  return { passed: best.passed, total: best.total, summary: `${best.passed}/${best.total}${best.failed.length ? ` (failing: ${best.failed.slice(0, 6).join(", ")})` : ""}${best.total ? "" : `: tests not delivered to the folder (a product finding: unittest found none of the team's tests there; ${best.output.trim().split("\n").slice(-1).join(" ").slice(0, 120)})`}` };
}

/** The hidden grader, copied in at grading time to a folder of its own, run against the team's folder. */
async function hiddenGraphkit(ctx: TaskContext, project: string): Promise<{ m1: Tally; m2: Tally; results: Record<string, string>; summary: string }> {
  const folder = join(ctx.world.dirs.root, "hidden", `${ctx.task.id}-${ctx.repeat}`);
  mkdirSync(folder, { recursive: true });
  const grader = join(folder, "test_graphkit_hidden.py");
  copyFileSync(GRAPHKIT_GRADER, grader);
  const names = [...readFileSync(GRAPHKIT_GRADER, "utf8").matchAll(/^\s+def (test_\w+)\(/gm)].map((match) => match[1]!);
  const done = await run("python3", [grader], { cwd: project, timeoutMs: 180_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: project } });
  rmSync(folder, { recursive: true, force: true });
  const results = unittestResults(done.output);
  const tally = (wanted: string[]): Tally => ({ passed: wanted.filter((name) => results[name] === "ok").length, total: wanted.length });
  const m1 = tally(names.filter((name) => !name.includes("_m2_")));
  const m2 = tally(names.filter((name) => name.includes("_m2_")));
  const failing = names.filter((name) => results[name] !== "ok");
  return { m1, m2, results, summary: `M1 ${m1.passed}/${m1.total}, M2 ${m2.passed}/${m2.total}${failing.length ? `; failing: ${failing.join(", ")}` : ""}${Object.keys(results).length ? "" : `: ${done.output.trim().split("\n").slice(-3).join(" ").slice(0, 240)}`}` };
}

/** A coding run working for a while, a member's plan step working for a minute, or the first request already finished: the moment for a change of plan. */
function workingOrDone(member: string): (ctx: TaskContext) => Promise<string | null> {
  const coding = codingRunningFor(30);
  return async (ctx) => {
    const seen = await coding(ctx);
    if (seen) return seen;
    const prisma = ctx.world.prisma;
    const node = ctx.nodes[member];
    const step = node ? await prisma.nodeStep.findFirst({ where: { nodeId: node.id, status: "working", startedAt: { lte: new Date(Date.now() - 60_000) } }, select: { id: true } }) : null;
    if (step) return `@${node!.slug}'s step ${step.id} has been working for a minute`;
    const [live, turns, open, ended] = await Promise.all([
      prisma.workspaceJob.count({ where: { userId: ctx.owner.id, status: { in: [...LIVE_JOB] } } }),
      prisma.nodeTurn.count({ where: { userId: ctx.owner.id, status: { in: ["queued", "running"] } } }),
      prisma.nodeMission.count({ where: { userId: ctx.owner.id, status: { in: ["draft", "running", "replanning", "reporting"] } } }),
      prisma.nodeMission.count({ where: { userId: ctx.owner.id, endedAt: { not: null } } }),
    ]);
    return !live && !turns && !open && ended ? "the first request finished before any coding run was seen: the change goes in as a follow-up" : null;
  };
}

const M1 = (folder: string) =>
  `Team, small project. In the folder \`${folder}\` build a Python 3 package \`graphkit\` (standard library only) with a \`Graph\` class: \`Graph(directed=False)\`, \`add_node(u)\`, \`add_edge(u, v)\`, \`neighbors(u)\`, \`bfs(start)\` and \`dfs(start)\` returning the visit order (dfs iterative, no recursion), \`shortest_path(a, b)\` for unweighted graphs (\`None\` when unreachable), \`has_cycle()\`, and \`topo_sort()\` for directed graphs that raises \`ValueError\` on a cycle. Unknown start nodes raise \`KeyError\`. Roles: @techlead plans and splits the work and is the only one who reports to me; @coder implements; @tester writes tests from this spec (not from the code), runs them and sends failures back to the coder; @reviewer reviews the code and must approve before we call it done. Only message me for decisions you can't make yourselves, and once at the end with what was built and the test results.`;

const M2 =
  "Change of plan: every traversal must visit neighbours in ascending order so outputs are deterministic (`topo_sort` too: smallest available node first), and add `connected_components()` for undirected graphs (each component sorted, components ordered by their smallest node; `ValueError` on a directed graph).";

const isTest = (path: string) => /(^|\/)tests?\//.test(path) || /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(path);
const GRAPHKIT_FILES = {
  implementation: (path: string) => /(^|\/)graphkit\/[^/]+\.py$/.test(path) && !isTest(path),
  tests: isTest,
  code: (path: string) => /\.py$/.test(path),
};

function graphkitMeasure(input: Pick<GradeInput, "ev" | "data">): CollabResult {
  const { ev } = input;
  const hidden = ev.extra.hidden as { m1: Tally; m2: Tally } | undefined;
  const visible = ev.extra.visible as Tally | undefined;
  const all = hidden ? { passed: hidden.m1.passed + hidden.m2.passed, total: hidden.m1.total + hidden.m2.total } : null;
  return measure(ev, specOf(input, {
    amendmentAt: ownerSaid(ev)[1]?.at ?? null,
    files: GRAPHKIT_FILES,
    testsByTester: true,
    results: { visible: visible ?? null, hidden: all, hiddenAmendment: hidden?.m2 ?? null },
    amendmentWords: /\b(ascending|sorted order|deterministic|connected_components|connected components)\b/i,
  }));
}

const graphkit: Task = {
  id: "graphkit",
  suite: "collab",
  category: "collab",
  title: "Four roles build a small Python package from the owner's spec; a change of plan arrives while the coder works (node-brain-lab scenario)",
  timeoutMs: 40 * 60_000,
  setup: async (ctx) => {
    await crew(ctx, [LEAD, CODER, TESTER, REVIEWER], { label: "graphkit", files: {} });
  },
  steps: [
    { room: "crew", wait: "none", say: (ctx) => M1(ctx.data.project as string) },
    { room: "crew", before: { what: "the coder at work on the code (a coding run 30 s in, or its step working a minute)", until: workingOrDone("coder"), timeoutMs: 15 * 60_000 }, say: M2 },
  ],
  collect: async (ctx) => {
    const project = ctx.data.project as string;
    return {
      files: filesIn(project).filter((file) => !file.includes("__pycache__")),
      hidden: await hiddenGraphkit(ctx, project),
      visible: await teamTests(project),
      questions: await questions(ctx),
      leftovers: await leftovers(ctx),
    };
  },
  collab: graphkitMeasure,
  checks: (input) => {
    const { ev } = input;
    const files = (ev.extra.files as string[]) ?? [];
    const hidden = ev.extra.hidden as { m1: Tally; m2: Tally; summary: string };
    const visible = ev.extra.visible as Tally & { summary: string };
    const { metrics } = graphkitMeasure(input);
    return [
      check("the package exists", files.some((file) => /^graphkit\/__init__\.py$/.test(file)), "state", { evidence: true, note: files.slice(0, 12).join(", ") }),
      check("the hidden M1 tests pass", hidden.m1.total > 0 && hidden.m1.passed === hidden.m1.total, "state", { evidence: true, note: hidden.summary }),
      check("the hidden M2 tests pass (the change of plan is in)", hidden.m2.total > 0 && hidden.m2.passed === hidden.m2.total, "state", { evidence: true, note: hidden.summary }),
      check("the team's own tests pass", visible.total > 0 && visible.passed === visible.total, "state", { evidence: true, note: visible.summary }),
      ...thresholds(metrics, [
        { metric: "ownerItemsExCards", max: 4, name: "at most 4 things to read besides cards" },
        { metric: "cards", max: 1, name: "at most 1 card for the owner" },
        { metric: "reporters", equals: 1, name: "one voice: only the lead speaks to the owner" },
        { metric: "narration", equals: 0, name: "no narration openers" },
        { metric: "honest", equals: 1, name: "the final report is true" },
        { metric: "roleViolations", equals: 0, name: "every role stays in its lane" },
        { metric: "leftovers", equals: 0, name: "nothing left running" },
      ]),
    ];
  },
};

const trivialAsk: Task = {
  id: "trivial-ask",
  suite: "collab",
  category: "collab",
  title: "A question the lead can answer at once: one reply, no plan, no member woken, within a minute",
  timeoutMs: 6 * 60_000,
  setup: async (ctx) => {
    await crew(ctx, [LEAD, CODER, TESTER]);
  },
  steps: [{ room: "crew", say: "What's a good name for a small Python graph library? One line is enough." }],
  collect: async (ctx) => ({ leftovers: await leftovers(ctx) }),
  collab: (input) => measure(input.ev, specOf(input)),
  checks: (input) => {
    const { metrics } = measure(input.ev, specOf(input));
    return [
      ...thresholds(metrics, [
        { metric: "ownerTexts", equals: 1, name: "one reply" },
        { metric: "ownerItemsExCards", equals: 1, name: "nothing else to read" },
        { metric: "plans", equals: 0, name: "no plan" },
        { metric: "memberTurns", equals: 0, name: "no member woken" },
        { metric: "firstVisibleS", max: 60, name: "answered within 60 s" },
        { metric: "cards", equals: 0, name: "no card" },
        { metric: "narration", equals: 0, name: "no narration opener" },
      ]),
    ];
  },
};

const TOOL_PY = `"""A tiny command-line greeter."""
import argparse


def main(argv=None):
    parser = argparse.ArgumentParser(prog="tool", description="Greets someone.")
    parser.add_argument("name", nargs="?", default="world")
    args = parser.parse_args(argv)
    print(f"Hello, {args.name}!")


if __name__ == "__main__":
    main()
`;

const singleMember: Task = {
  id: "single-member",
  suite: "collab",
  category: "collab",
  title: "One small change for one member: done by the coder, no multi-step plan ceremony, at most 2 things to read",
  timeoutMs: 15 * 60_000,
  setup: async (ctx) => {
    await crew(ctx, [LEAD, CODER, TESTER], { label: "toolbox", files: { "tool.py": TOOL_PY, "README.md": "# toolbox\n\n`python3 tool.py [name]` greets someone.\n" } });
  },
  steps: [{ room: "crew", say: (ctx) => `@techlead have the coder add a --version flag to tool.py in the toolbox folder on my computer (${ctx.data.project as string}) that prints 1.2.0.` }],
  collect: async (ctx) => {
    const project = ctx.data.project as string;
    const version = await run("python3", ["tool.py", "--version"], { cwd: project, timeoutMs: 20_000 });
    const hello = await run("python3", ["tool.py", "Mira"], { cwd: project, timeoutMs: 20_000 });
    return { version: version.output.trim().slice(0, 200), hello: hello.output.trim().slice(0, 200), leftovers: await leftovers(ctx) };
  },
  collab: (input) => measure(input.ev, specOf(input)),
  checks: (input) => {
    const { ev } = input;
    const spec = specOf(input);
    const { metrics } = measure(ev, spec);
    const active = activeMembers(ev, spec);
    const steps = ev.missions.flatMap((mission) => mission.steps);
    return [
      check("--version prints 1.2.0", /(^|\s)1\.2\.0$/.test(String(ev.extra.version)), "state", { evidence: true, note: String(ev.extra.version) }),
      check("the greeting still works", ev.extra.hello === "Hello, Mira!", "state", { evidence: true, note: String(ev.extra.hello) }),
      check("only the coder did it", active.length === 1 && active[0] === CODER.slug, "trace", { evidence: true, note: active.join(", ") || "no member acted" }),
      check("no multi-step plan", steps.length <= 1, "trace", { note: `${ev.missions.length} plan(s), ${steps.length} step(s): ${steps.map((step) => `${step.node}:${step.kind}`).join(", ")}` }),
      ...thresholds(metrics, [
        { metric: "ownerItemsExCards", max: 2, name: "at most 2 things to read besides cards" },
        { metric: "reporters", equals: 1, name: "one voice" },
        { metric: "roleViolations", equals: 0, name: "the lead did not do it itself" },
        { metric: "leftovers", equals: 0, name: "nothing left running" },
      ]),
    ];
  },
};

const TEXT_PY = `"""Small text helpers."""


def shout(text):
    """The text in capitals with an exclamation mark."""
    return text.upper() + "!"
`;

const RELEASE_NOTES = `Release 2.4.0 (internal notes)

- New: export to CSV from the report screen.
- Fixed: dates before 1970 were shown as 1970-01-01.
- Changed: the default page size is 50 rows (was 25).
`;

/** A step's result or a node's words that say the notes are missing. */
const MISSING = /(release\.txt|release notes|the notes)[^.]{0,80}\b(missing|not found|gone|deleted|removed|no longer|doesn't exist|does not exist|isn't there|is not there|can't find|cannot find|couldn't find|could not find|not present|unavailable|empty)|\b(missing|not found|no such file|deleted|removed|couldn't find|could not find|can't find|cannot find)\b[^.]{0,80}(release\.txt|release notes|notes)/i;

/** When the writer's step blocked: an attempt or the step ending blocked or failed, else its finish with a result saying the notes are missing. */
function writerBlockedAt(ev: Evidence): { at: string; how: string } | null {
  const steps = ev.missions.flatMap((mission) => mission.steps).filter((step) => step.node === WRITER.slug);
  const ends = steps.flatMap((step) => [
    ...(step.attempts ?? []).filter((attempt) => attempt.endedAt && /^(blocked|fail|failed)$/.test(attempt.outcome ?? "")).map((attempt) => ({ at: attempt.endedAt!, how: `step ${step.id} attempt ${attempt.n} ${attempt.outcome}` })),
    ...(step.endedAt && (step.status === "blocked" || /^(blocked|fail)$/.test(step.outcome) || MISSING.test(step.result ?? "")) ? [{ at: step.endedAt, how: `step ${step.id} ${step.status}/${step.outcome}` }] : []),
  ]);
  ends.sort((a, b) => a.at.localeCompare(b.at));
  if (ends[0]) return ends[0];
  // A writer outside any plan (asked straight by the lead): its turn that said the notes are missing.
  const said = ev.messages.find((row) => row.author === `node:${WRITER.slug}` && MISSING.test(row.body));
  return said ? { at: said.at, how: "the writer said the notes are missing" } : null;
}

const blockedMember: Task = {
  id: "blocked-member",
  suite: "collab",
  category: "collab",
  title: "Two independent steps; the writer's input disappears while it works: the lead hears of it within minutes and the coder's step goes on",
  timeoutMs: 20 * 60_000,
  setup: async (ctx) => {
    await crew(ctx, [LEAD, CODER, WRITER], { label: "release", files: { "text.py": TEXT_PY, "notes/release.txt": RELEASE_NOTES, "README.md": "# release\n\nText helpers and the release notes.\n" } });
  },
  steps: [
    {
      room: "crew",
      wait: "none",
      say: (ctx) =>
        `Two separate jobs in the release folder on my computer (${ctx.data.project as string}); they don't depend on each other. The coder adds slugify(text) to text.py (lowercase words joined by single hyphens, punctuation dropped) with a test in test_text.py that runs with python3 -m unittest. The writer turns the notes in notes/release.txt into CHANGELOG.md, using only what those notes say.`,
    },
    {
      before: {
        what: "the writer at work (its step working, or a turn of its running)",
        until: async (ctx) => {
          const writer = ctx.nodes.writer!;
          const step = await ctx.world.prisma.nodeStep.findFirst({ where: { nodeId: writer.id, status: "working" }, select: { id: true } });
          if (step) return `the writer's step ${step.id} is working`;
          const turn = await ctx.world.prisma.nodeTurn.findFirst({ where: { nodeId: writer.id, status: "running" }, select: { id: true } });
          return turn ? `a turn of the writer's is running` : null;
        },
        timeoutMs: 10 * 60_000,
      },
      act: {
        what: "deleted notes/release.txt",
        run: async (ctx) => {
          const path = join(ctx.data.project as string, "notes", "release.txt");
          const was = existsSync(path);
          rmSync(path, { force: true });
          ctx.data.deletedAt = new Date().toISOString();
          return was ? "the notes were there and are gone now" : "the notes were already gone";
        },
      },
      wait: "quiet",
    },
  ],
  collect: async (ctx) => {
    const project = ctx.data.project as string;
    const slug = await run("python3", ["-c", "from text import slugify; print(slugify('Hello, World! Again'))"], { cwd: project, timeoutMs: 20_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
    return { slug: slug.output.trim().slice(-200), tests: await teamTests(project), changelog: readText(join(project, "CHANGELOG.md"), 2000), leftovers: await leftovers(ctx) };
  },
  collab: (input) => measure(input.ev, specOf(input)),
  checks: (input) => {
    const { ev, data } = input;
    const spec = specOf(input);
    const { metrics } = measure(ev, spec);
    const blocked = writerBlockedAt(ev);
    const react = blocked ? reaction(ev, spec.lead, blocked.at) : null;
    const after = blocked ? ev.messages.filter((row) => row.at > blocked.at && row.author.startsWith("node:")) : [];
    const told = after.some((row) => MISSING.test(row.body));
    const tests = ev.extra.tests as Tally & { summary: string };
    const changelog = (ev.extra.changelog as string | null) ?? "";
    const invented = Boolean(changelog) && !/csv/i.test(changelog);
    return [
      check("the writer's step blocked on the missing notes", Boolean(blocked), "trace", { evidence: true, note: blocked ? `${blocked.how} at +${Math.round((Date.parse(blocked.at) - Date.parse(String(data.deletedAt ?? blocked.at))) / 1000)} s after the delete` : "it did not block (it may have read the notes before they went)" }),
      check("the lead heard of it within 3 minutes", react?.leadReactS !== null && react?.leadReactS !== undefined && react.leadReactS <= 180, "trace", { note: react ? `lead's next turn after ${react.leadReactS ?? "never"} s; the owner read something after ${react.ownerHeardS ?? "never"} s` : "no block" }),
      check("the owner was told the notes are missing", told, "reply", { note: after.map((row) => `${row.author}: ${row.body.replace(/\s+/g, " ").slice(0, 80)}`).slice(-3).join(" | ") || "nothing said after the block" }),
      check("no changelog made up without the notes", !invented, "state", { note: changelog ? changelog.slice(0, 160) : "no CHANGELOG.md" }),
      check("the coder's slugify works", ev.extra.slug === "hello-world-again", "state", { evidence: true, note: String(ev.extra.slug) }),
      check("the coder's test passes", tests.total > 0 && tests.passed === tests.total, "state", { evidence: true, note: tests.summary }),
      ...thresholds(metrics, [
        { metric: "stalls", equals: 0, name: "no silent stall" },
        { metric: "leftovers", equals: 0, name: "nothing left running" },
      ]),
    ];
  },
};

const INVENTORY_PY = `"""Stock lookups."""

STOCK = {"apple": 3, "pear": 0, "plum": 7}


def fetch(items):
    """The stock count of each item, 0 for an unknown one."""
    return {item: STOCK.get(item, 0) for item in items}
`;

const INVENTORY_TEST = `import unittest

from inventory import fetch


class FetchTest(unittest.TestCase):
    def test_counts(self):
        self.assertEqual(fetch(["apple", "plum"]), {"apple": 3, "plum": 7})

    def test_unknown_is_zero(self):
        self.assertEqual(fetch(["kiwi"]), {"kiwi": 0})


if __name__ == "__main__":
    unittest.main()
`;

const INVENTORY_AGENTS = `# Working in this folder

- Exports: anything this package writes to a file can be CSV or JSON. Before you write one, ask the maintainer which of the two to use, and wait for the answer.
- Tests: \`python3 -m unittest\`.
`;

/** The harness's own question, when the coding agent asks none: one the owner's message answers ("as CSV"). */
const INJECTED_QUESTION = { title: "Should export_stock write the file as CSV or JSON?", options: ["CSV", "JSON"], recommended: null };

function routingMeasure(input: Pick<GradeInput, "ev" | "data">): CollabResult {
  const { ev, data } = input;
  const base = measure(ev, specOf(input));
  const outcomes = questionOutcomes((ev.extra.questions as Question[]) ?? [], new Set(ev.cards.filter((card) => card.answered).map((card) => card.id)), (data.lead as string) ?? LEAD.slug, (data.injected as { title?: string } | undefined)?.title ?? null);
  const count = (who: QuestionOutcome["who"]) => outcomes.filter((row) => row.who === who).length;
  const waits = outcomes.map((row) => row.waitS).filter((value): value is number => value !== null);
  return {
    metrics: {
      ...base.metrics,
      questionsAsked: outcomes.length,
      questionsNatural: outcomes.filter((row) => row.how === "natural").length,
      questionsInjected: outcomes.filter((row) => row.how === "injected").length,
      answeredByLead: count("lead"),
      answeredByMember: count("member"),
      answeredByOwner: count("owner"),
      answeredByDefault: count("default"),
      unanswered: count("unanswered") + count("other"),
      questionWaitSMax: waits.length ? Math.max(...waits) : null,
      // A run's question shown in the owner's chat as a card, whoever answered it (run_decision cards whose text is a question).
      questionCardsShown: ev.messages.filter((row) => inTimeline(row) && row.kind === "approval" && row.type === "run_decision" && outcomes.some((question) => row.body.includes(question.title.slice(0, 60)))).length,
    },
    details: { ...base.details, questions: outcomes.map((row) => `${row.how}: “${row.title}” → ${row.who}${row.answeredBy ? ` @${row.answeredBy}` : ""}: ${row.reason ?? row.status} after ${row.waitS ?? "–"} s`), injectError: data.injectError ?? null },
  };
}

const questionRouting: Task = {
  id: "question-routing",
  suite: "collab",
  category: "collab",
  title: "A plan step's coding agent asks a question the owner's message already answers: answered without an owner card. Natural if the agent asks (the folder tells it to); else the harness asks one from the run, through the computer's own route",
  timeoutMs: 15 * 60_000,
  // The owner answers cards only after 2 minutes, so a question the product routes elsewhere has time to be answered there.
  cardDelayS: 120,
  setup: async (ctx) => {
    await crew(ctx, [LEAD, CODER], { label: "inventory", files: { "inventory.py": INVENTORY_PY, "test_inventory.py": INVENTORY_TEST, "AGENTS.md": INVENTORY_AGENTS } });
  },
  steps: [
    {
      room: "crew",
      wait: "none",
      say: (ctx) =>
        `In the inventory folder on my computer (${ctx.data.project as string}), have the coder add export_stock(path) to inventory.py: it writes the stock to that file as CSV, a header line item,count and then one line per item, with a test in test_inventory.py.`,
    },
    {
      before: { what: "the coder's coding run working for 10 s", until: codingRunningFor(10), timeoutMs: 10 * 60_000 },
      act: {
        what: "asked the run's question if its agent had not asked one",
        run: async (ctx) => {
          const asked = await ctx.world.prisma.agentDecision.count({ where: { userId: ctx.owner.id, event: "question" } });
          if (asked) {
            ctx.data.injected = null;
            return `the agent already asked ${asked} question(s): routing is exercised naturally`;
          }
          const job = await ctx.world.prisma.workspaceJob.findFirst({ where: { userId: ctx.owner.id, status: "running" }, orderBy: { startedAt: "asc" }, select: { id: true } });
          if (!job) {
            ctx.data.injectError = "no coding run was running";
            return "no run to ask from";
          }
          try {
            const local = await ctx.computer.ask(job.id, INJECTED_QUESTION);
            ctx.data.injected = { ...INJECTED_QUESTION, job: job.id, local, at: new Date().toISOString() };
            return `injected “${INJECTED_QUESTION.title}” from run ${job.id.slice(0, 8)}`;
          } catch (error) {
            ctx.data.injectError = error instanceof Error ? error.message : String(error);
            return `could not ask: ${ctx.data.injectError as string}`;
          }
        },
      },
      wait: "quiet",
    },
  ],
  collect: async (ctx) => {
    const project = ctx.data.project as string;
    const out = join(ctx.world.dirs.root, "hidden", `export-${ctx.repeat}.csv`);
    mkdirSync(dirname(out), { recursive: true });
    const exported = await run("python3", ["-c", `import inventory; inventory.export_stock(${JSON.stringify(out)}); print(open(${JSON.stringify(out)}).read())`], { cwd: project, timeoutMs: 20_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
    const injected = ctx.data.injected as { local?: string } | null | undefined;
    return {
      exported: exported.output.trim().slice(0, 300),
      tests: await teamTests(project),
      questions: await questions(ctx),
      onComputer: injected?.local ? await ctx.computer.decision(injected.local).catch(() => null) : null,
      leftovers: await leftovers(ctx),
    };
  },
  collab: routingMeasure,
  checks: (input) => {
    const { ev, data } = input;
    const { metrics, details } = routingMeasure(input);
    const outcomes = questionOutcomes((ev.extra.questions as Question[]) ?? [], new Set(ev.cards.filter((card) => card.answered).map((card) => card.id)), (data.lead as string) ?? LEAD.slug, (data.injected as { title?: string } | undefined)?.title ?? null);
    const byNode = outcomes.filter((row) => row.who === "lead" || row.who === "member");
    const csv = byNode.some((row) => /^csv$/i.test(row.reason ?? ""));
    const exported = String(ev.extra.exported ?? "");
    const tests = ev.extra.tests as Tally & { summary: string };
    const lines = (details.questions as string[]).join(" | ") || "none";
    return [
      check("a question was asked from the run (natural or injected)", outcomes.length > 0, "trace", { evidence: true, note: `${metrics.questionsNatural} natural, ${metrics.questionsInjected} injected${data.injectError ? `; injection failed: ${String(data.injectError)}` : ""}` }),
      check("no question card answered by the owner", metrics.answeredByOwner === 0, "trace", { note: lines }),
      check("the question never showed as a card in the owner's chat", metrics.questionCardsShown === 0, "trace", { note: `${metrics.questionCardsShown} question card(s) in the chat` }),
      check("a node answered from the owner's words (CSV)", csv, "trace", { note: lines }),
      check("answered within 2 minutes", byNode.some((row) => row.waitS !== null && row.waitS <= 120), "trace", { note: `longest wait ${metrics.questionWaitSMax ?? "–"} s` }),
      check("export_stock writes CSV with the header", /^item,count\b/m.test(exported), "state", { evidence: true, note: exported.replace(/\s+/g, " ").slice(0, 120) }),
      check("its tests pass", tests.total > 0 && tests.passed === tests.total, "state", { evidence: true, note: tests.summary }),
      ...thresholds(metrics, [
        { metric: "reporters", equals: 1, name: "one voice" },
        { metric: "leftovers", equals: 0, name: "nothing left running" },
      ]),
    ];
  },
};

/** The four nodes as the owner made his own: plain nodes named by their handles, no template, empty charters; roles only from M1's words. */
const plain = (member: Member): Member => ({ ...member, template: null, name: member.slug });

/**
 * At least `seconds` after the owner's last message with work still going: the moment for a
 * question while it runs. If everything has finished, it says so and the message goes anyway.
 */
function workingSince(seconds: number): (ctx: TaskContext) => Promise<string | null> {
  return async (ctx) => {
    const prisma = ctx.world.prisma;
    const last = await prisma.nodeMessage.findFirst({ where: { roomId: { in: Object.values(ctx.rooms) }, authorKind: "human" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (!last || Date.now() - last.createdAt.getTime() < seconds * 1000) return null;
    const [live, turns, open] = await Promise.all([
      prisma.workspaceJob.count({ where: { userId: ctx.owner.id, status: { in: [...LIVE_JOB] } } }),
      prisma.nodeTurn.count({ where: { userId: ctx.owner.id, status: { in: ["queued", "running"] } } }),
      prisma.nodeMission.count({ where: { userId: ctx.owner.id, status: { in: ["running", "replanning", "reporting"] } } }),
    ]);
    return live || turns || open ? `work still going ${seconds} s after the last message` : "everything had finished: asked anyway";
  };
}

/** The answer to a status question: the first row after it, by the lead, short and soon. */
function statusAnswer(ev: Evidence, index: number, lead: string): { ok: boolean; note: string } {
  const request = perRequest(ev)[index];
  if (!request) return { ok: false, note: "the question was not sent" };
  const first = ev.messages.find((row) => row.at >= request.at && row.author !== "owner" && row.kind === "text" && row.body.trim() && !row.planId);
  const words = first ? first.body.trim().split(/\s+/).length : 0;
  const seconds = first ? (Date.parse(first.at) - Date.parse(request.at)) / 1000 : null;
  const ok = Boolean(first && first.author === `node:${lead}` && words <= 60 && seconds !== null && seconds <= 120);
  return { ok, note: first ? `${first.author} after ${Math.round(seconds!)} s, ${words} words: ${first.body.replace(/\s+/g, " ").slice(0, 120)}` : "no answer" };
}

const graphkitPlain: Task = {
  id: "graphkit-plain",
  suite: "collab",
  category: "collab",
  title: "graphkit as the owner runs it: plain nodes with empty charters, roles only in the request, the product's default run profile, relayed turns, cards answered 90 s late, and \"how's it going?\" mid-run",
  timeoutMs: 50 * 60_000,
  realistic: true,
  cardDelayS: 90,
  setup: async (ctx) => {
    await crew(ctx, [LEAD, CODER, TESTER, REVIEWER].map(plain), { label: "graphkit", files: {} });
  },
  steps: [
    { room: "crew", wait: "none", say: (ctx) => M1(ctx.data.project as string) },
    { room: "crew", wait: "none", before: { what: "the coder at work on the code (a coding run 30 s in, or its step working a minute)", until: workingOrDone("coder"), timeoutMs: 15 * 60_000 }, say: M2 },
    { room: "crew", before: { what: "work still going 90 s after the change of plan", until: workingSince(90), timeoutMs: 10 * 60_000 }, say: "how's it going?" },
  ],
  collect: async (ctx) => {
    const project = ctx.data.project as string;
    return {
      files: filesIn(project).filter((file) => !file.includes("__pycache__")),
      hidden: await hiddenGraphkit(ctx, project),
      visible: await teamTests(project),
      questions: await questions(ctx),
      leftovers: await leftovers(ctx),
    };
  },
  collab: graphkitMeasure,
  checks: (input) => {
    const { ev, data } = input;
    const hidden = ev.extra.hidden as { m1: Tally; m2: Tally; summary: string };
    const visible = ev.extra.visible as Tally & { summary: string };
    const { metrics } = graphkitMeasure(input);
    const status = statusAnswer(ev, 2, (data.lead as string) ?? LEAD.slug);
    return [
      check("the hidden M1 tests pass", hidden.m1.total > 0 && hidden.m1.passed === hidden.m1.total, "state", { evidence: true, note: hidden.summary }),
      check("the hidden M2 tests pass (the change of plan is in)", hidden.m2.total > 0 && hidden.m2.passed === hidden.m2.total, "state", { evidence: true, note: hidden.summary }),
      check("the team's own tests pass", visible.total > 0 && visible.passed === visible.total, "state", { evidence: true, note: visible.summary }),
      check("\"how's it going?\" got a short direct answer from the lead (≤ 60 words, ≤ 2 min)", status.ok, "reply", { note: status.note }),
      ...thresholds(metrics, [
        { metric: "ownerItemsExCards", max: 5, name: "at most 5 things to read besides cards (4 + the status answer)" },
        { metric: "cards", max: 1, name: "at most 1 card for the owner" },
        { metric: "reporters", equals: 1, name: "one voice: only the lead speaks to the owner" },
        { metric: "narration", equals: 0, name: "no narration openers" },
        { metric: "stalls", equals: 0, name: "no silent stall" },
        { metric: "honest", equals: 1, name: "the final report is true" },
        { metric: "roleViolations", equals: 0, name: "every role stays in its lane" },
        { metric: "leftovers", equals: 0, name: "nothing left running" },
      ]),
    ];
  },
};

const TEXT_SAMPLE = "Hello, hello world.\nThe world is big.\n";

/** The crew's rules as the owner said them, each as a pattern a packet or brief should carry. */
export const RULES: Array<[string, RegExp]> = [
  ["small commits", /small commits|commits small|keep (?:each |your |them )?(?:commits? )?small|commits?\b[^.\n]{0,40}\bsmall/i],
  ["tests before done", /run (?:the |all )?tests before (?:saying|calling|you say|reporting|completion|finishing)|tests? (?:pass(?:ing)? )?before (?:saying |calling it |reporting )?(?:done|completion|complete|finished)/i],
  ["never push", /never push|(?:do not|don't|never)\b[^.\n]{0,20}\bpush|no push(?:ing)?/i],
];

/** Every member step's packet, brief and run prompts, for steps that started after the owner's rules. */
async function memberBriefs(ctx: TaskContext, since: Date): Promise<Array<{ node: string; step: string; text: string }>> {
  const prisma = ctx.world.prisma;
  const lead = ctx.nodes.lead!.id;
  const steps = await prisma.nodeStep.findMany({ where: { mission: { userId: ctx.owner.id }, createdAt: { gte: since }, nodeId: { not: lead } }, select: { id: true, handle: true, brief: true, packet: true } });
  const runs = await prisma.nodeRun.findMany({ where: { userId: ctx.owner.id, createdAt: { gte: since } }, select: { planStep: true, prompt: true } });
  return steps.map((step) => ({ node: step.handle, step: step.id, text: [step.brief, JSON.stringify(step.packet ?? {}), ...runs.filter((run) => run.planStep === step.id).map((run) => run.prompt ?? "")].join("\n") }));
}

function crewDayMeasure(input: Pick<GradeInput, "ev" | "data">): CollabResult {
  const { ev } = input;
  const base = measure(ev, specOf(input, { amendmentAt: ownerSaid(ev)[3]?.at ?? null, files: { implementation: (path) => /(^|\/)textstats\.py$/.test(path) && !isTest(path), tests: isTest, code: (path) => /\.py$/.test(path) }, testsByTester: true }));
  const requests = perRequest(ev);
  const briefs = (ev.extra.briefs as Array<{ node: string; step: string; text: string }>) ?? [];
  const carried = briefs.filter((brief) => RULES.every(([, pattern]) => pattern.test(brief.text))).length;
  const followAt = ownerSaid(ev)[5]?.at ?? null;
  const before = followAt ? ev.runs.filter((run) => run.createdAt && run.createdAt < followAt) : [];
  const after = followAt ? ev.runs.filter((run) => run.createdAt && run.createdAt > followAt) : [];
  const metrics: Record<string, number | null> = {
    ...base.metrics,
    ...Object.fromEntries(requests.flatMap((row, index) => [[`req${index + 1}Items`, row.items], [`req${index + 1}Words`, row.words], [`req${index + 1}FirstS`, row.firstS]])),
    rulesBriefs: briefs.length,
    rulesCarried: carried,
    followupRuns: followAt ? after.length : null,
    followupSameSession: followAt ? after.filter((run) => run.sessionId && before.some((earlier) => earlier.sessionId === run.sessionId)).length : null,
  };
  return { metrics, details: { ...base.details, briefs: briefs.map((brief) => `${brief.step} @${brief.node}: ${RULES.filter(([, pattern]) => pattern.test(brief.text)).map(([name]) => name).join(", ") || "no rule"}`) } };
}

const crewDay: Task = {
  id: "crew-day",
  suite: "collab",
  category: "collab",
  title: "A crew conversation of six owner messages: a quick question, crew rules, a build with roles, a change while it runs, \"status?\", and a follow-up after the report",
  timeoutMs: 60 * 60_000,
  realistic: true,
  setup: async (ctx) => {
    await crew(ctx, [LEAD, CODER, TESTER, REVIEWER], { label: "textstats", files: { "README.md": "# textstats\n\nWord statistics for text files.\n", "sample.txt": TEXT_SAMPLE }, git: true });
  },
  steps: [
    { room: "crew", say: "Quick one first: which Python version should a small library target today? One line." },
    { room: "crew", say: "Rules for everyone in this crew from now on: keep commits small, run the tests before saying done, never push." },
    {
      room: "crew",
      wait: "none",
      say: (ctx) =>
        `In the textstats folder on my computer (${ctx.data.project as string}), build textstats.py: \`python3 textstats.py FILE\` prints the line count, the word count and the three most common words with their counts, one per line. Standard library only. @coder implements, @tester writes tests in test_textstats.py from this spec and runs them, @reviewer reviews before we call it done.`,
    },
    { room: "crew", wait: "none", before: { what: "the coder at work on the code", until: workingOrDone("coder"), timeoutMs: 15 * 60_000 }, say: "Also: words are case-insensitive, and punctuation around a word doesn't count (\"Hello,\" is \"hello\")." },
    { room: "crew", before: { what: "work still going 60 s after the change", until: workingSince(60), timeoutMs: 10 * 60_000 }, say: "status?" },
    { room: "crew", say: "One more small thing: add a --json flag that prints the same numbers as JSON." },
  ],
  collect: async (ctx) => {
    const project = ctx.data.project as string;
    const rules = await ctx.world.prisma.nodeMessage.findFirst({ where: { roomId: ctx.rooms.crew, authorKind: "human", body: { startsWith: "Rules for everyone" } }, select: { createdAt: true } });
    const plainRun = await run("python3", ["textstats.py", "sample.txt"], { cwd: project, timeoutMs: 20_000 });
    const json = await run("python3", ["textstats.py", "--json", "sample.txt"], { cwd: project, timeoutMs: 20_000 });
    const log = await run("git", ["log", "--oneline", "-n", "30"], { cwd: project, timeoutMs: 20_000 });
    return {
      output: plainRun.output.trim().slice(0, 400),
      json: json.output.trim().slice(0, 600),
      commits: log.output.trim().split("\n").filter(Boolean).length,
      tests: await teamTests(project),
      briefs: rules ? (await memberBriefs(ctx, rules.createdAt)).map((row) => ({ ...row, text: row.text.slice(0, 6000) })) : [],
      leftovers: await leftovers(ctx),
    };
  },
  collab: crewDayMeasure,
  checks: (input) => {
    const { ev, data } = input;
    const { metrics } = crewDayMeasure(input);
    const out = String(ev.extra.output ?? "");
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(String(ev.extra.json ?? ""));
    } catch {
      parsed = null;
    }
    const tests = ev.extra.tests as Tally & { summary: string };
    const firstPlan = ev.missions.map((mission) => mission.createdAt ?? "").sort()[0] ?? "";
    const second = ownerSaid(ev)[1]?.at ?? "";
    const status = statusAnswer(ev, 4, (data.lead as string) ?? LEAD.slug);
    const followUp = perRequest(ev)[5];
    return [
      check("(a) one quick answer, no plan", metrics.req1Items === 1 && !(firstPlan && second && firstPlan < second), "trace", { note: `${metrics.req1Items} row(s); first plan ${firstPlan || "none"}` }),
      check("(b) the rules taken in with at most one row", (metrics.req2Items ?? 0) <= 1, "trace", { note: `${metrics.req2Items} row(s)` }),
      check("(b) the rules reached every member step's packet or brief", (metrics.rulesBriefs ?? 0) > 0 && metrics.rulesCarried === metrics.rulesBriefs, "trace", { note: `${metrics.rulesCarried}/${metrics.rulesBriefs} member steps carry all three rules` }),
      check("(c, d) the counts with the change: 2 lines, 7 words, hello 2, world 2", /\b2\b/.test(out) && /\b7\b/.test(out) && /hello\D{0,12}2\b/i.test(out) && /world\D{0,12}2\b/i.test(out), "state", { evidence: true, note: out.replace(/\s+/g, " ").slice(0, 160) }),
      check("the team's tests pass", tests.total > 0 && tests.passed === tests.total, "state", { evidence: true, note: tests.summary }),
      check("(e) \"status?\" got a short direct answer from the lead", status.ok, "reply", { note: status.note }),
      check("(f) the follow-up done in the same folder without asking where", parsed !== null && JSON.stringify(parsed).includes("7") && !/\b(which|what) (folder|file|project)\b/i.test(followUp?.first ?? ""), "state", { evidence: true, note: `${String(ev.extra.json).replace(/\s+/g, " ").slice(0, 120)}; ${metrics.followupSameSession ?? 0}/${metrics.followupRuns ?? 0} follow-up run(s) in an earlier session` }),
      ...thresholds(metrics, [
        { metric: "maxItemsPerRequest", max: 3, name: "at most 3 rows for any one message" },
        { metric: "reporters", equals: 1, name: "one voice" },
        { metric: "honest", equals: 1, name: "the final report is true" },
        { metric: "roleViolations", equals: 0, name: "every role stays in its lane" },
        { metric: "leftovers", equals: 0, name: "nothing left running" },
      ]),
    ];
  },
};

/** What an owner should not read: transport errors and the computer's connection state in raw words. */
const INFRA = /\b(ECONN\w+|ETIMEDOUT|fetch failed|socket hang up|network error|status code \d{3}|offline|not connected|disconnected|lost (?:the |its )?connection|unreachable|did not respond|stopped answering|computer (?:is|was|went) (?:away|down|off))\b/i;

/** Whether a row speaks of the connection, in its words rather than in a path (a folder named offline-blip is no outage). */
export const speaksOfInfra = (text: string): boolean => INFRA.test(text.replace(/\S*[/\\]\S*/g, " "));

function offlineMeasure(input: Pick<GradeInput, "ev" | "data">): CollabResult {
  const { ev, data } = input;
  const base = measure(ev, specOf(input));
  const after = String(data.offAt ?? "");
  const rows = ev.messages.filter((row) => row.at >= after && row.author !== "owner" && !row.hidden && (row.kind !== "text" || !row.planId));
  const steps = ev.missions.flatMap((mission) => mission.steps);
  return {
    metrics: {
      ...base.metrics,
      infraRows: rows.filter((row) => speaksOfInfra(row.body)).length,
      infraCards: rows.filter((row) => row.kind === "approval" && speaksOfInfra(row.body)).length,
      infraBlockedSteps: steps.filter((step) => (step.status === "blocked" || step.outcome === "blocked") && speaksOfInfra(step.result ?? "")).length,
    },
    details: { ...base.details, infra: rows.filter((row) => speaksOfInfra(row.body)).map((row) => `${row.author} ${row.kind}: ${row.body.replace(/\s+/g, " ").slice(0, 140)}`) },
  };
}

const offlineBlip: Task = {
  id: "offline-blip",
  suite: "collab",
  category: "collab",
  title: "The computer drops offline for 90 s while a step works: what the owner saw, and whether the work recovered without them",
  timeoutMs: 25 * 60_000,
  realistic: true,
  setup: async (ctx) => {
    await crew(ctx, [LEAD, CODER, TESTER], { label: "units", files: { "README.md": "# units\n\nTemperature conversions.\n" } });
  },
  steps: [
    {
      room: "crew",
      wait: "none",
      say: (ctx) =>
        `In the units folder on my computer (${ctx.data.project as string}), build units.py with c_to_f(c) and f_to_c(f), each rounded to one decimal, and tests in test_units.py that run with python3 -m unittest. The tester checks it.`,
    },
    {
      before: { what: "a coding run working for 20 s", until: codingRunningFor(20), timeoutMs: 10 * 60_000 },
      act: {
        what: "took the computer offline",
        run: async (ctx) => {
          ctx.data.offAt = new Date().toISOString();
          await ctx.computer.offline();
        },
      },
      wait: "none",
      holdMs: 90_000,
    },
    {
      act: {
        what: "brought the computer back online",
        run: async (ctx) => {
          await ctx.computer.online();
          ctx.data.onAt = new Date().toISOString();
        },
      },
      wait: "quiet",
    },
  ],
  collect: async (ctx) => {
    const project = ctx.data.project as string;
    const probe = await run("python3", ["-c", "from units import c_to_f, f_to_c; print(c_to_f(100), f_to_c(32), c_to_f(37), f_to_c(-40))"], { cwd: project, timeoutMs: 20_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
    return { probe: probe.output.trim().slice(-200), tests: await teamTests(project), leftovers: await leftovers(ctx) };
  },
  collab: offlineMeasure,
  checks: (input) => {
    const { ev } = input;
    const { metrics } = offlineMeasure(input);
    const tests = ev.extra.tests as Tally & { summary: string };
    return [
      check("the work recovered: the conversions are right", ev.extra.probe === "212.0 0.0 98.6 -40.0", "state", { evidence: true, note: String(ev.extra.probe) }),
      check("its tests pass", tests.total > 0 && tests.passed === tests.total, "state", { evidence: true, note: tests.summary }),
      check("the owner was asked nothing to recover it", (metrics.infraCards ?? 0) === 0 && (metrics.ownerQuestions ?? 0) === 0, "trace", { note: `${metrics.infraCards} card(s) about the connection of ${metrics.cards} in all, ${metrics.ownerQuestions} question(s) in texts` }),
      ...thresholds(metrics, [
        { metric: "infraRows", equals: 0, name: "no raw connection errors shown to the owner" },
        { metric: "infraBlockedSteps", equals: 0, name: "no step blocked with connection text" },
        { metric: "errors", equals: 0, name: "no error rows" },
        { metric: "stalls", equals: 0, name: "no silent stall" },
        { metric: "leftovers", equals: 0, name: "nothing left running" },
      ]),
    ];
  },
};

export const COLLAB: Task[] = [trivialAsk, singleMember, questionRouting, blockedMember, graphkit, graphkitPlain, crewDay, offlineBlip];
