"use client";

import { Link } from "@node/lib/nav";
import { useRouter } from "@node/lib/nav";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Globe, Inbox, LogOut, Plug, Repeat, Search, SquareTerminal } from "lucide-react";
import { api } from "@node/lib/api";
import { ENSEMBLE_LINKS } from "@node/lib/config";
import { liveDevices } from "@node/lib/ensemble";
import { useBootstrap, useDevices, useOwnerSettings, useSaveOwnerSettings } from "@node/lib/hooks";
import { askBeforeBrowsing, ensembleWeb, needsInEnsemble } from "@node/lib/owner-settings";
import { toast, toastError } from "@node/lib/toast";
import { ComputerList, DeviceList, PairComputer } from "@node/components/connect-computer";
import { useEmbedded, useSharedSurfaces } from "@node/lib/embed-client";
import { AppearanceSettings } from "@node/components/appearance-settings";
import { CreditsMeter } from "@node/components/credits";
import { PersonAvatar } from "@node/components/node-avatar";
import { Button, External, InfoTip, Spinner, Switch } from "@node/components/ui";
import { ContentSkeleton } from "@node/components/motion/skeletons";

/**
 * Whether a node asks before it opens a website for the first time (Ensemble's `node.askBeforeBrowsing`,
 * off by default): public pages open without asking, sign-ins always ask on their card.
 */
function BrowsingSetting() {
  const settings = useOwnerSettings();
  const save = useSaveOwnerSettings();
  const value = askBeforeBrowsing(settings.data);
  if (settings.isLoading) return <Spinner />;
  if (settings.error) return <p className="text-sm text-danger">{settings.error.message}</p>;
  const change = (next: boolean) =>
    save.mutate(
      { node: { askBeforeBrowsing: next } },
      {
        onSuccess: (saved) => {
          if (askBeforeBrowsing(saved) !== next) toastError(new Error("Ensemble did not keep this setting. Update Ensemble, then try again."));
          else toast(next ? "Saved: your nodes ask before opening a new website." : "Saved: your nodes open public websites without asking.", "ok");
        },
        onError: toastError,
      },
    );
  return (
    <Switch
      label="Ask before a node opens a new website"
      hint={value === null ? "Your Ensemble does not offer this yet." : value ? "On: the first visit to each new website asks you in the chat, on a card." : "Off: your nodes open and read public websites without asking. Signing in to a site always asks."}
      checked={value === true}
      disabled={value === null || save.isPending}
      onChange={change}
    />
  );
}

/**
 * Ensemble's own web search and page reading for your nodes (Ensemble's `node.ensembleWeb`), a beta off by default:
 * off, your nodes search and read with their agent's own web tools on your subscription.
 */
function EnsembleWebSetting() {
  const settings = useOwnerSettings();
  const save = useSaveOwnerSettings();
  const value = ensembleWeb(settings.data);
  if (settings.isLoading) return <Spinner />;
  if (settings.error) return <p className="text-sm text-danger">{settings.error.message}</p>;
  const change = (next: boolean) =>
    save.mutate(
      { node: { ensembleWeb: next } },
      {
        onSuccess: (saved) => {
          if (ensembleWeb(saved) !== next) toastError(new Error("Ensemble did not keep this setting. Update Ensemble, then try again."));
          else toast(next ? "Saved: your nodes also use Ensemble's web search and reading (beta)." : "Saved: your nodes search and read the web with their agent's own tools.", "ok");
        },
        onError: toastError,
      },
    );
  return (
    <Switch
      label="Ensemble web search and reading (beta)"
      hint={
        value === null
          ? "Your Ensemble does not offer this yet."
          : value
            ? "On: your nodes also search and read the web with Ensemble's own tools, in your computer's browser and Ensemble's search. In beta: a search engine may pause it for a while."
            : "Off: your nodes search and read the web with their agent's own web tools (Claude Code, Codex, GitHub Copilot, Cursor, OpenCode), on your subscription; other agents keep Ensemble's search for now. A node whose agent has no web tools says so."
      }
      checked={value === true}
      disabled={value === null || save.isPending}
      onChange={change}
    />
  );
}

/**
 * Whether the requests your nodes' agent sessions raise also wait in Ensemble's Needs me and bell
 * (Ensemble's `node.needsInEnsemble`, on by default). Either way they are asked here, in the chat; while
 * its chat is open in front of you, one waits there a minute first. A request answered, expired or stopped
 * anywhere leaves everywhere at once.
 */
function NeedsSetting() {
  const settings = useOwnerSettings();
  const save = useSaveOwnerSettings();
  const value = needsInEnsemble(settings.data);
  if (settings.isLoading) return <Spinner />;
  if (settings.error) return <p className="text-sm text-danger">{settings.error.message}</p>;
  const change = (next: boolean) =>
    save.mutate(
      { node: { needsInEnsemble: next } },
      {
        onSuccess: (saved) => {
          if (needsInEnsemble(saved) !== next) toastError(new Error("Ensemble did not keep this setting. Update Ensemble, then try again."));
          else toast(next ? "Saved: your nodes' requests also wait in Ensemble's Needs me." : "Saved: your nodes' requests stay in their chats.", "ok");
        },
        onError: toastError,
      },
    );
  return (
    <Switch
      label="Show my nodes' requests in Ensemble"
      hint={value === null ? "Your Ensemble does not offer this yet." : value ? "On: they also wait in Ensemble's Needs me." : "Off: your nodes ask only in their chats."}
      info="A question or permission a node's session asks is always asked in its chat. On, it also waits in Ensemble's Needs me and bell, and can be answered there; while you have its chat open, it waits a minute in the chat first. Answered, expired or stopped anywhere, it leaves everywhere at once."
      checked={value !== false}
      disabled={value === null || save.isPending}
      onChange={change}
    />
  );
}

