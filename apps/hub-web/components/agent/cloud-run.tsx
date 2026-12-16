"use client";

/**
 * Cloud runs in the Hub (docs/43): in Assign, the computer that starts the run, what it costs and where it
 * works; on a run's card, where to open it and when its computer last read it from the agent's cloud.
 */
import { ArrowUpRight, Cloud, FolderOpen, GitPullRequest } from "lucide-react";
import { CLOUD_OFFERS, type CloudAgent, type CloudPlace, type UsageWindow } from "@ensemble/shared-types";
import type { AgentJob } from "@/lib/api";
import type { CloudStarter } from "@/lib/cloud-runs";
import Link from "next/link";
import { CLOUD_RUNS_SINCE, cloudFix, cloudSetupNeed, cloudSyncLine } from "@/lib/cloud-runs";
import { InfoTip, Toggle, cx } from "../ui";
import { UsageLine } from "./agent-picker";

/**
 * Under Runs on: which computer starts it, how the plan counts it, the plan limits it shares with the agent on the
 * computer (`limits`), the allowance only its cloud uses when the vendor reports one (`cloudLimits`: Copilot's Actions
 * minutes, Cursor's on-demand spend), and how many Ensemble started there today.
 */
export function CloudRunNote({
  agent,
  starters,
  starterId,
  onStarter,
  limits,
  cloudLimits,
  startedToday,
}: {
  agent: CloudAgent;
  starters: CloudStarter[];
  starterId: string;
  onStarter: (id: string) => void;
  limits?: UsageWindow[];
  cloudLimits?: UsageWindow[];
  startedToday?: number;
}) {
  const offer = CLOUD_OFFERS[agent];
  const starter = starters.find((row) => row.id === starterId) ?? null;
  // A Codex without `codex cloud` (0.175 and later) starts it from a terminal window there, as Claude Code does.
  const follows = offer.follows && !starter?.state?.handoff;
  const tip = `${offer.usage}${offer.alsoUses ? ` It also uses ${offer.alsoUses}.` : ""} Plans: ${offer.plans}. ${offer.tuning} Where the work lands: ${offer.lands}. ${follows ? `Ensemble reads it from ${offer.name} whenever that computer is online, and catches up after the computer was off.` : "Ensemble cannot read its progress: follow it there."}`;
  return (
    <div className="mt-2 space-y-1.5 rounded-md bg-panel px-2.5 py-2 text-[12px] leading-[17px] text-muted" data-testid="assign-cloud-note">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <Cloud size={13} className="shrink-0 text-accent" aria-hidden />
        <span>Starts from</span>
        {starters.length > 1 ? (
          <select aria-label="Computer that starts it" value={starterId} onChange={(event) => onStarter(event.target.value)} className="field h-7 py-0 text-[12px]">
            {starters.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
                {row.online ? "" : " (offline)"}
                {row.state && !row.state.ready ? " · not ready" : ""}
              </option>
            ))}
          </select>
        ) : (
          <span className="font-medium text-ink">{starter?.name ?? "your computer"}</span>
        )}
        <span>{follows ? "and keeps going when it is off." : "in a terminal window there."}</span>
        <InfoTip text={tip} label={`About ${offer.name}`} />
      </div>
      {starter && !starter.online ? <div>{starter.name} is offline: the run starts when it is back.</div> : null}
      {starter?.state && !starter.state.ready && cloudFix(agent) ? (
        <div>
          <Link href={cloudFix(agent)!.href} className="text-accent hover:underline">
            {cloudFix(agent)!.label}
          </Link>{" "}
          to start it from {starter.name}.
        </div>
      ) : null}
      {limits?.length ? (
        <div className="-mx-2.5" title={offer.sharedLimits ? "The same limits as the agent on your computer" : undefined}>
          <UsageLine windows={limits} />
        </div>
      ) : null}
      <CloudLimits agent={agent} windows={cloudLimits} />
      {startedToday ? <div className="text-faint">{startedToday} started from Ensemble in the last 24 hours</div> : null}
    </div>
  );
}

