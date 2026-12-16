/**
 * Cloud runs on this computer (docs/43). A claim that carries `cloud` is not run here: `startCloudRun`
 * starts it in the agent's own cloud with the agent's own tool and sign-in and tells the web which run it
 * became. From then on the web keeps the run, and `syncCloudRuns` (when the connection opens, every minute,
 * and when the person stops one) reads each open run from its vendor, sends what changed, and ends it on the
 * web when the vendor says it ended. The computer may be off in between: the run goes on in the vendor's
 * cloud, and the next sync catches up with it.
 *
 * A small journal (`cloud-runs.json` beside `remote.json`) keeps what the web may not have yet: a run being
 * started (never started twice), a state the web did not take, and how much of each run's log was sent.
 *
 * The same code follows a cloud run the CLI or desktop app started here for its own Hub (`/run` with a cloud
 * run profile): there the sink is this computer's own database (local.ts), with its own journal.
 */
import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { CLOUD_OFFERS, cloudModel, cloudOutcome, cloudQuotaBlock, cloudRunOf, cloudStatusLabel, type CloudAgent, type CloudRunState } from "@ensemble/shared-types";
import { CloudSpec, CloudRequest } from "../request.js";
import { RemoteError, type HostedClient } from "../../remote/client.js";

/** Where a cloud run's state goes: Ensemble on the web (the device client), or this computer's own Hub (local.ts). */
export type CloudSink = Pick<HostedClient, "progress" | "complete"> & Partial<Pick<HostedClient, "cloudRuns" | "reattach">> & {
  journal: "web" | "local";
  /** Copilot's cloud agent through the person's GitHub connection, for a computer without a GitHub sign-in (copilot.ts). */
  copilot?: CopilotWeb;
};
/** Ensemble on the web, through this computer's device client, as a cloud run's sink. */
export function webCloudSink(client: HostedClient): CloudSink {
  return {
    journal: "web",
    progress: (id, lease, body) => client.progress(id, lease, body),
    complete: (id, lease, body) => client.complete(id, lease, body),
    ...(client.cloudRuns ? { cloudRuns: () => client.cloudRuns!() } : {}),
    ...(client.reattach ? { reattach: (id: string, body: Parameters<NonNullable<HostedClient["reattach"]>>[1]) => client.reattach!(id, body) } : {}),
    ...(client.copilotTask
      ? {
          copilot: {
            check: () => client.cloudGithub?.() ?? Promise.resolve(null),
            start: async (id, lease, input) => {
              const started = await client.copilotTask!(id, lease, { op: "start", ...input });
              return { task: started.task, model: started.model ?? null, modelSkipped: started.modelSkipped ?? null };
            },
            read: async (id, lease, input) => {
              const read = await client.copilotTask!(id, lease, { op: "read", ...input });
              return { task: read.task, pullRequest: read.pullRequest ?? null };
            },
          } satisfies CopilotWeb,
        }
      : {}),
  };
}
/**
 * The claim fields a cloud run is started from, with the model, thinking and context the person picked (each vendor takes
 * what it can: `cloudTuning`); a run of this computer's own Hub names its folder by path.
 */
export type CloudStart = Pick<JobSpec, "id" | "leaseToken" | "title" | "task" | "instructions" | "attachments" | "repoUrl" | "folderLabel" | "model" | "reasoningEffort" | "contextTier" | "fast"> & {
  folder?: string | null;
  /** Why the folder a turn named cannot be read here (remote/accept.ts `cloudTurnFolder`): the run ends with it. */
  folderProblem?: string;
};
import type { JobSpec, ResultLink, RunTotals } from "../../remote/contract.js";
import { stateDir } from "../../remote/store.js";
import { cloudPrompt } from "./prompt.js";
import { CloudStartError, cloudRepo } from "./tool.js";
import { codexReads, readCodexCloud, startCodexCloud, type CodexReads } from "./codex.js";
import { readCopilotCloud, startCopilotCloud, type CopilotReads, type CopilotWeb } from "./copilot.js";
import { readCursorCloud, startCursorCloud, stopCursorCloud } from "./cursor.js";
import { startClaudeCloud } from "./claude.js";
import { cachedCloudAgents } from "./detect.js";
import { cloudQuotaFailure } from "../quota.js";

