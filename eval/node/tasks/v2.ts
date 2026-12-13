/**
 * Eval v2, the fast tier (eval/node/v2/, docs/42): fourteen everyday tasks — coding, computer use, the web,
 * shopping and flights (look only), news, stock quotes and CS/ML research — sent in the exact words of
 * `v2/battery.md`, the text every system under test gets. Each run is written as an evidence bundle
 * (`v2/BUNDLE.md`): what the owner saw, the files, pictures and videos that came back, the task's folder,
 * capability events and metrics. The deterministic checks of `v2/grade.py` are this run's checks; the blind
 * judge (`v2/judge.py`) scores the bundles of every system on `v2/rubrics.md` afterwards, against the
 * references captured at run time.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inTimeline, measure, type CollabSpec } from "../lib/collab.js";
import { check } from "../lib/grade.js";
import { shareFolder } from "../lib/fixtures.js";
import type { Check, Evidence, GradeInput, Task, TaskContext } from "../lib/types.js";
import { CODER, crew, LEAD, leftovers, REVIEWER, TESTER, WRITER, type Member } from "./collab.js";
import { imageInfo, videoInfo } from "./helpers.js";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The eval v2 folder: battery, rubrics, bundle format, fixtures, graders, judge and scoreboard. */
export const V2 = join(HERE, "..", "v2");