/** The allowance only an agent's cloud uses (Actions minutes, on-demand spend), apart from the plan limits it shares. */
export function CloudLimits({ agent, windows }: { agent: CloudAgent; windows?: UsageWindow[] }) {
  if (!windows?.length) return null;
  const offer = CLOUD_OFFERS[agent];
  return (
    <div data-testid="cloud-only-limits">
      <div className="flex items-center gap-1.5 text-faint">
        <span>Only {offer.name} uses</span>
        <InfoTip text={`${offer.name} counts this apart from the limits it shares with ${offer.name.replace(/ cloud$/, "")} on your computer. At 100% Ensemble does not start a run there until it starts over.`} label={`About ${offer.name}'s own allowance`} />
      </div>
      <div className="-mx-2.5">
        <UsageLine windows={windows} />
      </div>
    </div>
  );
}

/** Under Runs on when no computer can start this cloud yet: pair one, or update Ensemble on the ones paired. */
export function CloudSetupNote({ agent, devices }: { agent: CloudAgent; devices: ReadonlyArray<{ name: string; appVersion: string | null }> }) {
  const offer = CLOUD_OFFERS[agent];
  const need = cloudSetupNeed(devices);
  const tip = `A cloud run starts from one of your computers, with ${offer.name}'s own sign-in there, then keeps going when that computer is off. That needs Ensemble ${CLOUD_RUNS_SINCE} or later there: the desktop app or the CLI.`;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-md border border-[var(--line)] bg-panel px-2.5 py-2 text-[12px] leading-[17px] text-muted" data-testid="assign-cloud-setup" role="status">
      <Cloud size={13} className="shrink-0 text-accent" aria-hidden />
      {need.kind === "pair" ? (
        <span>
          {offer.name} starts from one of your computers. Pair one with the Ensemble CLI in Settings, Devices.
        </span>
      ) : (
        <span>
          To start {offer.name}, update Ensemble on <span className="font-medium text-ink">{need.computers}</span>: run <code className="text-ink">ensemble update</code> there.
        </span>
      )}
      <InfoTip text={tip} label={`About starting ${offer.name}`} />
    </div>
  );
}