/** A state the web already has is sent again after this long, so it shows when the run was last read. */
const RESYNC_MS = 5 * 60_000;
/** A run claimed (or being started) this long ago without a vendor run is taken as lost. */
const LOST_START_MS = 5 * 60_000;
const LOG_POST_BYTES = 60 * 1024;

type Entry = {
  agent: CloudAgent;
  phase: "starting" | "started";
  at: string;
  leaseToken: string;
  state?: CloudRunState;
  /** The web has `state`. */
  posted?: boolean;
  /** Log lines already sent. */
  logLines?: number;
  /** The last read failure told to the web, so it is told once. */
  lastError?: string;
};

const journals = new Map<CloudSink["journal"], Record<string, Entry>>();
const journalPath = (name: CloudSink["journal"]) => join(stateDir(), name === "web" ? "cloud-runs.json" : "cloud-runs-local.json");

function entries(name: CloudSink["journal"]): Record<string, Entry> {
  const held = journals.get(name);
  if (held) return held;
  let loaded: Record<string, Entry> = {};
  try {
    const path = journalPath(name);
    loaded = existsSync(path) ? ((JSON.parse(readFileSync(path, "utf8")) as { runs?: Record<string, Entry> }).runs ?? {}) : {};
  } catch {
    loaded = {};
  }
  journals.set(name, loaded);
  return loaded;
}

function save(name: CloudSink["journal"]): void {
  const path = journalPath(name);
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ runs: entries(name) }, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, path);
}

export function forgetCloudJournalForTests(): void {
  journals.clear();
}

/** The model, thinking level, context window and fast mode a cloud run asks for; null where the agent's default is meant. */
export type CloudTuning = { model: string | null; effort: string | null; context: "default" | "long_context" | null; fast: boolean };

export function cloudTuning(spec: Pick<CloudStart, "model" | "reasoningEffort" | "contextTier" | "fast">): CloudTuning {
  const effort = spec.reasoningEffort?.trim().toLowerCase() ?? "";
  return { model: cloudModel(spec.model), effort: effort && effort !== "default" ? effort : null, context: spec.contextTier ?? null, fast: spec.fast === true };
}

/** A claim's `cloud`, when it carries a valid one. */
export function cloudSpecOf(spec: JobSpec): CloudSpec | null {
  if (spec.cloud === undefined) return null;
  const parsed = CloudSpec.safeParse(spec.cloud);
  return parsed.success ? parsed.data : null;
}

function results(state: CloudRunState): ResultLink[] {
  if (state.pullRequest) return [{ kind: "pr", url: state.pullRequest }];
  if (state.branch && state.repo) return [{ kind: "branch", url: `https://github.com/${state.repo}/tree/${state.branch.split("/").map(encodeURIComponent).join("/")}` }];
  return [];
}

