"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, ExternalLink, Laptop, LogIn, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { AGENT_APP_INFO, appWithoutAgent, claudeUpdateNote, SUBSCRIPTION_INFO, SUBSCRIPTION_PROVIDERS, type AgentApp, type Settings, type SubscriptionAgent, type SubscriptionProvider, type UsageWindow } from "@ensemble/shared-types";
import { api, type SubscriptionComputer, type SubscriptionsView } from "@/lib/api";
import { relative, untilLabel } from "@/lib/format";
import { modelFacts } from "@/lib/engine-models";
import { useToast } from "../toast";
import { cx, InfoTip, Spinner, Skeleton, Tag } from "../ui";
import { ConnectComputerButton } from "./connect-computer";
import { navigateSettings, useSettingsLocation } from "./url-state";
import { SubscriptionsDialog } from "./subscriptions-dialog";
import { modelBrand, ProviderLogo } from "../connectors/provider-logo";

type Patch = (patch: Record<string, unknown>) => void;
const TIER_IDS = ["easy", "medium", "high", "max"] as const;
const TIER_NAMES: Record<(typeof TIER_IDS)[number], string> = { easy: "Low", medium: "Medium", high: "High", max: "Max" };

export function SubscriptionMark({ id, size = 34 }: { id: SubscriptionProvider; size?: number }) {
  // A vendor without a published mark here (Grok) shows its initial.
  const mark = modelBrand(null, id) ? <ProviderLogo id={id} size={Math.round(size * .65)} /> : <span className="text-[15px] font-semibold text-ink" aria-hidden>{SUBSCRIPTION_INFO[id].label.slice(0, 1)}</span>;
  return <span className="inline-flex shrink-0 items-center justify-center rounded-xl border border-line bg-panel" style={{ width: size, height: size }}>{mark}</span>;
}

/** While a check or a sign-in is under way, ask more often; otherwise a calm refresh. */
export function useSubscriptions(fast = false) {
  return useQuery({ queryKey: ["subscriptions"], queryFn: api.subscriptions, refetchInterval: fast ? 3_000 : 30_000 });
}

/** The computer turns run on: the chosen one when it is online, else the most recently seen online one. */
export function activeComputer(view: SubscriptionsView | undefined): SubscriptionComputer | null {
  const computers = view?.computers ?? [];
  return computers.find((row) => row.id === view?.preferred && row.online) ?? computers.find((row) => row.online) ?? computers[0] ?? null;
}

const PROGRAM: Record<SubscriptionProvider, string> = {
  "claude-code": "Claude Code",
  codex: "the Codex CLI",
  "cursor-agent": "Cursor's agent",
  "copilot-cli": "Copilot CLI",
  "grok-cli": "Grok Build",
  opencode: "OpenCode",
  "gemini-cli": "Gemini CLI",
  antigravity: "Antigravity's agent, installed by Ensemble",
  "mistral-vibe": "Mistral Vibe",
  "qwen-code": "Qwen Code",
  "kimi-code": "Kimi Code CLI",
};
/** The program Ensemble runs when it is the copy inside the vendor's own app. */
const APP_COPY: Partial<Record<SubscriptionProvider, string>> = { "claude-code": "the Claude app", codex: "the ChatGPT app", opencode: "the OpenCode app" };
const viaText = (agent: SubscriptionAgent): string => {
  const program = (agent.via === "app" ? APP_COPY[agent.id] : undefined) ?? PROGRAM[agent.id];
  return `via ${program}${agent.version ? ` ${agent.version}` : ""}`;
};

/** The agent's app is on the computer and the agent is not: what Set up does there, for the ⓘ. */
const SET_UP_INFO: Record<AgentApp, (computer: string) => string> = {
  "cursor-app": (computer) => `Set up runs Cursor's own installer on ${computer}, as the app's cursor agent command does, then Cursor's sign-in in a terminal window there. The agent in the app's Agents window works only inside the app.`,
  "vscode-copilot": (computer) => `Copilot in VS Code runs inside VS Code. Set up installs GitHub's Copilot CLI on ${computer} (with WinGet on Windows), then Copilot's sign-in in a terminal window there.`,
};