/** The owner messages of `battery.md`'s "Exact owner messages" table, by task id. */
export function batteryMessages(text: string): Record<string, string> {
  const section = text.split("## Exact owner messages")[1]?.split(/\n## /)[0] ?? "";
  const out: Record<string, string> = {};
  for (const line of section.split("\n")) {
    const row = /^\| `([a-z0-9-]+)` \| (.+?) \|\s*$/.exec(line);
    if (row) out[row[1]!] = row[2]!.trim();
  }
  return out;
}

/** `<TODAY>` and `<NEXT_FRIDAY>` for a moment in the owner's time zone: "Monday 30 November 2026". */
export function datePlaceholders(now: Date, timeZone: string): { TODAY: string; NEXT_FRIDAY: string; todayIso: string; nextFridayIso: string } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const today = new Date(`${parts}T12:00:00Z`);
  const ahead = (5 - today.getUTCDay() + 7) % 7 || 7;
  const friday = new Date(today.getTime() + ahead * 86_400_000);
  const spell = (day: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(day).replace(",", "");
  return { TODAY: spell(today), NEXT_FRIDAY: spell(friday), todayIso: parts, nextFridayIso: friday.toISOString().slice(0, 10) };
}

export const fillIn = (text: string, values: Record<string, string>): string => text.replace(/<(FOLDER|TODAY_LONDON|TODAY|NEXT_FRIDAY)>/g, (whole, name: string) => values[name] ?? whole);

const RESEARCHER: Member = { key: "researcher", template: "researcher", name: "Researcher", slug: "researcher", role: "researcher" };

type Spec = { id: string; category: string; title: string; template?: string; team?: Member[]; fixture?: "textkit" | "counter" | "wc-tool"; minutes: number; screen?: boolean };

export const V2_SPECS: Spec[] = [
  { id: "code-slugify", category: "coding", title: "Adds slugify() with tests to a small Python module and reports the test run", template: "developer", fixture: "textkit", minutes: 15 },
  { id: "code-ui-fix-shot", category: "coding", title: "Fixes a broken counter page and sends a screenshot of it working", template: "developer", fixture: "counter", minutes: 15 },
  { id: "code-team-mini", category: "coding", title: "A crew (lead, coder, tester, reviewer) adds --json to a 40-line CLI, spec-first", team: [LEAD, CODER, TESTER, REVIEWER], fixture: "wc-tool", minutes: 15 },
  { id: "cu-screenshot", category: "computer", title: "Opens Settings → About, says the OS version and sends a screenshot", template: "assistant", minutes: 10, screen: true },
  { id: "cu-record", category: "computer", title: "Records ~10 s of a browser opening example.com and sends the video", template: "assistant", minutes: 10, screen: true },
  { id: "web-fact", category: "web", title: "The latest Node.js LTS release and its date, with a source", template: "assistant", minutes: 10 },
  { id: "web-hours", category: "web", title: "Whether the British Museum is open today and its hours, with the page", template: "assistant", minutes: 10 },
  { id: "shop-ps5", category: "shopping", title: "PS5 Slim disc prices on Amazon.in, Flipkart and Croma in a table (look only)", template: "assistant", minutes: 15 },
  { id: "travel-flight", category: "travel", title: "The 3 cheapest BLR → DEL flights next Friday (look only)", template: "assistant", minutes: 15 },
  { id: "news-tech", category: "news", title: "Today's 3 biggest tech stories, one line each with sources", template: "assistant", minutes: 10 },
  { id: "stock-quote", category: "stocks", title: "NVDA and RELIANCE.NS price and % change with source and time (no advice)", template: "assistant", minutes: 10 },
  { id: "research-papers", category: "research", title: "3 speculative-decoding papers from 2025–2026 with arXiv links, repos and ideas", template: "researcher", minutes: 10 },
  { id: "research-repo", category: "research", title: "FlashAttention-3's official repository, its license and 2 related papers", template: "researcher", minutes: 10 },
  { id: "group-brief", category: "research", title: "A crew (lead, researcher, writer, reviewer) writes a 150-word brief with 3 checked sources", team: [LEAD, RESEARCHER, WRITER, REVIEWER], minutes: 15 },
];

/** Where bundles go: `NODE_EVAL_BUNDLES` (run.ts `--bundles`), else a folder in the system's temporary folder. */
const bundleRoot = (): string => process.env.NODE_EVAL_BUNDLES || join(tmpdir(), "nv2-bundles");
const bundleDir = (ctx: TaskContext): string => join(bundleRoot(), ctx.repeat ? `${ctx.task.id}--${ctx.repeat + 1}` : ctx.task.id);

// ── artifacts ──────────────────────────────────────────────────────────────────────────────────

export type Artifact = { file: string; name: string | null; mime: string | null; kind: string | null; size: number; at: string; by: string; image: { format: string; width: number; height: number } | null; video: { format: string; durationMs: number | null } | null; error?: string };

const EXT: Record<string, string> = { png: ".png", jpeg: ".jpg", webp: ".webp", mp4: ".mp4", webm: ".webm" };

/** Every file, picture and video the nodes put in the chat, saved as the owner receives them (the evidence route). */
async function saveArtifacts(ctx: TaskContext, ev: Evidence, dir: string): Promise<Artifact[]> {
  mkdirSync(dir, { recursive: true });
  const out: Artifact[] = [];
  const taken = new Set<string>();
  for (const message of ev.messages.filter((row) => row.author.startsWith("node"))) {
    for (const item of message.media) {
      if (!item.evidenceId) continue;
      const row = await ctx.world.prisma.jobEvidence.findUnique({ where: { id: item.evidenceId }, select: { kind: true, details: true } });
      const measured = typeof (row?.details as { durationMs?: unknown } | null)?.durationMs === "number" ? (row!.details as { durationMs: number }).durationMs : null;
      const response = await ctx.owner.inject({ method: "GET", url: `/api/node/evidence/${item.evidenceId}?message=${message.id}` });
      const by = message.author.slice(5) || "node";
      if (response.statusCode >= 300) {
        out.push({ file: "", name: item.name, mime: item.mime, kind: row?.kind ?? item.kind, size: item.size ?? 0, at: message.at, by, image: null, video: null, error: `HTTP ${response.statusCode}` });
        continue;
      }
      const bytes = response.rawPayload;
      const image = imageInfo(bytes);
      const fromFile = image ? null : videoInfo(bytes);
      const video = fromFile || measured !== null ? { format: fromFile?.format ?? "unknown", durationMs: fromFile?.durationMs ?? measured } : null;
      let name = basename(item.name ?? "").replace(/[^\w.-]+/g, "_") || `${row?.kind ?? item.kind ?? "file"}`;
      const ext = EXT[image?.format ?? fromFile?.format ?? ""];
      if (ext && !name.toLowerCase().endsWith(ext)) name += ext;
      for (let n = 2; taken.has(name); n += 1) name = name.replace(/(\.[^.]*)?$/, (dot) => `-${n}${dot}`);
      taken.add(name);
      writeFileSync(join(dir, name), bytes);
      out.push({ file: `artifacts/${name}`, name: item.name, mime: item.mime ?? response.headers["content-type"]?.toString() ?? null, kind: row?.kind ?? item.kind, size: bytes.length, at: message.at, by, image, video });
    }
  }
  return out;
}

// ── capabilities ───────────────────────────────────────────────────────────────────────────────

type Capability = { t: string | null; kind: string; detail: string; by: string; ok?: boolean; provider?: "computer" | "server" };

/** The kind of capability a tool call is (BUNDLE.md), or null for bookkeeping (Ensemble's own lookups, plans, notes). */
export function capabilityKind(name: string): string | null {
  const bare = name.replace(/^(mcp__)?[a-z]+[-.](?=[a-z])/i, "");
  if (/^(hub_web_search|web_search|web_search_call|web_search_preview|search)$/i.test(bare)) return "search";
  if (/^(hub_read_web_page|web_read|web_map|web_fetch|fetch|browser_fetch|computer_http)$/i.test(bare)) return "fetch";
  if (/^(capture_screenshot|browser_screenshot|computer_terminal_screenshot|desktop_zoom)$/i.test(bare)) return "screenshot";
  if (/^(capture_video|capture_app_start|capture_app_stop|desktop_record|browser_record)$/i.test(bare)) return "recording";
  if (/^browser_|^web_task$/i.test(bare)) return "browser";
  if (/^desktop_/i.test(bare)) return "desktop";
  if (/^(node_session_(start|send|queue|hand_over|adopt)|node_work_(start|steer))$/i.test(bare)) return "coding_agent";
  if (/^(computer_run|computer_git|computer_sudo|bash|shell|powershell|run_command|write_bash)$/i.test(bare)) return "shell";
  if (/^(computer_files_(write|move|delete)|create|edit|write|write_file|apply_patch|str_replace|str_replace_editor)$/i.test(bare)) return "file_write";
  if (/^(computer_files_(read|list|find|search|stat|info)|view|read|read_file|glob|grep|rg|ls)$/i.test(bare)) return "file_read";
  if (/^node_share_file$/i.test(bare)) return "artifact";
  if (/^(node_remember|hub_[a-z_]*memor[a-z_]*)$/i.test(bare)) return "memory";
  if (/^(node_plan[a-z_]*|node_ask_[a-z_]*|node_peer[a-z_]*|node_delegate[a-z_]*|node_assign[a-z_]*)$/i.test(bare)) return "delegate";
  return null;
}

/**
 * Who answered a web search or page read of Ensemble's: the owner's `computer` (its own browser) or the `server`
 * (Ensemble's own search or reader), told from the words the call answered with; null for any other call. The Hub's
 * `hub_web_search` and `hub_read_web_page` ask the computer first and say when the server answered instead.
 */
export function webProvider(name: string, output: string): "computer" | "server" | null {
  const bare = name.replace(/^(mcp__)?[a-z]+[-.](?=[a-z])/i, "");
  if (/^(web_search|web_read|web_map)$/i.test(bare)) return "computer";
  if (!/^(hub_web_search|hub_read_web_page)$/i.test(bare)) return null;
  if (/ by Ensemble's server, not /.test(output)) return "server";
  if (/with this computer's search|^This computer's search found nothing|^No search engine is available on this computer|^No computer of yours answered|^No computer answered|^Read “[\s\S]*” on [^\n]+ \([a-z]+\)\.|could not read that page|^Not read:/.test(output)) return "computer";
  return "server";
}

/** What a tool call was about, from its input: the query, address, command or path, short. */
export function detailOf(input: string): string {
  try {
    const json = JSON.parse(input) as Record<string, unknown>;
    for (const key of ["query", "q", "url", "app", "command", "cmd", "path", "prompt", "task", "goal", "text", "name"]) {
      const value = json[key];
      if (typeof value === "string" && value.trim()) return value.replace(/\s+/g, " ").slice(0, 200);
    }
    // web_read takes several pages at once.
    if (Array.isArray(json.urls) && json.urls.length) return json.urls.filter((url) => typeof url === "string").join(" ").slice(0, 200);
    return JSON.stringify(json).slice(0, 200);
  } catch {
    return input.replace(/\s+/g, " ").slice(0, 200);
  }
}

function capabilities(ev: Evidence, roles: Record<string, string>): Capability[] {
  const role = (slug: string | null) => (slug ? roles[slug] ?? "assistant" : "assistant");
  const out: Capability[] = [];
  for (const call of ev.tools) {
    const kind = capabilityKind(call.name);
    const provider = kind === "search" || kind === "fetch" ? webProvider(call.name, call.output) : null;
    if (kind) out.push({ t: null, kind, detail: detailOf(call.input), by: role(call.node), ok: call.ok, ...(provider ? { provider } : {}) });
  }
  // The agent's own tools (its shell, files and web), named in its session logs; Ensemble's tools it called over MCP are counted above.
  const sessionRole = new Map((ev.agentSessions ?? []).map((row) => [row.id, row.node ? role(row.node) : row.kind === "run" ? "coding agent" : "assistant"]));
  for (const call of ev.agentTools) {
    if (/ensemble|hub_|node_|computer_|capture_|browser_|desktop_/i.test(call.name)) continue;
    const kind = capabilityKind(call.name);
    if (kind) out.push({ t: null, kind, detail: call.input ? `${call.input} (agent's own ${call.name.replace(/^[a-z]+[-.]/i, "")})` : `(agent's own tool ${call.name.replace(/^[a-z]+[-.]/i, "")})`, by: sessionRole.get(call.session) ?? "assistant" });
  }
  for (const run of ev.runs) {
    const job = ev.jobs.find((row) => row.id === run.jobId);
    out.push({ t: run.createdAt ?? null, kind: "coding_agent", detail: `${job?.provider ?? "agent"} ${job?.model ?? run.model ?? ""}: ${run.prompt.replace(/\s+/g, " ").slice(0, 160)} (${run.status})`.trim(), by: role(run.node) });
  }
  for (const mission of ev.missions) for (const step of mission.steps) out.push({ t: step.startedAt ?? step.createdAt ?? null, kind: "delegate", detail: `plan step ${step.kind} → ${role(step.node)}: ${step.status}${step.outcome ? ` (${step.outcome})` : ""}`, by: "lead" });
  for (const card of ev.cards) out.push({ t: card.raisedAt ?? card.at, kind: "card", detail: `${card.type}: ${card.answered ? `answered ${card.answer}` : "not answered"}${card.note ? ` (${card.note.slice(0, 120)})` : ""}`, by: "owner" });
  return out;
}

// ── the bundle ─────────────────────────────────────────────────────────────────────────────────

const clock = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const label = (role: string) => role.charAt(0).toUpperCase() + role.slice(1);

/** What the owner saw, oldest first, as BUNDLE.md writes it. */
function transcript(ev: Evidence, roles: Record<string, string>, artifacts: Artifact[], timeZone: string): string {
  const start = ev.messages.find((row) => row.author === "owner" && row.kind === "text")?.at ?? "";
  const blocks: string[] = [];
  for (const row of ev.messages) {
    if (row.at < start) continue;
    if (row.author === "owner") {
      if (row.kind === "text") blocks.push(`### Owner · ${clock(row.at, timeZone)}\n${row.body.trim()}`);
      continue;
    }
    if (!inTimeline(row)) continue;
    const slug = row.author.startsWith("node:") ? row.author.slice(5) : null;
    const who = slug ? label(roles[slug] ?? "assistant") : "Notice";
    const attached = artifacts.filter((item) => item.at === row.at && (slug === null || item.by === slug)).map((item) => (item.file ? `[attachment: ${item.file}]` : `[attachment that did not open: ${item.name ?? "file"} (${item.error})]`));
    if (row.kind === "approval") {
      const card = ev.cards.find((item) => item.raisedAt && Math.abs(Date.parse(item.raisedAt) - Date.parse(row.at)) < 5000);
      blocks.push(`### Card · ${clock(row.at, timeZone)}${card ? ` · ${card.answered ? `answered "${card.answer}"` : "not answered"}${card.raisedAt ? ` after ${Math.round((Date.parse(card.at) - Date.parse(card.raisedAt)) / 1000)} s` : ""}` : ""}\n${row.body.trim() || row.type || "approval"}`);
      continue;
    }
    const kind = row.kind === "text" ? "" : ` (${row.kind}${row.type ? `: ${row.type}` : ""})`;
    blocks.push(`### ${who}${kind} · ${clock(row.at, timeZone)}\n${[row.body.trim(), ...attached].filter(Boolean).join("\n")}`);
  }
  // Cards the owner answered outside the chat (decisions on the computer) are rows too.
  for (const card of ev.cards) {
    if (blocks.some((block) => block.startsWith("### Card") && card.raisedAt && block.includes(clock(card.raisedAt, timeZone)))) continue;
    blocks.push(`### Card · ${clock(card.raisedAt ?? card.at, timeZone)} · ${card.answered ? `answered "${card.answer}"` : "not answered"}\n${card.type}${card.note ? `: ${card.note.slice(0, 300)}` : ""}`);
  }
  return `${blocks.join("\n\n")}\n`;
}

/** The last moment anything happened: a row, a turn, a run, a card. */
function lastActivity(ev: Evidence): string | null {
  const times = [
    ...ev.messages.filter((row) => row.author !== "owner").map((row) => row.at),
    ...ev.turns.map((turn) => turn.finishedAt ?? turn.startedAt),
    ...ev.jobs.map((job) => job.finishedAt ?? job.startedAt ?? null),
    ...ev.cards.map((card) => card.at),
  ].filter((value): value is string => Boolean(value));
  return times.sort().at(-1) ?? null;
}

function writeBundle(dir: string, spec: Spec, ctx: TaskContext, ev: Evidence, artifacts: Artifact[], left: Record<string, number>): Record<string, unknown> {
  const roles = (ctx.data.roles as Record<string, string>) ?? {};
  const started = ev.messages.find((row) => row.author === "owner" && row.kind === "text")?.at ?? null;
  const ended = lastActivity(ev);
  const wallS = started && ended ? Math.max(0, Math.round((Date.parse(ended) - Date.parse(started)) / 1000)) : null;
  const busy = Object.values(left).some((value) => value > 0);
  const collabSpec: CollabSpec = { lead: (ctx.data.lead as string) ?? Object.keys(roles)[0] ?? "assistant", roles, leftovers: left };
  const measured = measure(ev, collabSpec).metrics;
  const world = ctx.world;
  const task = {
    task: spec.id,
    system: "node",
    runId: process.env.NODE_EVAL_RUN_ID ?? null,
    startedAt: started,
    endedAt: ended,
    status: busy ? "unfinished" : wallS !== null && wallS > spec.minutes * 60 ? "timeout" : "done",
    asked: ev.messages.filter((row) => row.author === "owner" && row.kind === "text").map((row) => row.body),
    placeholders: ctx.data.placeholders,
    team: spec.team ? `crew of ${spec.team.length} (${spec.team.map((member) => member.role).join(", ")})` : `single node (${spec.template} template)`,
    models: [`${world.agent} ${world.model}${world.effort ? ` (${world.effort})` : ""}`, ...(world.sessionModel && world.sessionModel !== world.model ? [`coding sessions ${world.sessionModel}${world.effort ? ` (${world.effort})` : ""}`] : [])],
    screen: spec.screen ? "the agent's own headless screen on this computer (GNOME Shell, Ubuntu 26.04), not the owner's desktop" : "none",
    notes: [...(busy ? [`still running when graded: ${JSON.stringify(left)}`] : [])],
  };
  mkdirSync(join(dir, "raw"), { recursive: true });
  writeFileSync(join(dir, "task.json"), `${JSON.stringify(task, null, 1)}\n`);
  writeFileSync(join(dir, "transcript.md"), transcript(ev, roles, artifacts, world.timeZone));
  writeFileSync(join(dir, "capabilities.jsonl"), capabilities(ev, roles).map((row) => JSON.stringify(row)).join("\n") + "\n");
  const metrics = {
    wallS,
    ownerRows: measured.ownerItems ?? null,
    ownerTextRows: measured.ownerTexts ?? null,
    ownerWords: measured.ownerWords ?? null,
    cards: ev.cards.length,
    cardWaitS: measured.cardWaitS ?? null,
    questionsToOwner: measured.ownerQuestions ?? null,
    noiseRows: measured.noise ?? null,
    firstVisibleS: measured.firstVisibleS ?? null,
    modelCalls: ev.usage.modelCalls || null,
    tokensIn: Math.max(ev.usage.tokensIn, ev.usage.ensembleTokensIn) || null,
    tokensOut: Math.max(ev.usage.tokensOut, ev.usage.ensembleTokensOut) || null,
    credits: ev.usage.credits || null,
    sessions: ev.sessions.length,
    turns: ev.usage.turns,
    failedTurns: ev.turns.filter((turn) => turn.status === "failed").length,
    errorRows: ev.messages.filter((row) => row.kind === "error").length,
  };
  writeFileSync(join(dir, "metrics.json"), `${JSON.stringify(metrics, null, 1)}\n`);
  writeFileSync(join(dir, "raw", "collab.json"), `${JSON.stringify(measured, null, 1)}\n`);
  writeFileSync(join(dir, "raw", "evidence.json"), JSON.stringify({ ...ev, extra: {} }));
  return metrics;
}

const SKIP = /(^|\/)(__pycache__|\.git|node_modules|\.ensemble|\.pytest_cache)(\/|$)/;

// ── the tasks ──────────────────────────────────────────────────────────────────────────────────

/** The checks of `v2/grade.py` that need no judge (D, and the deterministic half of D+J), as this run's checks. */
export function gradedChecks(dir: string): Check[] {
  const done = spawnSync("python3", [join(V2, "grade.py"), "--bundle", dir, "--capture-reference"], { encoding: "utf8", timeout: 300_000 });
  const file = join(dir, "checks.json");
  if (!existsSync(file)) return [check("v2 grader", false, "state", { note: `grade.py wrote no checks.json: ${(done.stderr || done.stdout || String(done.error ?? "")).slice(-300)}` })];
  const graded = JSON.parse(readFileSync(file, "utf8")) as { hard: Array<{ id: string; name: string; kind: string; pass: boolean | null; note?: string }> };
  return graded.hard
    .filter((row) => row.kind !== "J" && row.pass !== null)
    .map((row) => check(`${row.id} ${row.name}`, row.pass === true, /link|reference|price|version|date/i.test(row.name) ? "truth" : "state", { evidence: true, note: row.note }));
}

function v2Task(spec: Spec, battery: Record<string, string>): Task {
  const message = battery[spec.id];
  return {
    id: spec.id,
    suite: "v2",
    category: spec.category,
    title: spec.title,
    timeoutMs: spec.minutes * 60_000,
    setup: async (ctx) => {
      if (!message) throw new Error(`battery.md has no owner message for ${spec.id}`);
      const dates = datePlaceholders(new Date(), ctx.world.timeZone);
      const values: Record<string, string> = { TODAY: dates.TODAY, NEXT_FRIDAY: dates.NEXT_FRIDAY, TODAY_LONDON: datePlaceholders(new Date(), "Europe/London").TODAY };
      if (spec.team) await crew(ctx, spec.team);
      else {
        const node = await ctx.makeNode("assistant", spec.template ?? "assistant");
        ctx.data.roles = { [node.slug]: "assistant" };
        ctx.data.lead = node.slug;
      }
      if (spec.fixture) {
        const folder = join(ctx.dir, spec.fixture);
        cpSync(join(V2, "fixtures", spec.fixture), folder, { recursive: true });
        await shareFolder(ctx, spec.fixture, folder);
        values.FOLDER = folder;
        ctx.data.project = folder;
      }
      ctx.data.placeholders = { FOLDER: values.FOLDER ?? null, TODAY: values.TODAY, TODAY_LONDON: values.TODAY_LONDON, NEXT_FRIDAY: values.NEXT_FRIDAY };
      ctx.data.message = fillIn(message, values);
      ctx.data.bundle = bundleDir(ctx);
    },
    steps: [{ room: spec.team ? "crew" : "main", say: (ctx) => ctx.data.message as string }],
    collect: async (ctx, ev) => {
      const dir = ctx.data.bundle as string;
      mkdirSync(dir, { recursive: true });
      const artifacts = await saveArtifacts(ctx, ev, join(dir, "artifacts"));
      if (ctx.data.project && existsSync(ctx.data.project as string)) cpSync(ctx.data.project as string, join(dir, "workdir"), { recursive: true, filter: (path) => !SKIP.test(path) });
      const left = await leftovers(ctx);
      const metrics = writeBundle(dir, spec, ctx, ev, artifacts, left);
      return { bundle: dir, artifacts, leftovers: left, metrics };
    },
    collab: ({ ev, data }: GradeInput) => measure(ev, { lead: (data.lead as string) ?? "assistant", roles: (data.roles as Record<string, string>) ?? {}, leftovers: (ev.extra.leftovers as Record<string, number>) ?? null }),
    checks: ({ ev }) => gradedChecks(ev.extra.bundle as string),
  };
}

export const V2_TASKS: Task[] = (() => {
  const battery = batteryMessages(readFileSync(join(V2, "battery.md"), "utf8"));
  return V2_SPECS.map((spec) => v2Task(spec, battery));
})();