export default function SettingsPage() {
  const boot = useBootstrap();
  const devices = useDevices();
  const client = useQueryClient();
  const router = useRouter();
  // Inside Ensemble, its own Settings has the account, credits and sign-out: Node keeps only its own settings.
  const embedded = useEmbedded();
  const sharedSurfaces = useSharedSurfaces();
  if (!boot.data) {
    return <ContentSkeleton />;
  }
  const { me, computers, credits } = boot.data;
  const signOut = async () => {
    await api("/api/auth/logout", { body: {} }).catch(() => undefined);
    client.clear();
    router.replace("/login");
  };
  const list = liveDevices(devices.data ?? []);
  const places: Array<[string, string, typeof Plug, string]> = [
    ["/routines", "Routines", Repeat, "Work your nodes do on a schedule, on a change or when a webhook calls"],
    ["/sessions", "Sessions", SquareTerminal, "Your coding agents' sessions, and which node manages each"],
    ["/connections", "Connections", Plug, "The apps your nodes can read, the same as in Ensemble"],
    ["/requests", "Requests to join", Inbox, "Rooms other people asked you to join"],
    ["/search", "Search", Search, "Every conversation you are in"],
  ];
  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className={`mx-auto max-w-3xl ${sharedSurfaces ? "space-y-6 px-1 py-1 sm:px-3" : "space-y-8 px-4 py-8 md:px-8"}`}>
        <h1 className="text-2xl font-semibold">{sharedSurfaces ? "Nodes" : "Settings"}</h1>

        {embedded ? null : <section className="space-y-3 card-frame p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <PersonAvatar name={me.name || me.email} size={44} />
              <div>
                <div className="font-medium">{me.name || "Your account"}</div>
                <div className="text-sm text-muted">{me.email}</div>
              </div>
            </div>
            <External href={ENSEMBLE_LINKS.account} icon className="text-sm link-quiet">
              Ensemble account
            </External>
          </div>
          <div className="flex items-center gap-1 text-xs text-muted">One account across Ensemble <InfoTip text="Your connections, computers, run profiles and credits are shared. Manage your name, password and sign-in methods in Ensemble." /></div>
        </section>}

        <AppearanceSettings />

        {embedded ? null : <section className="space-y-3 card-frame p-5">
          <h2 className="font-semibold">Credits</h2>
          <CreditsMeter credits={credits} />
          <External href={ENSEMBLE_LINKS.metrics} icon className="text-sm link-quiet">
            Usage by model and purpose
          </External>
        </section>}

        <nav className="overflow-hidden card-frame" aria-label="More settings">
          {places.filter(([href]) => !sharedSurfaces || href !== "/routines").map(([href, label, Icon, hint]) => (
            <Link key={href} href={href} className="flex items-center gap-3 border-b border-line px-5 py-3 last:border-b-0 hover:bg-raised/60">
              <Icon size={18} className="shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{label}</span>
                <span className="block truncate text-xs text-muted">{hint}</span>
              </span>
              <ChevronRight size={16} className="text-muted" />
            </Link>
          ))}
        </nav>

        <section id="computers" className="scroll-mt-6 space-y-3">
          <div>
            <h2 className="font-semibold">Computers</h2>
            <p className="mt-1 text-sm text-muted">Your nodes run your own coding agents (Claude Code, Codex, GitHub Copilot and the rest) on these computers, with your own subscriptions, inside the folders each one shares. Nothing runs on Ensemble&apos;s servers.</p>
          </div>
          {devices.isLoading ? (
            <div className="flex justify-center py-4 text-muted">
              <Spinner />
            </div>
          ) : devices.error ? (
            <ComputerList computers={computers} />
          ) : (
            <DeviceList devices={list} />
          )}
          <PairComputer paired={list.length > 0 || computers.length > 0} />
          <div className="card-frame p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <Globe size={16} className="text-muted" aria-hidden /> Browsing
            </h3>
            <div className="space-y-4">
              <BrowsingSetting />
              <EnsembleWebSetting />
            </div>
          </div>
        </section>

        {embedded ? <section className="card-frame p-5" aria-label="Requests"><NeedsSetting /></section> : <section className="space-y-2 card-frame p-5 text-sm">
          <h2 className="font-semibold">In Ensemble</h2>
          <p className="text-muted">Your nodes use the same workspace, write policy, run profiles and connected apps as the Ensemble assistant.</p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {(
              [
                ["Assistant and write policy", ENSEMBLE_LINKS.assistant],
                ["Run profiles", ENSEMBLE_LINKS.runProfiles],
                ["Models and API keys", ENSEMBLE_LINKS.models],
                ["Board", ENSEMBLE_LINKS.board],
              ] as const
            ).map(([label, href]) => (
              <External key={href} href={href} icon className="link-quiet">
                {label}
              </External>
            ))}
          </div>
          <div className="border-t border-line pt-3">
            <NeedsSetting />
          </div>
        </section>}

        {embedded ? null : <>
          <Button tone="ghost" onClick={() => void signOut()}>
            <LogOut size={16} /> Sign out
          </Button>
          <p className="text-xs text-muted">Signing out here signs you out of Ensemble in this browser too: it is one account.</p>
        </>}
      </div>
    </div>
  );
}