/** `app`: the agent's app found on the computer without the agent ("Cursor app found. Set up its agent"). */
export function statusOf(agent: SubscriptionAgent | null, app: AgentApp | null = null): { tone: "green" | "orange" | "gray" | "blue"; text: string } {
  if (!agent) return app ? { tone: "orange", text: "Needs setup" } : { tone: "gray", text: "Not on this computer" };
  if (agent.problem) return { tone: "orange", text: "Needs a look" };
  if (agent.signedIn === false) return { tone: "orange", text: "Not signed in" };
  if (agent.signedIn === true) return { tone: "green", text: `${agent.account ? `Signed in as ${agent.account}` : "Signed in"}${agent.plan ? ` · ${agent.plan}` : ""}` };
  return { tone: "blue", text: "Found · sign-in checked on first message" };
}

/** Which tiers already use this subscription: "Low, Medium". */
export function tiersUsing(settings: Settings, provider: string): string[] {
  return TIER_IDS.filter((tier) => settings.models[tier].provider === provider).map((tier) => TIER_NAMES[tier]);
}

function defaultModel(agent: SubscriptionAgent): string {
  return agent.models.find((model) => model.isDefault)?.id ?? agent.models[0]?.id ?? "default";
}

/** The plan's usage windows as the agent reported them: how much is used, and when each starts over. */
export function UsageBars({ windows, label }: { windows: UsageWindow[]; label: string }) {
  return (
    <div className="space-y-1.5" aria-label={`${label} usage`} data-testid="subscription-limits">
      {windows.map((window) => {
        const used = Math.round(window.usedPercent);
        return (
          <div key={window.id}>
            <div className="flex items-baseline justify-between gap-2 text-[11.5px]">
              <span className="text-muted">{window.label}</span>
              <span className={used >= 90 ? "text-warn" : "text-faint"}>
                {used}% used{window.resetsAt ? ` · resets in ${untilLabel((Date.parse(window.resetsAt) - Date.now()) / 1000)}` : ""}
              </span>
            </div>
            <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-panel" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={used} aria-label={window.label}>
              <div className={cx("h-full rounded-full", used >= 90 ? "bg-[var(--warn)]" : "bg-accent")} style={{ width: `${used}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function SubscriptionTile({
  id,
  agent,
  computer,
  settings,
  patch,
  onSignIn,
  signingIn,
  app = null,
  onSetUp,
  settingUp = false,
  full = false,
}: {
  id: SubscriptionProvider;
  agent: SubscriptionAgent | null;
  computer: SubscriptionComputer | null;
  settings: Settings;
  patch: Patch;
  onSignIn: () => void;
  signingIn: boolean;
  /** The agent's app found there without the agent: Set up installs it. */
  app?: AgentApp | null;
  onSetUp?: () => void;
  settingUp?: boolean;
  /** In the Manage dialog: every model, and what the plan is. */
  full?: boolean;
}) {
  const info = SUBSCRIPTION_INFO[id];
  const status = statusOf(agent, app);
  const using = tiersUsing(settings, id);
  const [model, setModel] = useState<string>(() => (agent ? defaultModel(agent) : "default"));
  useEffect(() => {
    if (agent && !agent.models.some((row) => row.id === model)) setModel(defaultModel(agent));
  }, [agent, model]);
  const usable = Boolean(agent && computer?.online && computer.ready && agent.signedIn !== false && !agent.problem);
  const chosen = agent?.models.find((row) => row.id === model) ?? null;
  // Cost and context sizes, where the agent reports them (GitHub Copilot).
  const facts = chosen && (chosen.cost || chosen.contexts?.length) ? modelFacts(chosen) : "";
  return (
    <div className="tile flex min-w-0 flex-col gap-3 rounded-xl bg-raised p-3.5" data-subscription={id} data-state={agent ? (agent.signedIn === false ? "signed-out" : "found") : app ? "setup" : "missing"}>
      <div className="flex items-start gap-3">
        <SubscriptionMark id={id} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[14px] font-semibold">{info.label}</span>
            <Tag tone={status.tone}>{status.text}</Tag>
          </div>
          <div className="mt-0.5 truncate text-[12px] text-muted">{agent ? viaText(agent) : info.plan}</div>
        </div>
      </div>
      {agent?.problem ? <p className="text-[12px] text-warn">{agent.problem}</p> : null}
      {agent && id === "claude-code" && claudeUpdateNote(agent.version) ? <p className="text-[12px] text-muted" data-testid="subscription-update-note">{claudeUpdateNote(agent.version)}</p> : null}
      {agent?.limits?.length ? <UsageBars windows={agent.limits} label={info.label} /> : null}
      {agent ? (
        <div className="flex flex-wrap gap-1" aria-label={`${info.label} models`}>
          {(full ? agent.models : agent.models.slice(0, 6)).map((row) => (
            <button
              key={row.id}
              type="button"
              title={modelFacts(row) || row.id}
              onClick={() => setModel(row.id)}
              aria-pressed={row.id === model}
              className={cx(
                "rounded-full border px-2 py-0.5 text-[11.5px] transition-colors",
                row.id === model ? "border-accent bg-[var(--accent-soft)] text-ink" : "border-line text-muted hover:border-line-strong hover:text-ink",
              )}
            >
              {row.label}
            </button>
          ))}
          {!full && agent.models.length > 6 ? <span className="px-1 py-0.5 text-[11.5px] text-faint">+{agent.models.length - 6} more in the tier pickers</span> : null}
          {facts ? <p className="w-full px-0.5 text-[11.5px] text-faint" data-testid="subscription-model-facts">{chosen!.label}: {facts}</p> : null}
        </div>
      ) : app ? (
        <p className="flex items-center gap-1 text-[12px] text-muted" data-testid="subscription-app-found">
          {AGENT_APP_INFO[app].name} found. Set up {AGENT_APP_INFO[app].setsUp}.
          <InfoTip text={SET_UP_INFO[app](computer?.name ?? "your computer")} />
        </p>
      ) : (
        <p className="text-[12px] text-muted">Needs {info.program}.</p>
      )}
      {full ? <p className="text-[12px] text-faint">Works with {info.plan}.</p> : null}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11.5px] text-faint">{using.length ? `In use: ${using.join(", ")}` : ""}</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {!agent && id === "antigravity" ? (
            // Antigravity has nothing to install by hand: Sign in installs Google's agent, then opens Google's sign-in.
            <button type="button" className="btn py-0.5 text-[12px]" onClick={onSignIn} disabled={signingIn || !computer?.online || !computer.ready} data-testid="antigravity-install">
              <LogIn size={11} aria-hidden /> {signingIn ? "Setting up…" : "Install and sign in"}
            </button>
          ) : !agent && app ? (
            <button type="button" className="btn-primary py-0.5 text-[12px]" onClick={onSetUp} disabled={settingUp || !onSetUp || !computer?.online || !computer.ready} data-testid="subscription-set-up">
              <Download size={11} aria-hidden /> {settingUp ? "Setting up…" : "Set up"}
            </button>
          ) : !agent ? (
            <a className="btn py-0.5 text-[12px]" href={info.install.url} target="_blank" rel="noreferrer">
              {info.install.label} <ExternalLink size={11} aria-hidden />
            </a>
          ) : agent.signedIn !== true ? (
            <button type="button" className={agent.signedIn === false ? "btn-primary py-0.5 text-[12px]" : "btn py-0.5 text-[12px]"} onClick={onSignIn} disabled={signingIn || !computer?.online || !computer.ready}>
              <LogIn size={11} aria-hidden /> {signingIn ? "Opening…" : "Sign in"}
            </button>
          ) : null}
          {agent ? (
            <button
              type="button"
              className={agent.signedIn === false ? "btn py-0.5 text-[12px]" : "btn-primary py-0.5 text-[12px]"}
              disabled={!usable}
              onClick={() => patch({ models: Object.fromEntries(TIER_IDS.map((tier) => [tier, { provider: id, model, effort: "default", ...(settings.models[tier].context === "long_context" ? { context: "default" } : {}) }])) })}
            >
              {using.length === TIER_IDS.length && TIER_IDS.every((tier) => settings.models[tier].model === model) ? <Check size={11} aria-hidden /> : null} Use for everything
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * The person's own AI subscriptions, first among the ways to power the assistant (docs/30 §8).
 * They run on the person's computer with the vendor's own sign-in; Ensemble never pays for them
 * and never sees the sign-in.
 */
export function SubscriptionsCard({ settings, patch }: { settings: Settings; patch: Patch }) {
  const toast = useToast();
  const client = useQueryClient();
  const [busyUntil, setBusyUntil] = useState(0);
  const fast = busyUntil > Date.now();
  const view = useSubscriptions(fast);
  useEffect(() => {
    if (!busyUntil) return;
    const timer = setTimeout(() => setBusyUntil(0), Math.max(0, busyUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [busyUntil]);
  const computer = activeComputer(view.data);
  const check = useMutation({
    mutationFn: () => api.checkSubscriptions(computer!.id),
    onSuccess: () => {
      setBusyUntil(Date.now() + 45_000);
      void client.invalidateQueries({ queryKey: ["subscriptions"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const signIn = useMutation({
    mutationFn: (agent: SubscriptionProvider) => api.signInSubscription(computer!.id, agent),
    onSuccess: (result) => {
      toast(result.message, { tone: "ok" });
      setBusyUntil(Date.now() + 6 * 60_000);
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const setUp = useMutation({
    mutationFn: (agent: SubscriptionProvider) => api.setUpSubscription(computer!.id, agent),
    onSuccess: (result) => {
      toast(result.message, { tone: "ok" });
      // The vendor's download and install come before the sign-in.
      setBusyUntil(Date.now() + 20 * 60_000);
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const computers = view.data?.computers ?? [];
  const location = useSettingsLocation();
  const appOf = (id: SubscriptionProvider) => (computer ? appWithoutAgent(id, computer.agents, computer.apps) : null);
  // Agents found there, and those whose app is there without them.
  const found = computer ? SUBSCRIPTION_PROVIDERS.filter((id) => computer.agents.some((row) => row.id === id) || appOf(id)) : [];
  const tile = (id: SubscriptionProvider, full = false) => (
    <SubscriptionTile
      key={id}
      id={id}
      agent={computer?.agents.find((row) => row.id === id) ?? null}
      computer={computer}
      settings={settings}
      patch={patch}
      signingIn={signIn.isPending && signIn.variables === id}
      onSignIn={() => signIn.mutate(id)}
      app={appOf(id)}
      settingUp={setUp.isPending && setUp.variables === id}
      onSetUp={() => setUp.mutate(id)}
      full={full}
    />
  );
  const checkButton = computer ? (
    <button type="button" className="btn shrink-0" onClick={() => check.mutate()} disabled={check.isPending || !computer.online || !computer.ready} title="Look for subscriptions on this computer again">
      {check.isPending ? <Spinner /> : <RefreshCw size={14} aria-hidden />} Check again
    </button>
  ) : null;
  return (
    <div className="rounded-xl border border-line bg-panel p-4" data-testid="subscriptions-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-[14.5px] font-semibold" data-jump-label="Your AI subscriptions">
            Your AI subscriptions
            <InfoTip text="Use the Claude, ChatGPT, Cursor or Copilot plan you already pay for. It runs on your own computer with your own sign-in, so the assistant, @ensemble on pages and the rest of Ensemble's AI cost you nothing extra here." />
          </h3>
          <p className="mt-0.5 text-[12.5px] text-muted">Plans you already pay for, on your own computer.</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {checkButton}
          <button type="button" className="btn shrink-0" aria-haspopup="dialog" onClick={() => navigateSettings({ dialog: "subscriptions" })} data-testid="subscriptions-manage">
            Manage subscriptions
          </button>
        </div>
      </div>
      {view.isLoading ? <Skeleton className="mt-4 h-24 rounded-xl" /> : null}
      {view.error ? <p className="mt-3 text-[12.5px] text-warn">{(view.error as Error).message}</p> : null}
      {view.data && !computers.length ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-line-strong p-4" data-testid="subscriptions-no-computer">
          <div className="flex min-w-0 items-start gap-3">
            <Laptop size={18} className="mt-0.5 shrink-0 text-muted" aria-hidden />
            <div className="min-w-0 text-[12.5px] text-muted">
              <div className="text-[13.5px] font-medium text-ink">Connect your computer first</div>
              Install Ensemble on the computer that has the Claude or ChatGPT app and sign in with this account. Its subscriptions then show up here.
            </div>
          </div>
          <ConnectComputerButton className="btn-primary" />
        </div>
      ) : null}
      {computer ? (
        <>
          <ComputerLine computer={computer} computers={computers} settings={settings} patch={patch} />
          {found.length ? (
            <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2" data-testid="subscriptions-grid">
              {found.map((id) => tile(id))}
            </div>
          ) : computer.online && computer.ready ? (
            <p className="mt-3 text-[12.5px] text-muted" data-testid="subscriptions-none-found">
              None found on {computer.name} yet. Manage subscriptions shows every plan Ensemble can use and how to add it.
            </p>
          ) : null}
        </>
      ) : null}
      <SubscriptionsDialog
        open={location.dialog === "subscriptions"}
        onClose={() => navigateSettings({ dialog: null })}
        computer={computer}
        tile={(id) => tile(id, true)}
        checkButton={checkButton}
        header={computer ? <ComputerLine computer={computer} computers={computers} settings={settings} patch={patch} /> : null}
      />
    </div>
  );
}

/** Which computer runs the subscriptions, whether it is online, and why it cannot run them yet. */
function ComputerLine({ computer, computers, settings, patch }: { computer: SubscriptionComputer; computers: SubscriptionComputer[]; settings: Settings; patch: Patch }) {
  return (
    <>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[12.5px]">
        <span className="text-muted">Runs on</span>
        {computers.length > 1 ? (
          <select
            className="field py-1 text-[12.5px]"
            aria-label="Computer that runs your subscriptions"
            value={settings.models.computer ?? ""}
            onChange={(event) => patch({ models: { computer: event.target.value || null } })}
          >
            <option value="">The computer online most recently</option>
            {computers.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
                {row.online ? "" : " (offline)"}
              </option>
            ))}
          </select>
        ) : null}
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-raised px-2 py-0.5">
          <span className={cx("size-1.5 rounded-full", computer.online ? "bg-ok" : "bg-line-strong")} aria-hidden />
          {computer.name}
          <span className="text-faint">{computer.online ? "online" : computer.lastSeenAt ? `last seen ${relative(computer.lastSeenAt)}` : "offline"}</span>
        </span>
      </div>
      {!computer.online ? (
        <p className="mt-2 text-[12.5px] text-warn">{computer.name} is offline. Open Ensemble on it (the desktop app, or <code>ensemble</code> in a terminal) so the assistant can use your subscriptions.</p>
      ) : !computer.ready ? (
        <p className="mt-2 text-[12.5px] text-warn">Update Ensemble on {computer.name} to use your subscriptions (the CLI 0.3.10 or the desktop app 0.3.7, or newer).</p>
      ) : null}
    </>
  );
}
