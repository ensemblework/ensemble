"use client";

import { browser } from "../connectors/browser";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, Copy, ExternalLink, KeyRound, Plug, RefreshCw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { ModelProvider, Settings } from "@ensemble/shared-types";
import { api, type ApiTokenRecord, type Connection, type ConnectorApp } from "@/lib/api";
import { ToolsPicker } from "@/components/agent/tools-picker";
import { plural, relative } from "@/lib/format";
import { FetchGlyph } from "@/components/motion/slot";
import { confirmAction } from "@/components/ask-dialog";
import { useToast } from "../toast";
import { Dialog, SectionCard, SettingRow, Spinner, Tag, Toggle, cx } from "../ui";

export type Patch = (patch: Record<string, unknown>) => void;
type Props = { settings: Settings; patch: Patch };

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn py-0.5 text-[12px]"
      onClick={() => {
        void navigator.clipboard.writeText(text);
        setDone(true);
        window.setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check size={11} /> : <Copy size={11} />} {done ? "Copied" : label}
    </button>
  );
}

// ── model keys ─────────────────────────────────────────────────────────────

export const KEY_PROVIDERS: Array<{ id: ModelProvider; label: string; where: string; url: string; note?: string }> = [
  { id: "google", label: "Google Gemini", where: "Google AI Studio → Get API key", url: "https://aistudio.google.com/apikey", note: "Cheapest to start. Has a free tier." },
  { id: "openai", label: "OpenAI", where: "platform.openai.com → API keys", url: "https://platform.openai.com/api-keys" },
  { id: "anthropic", label: "Claude", where: "console.anthropic.com → API keys", url: "https://console.anthropic.com/settings/keys" },
  { id: "mistral", label: "Mistral", where: "console.mistral.ai → API keys", url: "https://console.mistral.ai/api-keys" },
  { id: "kimi", label: "Kimi", where: "platform.moonshot.ai → API keys", url: "https://platform.moonshot.ai/console/api-keys", note: "Moonshot’s API. The cheap model is moonshot-v1-8k." },
  { id: "qwen", label: "Qwen", where: "Alibaba Model Studio → API keys", url: "https://modelstudio.console.alibabacloud.com/", note: "DashScope international endpoint. The cheap model is qwen-flash." },
  { id: "openrouter", label: "OpenRouter", where: "openrouter.ai → Keys", url: "https://openrouter.ai/keys", note: "One key, many vendors." },
  {
    id: "copilot",
    label: "GitHub Copilot",
    where: "github.com → Fine-grained token with “Copilot requests”",
    url: "https://github.com/settings/personal-access-tokens/new?name=Ensemble&description=Ensemble%20chat%20through%20Copilot&user_copilot_requests=read",
    note: "Needs a Copilot plan. On GitHub, under Account permissions, set Copilot requests. Classic tokens (ghp_…) don’t work.",
  },
  { id: "cursor", label: "Cursor", where: "cursor.com → Dashboard → Integrations → API keys", url: "https://cursor.com/dashboard?tab=integrations", note: "For Assign to agent later. Cursor does not answer the Hub chat." },
];

