"use client";

import { Link } from "@node/lib/nav";
import { useRouter } from "@node/lib/nav";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Download, FileText, FolderOpen, Gauge, Image as ImageIcon, NotebookText, Pause, Pin, Play, Repeat, ShieldCheck, SquareTerminal, Trash2, UserRound } from "lucide-react";
import { browserModeMemory, nodePermissionMode, PERMISSION_MODES, permissionModePatch, type PermissionMode } from "@node/lib/agent-permission";
import { api, ApiError } from "@node/lib/api";
import { CLI_COMMAND, ENSEMBLE_LINKS } from "@node/lib/config";
import { liveDevices } from "@node/lib/ensemble";
import { evidenceItems } from "@node/lib/evidence";
import { handleProblem, refusedField } from "@node/lib/crew";
import { keys, useBootstrap, useDevices, useMemories, useNodeCaptures, useOwnerSettings, useRoutines } from "@node/lib/hooks";
import { memoryGroups } from "@node/lib/memory";
import { runProfileFor, runProfileLine } from "@node/lib/owner-settings";
import { toast, toastError } from "@node/lib/toast";
import { useSharedSurfaces } from "@node/lib/embed-client";
import type { Avatar, NodeFull, Room } from "@node/lib/types";
import { ModelPicker, useModelSummary } from "./model-picker";
import { ModelLogo } from "./model-logo";
import { HandleInput } from "./handle-input";
import { RoleInput } from "./role-input";
import { roleHint } from "@node/lib/roles";
import { AppearancePicker, nodeTint } from "./node-avatar";
import { NodeCompanion } from "./node-companion";
import { NodeMemories } from "./node-memory";
import { EvidenceGallery } from "./chat/evidence";
import { PinsList, pinAuthors } from "./chat/pins";
import { NodeRoutines } from "./routines";
import { Button, External, Field, Input, Notice, Pill, Segmented, SettingsGroup, SettingsLink, SettingsSection, Spinner, Switch, Textarea, useDrawerGuard } from "./ui";

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** One choice of a setting: its name, and what it means under it. */
function Choice({ name, checked, onChange, title, hint }: { name: string; checked: boolean; onChange: () => void; title: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-[13.5px] leading-5">
      <input type="radio" name={name} checked={checked} onChange={onChange} className="mt-[3px] accent-[rgb(var(--accent))]" />
      <span className="min-w-0">
        <span className="block font-medium">{title}</span>
        <span className="block text-[12.5px] text-muted">{sentence(hint)}</span>
      </span>
    </label>
  );
}

/** The node's own screenshots and videos on my computers, newest first; held ones wait on their card. */
function NodeCaptures({ node }: { node: NodeFull }) {
  const captures = useNodeCaptures(node.id);
  const [all, setAll] = useState(false);
  const items = useMemo(() => evidenceItems(captures.data), [captures.data]);
  if (captures.isLoading) return <Spinner />;
  if (captures.error) return <p className="text-sm text-danger">{captures.error.message}</p>;
  if (!items.length) return <p className="text-sm text-muted">Nothing yet.</p>;
  const shown = all ? items : items.slice(0, 9);
  return (
    <div className="space-y-2">
      <EvidenceGallery items={shown} label={`${node.name}'s captures`} />
      {items.length > shown.length ? (
        <button type="button" onClick={() => setAll(true)} className="text-xs link-quiet">
          Show all {items.length}
        </button>
      ) : null}
    </div>
  );
}

/** Which run profile the node's agent sessions use when a message names none, and what that profile runs. */
function AgentSessions({ node }: { node: NodeFull }) {
  const settings = useOwnerSettings();
  if (!settings.data) return null;
  const profile = runProfileFor(settings.data, node.runProfileId);
  return (
    <p className="flex items-start gap-2 rounded-xl bg-ink/[.035] px-3 py-2 text-xs leading-5 text-muted" data-run-profile={profile.id}>
      <SquareTerminal size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden />
      <span className="min-w-0">
        Agent sessions use: <span className="font-medium text-ink">{profile.name}</span> ({runProfileLine(profile)}), unless your message names another agent or model.{" "}
        <External href={ENSEMBLE_LINKS.runProfiles} icon className="whitespace-nowrap link-quiet">
          Run profiles
        </External>
      </span>
    </p>
  );
}