/** Starts a claimed cloud run in its vendor's cloud. Never throws: a run that cannot start ends on the web with why. */
export async function startCloudRun(client: CloudSink, spec: CloudStart, request: CloudSpec, log: (message: string, error?: unknown) => void = () => {}): Promise<void> {
  const runs = entries(client.journal);
  const save = () => saveJournal(client);
  if (runs[spec.id]) return;
  runs[spec.id] = { agent: request.agent, phase: "starting", at: new Date().toISOString(), leaseToken: spec.leaseToken };
  save();
  let state: CloudRunState;
  let summary = "";
  const checked = cachedCloudAgents()?.find((row) => row.id === request.agent);
  // Checked on the web when it was assigned; checked again here, as the allowance may have run out since.
  const heldBack = cloudQuotaBlock(request.agent, checked);
  try {
    if (spec.folderProblem) throw new CloudStartError(spec.folderProblem);
    if (heldBack) throw new CloudStartError(heldBack);
    const repo = await cloudRepo({ repoUrl: spec.repoUrl, folderLabel: spec.folderLabel, folder: spec.folder, taskRepo: request.repo, base: request.base });
    const prompt = cloudPrompt(spec, request.agent, repo.repo, request.thread, request.skills);
    const tuning = cloudTuning(spec);
    if (request.agent === "codex") {
      ({ state, summary } = await startCodexCloud({ prompt, repo, environment: request.environment, known: checked?.environments ?? [], handoff: checked?.handoff === true, tuning }));
    } else if (request.agent === "copilot-cli") state = await startCopilotCloud({ prompt, repo, model: tuning.model }, client.copilot ? { api: client.copilot, jobId: spec.id, leaseToken: spec.leaseToken } : undefined);
    else if (request.agent === "cursor-agent") state = await startCursorCloud({ prompt, repo, pullRequest: request.pullRequest !== false, model: tuning.model });
    else ({ state, summary } = await startClaudeCloud({ prompt, repo, tuning }));
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    // The vendor refused for a used-up allowance: one sentence with when it starts over, in place of its raw output.
    const quota = heldBack ? null : cloudQuotaFailure(request.agent, said, checked?.limits);
    const outcome = quota ? "blocked" : error instanceof CloudStartError ? error.outcome : "failed";
    const message = quota ?? said;
    log(`could not start ${CLOUD_OFFERS[request.agent].name}`, error);
    await client.complete(spec.id, spec.leaseToken, { outcome, summary: message.slice(0, 2000), results: [] }).catch((failure: unknown) => log("could not tell the web a cloud run did not start", failure));
    delete runs[spec.id];
    save();
    return;
  }
  runs[spec.id] = { ...runs[spec.id]!, phase: "started", state };
  save();
  await deliver(client, spec.id, spec.leaseToken, runs[spec.id]!, summary, log);
}

function saveJournal(client: CloudSink): void {
  save(client.journal);
}

/**
 * What a cloud run's end reports: the files it changed when the vendor lists them, the model the vendor
 * says it took, and no token counts (no vendor reports them for a cloud run), so Runs shows them as not
 * reported rather than zero.
 */
export function cloudTotals(state: CloudRunState, files: RunTotals["files"] | undefined): RunTotals {
  return { files: files ?? [], model: state.model ?? null, tokensReported: false };
}

/** Sends a state the web does not have, and ends a hand-off there. */
async function deliver(client: CloudSink, id: string, leaseToken: string, entry: Entry, summary: string, log: (message: string, error?: unknown) => void): Promise<void> {
  const save = () => saveJournal(client);
  const state = entry.state!;
  try {
    await client.progress(id, leaseToken, { status: "running", progress: cloudStatusLabel(state), events: [], cloud: state });
    entry.posted = true;
    save();
    if (state.status === "handed_off") {
      await client.complete(id, leaseToken, { outcome: "succeeded", summary, results: results(state), totals: cloudTotals(state, undefined) });
      delete entries(client.journal)[id];
      save();
    }
  } catch (error) {
    log("the web did not take a cloud run's state yet; the next sync sends it again", error);
  }
}

/** The log lines from `from` on, as posts of at most `LOG_POST_BYTES`, each numbered by its first and last line. At most 20 posts a sync. */
export function logChunks(lines: string[], from: number): Array<{ seqFrom: number; seqTo: number; text: string }> {
  const chunks: Array<{ seqFrom: number; seqTo: number; text: string }> = [];
  let start = from;
  let text = "";
  for (let index = from; index < lines.length && chunks.length < 20; index += 1) {
    const line = `${lines[index]!.slice(0, 8000)}\n`;
    if (text && Buffer.byteLength(text) + Buffer.byteLength(line) > LOG_POST_BYTES) {
      chunks.push({ seqFrom: start, seqTo: index - 1, text });
      start = index;
      text = "";
    }
    text += line;
  }
  if (text && chunks.length < 20) chunks.push({ seqFrom: start, seqTo: start + text.split("\n").length - 2, text });
  return chunks;
}