/** Where a cloud run works: the Codex environment, the repository or a shared folder, the branch, and Cursor's pull request. */
export function CloudPlaceFields({
  agent,
  computer,
  folders,
  folderLabel,
  onFolder,
  repo,
  onRepo,
  value,
  onChange,
  environments,
  localFolder,
}: {
  agent: CloudAgent;
  computer: string;
  folders: string[];
  folderLabel: string;
  onFolder: (label: string) => void;
  repo: string;
  onRepo: (repo: string) => void;
  value: CloudPlace;
  onChange: (value: CloudPlace) => void;
  environments: Array<{ id: string; label: string | null }>;
  /** Started by this computer (the desktop app's own Hub): any folder here, by its path, in place of a shared one. */
  localFolder?: { path: string; onPath: (path: string) => void; onChoose?: () => void };
}) {
  const offer = CLOUD_OFFERS[agent];
  const folderOnly = offer.where === "folder";
  const folderTip = folderOnly ? "Claude Code starts the cloud session from this folder: its GitHub remote and current branch. Push your commits first." : "Optional. Its GitHub remote and current branch are used when no repository or branch is named.";
  return (
    <div className="space-y-2.5" data-testid="assign-cloud-place">
      {agent === "codex" ? (
        <label className="block">
          <span className="mb-1 flex items-center gap-1.5 text-[12px] text-muted">
            Codex environment
            <InfoTip text={`The environment in Codex it runs in, which names the repository. Empty: the one named after the repository, or your only one. Set environments up at ${offer.setup.url}.`} />
          </span>
          <input
            list="assign-codex-environments"
            aria-label="Codex environment"
            value={value.environment ?? ""}
            onChange={(event) => onChange({ ...value, environment: event.target.value })}
            placeholder="Matches the repository"
            className="field w-full"
          />
          <datalist id="assign-codex-environments">
            {environments.map((env) => (
              <option key={env.id} value={env.label ?? env.id} />
            ))}
          </datalist>
        </label>
      ) : null}
      <div className={cx("grid grid-cols-1 gap-2.5", !folderOnly && "sm:grid-cols-2")}>
        {!folderOnly ? (
          <label className="block">
            <span className="mb-1 flex items-center gap-1.5 text-[12px] text-muted">
              Repository
              <InfoTip text="The GitHub repository it clones. Empty: the folder's remote, or the repository linked to the task." />
            </span>
            <input aria-label="Repository" value={repo} onChange={(event) => onRepo(event.target.value)} placeholder="owner/repo" className="field w-full font-mono text-[12.5px]" />
          </label>
        ) : null}
        {localFolder ? (
          <div className="block">
            <span className="mb-1 flex items-center gap-1.5 text-[12px] text-muted">
              Folder on this computer
              <InfoTip text={folderTip} />
            </span>
            <div className="flex gap-2">
              <input
                aria-label="Folder for the cloud run"
                value={localFolder.path}
                onChange={(event) => localFolder.onPath(event.target.value)}
                placeholder={folderOnly ? "/Users/you/projects/my-app" : "None"}
                className="field min-w-0 flex-1 font-mono text-[12.5px]"
              />
              {localFolder.onChoose ? (
                <button type="button" className="btn shrink-0" onClick={localFolder.onChoose}>
                  <FolderOpen size={13} /> Choose…
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <label className="block">
            <span className="mb-1 flex items-center gap-1.5 text-[12px] text-muted">
              Folder on {computer}
              <InfoTip text={folderTip} />
            </span>
            <select aria-label="Folder for the cloud run" value={folderLabel} onChange={(event) => onFolder(event.target.value)} className="field w-full">
              <option value="">{folders.length ? (folderOnly ? "Choose a shared folder…" : "None") : `${computer} has not shared a folder`}</option>
              {folders.map((label) => (
                <option key={label} value={label}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <label className="block">
        <span className="mb-1 flex items-center gap-1.5 text-[12px] text-muted">
          Starting branch
          <InfoTip text="The branch the run starts from. Empty: the folder's current branch, else the repository's default." />
        </span>
        <input aria-label="Starting branch" value={value.base ?? ""} onChange={(event) => onChange({ ...value, base: event.target.value })} placeholder="Default branch" className="field w-full font-mono text-[12.5px]" />
      </label>
      {agent === "cursor-agent" ? (
        <div className="flex items-center justify-between gap-3">
          <span className="text-[12.5px] font-medium">Open a pull request when it finishes</span>
          <Toggle checked={value.pullRequest !== false} onChange={(checked) => onChange({ ...value, pullRequest: checked })} label="Open a pull request when it finishes" />
        </div>
      ) : null}
    </div>
  );
}

/** On a cloud run's card: open it where it runs, its pull request, and when its computer last read it. */
export function CloudRunLine({ job, compact = false }: { job: AgentJob; compact?: boolean }) {
  if (!job.cloud) return null;
  const offer = CLOUD_OFFERS[job.cloud.agent];
  const sync = cloudSyncLine(job);
  const live = ["claimed", "running", "waiting_approval", "stopping"].includes(job.status);
  const progress = live && job.cloud.progress?.trim() ? job.cloud.progress.trim() : null;
  const pullRequest = job.cloud.pullRequest && !(job.results ?? []).some((result) => result.url.replace(/\/$/, "") === job.cloud!.pullRequest!.replace(/\/$/, "")) ? job.cloud.pullRequest : null;
  return (
    <div className={cx("space-y-0.5", compact ? "text-[11.5px]" : "text-[12px]")} data-testid="job-cloud" onClick={(event) => event.stopPropagation()}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <a href={job.cloud.url ?? offer.home} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
          <Cloud size={12} aria-hidden /> Open in {offer.name} <ArrowUpRight size={11} aria-hidden />
        </a>
        {pullRequest ? (
          <a href={pullRequest} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
            <GitPullRequest size={12} aria-hidden /> Pull request
          </a>
        ) : null}
        {job.cloud.diff && job.cloud.diff.files ? (
          <span className="text-faint">
            {job.cloud.diff.files} file{job.cloud.diff.files === 1 ? "" : "s"} <span className="text-ok">+{job.cloud.diff.added}</span> <span className="text-danger">−{job.cloud.diff.removed}</span>
          </span>
        ) : null}
      </div>
      {progress ? <div className="line-clamp-2 text-muted">{progress}</div> : null}
      {job.cloud.modelSkipped ? <div className="text-faint">{offer.name} does not offer {job.cloud.modelSkipped}, so it runs its own choice.</div> : null}
      {sync ? <div className="text-faint">{sync}</div> : null}
    </div>
  );
}