export function ModelKeysCard({ compact = false }: { compact?: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const keys = useQuery({ queryKey: ["model-keys"], queryFn: api.modelKeys, retry: false });
  const [editing, setEditing] = useState<ModelProvider | null>(null);
  const [value, setValue] = useState("");
  const close = () => {
    setEditing(null);
    setValue("");
  };
  const save = useMutation({
    mutationFn: () => api.saveModelKey(editing!, value.trim()),
    onSuccess: (result) => {
      toast(`Key works, ${result.models} models available.`, { tone: "ok" });
      close();
      void client.invalidateQueries({ queryKey: ["model-keys"] });
      void client.invalidateQueries({ queryKey: ["models"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const remove = useMutation({
    mutationFn: (provider: string) => api.removeModelKey(provider),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["model-keys"] });
      void client.invalidateQueries({ queryKey: ["models"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  if (keys.error) {
    return <div className="rounded-md border border-warn/50 bg-panel px-3 py-2 text-[12.5px] text-muted">{(keys.error as Error).message}</div>;
  }
  const rows = compact ? KEY_PROVIDERS.slice(0, 3) : KEY_PROVIDERS;
  return (
    <div className="divide-y divide-[var(--line)]">
      {rows.map((provider) => {
        const key = keys.data?.credentials.find((row) => row.provider === provider.id);
        const open = editing === provider.id;
        return (
          <div key={provider.id} className="py-2.5" data-provider={provider.id}>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">
                  {provider.label}
                  {key?.source === "you" ? (
                    <Tag tone="green">your key {key.hint}</Tag>
                  ) : key?.source === "account" ? (
                    <Tag tone="green">your account's key {key.hint}</Tag>
                  ) : key?.source === "env" ? (
                    <Tag tone="blue">from server ({key.hint})</Tag>
                  ) : (
                    <Tag tone="gray">no key</Tag>
                  )}
                </div>
                <div className="text-[12px] text-muted">
                  {provider.note ? `${provider.note} ` : ""}
                  <a href={provider.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                    {provider.where} ↗
                  </a>
                </div>
              </div>
              {open ? null : (
                <div className="flex shrink-0 items-center gap-1.5">
                  {key?.source === "you" ? (
                    <button type="button" className="btn-ghost py-0.5 text-[12px]" onClick={() => remove.mutate(provider.id)} disabled={remove.isPending}>
                      <Trash2 size={11} /> Remove
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn py-0.5 text-[12px]"
                    aria-expanded={false}
                    onClick={() => {
                      setEditing(provider.id);
                      setValue("");
                    }}
                  >
                    <KeyRound size={11} /> {key?.source === "you" ? "Replace" : "Add key"}
                  </button>
                </div>
              )}
            </div>
            {open ? (
              <form
                className="mt-2 flex flex-wrap items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (value.trim() && !save.isPending) save.mutate();
                }}
              >
                <input
                  autoFocus
                  type="password"
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.stopPropagation();
                      event.nativeEvent.stopImmediatePropagation();
                      close();
                    }
                  }}
                  aria-label={`${provider.label} API key`}
                  placeholder="Paste the key"
                  autoComplete="off"
                  className="field min-w-0 flex-1 font-mono"
                />
                <button type="button" className="btn-ghost" onClick={close}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" disabled={!value.trim() || save.isPending}>
                  {save.isPending ? <Spinner size={12} /> : null} Check and save
                </button>
                <p className="w-full text-[12px] text-muted">Ensemble checks the key with {provider.label}, then stores it encrypted. It is never shown again.</p>
              </form>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

// ── other keys ─────────────────────────────────────────────────────────────

export function GitHubGitCard() {
  const toast = useToast();
  const client = useQueryClient();
  const current = useQuery({ queryKey: ["github-git"], queryFn: api.githubGit });
  const [token, setToken] = useState("");
  const save = useMutation({
    mutationFn: () => api.saveGithubGit(token.trim()),
    onSuccess: () => {
      setToken("");
      void client.invalidateQueries({ queryKey: ["github-git"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  return (
    <div className="mt-4 rounded-lg border border-line bg-panel px-3 py-3">
      <div className="text-[13px] font-medium">GitHub token for private clones</div>
      <p className="mt-1 text-[12.5px] text-muted">
        For tasks set to “Use my git sign-in”. Stored encrypted. {current.data?.hint ? `Saved as ${current.data.hint}.` : "None saved."}
      </p>
      <div className="mt-2 flex gap-2">
        <input
          type="password"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          aria-label="GitHub token"
          placeholder="github_pat_…"
          className="field flex-1 font-mono"
        />
        <button type="button" className="btn-primary" disabled={token.trim().length < 8 || save.isPending} onClick={() => save.mutate()}>
          Save
        </button>
      </div>
    </div>
  );
}

// ── connections ────────────────────────────────────────────────────────────

export function AppSetup({ app, canEdit }: { app: ConnectorApp; canEdit: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const save = useMutation({
    mutationFn: () => api.saveConnectorApp(app.provider, { clientId, clientSecret }),
    onSuccess: () => {
      setOpen(false);
      void client.invalidateQueries({ queryKey: ["connector-apps"] });
      void client.invalidateQueries({ queryKey: ["connections"] });
      void client.invalidateQueries({ queryKey: ["connector-catalog"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const name = (app as ConnectorApp & { label?: string }).label ?? (app.provider === "google" ? "Google" : "GitHub");
  return (
    <>
      <button type="button" className="btn py-0.5 text-[12px]" onClick={() => setOpen(true)} disabled={!canEdit}>
        {app.provider === "google" ? (app.configured ? "Change Google setup" : "Set up once") : app.configured ? `Change ${name} app` : `Set up ${name} sign-in`}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={app.provider === "google" ? "Turn on Sign in with Google" : `One-time ${name} setup`} width={600}>
        <div className="space-y-3 p-4 text-[13px]">
          <p className="text-muted">
            {app.provider === "google"
              ? "You do this once, because you host Ensemble. After you save the client ID and secret, everyone else only sees Sign in with Google. They never open Google Cloud, and they never see these values."
              : `Whoever runs this Ensemble does this once. After that, everyone just presses Connect and approves ${name}'s consent screen. Nobody else sees these values.`}
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-[12.5px]">
            {app.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <div className="flex items-center gap-2 rounded-md bg-panel px-2 py-1.5 font-mono text-[12px]">
            <span className="min-w-0 flex-1 truncate">{app.redirectUri}</span>
            <CopyButton text={app.redirectUri} label="Copy redirect URI" />
          </div>
          {app.provider === "google" ? (
            <p className="rounded-md bg-panel px-2.5 py-2 text-[12.5px] text-muted">
              If Google says your Gmail is ineligible, Branding or Data Access is not saved yet. Save both, then add the test user again. Use the same Gmail shown in the top-right of Cloud Console.
            </p>
          ) : null}
          {app.console ? (
            <a href={app.console} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
              {app.provider === "google" ? "Open Google Auth Platform" : `Open the ${name} console`} <ExternalLink size={11} />
            </a>
          ) : null}
          <input value={clientId} onChange={(event) => setClientId(event.target.value)} placeholder="Client ID" className="field w-full font-mono" />
          <input value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} placeholder="Client secret" type="password" className="field w-full font-mono" />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn-primary" disabled={clientId.length < 8 || clientSecret.length < 8 || save.isPending} onClick={() => save.mutate()}>
              Save
            </button>
          </div>
        </div>
      </Dialog>
    </>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3.1l5.7-5.7C34.2 6.1 29.4 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.3-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 16 19 12 24 12c3.1 0 5.8 1.2 8 3.1l5.7-5.7C34.2 6.1 29.4 4 24 4 16.3 4 9.6 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 10-2 13.6-5.2l-6.3-5.3C29.3 35.1 26.8 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-1.1 3.2-3.5 5.7-6.6 7.1l6.3 5.3C37.4 38.4 44 33 44 24c0-1.2-.1-2.3-.4-3.5z" />
    </svg>
  );
}

export function SignInWithGoogle({ pending, onClick }: { pending: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      className="inline-flex h-10 items-center gap-3 rounded-md border border-[#747775] bg-white px-3 pr-4 text-[14px] font-medium text-[#1f1f1f] hover:bg-[#f8f9fa] disabled:cursor-not-allowed disabled:opacity-60"
    >
      <GoogleMark />
      {pending ? "Opening Google…" : "Sign in with Google"}
    </button>
  );
}

function GoogleAccountCard({
  mail,
  calendar,
  app,
  canEdit,
  settings,
  patch,
  pending,
  onConnect,
  onSync,
  onDisconnect,
}: {
  mail: Connection;
  calendar: Connection;
  app: ConnectorApp | undefined;
  canEdit: boolean;
  settings: Settings;
  patch: Patch;
  pending: boolean;
  onConnect: () => void;
  onSync: (id: string) => void;
  onDisconnect: () => void;
}) {
  const signedIn = mail.configured || calendar.configured;
  const account = mail.account ?? calendar.account;
  return (
    <div className="py-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[15px] font-medium">
            Gmail and Calendar
            {signedIn ? <Tag tone="green">{account ?? "signed in"}</Tag> : <Tag tone="orange">not connected</Tag>}
          </div>
          <p className="mt-1 max-w-xl text-[13px] text-muted">
            {signedIn
              ? "Ensemble can read your mail and calendar. It cannot send mail or change events."
              : "One sign-in covers both. Google will ask you to allow read-only access. Allow it, and you're done."}
          </p>
        </div>
        {signedIn ? (
          account && mail.accountSource === "you" ? (
            <button type="button" className="btn-ghost py-0.5 text-[12px]" onClick={onDisconnect}>
              Disconnect
            </button>
          ) : null
        ) : app?.configured ? (
          <SignInWithGoogle pending={pending} onClick={onConnect} />
        ) : canEdit && app ? (
          <AppSetup app={app} canEdit={canEdit} />
        ) : (
          <span className="max-w-[220px] text-right text-[12.5px] text-faint">Sign in with Google is not turned on yet.</span>
        )}
      </div>
      {!signedIn && canEdit && !app?.configured ? (
        <p className="mt-2 max-w-xl text-[12.5px] text-faint">
          People who use Ensemble only press Sign in with Google. That button shows up after you turn it on once.
        </p>
      ) : null}
      {signedIn ? (
        <div className="mt-3 divide-y divide-[var(--line)] rounded-md border border-line">
          {[mail, calendar].map((row) => {
            const enabled = settings.connections[row.id as keyof Settings["connections"]]?.enabled ?? false;
            return (
              <div key={row.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium">{row.label}</div>
                  <div className="text-[12px] text-faint">
                    {plural(row.itemCount, "item")} · {row.lastSyncAt ? `synced ${relative(row.lastSyncAt)}` : "not synced yet"}
                  </div>
                  {row.lastError && enabled ? <div className="text-[12px] text-[#ffb4ae]">{row.lastError}</div> : null}
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" className="btn py-0.5 text-[12px]" disabled={!enabled} onClick={() => onSync(row.id)}>
                    <RefreshCw size={11} /> Sync
                  </button>
                  <Toggle checked={enabled} onChange={(value) => patch({ connections: { [row.id]: { enabled: value } } })} label={`Read ${row.label}`} />
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function TokenConnect({ row }: { row: Connection }) {
  const client = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const save = useMutation({
    mutationFn: () => api.connectToken(row.provider!, token),
    onSuccess: (result) => {
      toast(`Connected as ${result.account}.`, { tone: "ok" });
      setOpen(false);
      setToken("");
      void client.invalidateQueries({ queryKey: ["connections"] });
      void client.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  return (
    <>
      <button type="button" className={cx(row.connect === "token" ? "btn-primary" : "btn", "py-0.5 text-[12px]")} onClick={() => setOpen(true)}>
        <KeyRound size={11} /> {row.connect === "token" ? `Connect ${row.label}` : "Paste a token"}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={`Connect ${row.label}`}>
        <div className="space-y-3 p-4 text-[13px]">
          <p className="text-muted">{row.setupHint}</p>
          <input autoFocus type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder="Paste the token" className="field w-full font-mono" />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn-primary" disabled={token.trim().length < 10 || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? <Spinner size={12} /> : null} Check and connect
            </button>
          </div>
        </div>
      </Dialog>
    </>
  );
}

export function ConnectionsPanel({ settings, patch, returnTo = "/settings?tab=connections" }: Props & { returnTo?: string }) {
  const client = useQueryClient();
  const toast = useToast();
  const connections = useQuery({ queryKey: ["connections"], queryFn: api.connections });
  const apps = useQuery({ queryKey: ["connector-apps"], queryFn: api.connectorApps });
  const sync = useMutation({
    mutationFn: (id: string) => api.syncConnection(id),
    onSuccess: (result) => {
      toast(result.message, { tone: result.ok ? "ok" : "error" });
      void client.invalidateQueries({ queryKey: ["connections"] });
      void client.invalidateQueries({ queryKey: ["tasks"] });
      void client.invalidateQueries({ queryKey: ["calendar"] });
    },
  });
  const connect = useMutation({
    mutationFn: async (provider: string) => browser.assign((await api.startConnect(provider, returnTo)).url),
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const disconnect = useMutation({
    mutationFn: (provider: string) => api.disconnect(provider),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["connections"] });
      void client.invalidateQueries({ queryKey: ["settings"] });
    },
  });
  if (connections.isLoading) return <Spinner />;
  const rows = connections.data?.connections ?? [];
  const mail = rows.find((row) => row.id === "gmail");
  const calendar = rows.find((row) => row.id === "google_calendar");
  const googleApp = apps.data?.apps.find((entry) => entry.provider === "google");
  const seen = new Set<string>();
  return (
    <div className="divide-y divide-[var(--line)]">
      {mail && calendar ? (
        <GoogleAccountCard
          mail={mail}
          calendar={calendar}
          app={googleApp}
          canEdit={apps.data?.canEdit ?? false}
          settings={settings}
          patch={patch}
          pending={connect.isPending && connect.variables === "google"}
          onConnect={() => connect.mutate("google")}
          onSync={(id) => sync.mutate(id)}
          onDisconnect={() => disconnect.mutate("google")}
        />
      ) : null}
      {rows.filter((row) => row.id !== "gmail" && row.id !== "google_calendar").map((row) => {
        const enabled = row.connect === "builtin" || (settings.connections[row.id as keyof Settings["connections"]]?.enabled ?? false);
        const app = apps.data?.apps.find((entry) => entry.provider === row.provider);
        const firstOfAccount = row.provider ? !seen.has(row.provider) : true;
        if (row.provider) seen.add(row.provider);
        return (
          <div key={row.id} className={cx("flex items-start justify-between gap-4 py-3", row.connect === "later" && "opacity-60")}>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">
                {row.label}
                {row.connect === "later" ? (
                  <Tag tone="gray">coming later</Tag>
                ) : row.connect === "builtin" ? (
                  <Tag tone="green">built in</Tag>
                ) : !row.configured ? (
                  <Tag tone="orange">not connected</Tag>
                ) : row.lastError && enabled ? (
                  <Tag tone="red">error</Tag>
                ) : (
                  <Tag tone="green">{row.account ? row.account : "connected"}{row.accountSource === "env" ? " · server token" : row.accountSource === "cli" ? " · gh CLI" : ""}</Tag>
                )}
              </div>
              <div className="text-[12.5px] text-muted">{row.description}</div>
              {row.configured && row.connect !== "builtin" ? (
                <div className="mt-0.5 text-[12px] text-faint">
                  {plural(row.itemCount, "item")} · {row.lastSyncAt ? `synced ${relative(row.lastSyncAt)}` : "not synced yet"}
                </div>
              ) : row.connect !== "builtin" && row.connect !== "later" ? (
                <div className="mt-0.5 text-[12px] text-faint">{row.setupHint}</div>
              ) : null}
              {row.lastError && enabled && row.configured ? <div className="mt-0.5 text-[12px] text-[#ffb4ae]">{row.lastError}</div> : null}
              {row.id === "slack" && row.configured ? (
                <input
                  defaultValue={row.scope}
                  onBlur={(event) => patch({ connections: { slack: { scope: event.target.value } } })}
                  placeholder="Channels to read besides DMs, e.g. #eng, #oncall"
                  className="field mt-1.5 w-full max-w-sm text-[12.5px]"
                />
              ) : null}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-2">
              {row.connect === "later" || row.connect === "builtin" ? null : row.configured ? (
                <div className="flex items-center gap-1.5">
                  <button type="button" className="btn py-0.5 text-[12px]" disabled={!enabled || sync.isPending} onClick={() => sync.mutate(row.id)}>
                    <FetchGlyph active={sync.isPending && sync.variables === row.id} slot="connector.sync" size={11} /> Sync
                  </button>
                  {firstOfAccount && row.accountSource === "you" ? (
                    <button type="button" className="btn-ghost py-0.5 text-[12px]" onClick={() => disconnect.mutate(row.provider!)}>
                      Disconnect
                    </button>
                  ) : null}
                </div>
              ) : firstOfAccount ? (
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {row.connect === "oauth" || row.connect === "oauth_or_token" ? (
                    app?.configured ? (
                      <button type="button" className="btn-primary py-0.5 text-[12px]" onClick={() => connect.mutate(row.provider!)}>
                        <Plug size={11} /> Connect GitHub
                      </button>
                    ) : app ? (
                      <AppSetup app={app} canEdit={apps.data?.canEdit ?? false} />
                    ) : null
                  ) : null}
                  {row.connect === "token" || row.connect === "oauth_or_token" ? <TokenConnect row={row} /> : null}
                </div>
              ) : (
                <span className="text-[12px] text-faint">Uses the {row.provider} sign-in above</span>
              )}
              {row.connect !== "later" && row.connect !== "builtin" && row.configured ? (
                <Toggle checked={enabled} onChange={(value) => patch({ connections: { [row.id]: { enabled: value } } })} label={`Read ${row.label}`} />
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── editors & agents (decision router) ─────────────────────────────────────

const TARGETS = [
  {
    id: "claude",
    label: "Claude Code and the Claude app",
    detail:
      "Permission prompts and multiple-choice questions (with their options and a typed answer) come to Needs me, while Claude's own window shows them too: answer in either, the first answer counts. Installs into ~/.claude/settings.json.",
  },
  { id: "codex", label: "Codex (CLI and the ChatGPT app)", detail: "Approval requests come to Needs me first; if nobody answers there, Codex asks you itself. Installs into ~/.codex/hooks.json; approve the hook once in Codex (Settings → Hooks, or /hooks)." },
  { id: "copilot-cli", label: "GitHub Copilot CLI", detail: "Tool calls ask Needs me before they run. Installs into ~/.copilot/hooks/ensemble.json." },
  { id: "cursor", label: "Cursor", detail: "Shell commands and MCP tool calls ask Needs me before they run. Installs into ~/.cursor/hooks.json." },
  { id: "vscode", label: "VS Code (GitHub Copilot agent)", detail: "Tool calls that change things ask Needs me. Installs .github/hooks/ensemble.json in the project you run it from." },
] as const;

/** On this computer, Ensemble installs the hook itself (VS Code's lives in each project, so it stays a command). */
const CONNECTABLE = TARGETS.filter((target) => target.id !== "vscode");

/** In Settings, `settings` and `patch` add the switch for finding skills; onboarding shows the card without it. */
export function EditorsSection({ settings, patch }: Partial<Props> = {}) {
  const client = useQueryClient();
  const toast = useToast();
  const setup = useQuery({ queryKey: ["editor-setup"], queryFn: api.editorSetup });
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: api.tokens });
  const rules = useQuery({ queryKey: ["decision-rules"], queryFn: api.decisionRules });
  const [fresh, setFresh] = useState<string | null>(null);
  const [routing, setRouting] = useState(() => typeof window !== "undefined" && window.location.hash === "#editors");
  const create = useMutation({
    mutationFn: () => api.createToken(`Editors · ${new Date().toLocaleDateString()}`),
    onSuccess: (result) => {
      setFresh(result.token);
      void client.invalidateQueries({ queryKey: ["tokens"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const revoke = useMutation({ mutationFn: api.revokeToken, onSuccess: () => client.invalidateQueries({ queryKey: ["tokens"] }) });
  // What an editor or AI app using this key may never use among the connected apps (assistant/tool-policy.ts).
  const restrict = useMutation({
    mutationFn: ({ id, toolsOff }: { id: string; toolsOff: string[] }) => api.setTokenToolsOff(id, toolsOff),
    onMutate: ({ id, toolsOff }) => client.setQueryData<{ tokens: ApiTokenRecord[] }>(["tokens"], (data) => (data ? { tokens: data.tokens.map((row) => (row.id === id ? { ...row, toolsOff } : row)) } : data)),
    onError: (error) => {
      toast((error as Error).message, { tone: "error" });
      void client.invalidateQueries({ queryKey: ["tokens"] });
    },
  });
  const connect = useMutation({
    mutationFn: ({ target, remove }: { target: string; remove?: boolean }) => api.connectEditor(target, remove),
    onSuccess: (result) => {
      toast(result.message.split("\n")[0] ?? "Done.");
      void client.invalidateQueries({ queryKey: ["editor-setup"] });
      void client.invalidateQueries({ queryKey: ["tokens"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const connected = setup.data?.connected ?? [];
  const dropRule = useMutation({ mutationFn: api.deleteDecisionRule, onSuccess: () => client.invalidateQueries({ queryKey: ["decision-rules"] }) });
  return (
    <SectionCard
      title="Editors & agents"
      info="Claude Code, Codex, Copilot, Cursor and other AI apps can read your Ensemble, and their “Allow this command?” prompts come to Needs me. A hook in the editor holds the tool call open and asks Ensemble; your answer goes back to that exact call. If Ensemble is closed or nobody answers in 10 minutes, the editor shows its own prompt. The hook never allows by itself."
      description="Let your AI apps read Ensemble and ask you from Needs me."
    >
      <SettingRow title="Connect an editor or AI app" description="A guide for each app and AI extension, with its key.">
        <Link href="/connect" className="btn-primary">
          <Plug size={12} /> Connect an editor
        </Link>
      </SettingRow>
      {settings && patch ? (
        <SettingRow
          title="Let editors find my skills"
          description="Editors load the skills that fit the task at hand."
          info="Editors connected to Ensemble get two tools: one finds your learned and library skills that fit what the agent is about to do and loads the best one or two, the other loads one by name. Through the Ensemble CLI they read the copy kept on your computer, so finding a skill does not ask Ensemble. Off, editors in this space get neither tool."
        >
          <Toggle checked={settings.skills.findInEditors} onChange={(value) => patch({ skills: { findInEditors: value } })} label="Let editors find my skills" />
        </SettingRow>
      ) : null}
      <div className="mt-1 border-t border-line pt-3">
        <button
          type="button"
          className="flex w-full items-center justify-between gap-3 text-left"
          aria-expanded={routing}
          aria-controls="editor-permission-routing"
          onClick={() => setRouting((value) => !value)}
        >
          <span>
            <span className="block text-[13.5px] font-medium">Answer permission prompts from Needs me</span>
            <span className="block text-[12.5px] text-muted">
              {(rules.data?.rules ?? []).length || (tokens.data?.tokens ?? []).some((token) => token.scope !== "device" && token.scope !== "bridge")
                ? `Set up${(rules.data?.rules ?? []).length ? ` · ${plural((rules.data?.rules ?? []).length, "standing answer")}` : ""}`
                : "Install a small hook in Claude Code, Codex, Copilot or Cursor."}
            </span>
          </span>
          <ChevronDown size={14} className={cx("shrink-0 text-muted transition-transform", routing && "rotate-180")} aria-hidden />
        </button>
      </div>
      {routing ? (
      <div id="editor-permission-routing" className="mt-2">
      <p className="mb-3 text-[12.5px] text-muted">Only tasks started through Ensemble come to Needs me; your other sessions keep their questions in their own app.</p>
      {setup.data?.local ? (
        <div className="mb-2 border-b border-line pb-2">
          {CONNECTABLE.map((target) => (
            <SettingRow key={target.id} title={target.label} description={target.detail}>
              {connected.includes(target.id) ? (
                <span className="flex items-center gap-2">
                  <Tag tone="green">Connected</Tag>
                  <button type="button" className="btn-ghost py-0 text-[12px]" disabled={connect.isPending} onClick={() => connect.mutate({ target: target.id, remove: true })}>
                    Disconnect
                  </button>
                </span>
              ) : (
                <button type="button" className="btn" disabled={connect.isPending} onClick={() => connect.mutate({ target: target.id })}>
                  Connect
                </button>
              )}
            </SettingRow>
          ))}
          <div className="text-[12px] text-muted">Connections for tasks on another computer are set up by Ensemble on that computer.</div>
        </div>
      ) : null}
      <SettingRow title="Personal token" description="Hooks use this to reach your Ensemble. Shown once; revoke it here any time.">
        <button type="button" className="btn" onClick={() => create.mutate()} disabled={create.isPending}>
          Create token
        </button>
      </SettingRow>
      {fresh ? (
        <div className="mb-2 flex items-center gap-2 rounded-md border border-accent/50 bg-panel px-2 py-1.5 font-mono text-[12px]">
          <span className="min-w-0 flex-1 truncate">{fresh}</span>
          <CopyButton text={fresh} />
        </div>
      ) : null}
      {(tokens.data?.tokens ?? []).filter((token) => token.scope !== "device").map((token) => (
        <div key={token.id} className="flex flex-wrap items-center gap-2 py-1 text-[12.5px]">
          <span>
            <span className="font-mono">{token.prefix}…</span> {token.name}{" "}
            {token.scope === "bridge" ? <Tag tone="blue">read-only</Tag> : null}{" "}
            <span className="text-faint">· {token.lastUsedAt ? `used ${relative(token.lastUsedAt)}` : "never used"}</span>
          </span>
          <span className="flex-1" />
          {token.scope === "bridge" && token.canUseApps ? (
            <ToolsPicker scope="app" variant="button" align="right" value={token.toolsOff ?? []} onChange={(toolsOff) => restrict.mutate({ id: token.id, toolsOff })} />
          ) : null}
          <button
            type="button"
            className="btn-ghost py-0 text-[12px]"
            onClick={() => void confirmAction({ title: token.name ? `Revoke the “${token.name}” token?` : "Revoke this token?", body: "Hooks and scripts that use it stop reaching your Ensemble.", confirm: "Revoke", danger: true }).then((yes) => yes && revoke.mutate(token.id))}
          >
            Revoke
          </button>
        </div>
      ))}
      <div className="mt-4 text-[13px] font-medium">Standing answers</div>
      {(rules.data?.rules ?? []).length === 0 ? (
        <div className="text-[12.5px] text-muted">None yet. “Allow for this session” and “Always allow” on Needs me create them.</div>
      ) : (
        (rules.data?.rules ?? []).map((rule) => (
          <div key={rule.id} className="flex items-center justify-between py-1 text-[12.5px]">
            <span>
              <Tag tone={rule.decision === "allow" ? "green" : "red"}>{rule.decision}</Tag> {rule.source} · {rule.toolName}{" "}
              <span className="font-mono">{rule.pattern === "*" ? "(any input)" : rule.pattern}</span> {rule.sessionId ? <span className="text-faint">· this session only</span> : null}
            </span>
            <button type="button" className="btn-ghost py-0 text-[12px]" onClick={() => dropRule.mutate(rule.id)}>
              Remove
            </button>
          </div>
        ))
      )}
      </div>
      ) : null}
    </SectionCard>
  );
}
