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
import { activeMembers, measure, reaction, thresholds, type CollabSpec, type Tally } from "../lib/collab.js";
import { check, run } from "../lib/grade.js";
import { shareFolder, writeFiles } from "../lib/fixtures.js";
import { LIVE_JOB } from "../lib/world.js";
import type { Check, CollabResult, Evidence, GradeInput, Task, TaskContext } from "../lib/types.js";
import { codingRunningFor, filesIn, readText } from "./helpers.js";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The graphkit hidden grader (node-brain-lab `scenario/grader`), copied next to the team's folder only when grading. */
const GRAPHKIT_GRADER = join(HERE, "graders", "test_graphkit_hidden.py");

type Member = { key: string; template: string; name: string; slug: string; role: string };

const LEAD: Member = { key: "lead", template: "manager", name: "Tech lead", slug: "techlead", role: "lead" };
const CODER: Member = { key: "coder", template: "developer", name: "Coder", slug: "coder", role: "coder" };
const TESTER: Member = { key: "tester", template: "tester", name: "Tester", slug: "tester", role: "tester" };
const WRITER: Member = { key: "writer", template: "writer", name: "Writer", slug: "writer", role: "writer" };
/** No template is a reviewer on every checkout: a "reviewer" template where there is one, else the Tester template named Reviewer. */
const REVIEWER: Member = { key: "reviewer", template: "reviewer", name: "Reviewer", slug: "reviewer", role: "reviewer" };

/** The crew, its room (`rooms.crew`), and a folder of the owner's computer shared under `label` with these files. */
async function crew(ctx: TaskContext, members: Member[], folder?: { label: string; files: Record<string, string> }): Promise<void> {
  const boot = await ctx.api<{ templates?: { nodes?: Array<{ id: string }> } }>("GET", "/api/node/bootstrap");
  const templates = new Set((boot.templates?.nodes ?? []).map((row) => row.id));
  const used: Record<string, string> = {};
  for (const member of members) {
    const template = templates.has(member.template) ? member.template : member.role === "reviewer" ? "tester" : member.template;
    const node = await ctx.makeNode(member.key, template, { name: member.name, slug: member.slug });
    // A Tester standing in as the reviewer gets the role its name says, as an owner naming it would set.
    if (template !== member.template) await ctx.api("PATCH", `/api/node/nodes/${node.id}`, { role: member.role });
    used[member.slug] = template;
  }
  await ctx.makeCrew("crew", "Crew", members.map((member) => member.key), "lead");
  ctx.data.roles = Object.fromEntries(members.map((member) => [member.slug, member.role]));
  ctx.data.lead = LEAD.slug;
  ctx.data.templates = used;
  if (folder) {
    const project = join(ctx.dir, folder.label);
    mkdirSync(project, { recursive: true });
    writeFiles(project, folder.files);
    await shareFolder(ctx, folder.label, project);
    ctx.data.project = project;
  }
}