type Listed = {
  id: string;
  status: string;
  leaseToken: string | null;
  reattach: boolean;
  cancelRequested: boolean;
  claimedAt: string | null;
  request: CloudRequest;
  state: CloudRunState | null;
};

function listed(rows: unknown[]): Listed[] {
  return rows.flatMap((row): Listed[] => {
    const value = (row ?? {}) as Record<string, unknown>;
    const request = CloudRequest.safeParse(value.request);
    if (typeof value.id !== "string" || !request.success) return [];
    return [
      {
        id: value.id,
        status: typeof value.status === "string" ? value.status : "",
        leaseToken: typeof value.leaseToken === "string" ? value.leaseToken : null,
        reattach: value.reattach === true,
        cancelRequested: value.cancelRequested === true,
        claimedAt: typeof value.claimedAt === "string" ? value.claimedAt : null,
        request: request.data,
        state: cloudRunOf(value.state),
      },
    ];
  });
}

type Reads = { codex: CodexReads; copilot: CopilotReads; taken: Set<string> };

const syncing = new Map<CloudSink["journal"], Promise<void>>();

/** Reads every cloud run this computer follows from its vendor and brings the web (or its own Hub) up to date. One sync at a time per sink. */
export function syncCloudRuns(client: CloudSink, log: (message: string, error?: unknown) => void = () => {}): Promise<void> {
  const running = syncing.get(client.journal);
  if (running) return running;
  const next = sync(client, log).finally(() => syncing.delete(client.journal));
  syncing.set(client.journal, next);
  return next;
}

async function sync(client: CloudSink, log: (message: string, error?: unknown) => void): Promise<void> {
  if (!client.cloudRuns) return;
  const rows = await client.cloudRuns();
  if (!rows) return;
  const runs = listed(rows);
  const reads: Reads = { codex: codexReads(), copilot: { sessions: null }, taken: new Set(runs.flatMap((run) => (run.state?.ref ? [run.state.ref] : []))) };
  for (const run of runs) {
    try {
      await syncOne(client, run, reads, log);
    } catch (error) {
      log(`could not sync a cloud run (${run.id})`, error);
    }
  }
  // What the web no longer lists ended there (or was taken back by another computer): nothing left to keep.
  const open = new Set(runs.map((run) => run.id));
  const kept = entries(client.journal);
  let changed = false;
  for (const [id, entry] of Object.entries(kept)) {
    if (open.has(id) || (entry.phase === "starting" && Date.now() - new Date(entry.at).getTime() < LOST_START_MS)) continue;
    delete kept[id];
    changed = true;
  }
  if (changed) saveJournal(client);
}