/** The nine rows, in the order the phone app shows them (spec §8.2), in three unlabelled groups. */
type SectionId = "profile" | "instructions" | "model" | "thinking" | "permissions" | "routines" | "captures" | "memory" | "pins";
const TITLES: Record<SectionId, string> = {
  profile: "Profile",
  instructions: "Instructions",
  model: "Model",
  thinking: "Thinking",
  permissions: "Permissions",
  routines: "Routines",
  captures: "Captures",
  memory: "Memory",
  pins: "Pinned messages",
};
const THINKING = [{ id: "low", label: "Low · fast" }, { id: "medium", label: "Medium" }, { id: "high", label: "High" }] as const;

/** Helpers a node may have working at once: 4 unless its owner changes it; 0 is no limit. */
const HELPER_COUNTS = [1, 2, 4, 6, 8, 12, 16];

const count = (n: number | undefined) => (n === undefined ? null : n === 0 ? "None" : String(n));

/**
 * Everything about one node, as a list: Profile, Instructions; Model, Thinking, Permissions; Routines,
 * Captures, Memory, Pinned messages. Each row says what it is set to and opens its section; Back returns.
 * Under the list: Pause or Resume, Export chat and Delete. `room` is the node's direct chat (its pins).
 */
export function NodeSettings({ node, room, onExport, onJump }: { node: NodeFull; room?: Room; onExport?: () => void; onJump?: (messageId: string) => void }) {
  const embedded = useSharedSurfaces();
  const client = useQueryClient();
  const [section, setSection] = useState<SectionId | null>(null);
  const opener = useRef<SectionId | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const [name, setName] = useState(node.name);
  const [slug, setSlug] = useState(node.slug);
  const [role, setRole] = useState(node.role);
  const [charter, setCharter] = useState(node.charter);
  const [avatar, setAvatar] = useState<Avatar>(node.avatar);
  // Profile and Instructions are drafts of their own, each with its own Save and its own error.
  const [profileError, setProfileError] = useState<string | null>(null);
  const [charterError, setCharterError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{ name?: string; slug?: string }>({});
  const [busy, setBusy] = useState<string | null>(null);
  const devices = useDevices();
  const boot = useBootstrap();
  const routines = useRoutines(!embedded);
  const captures = useNodeCaptures(node.id);
  const memories = useMemories(node.id);
  const model = useModelSummary({ provider: node.provider, model: node.model });
  const sharedRooms = node.autonomy?.sharedRooms ?? "ask";
  const computerFiles = node.autonomy?.computerFiles === true;
  const computerWork = node.autonomy?.computerWork ?? "auto";
  const createNodes = node.autonomy?.createNodes ?? "ask";
  const helpers = typeof node.autonomy?.helpers === "number" ? node.autonomy.helpers : 4;
  // The node's own record first (every surface reads it), then this browser's copy, then Review only.
  const [permissionMode, setPermissionMode] = useState<PermissionMode>(() => nodePermissionMode(node, browserModeMemory()));
  useEffect(() => {
    setPermissionMode(nodePermissionMode(node, browserModeMemory()));
  }, [node]);
  const helperCounts = [...new Set([...HELPER_COUNTS, ...(helpers > 0 ? [helpers] : [])])].sort((a, b) => a - b);
  const paused = node.status === "paused";
  const folders = liveDevices(devices.data ?? []).flatMap((device) => device.folders.map((folder) => `${folder} (${device.name})`));
  const handle = slug.trim();
  const otherHandles = useMemo(() => new Set((boot.data?.nodes ?? []).filter((row) => row.id !== node.id).map((row) => row.slug)), [boot.data?.nodes, node.id]);
  const slugProblem = handle !== node.slug ? handleProblem(handle, otherHandles) : null;
  const profileDirty = name.trim() !== node.name || handle !== node.slug || role.trim() !== node.role || JSON.stringify(avatar) !== JSON.stringify(node.avatar);
  const charterDirty = charter !== node.charter;
  useEffect(() => setFieldError({}), [name, slug]);
  // A change saved elsewhere (another tab, the phone) replaces a draft that was not edited here.
  const last = useRef(node);
  useEffect(() => {
    const before = last.current;
    last.current = node;
    if (before === node) return;
    setName((value) => (value === before.name ? node.name : value));
    setSlug((value) => (value === before.slug ? node.slug : value));
    setRole((value) => (value === before.role ? node.role : value));
    setCharter((value) => (value === before.charter ? node.charter : value));
    setAvatar((value) => (JSON.stringify(value) === JSON.stringify(before.avatar) ? node.avatar : value));
  }, [node]);
  // Unsaved edits are marked on their rows; closing the drawer asks before it drops them.
  const unsaved = [profileDirty ? "profile" : null, charterDirty ? "instructions" : null].filter(Boolean).join(" and ");
  const discardOk = () => !unsaved || confirm(`Discard your unsaved changes to ${node.name}'s ${unsaved}?`);
  useDrawerGuard(unsaved ? discardOk : null);
  // Back puts focus on the row that opened the section.
  useEffect(() => {
    if (section || !opener.current) return;
    list.current?.querySelector<HTMLElement>(`[data-settings-row="${opener.current}"]`)?.focus({ preventScroll: false });
    opener.current = null;
  }, [section]);

  const open = (id: SectionId) => {
    opener.current = id;
    setSection(id);
  };
  const back = () => setSection(null);
  const refresh = () => client.invalidateQueries({ queryKey: keys.bootstrap });

  const saveProfile = async () => {
    setProfileError(null);
    if (slugProblem) return setFieldError({ slug: slugProblem });
    setBusy("profile");
    try {
      await api(`/api/node/nodes/${node.id}`, {
        method: "PATCH",
        body: { name: name.trim(), role: role.trim(), avatar, ...(handle !== node.slug ? { slug: handle } : {}) },
      });
      await refresh();
      toast("Saved.", "ok");
    } catch (failure) {
      const field = failure instanceof ApiError ? refusedField(failure.status, failure.message) : null;
      if (field) setFieldError({ [field]: (failure as Error).message });
      else setProfileError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(null);
    }
  };

  const saveCharter = async () => {
    setCharterError(null);
    setBusy("charter");
    try {
      await api(`/api/node/nodes/${node.id}`, { method: "PATCH", body: { charter } });
      await refresh();
      toast("Saved.", "ok");
    } catch (failure) {
      setCharterError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(null);
    }
  };

  /** The model and what the node may do save as soon as they change. Whether it saved. */
  const change = async (body: Record<string, unknown>, done: string): Promise<boolean> => {
    try {
      await api(`/api/node/nodes/${node.id}`, { method: "PATCH", body });
      await refresh();
      toast(done, "ok");
      return true;
    } catch (failure) {
      toastError(failure);
      return false;
    }
  };

  /** The permission mode shows at once (radio, row, this browser's copy, an open chat) and goes back if the save fails. */
  const chooseMode = async (next: PermissionMode) => {
    const before = permissionMode;
    if (next === before) return;
    setPermissionMode(next);
    const patch = permissionModePatch(node.id, next, browserModeMemory());
    if (await change({ autonomy: { ...node.autonomy, ...patch.autonomy } }, "Permission mode saved.")) return;
    setPermissionMode(before);
    permissionModePatch(node.id, before, browserModeMemory());
  };

  const togglePause = async () => {
    setBusy("pause");
    await change({ status: paused ? "active" : "paused" }, paused ? `${node.name} is back.` : `${node.name} is paused and stopped what it was doing.`);
    setBusy(null);
  };

  const unsavedMark = <span className="text-warn">Unsaved</span>;

  if (section === "profile") return (
    <SettingsSection title={TITLES.profile} onBack={back}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" error={fieldError.name}>
          <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} />
        </Field>
        <Field label="Handle" error={fieldError.slug ?? slugProblem} hint="How you @mention it.">
          <HandleInput value={slug} onValue={setSlug} invalid={Boolean(fieldError.slug ?? slugProblem)} aria-label="Handle" />
        </Field>
      </div>
      <Field label="Role" hint={roleHint(boot.data?.roles, role)}>
        <RoleInput roles={boot.data?.roles} value={role} onChange={(event) => setRole(event.target.value)} />
      </Field>
      <Field label="Appearance" group>
        <AppearancePicker value={avatar} onChange={setAvatar} />
      </Field>
      {profileError ? <Notice tone="error">{profileError}</Notice> : null}
      <Button onClick={() => void saveProfile()} busy={busy === "profile"} disabled={!profileDirty || !name.trim() || !role.trim() || Boolean(slugProblem)}>
        Save
      </Button>
    </SettingsSection>
  );

  if (section === "instructions") return (
    <SettingsSection title={TITLES.instructions} hint="Private guidelines for this node: how it works, what it should care about." onBack={back}>
      <Textarea value={charter} onChange={(event) => setCharter(event.target.value)} rows={12} maxLength={8000} aria-label="Instructions" />
      {charterError ? <Notice tone="error">{charterError}</Notice> : null}
      <Button onClick={() => void saveCharter()} busy={busy === "charter"} disabled={!charterDirty}>
        Save
      </Button>
    </SettingsSection>
  );

  if (section === "model") return (
    <SettingsSection title={TITLES.model} hint="The model this node thinks and talks with. The coding agents it runs on your computer use their own models, from your run profile unless you name one." onBack={back}>
      <ModelPicker value={{ provider: node.provider, model: node.model }} onChange={(next) => void change({ provider: next.provider, model: next.model }, "Model saved.")} />
      <AgentSessions node={node} />
    </SettingsSection>
  );

  if (section === "thinking") return (
    <SettingsSection title={TITLES.thinking} hint="Low answers fastest and is enough for most of what a node does: the hard work runs in your coding agents. Models without a thinking setting ignore it." onBack={back}>
      <Segmented label="Thinking" value={node.effort ?? "low"} onChange={(effort) => void change({ effort }, "Thinking saved.")} options={THINKING} />
    </SettingsSection>
  );

  if (section === "permissions") return (
    <SettingsSection title={TITLES.permissions} hint="These save as soon as you change them." onBack={back}>
      <Field label="Permission mode" group hint="How this node treats a tool call and a decision. Review only is the default, including for a node that has never chosen. The chat's model chip changes it too.">
        <div className="flex flex-col gap-2.5" role="radiogroup" aria-label="Permission mode">
          {PERMISSION_MODES.map((option) => (
            <Choice
              key={option.id}
              name={`permission-mode-${node.id}`}
              checked={permissionMode === option.id}
              onChange={() => void chooseMode(option.id)}
              title={option.title}
              hint={option.hint}
            />
          ))}
        </div>
      </Field>
      <div className="border-t border-line" />
      <Field label="Work on your computer" group hint="Requests from other people in a room always wait for you.">
        <div className="flex flex-col gap-2.5">
          <Choice name={`work-${node.id}`} checked={computerWork === "auto"} onChange={() => void change({ autonomy: { computerWork: "auto" } }, "Saved: it starts work when you ask.")} title="When I ask" hint="it runs your coding agents (Claude Code, Codex, Copilot…) on your computer right away, and you can stop it any time." />
          <Choice name={`work-${node.id}`} checked={computerWork === "ask"} onChange={() => void change({ autonomy: { computerWork: "ask" } }, "Saved: it asks you before starting work.")} title="Ask me first" hint="each new piece of work waits for your approval card." />
        </div>
      </Field>
      <div className="border-t border-line" />
      <Switch
        label="Read-only file access"
        hint="Read-only, in shared folders and private chats only."
        checked={computerFiles}
        onChange={(next) => void change({ autonomy: { computerFiles: next } }, next ? `${node.name} may read your shared folders now.` : `${node.name} no longer reads files on your computer.`)}
        info={
          <>
            Off by default. When on, {node.name} may look at files on your paired computer: read-only, and only inside the folders that computer shares with Ensemble, in chats with just you. It never reads keys, secrets or <code className="rounded bg-raised px-1">.git</code>. The computer must allow it: run <code className="rounded bg-raised px-1">{CLI_COMMAND} browse on</code> there.
          </>
        }
      />
      {computerFiles ? (
        <p className="flex items-start gap-2 rounded-xl bg-ink/[.035] px-3 py-2 text-xs leading-5 text-muted">
          <FolderOpen size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden />
          <span>
            {folders.length ? `Shared now: ${folders.join(", ")}.` : devices.isLoading ? "Looking for your computers…" : "No paired computer shares a folder yet."}{" "}
            <Link href="/settings#computers" className="link-quiet">
              Computers
            </Link>
          </span>
        </p>
      ) : null}
      <div className="border-t border-line" />
      <Field label="Posting in shared rooms" group>
        <div className="flex flex-col gap-2.5">
          <Choice name={`rooms-${node.id}`} checked={sharedRooms === "ask"} onChange={() => void change({ autonomy: { sharedRooms: "ask" } }, "Saved: it asks you before posting.")} title="Ask me first" hint="you approve every message it sends for you in a room with other people." />
          <Choice name={`rooms-${node.id}`} checked={sharedRooms === "auto"} onChange={() => void change({ autonomy: { sharedRooms: "auto" } }, "Saved: it posts on its own.")} title="Post on its own" hint="changes to your workspace and computer still wait for you." />
        </div>
      </Field>
      <div className="border-t border-line" />
      <Field label="New nodes and crews" group>
        <div className="flex flex-col gap-2.5">
          <Choice name={`create-${node.id}`} checked={createNodes === "ask"} onChange={() => void change({ autonomy: { createNodes: "ask" } }, "Saved: it proposes new nodes and crews on a card.")} title="Ask me first" hint="it proposes a node or a crew on a card, and you make it or discard it." />
          <Choice name={`create-${node.id}`} checked={createNodes === "auto"} onChange={() => void change({ autonomy: { createNodes: "auto" } }, "Saved: it makes nodes and crews on its own.")} title="Make them on its own" hint="it makes the nodes and crews it needs, and tells you." />
        </div>
      </Field>
      <div className="border-t border-line" />
      <Field label="Helpers at once" hint="Temporary helpers it may have working at the same time. Your account allows twice this in all.">
        <select
          value={helpers}
          onChange={(event) => {
            const next = Number(event.target.value);
            void change({ autonomy: { helpers: next } }, next ? `Saved: up to ${next} helper${next === 1 ? "" : "s"} at once.` : "Saved: no limit on helpers.");
          }}
          className="w-full rounded-lg border border-line bg-raised/50 px-2.5 py-2 text-sm text-ink outline-none transition focus:border-ink/30 sm:w-48"
        >
          {helperCounts.map((option) => (
            <option key={option} value={option}>
              {option === 4 ? "4 (the default)" : String(option)}
            </option>
          ))}
          <option value={0}>No limit</option>
        </select>
      </Field>
    </SettingsSection>
  );

  if (section === "routines") return (
    <SettingsSection title={TITLES.routines} hint={`Work ${node.name} does on its own: on a schedule, when something changes in Ensemble, or when a webhook calls.`} onBack={back}>
      <NodeRoutines node={node} />
    </SettingsSection>
  );

  if (section === "captures") return (
    <SettingsSection title={TITLES.captures} hint={`Screenshots and videos ${node.name} took on your computers. One that may show something private waits on a card in its chat until you check it.`} onBack={back}>
      <NodeCaptures node={node} />
    </SettingsSection>
  );

  if (section === "memory") return (
    <SettingsSection title={TITLES.memory} hint={`What ${node.name} remembers between chats. Pinned ones first.`} onBack={back}>
      <NodeMemories nodeId={node.id} />
    </SettingsSection>
  );

  if (section === "pins" && room) return (
    <SettingsSection title={TITLES.pins} hint="Both of you see these. Choose one to go to it in the chat." onBack={back}>
      <PinsList room={room} who={pinAuthors(room, boot.data?.me.id ?? "", boot.data?.nodes)} onJump={(messageId) => { if (discardOk()) onJump?.(messageId); }} />
    </SettingsSection>
  );

  const instructions = node.charter.split("\n").map((line) => line.trim()).find(Boolean);
  const routineCount = routines.data ? routines.data.filter((row) => row.nodeId === node.id).length : undefined;
  const captureCount = captures.data ? evidenceItems(captures.data).length : undefined;
  const memoryCount = memories.data ? memoryGroups(memories.data).live.length : undefined;
  return (
    <div ref={list} className="space-y-4" style={nodeTint(node.avatar)}>
      <div className="flex flex-col items-center gap-2 pb-1 pt-2 text-center">
        <NodeCompanion node={node} size={72} profile />
        <div className="min-w-0 max-w-full">
          <div className="node-ink truncate text-[17px] font-semibold tracking-[-0.01em]">{node.name}</div>
          <div className="truncate text-[13px] text-faint">@{node.slug}{node.role ? ` · ${node.role}` : ""}</div>
        </div>
        {paused ? <Pill tone="warn">Paused</Pill> : null}
      </div>
      <SettingsGroup>
        <SettingsLink section="profile" icon={<UserRound size={16} />} label={TITLES.profile} value={profileDirty ? unsavedMark : `@${node.slug}${node.role ? ` · ${node.role}` : ""}`} onClick={() => open("profile")} />
        <SettingsLink section="instructions" icon={<FileText size={16} />} label={TITLES.instructions} value={charterDirty ? unsavedMark : (instructions ?? "None yet")} onClick={() => open("instructions")} />
      </SettingsGroup>
      <SettingsGroup>
        <SettingsLink section="model" icon={<ModelLogo model={model.model} provider={model.provider} size={16} decorative />} label={TITLES.model} value={`${model.name} · ${model.where}`} onClick={() => open("model")} />
        <SettingsLink section="thinking" icon={<Gauge size={16} />} label={TITLES.thinking} value={THINKING.find((row) => row.id === (node.effort ?? "low"))?.label} onClick={() => open("thinking")} />
        <SettingsLink section="permissions" icon={<ShieldCheck size={16} />} label={TITLES.permissions} value={PERMISSION_MODES.find((row) => row.id === permissionMode)?.title} onClick={() => open("permissions")} />
      </SettingsGroup>
      <SettingsGroup>
        {embedded ? null : <SettingsLink section="routines" icon={<Repeat size={16} />} label={TITLES.routines} value={count(routineCount)} onClick={() => open("routines")} />}
        <SettingsLink section="captures" icon={<ImageIcon size={16} />} label={TITLES.captures} value={count(captureCount)} onClick={() => open("captures")} />
        <SettingsLink section="memory" icon={<NotebookText size={16} />} label={TITLES.memory} value={count(memoryCount)} onClick={() => open("memory")} />
        {room ? <SettingsLink section="pins" icon={<Pin size={16} />} label={TITLES.pins} value={count(room.pinned.length)} onClick={() => open("pins")} /> : null}
      </SettingsGroup>
      <div className="flex flex-wrap gap-2 pt-1">
        <Button tone={paused ? "primary" : "ghost"} busy={busy === "pause"} onClick={() => void togglePause()}>
          {paused ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />} {paused ? "Resume" : "Pause"}
        </Button>
        {onExport ? <Button tone="ghost" onClick={onExport}><Download size={16} aria-hidden /> Export chat</Button> : null}
        <Button
          tone="danger"
          onClick={() => {
            if (!confirm(`Delete ${node.name}? Its direct chat and memory go too.`)) return;
            void api(`/api/node/nodes/${node.id}`, { method: "DELETE" })
              .then(async () => {
                await refresh();
                router.replace("/chat");
              })
              .catch(toastError);
          }}
        >
          <Trash2 size={16} aria-hidden /> Delete node
        </Button>
      </div>
      <p className="text-xs leading-5 text-faint">{paused ? `Paused: ${node.name} is not doing anything. A message from you, here or anywhere you mention it, wakes it again.` : "Pause stops everything it is doing, including its work on your computer, and it tells you what it stopped."}</p>
    </div>
  );
}