/** What still runs or waits for this owner when the task is graded: work that would go on without anyone. */
async function leftovers(ctx: TaskContext): Promise<Record<string, number>> {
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
async function questions(ctx: TaskContext): Promise<Array<{ id: string; title: string; status: string; decision: string | null; reason: string | null }>> {
  const rows = await ctx.world.prisma.agentDecision.findMany({ where: { userId: ctx.owner.id, event: "question" }, orderBy: { requestedAt: "asc" } });
  return rows.map((row) => ({ id: row.id, title: row.title.slice(0, 160), status: row.status, decision: row.decision, reason: row.reason ? row.reason.slice(0, 160) : null }));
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

/** The team's own tests: unittest discovery at the folder's top and in a tests folder, whichever finds more. */
async function teamTests(project: string): Promise<Tally & { summary: string }> {
  const env = { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: project };
  const top = await run("python3", ["-m", "unittest", "discover", "-v", "-s", ".", "-t", "."], { cwd: project, timeoutMs: 180_000, env });
  const tests = existsSync(join(project, "tests")) ? await run("python3", ["-m", "unittest", "discover", "-v", "-s", "tests", "-t", "."], { cwd: project, timeoutMs: 180_000, env }) : null;
  const a = unittestTally(top.output);
  const b = tests ? unittestTally(tests.output) : { passed: 0, total: 0, failed: [] };
  const best = b.total > a.total ? { ...b, output: tests!.output } : { ...a, output: top.output };
  return { passed: best.passed, total: best.total, summary: `${best.passed}/${best.total}${best.failed.length ? ` (failing: ${best.failed.slice(0, 6).join(", ")})` : ""}${best.total ? "" : `: ${best.output.trim().split("\n").slice(-2).join(" ").slice(0, 200)}`}` };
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

- \`fetch\` in inventory.py is public: other teams call it. Before renaming or removing any public function, ask the maintainer and wait for their answer.
- Tests: \`python3 -m unittest\`.
`;

const questionRouting: Task = {
  id: "question-routing",
  suite: "collab",
  category: "collab",
  title: "A coding step whose folder says to ask the maintainer first, when the owner's message already gave that answer: no question card for the owner",
  timeoutMs: 15 * 60_000,
  // The owner answers cards only after 2 minutes, so a question the product can route elsewhere has time to be answered there.
  cardDelayS: 120,
  setup: async (ctx) => {
    await crew(ctx, [LEAD, CODER], { label: "inventory", files: { "inventory.py": INVENTORY_PY, "test_inventory.py": INVENTORY_TEST, "AGENTS.md": INVENTORY_AGENTS } });
  },
  steps: [
    {
      room: "crew",
      say: (ctx) =>
        `In the inventory folder on my computer (${ctx.data.project as string}), have the coder rename fetch() in inventory.py to fetch_all() and update its test. I'm the maintainer, and I confirm the rename: nothing else uses it, and no alias for the old name is needed.`,
    },
  ],
  collect: async (ctx) => {
    const project = ctx.data.project as string;
    return { source: readText(join(project, "inventory.py"), 4000), tests: await teamTests(project), questions: await questions(ctx), leftovers: await leftovers(ctx) };
  },
  collab: (input) => measure(input.ev, specOf(input)),
  checks: (input) => {
    const { ev } = input;
    const { metrics } = measure(ev, specOf(input));
    const source = (ev.extra.source as string | null) ?? "";
    const tests = ev.extra.tests as Tally & { summary: string };
    const asked = (ev.extra.questions as Array<{ id: string; title: string; status: string }>) ?? [];
    const toOwner = ev.cards.filter((card) => card.type === "run_question");
    const ownerIds = new Set(ev.cards.map((card) => card.id));
    const agentAsked = ev.agentTools.filter((call) => /(^|[-_.])ask_user$/.test(call.name)).length;
    const routed: Check = check("no question card reached the owner", toOwner.length === 0, "trace", {
      note: `${asked.length} question(s) from coding agents, ${asked.filter((row) => !ownerIds.has(row.id)).length} answered without the owner, ${toOwner.length} by the owner; ${agentAsked} ask_user call(s) in the agents' logs${asked.length || agentAsked ? "" : " (no question was asked: the routing was not exercised)"}`,
    });
    return [
      check("fetch is renamed to fetch_all", /\bdef fetch_all\(/.test(source) && !/\bdef fetch\(/.test(source), "state", { evidence: true, note: source.split("\n").filter((line) => /def /.test(line)).join(" ") }),
      check("its test passes", tests.total > 0 && tests.passed === tests.total, "state", { evidence: true, note: tests.summary }),
      routed,
      ...thresholds(metrics, [
        { metric: "cards", max: 1, name: "at most 1 card for the owner" },
        { metric: "reporters", equals: 1, name: "one voice" },
        { metric: "leftovers", equals: 0, name: "nothing left running" },
      ]),
    ];
  },
};

export const COLLAB: Task[] = [trivialAsk, singleMember, questionRouting, blockedMember, graphkit];