async function syncOne(client: CloudSink, run: Listed, reads: Reads, log: (message: string, error?: unknown) => void): Promise<void> {
  const runs = entries(client.journal);
  const save = () => saveJournal(client);
  const entry = runs[run.id];
  const offer = CLOUD_OFFERS[run.request.agent];
  let lease = run.leaseToken;
  if (run.reattach) {
    if (!client.reattach) return;
    const back = await client.reattach(run.id, { leaseToken: lease ?? "", status: "running" });
    if ("refused" in back) return;
    lease = back.leaseToken;
    if (entry) entry.leaseToken = lease;
  }
  if (!lease) return;
  const state = run.state ?? (entry?.phase === "started" ? (entry.state ?? null) : null);
  if (!state) {
    // Claimed and never started, or cut off while starting: never started twice, so it ends with what to check.
    if (entry?.phase === "starting") {
      if (Date.now() - new Date(entry.at).getTime() < LOST_START_MS) return;
      await client.complete(run.id, lease, { outcome: "failed", summary: `Ensemble on this computer stopped while it was starting this run in ${offer.name}. Check ${offer.home} before you run it again, in case it started there.`, results: [] });
    } else {
      if (!run.claimedAt || Date.now() - new Date(run.claimedAt).getTime() < LOST_START_MS) return;
      await client.complete(run.id, lease, { outcome: "failed", summary: `Ensemble on this computer restarted before it started this run in ${offer.name}. Run it again.`, results: [] });
    }
    delete runs[run.id];
    save();
    return;
  }
  if (entry && !entry.posted && !run.state) {
    await deliver(client, run.id, lease, entry, "", log);
    return;
  }
  if (run.cancelRequested) {
    let stopped = false;
    if (offer.stops && run.request.agent === "cursor-agent") stopped = await stopCursorCloud(state).catch(() => false);
    const summary = stopped ? `Stopped in ${offer.name}. What it already pushed stays.` : `Ensemble stopped following it. ${offer.name} has no way to stop a run from outside its own app, so it may still finish there: ${state.url ?? offer.home}`;
    await client.complete(run.id, lease, { outcome: "cancelled", summary, results: results(state), totals: cloudTotals(state, undefined) });
    delete runs[run.id];
    save();
    return;
  }
  let read: { state: CloudRunState; log?: string; summary?: string; files?: RunTotals["files"] };
  try {
    if (run.request.agent === "codex") read = await readCodexCloud(state, reads.codex);
    else if (run.request.agent === "copilot-cli") read = await readCopilotCloud(state, reads.copilot, reads.taken, client.copilot ? { api: client.copilot, jobId: run.id, leaseToken: lease } : undefined);
    else if (run.request.agent === "cursor-agent") read = await readCursorCloud(state);
    else read = { state };
  } catch (error) {
    // The vendor could not be read: the run keeps its last state, and the card says why once.
    const message = `Could not read it from ${offer.name}: ${(error instanceof Error ? error.message : String(error)).slice(0, 160)}`;
    const own = runs[run.id] ?? (runs[run.id] = { agent: run.request.agent, phase: "started", at: new Date().toISOString(), leaseToken: lease, state, posted: true });
    if (own.lastError !== message) {
      own.lastError = message;
      save();
      await client.progress(run.id, lease, { progress: message.slice(0, 200), events: [] }).catch(() => undefined);
    }
    return;
  }
  if (read.state.ref) reads.taken.add(read.state.ref);
  const now = new Date().toISOString();
  const next: CloudRunState = { ...read.state, syncedAt: now };
  const own = runs[run.id] ?? (runs[run.id] = { agent: run.request.agent, phase: "started", at: now, leaseToken: lease, state: next, posted: true });
  const outcome = cloudOutcome(next.status);
  // Whole lines only while it runs: a line still being written is sent once it is whole.
  const logText = (read.log ?? "").replace(/\r/g, "");
  const lines = logText ? (outcome ? logText.replace(/\n+$/, "").split("\n") : logText.split("\n").slice(0, -1)) : [];
  const chunks = logChunks(lines, Math.min(own.logLines ?? 0, lines.length));
  const changed = next.status !== state.status || next.ref !== state.ref || next.pullRequest !== state.pullRequest || next.vendorStatus !== state.vendorStatus || next.progress !== state.progress || next.branch !== state.branch;
  const due = Date.now() - new Date(state.syncedAt).getTime() >= RESYNC_MS;
  if (changed || due || chunks.length || outcome || own.lastError) {
    const progress = (next.progress ? `${cloudStatusLabel(next)}: ${next.progress}` : cloudStatusLabel(next)).slice(0, 200);
    for (let index = 0; index < Math.max(1, chunks.length); index += 1) {
      const chunk = chunks[index];
      await client.progress(run.id, lease, { progress, events: [], ...(index === 0 ? { cloud: next } : {}), ...(chunk ? { logs: chunk } : {}) });
      if (chunk) own.logLines = chunk.seqTo + 1;
    }
    own.state = next;
    own.posted = true;
    own.lastError = undefined;
    save();
  }
  if (!outcome) return;
  const summary = read.summary ?? `${cloudStatusLabel(next)}.`;
  try {
    await client.complete(run.id, lease, { outcome, summary: summary.slice(0, 20_000), results: results(next), totals: cloudTotals(next, read.files) });
  } catch (error) {
    if (!(error instanceof RemoteError && error.status === 409)) throw error;
  }
  delete runs[run.id];
  save();
}
