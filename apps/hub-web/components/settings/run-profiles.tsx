"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronRight, FolderOpen, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CLOUD_OFFERS, isCloudAgent, MAX_RUN_PROFILES, runPlaceProblem, type RunProfile, type Settings, type TeamChoice } from "@ensemble/shared-types";
import { confirmAction } from "@/components/ask-dialog";
import { api } from "@/lib/api";
import { agentFields, canAddProfile, defaultProfile, newProfileId, profileAgent, profileSummary, quickProfile, removeProfile } from "@/lib/run-profiles";
import { desktopShell } from "@/lib/desktop-param";
import { TEAM_OFF, teamIsOn, teamToSend } from "@/lib/roles";
import { profileTeamBlock, type TeamBlock } from "@/lib/team-assign";
import { useHostCode, useModuleOn } from "@/lib/use-module";
import { AgentPicker, TuningPicker, agentOptions, modelOf, type PickerAgent } from "../agent/agent-picker";
import { TeamPicker, useTeamRoles } from "../agent/team-picker";
import { ToolsPicker } from "../agent/tools-picker";
import { SkillsPicker } from "../agent/skills-picker";
import { InfoTip, SectionCard, Toggle, cx } from "../ui";
import { activeComputer } from "./subscriptions";
import { FolderPicker } from "../code/folder-picker";

type Props = { settings: Settings; patch: (value: Record<string, unknown>) => void };

const MODES: Array<{ id: RunProfile["mode"]; label: string }> = [
  { id: "ask", label: "Ask" },
  { id: "review", label: "Review only" },
  { id: "unattended", label: "Run unattended" },
];

const GIT: Array<{ id: RunProfile["delivery"]; label: string }> = [
  { id: "push", label: "No limits" },
  { id: "commit", label: "Commit" },
  { id: "local", label: "Local only" },
];

function Choice<T extends string>({ value, options, onChange, label }: { value: T; options: Array<{ id: T; label: string }>; onChange: (value: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="thinking-levels">
      {options.map((option) => (
        <button key={option.id} type="button" role="radio" aria-checked={value === option.id} onClick={() => onChange(option.id)} className={cx("thinking-level", value === option.id && "is-on")}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** One profile's main choices, edited in place: who does the work, where, the mode, git and safety. */
function ProfileEditor({ profile, onChange }: { profile: RunProfile; onChange: (next: RunProfile) => void }) {
  const catalog = useQuery({ queryKey: ["models"], queryFn: api.models, staleTime: 5 * 60_000 });
  const subscriptions = useQuery({ queryKey: ["subscriptions"], queryFn: api.subscriptions, staleTime: 30_000 });
  const devices = useQuery({ queryKey: ["devices"], queryFn: api.devices, staleTime: 30_000 });
  const [pickingFolder, setPickingFolder] = useState(false);
  const hostCode = useHostCode() === true;
  const device = devices.data?.devices.find((row) => row.id === profile.deviceId) ?? null;
  const computer = profile.deviceId ? subscriptions.data?.computers.find((row) => row.id === profile.deviceId) ?? null : activeComputer(subscriptions.data);
  const agents = agentOptions({ catalog: catalog.data, computer });
  const choice = profileAgent(profile);
  const set = (fields: Partial<RunProfile>) => onChange({ ...profile, ...fields });
  // The agent's own cloud (docs/43), for an agent whose vendor has one: its computer only starts it.
  const cloudEngine = isCloudAgent(profile.engine) ? profile.engine : null;
  const inCloud = Boolean(cloudEngine && profile.target === "cloud");
  return (
    <div className="mt-2 space-y-3 rounded-lg border border-line bg-raised p-3 text-[12.5px]" data-testid="profile-editor">
      <div>
        <div className="mb-1 font-medium text-muted">Agent</div>
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <AgentPicker label={`${profile.name}: agent and model`} agents={agents} value={choice} auto={{ text: "uses Settings → Models for the task's complexity", choice: null }} onChange={(next) => { const fields = agentFields(next); set(isCloudAgent(fields.engine) ? fields : { ...fields, target: undefined, cloud: undefined }); }} />
          </div>
          {choice ? <TuningPicker label={`${profile.name}: thinking and context`} value={choice} model={modelOf(agents, choice)} onChange={(next) => set(agentFields(next))} /> : null}
        </div>
      </div>
      {devices.data ? (
        <label className="block">
          <span className="mb-1 flex items-center gap-1.5 font-medium text-muted">Runs on <InfoTip text="Changing the computer clears its folder choice. Choose where it works again on that computer." /></span>
          <select aria-label={`${profile.name}: runs on`} className="field w-full" value={profile.deviceId ?? ""} onChange={(event) => { setPickingFolder(false); set({ deviceId: event.target.value || null, place: { kind: "checkout" } }); }}>
            <option value="">{devices.data.serverRunner ? "This computer" : "A paired computer that is online"}</option>
            {profile.deviceId && !device ? <option value={profile.deviceId}>Computer no longer paired</option> : null}
            {devices.data.devices.map((device) => (
              <option key={device.id} value={device.id}>
                {device.name}{device.online ? "" : " (offline)"}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {cloudEngine ? (
        <div>
          <div className="mb-1 flex items-center gap-1.5 font-medium text-muted">
            Runs in <InfoTip text={`${CLOUD_OFFERS[cloudEngine].name} runs on your plan in the vendor's cloud. The computer above starts it and syncs it; it keeps going when that computer is off. ${CLOUD_OFFERS[cloudEngine].tuning} ${CLOUD_OFFERS[cloudEngine].usage}`} />
          </div>
          <Choice
            label={`${profile.name}: runs in`}
            value={inCloud ? "cloud" : "computer"}
            options={[{ id: "computer", label: "The computer" }, { id: "cloud", label: CLOUD_OFFERS[cloudEngine].name }]}
            onChange={(where) => set(where === "cloud" ? { target: "cloud", pullRequest: null } : { target: undefined, cloud: undefined })}
          />
          {inCloud && cloudEngine === "codex" ? (
            <input
              aria-label={`${profile.name}: Codex environment`}
              className="field mt-2 w-full"
              value={profile.cloud?.environment ?? ""}
              placeholder="Codex environment: matches the repository when empty"
              onChange={(event) => set({ cloud: { ...profile.cloud, environment: event.target.value || undefined } })}
            />
          ) : null}
          {inCloud && cloudEngine === "cursor-agent" ? (
            <label className="mt-2 flex items-center gap-2">
              <Toggle checked={profile.cloud?.pullRequest !== false} onChange={(pullRequest) => set({ cloud: { ...profile.cloud, pullRequest } })} label={`${profile.name}: open a pull request`} /> Open a pull request when it finishes
            </label>
          ) : null}
        </div>
      ) : null}
      <div>
        <div className="mb-1 font-medium text-muted">Where it works</div>
        <Choice label={`${profile.name}: where it works`} value={profile.place?.kind ?? "checkout"} options={[{ id: "checkout", label: "Its own checkout" }, { id: "folder", label: device ? `A folder on ${device.name}` : "A folder on this computer" }]} onChange={(kind) => {
          if (kind === "checkout") set({ place: { kind } });
          else setPickingFolder(true);
        }} />
        {profile.place?.kind === "folder" || pickingFolder ? (
          <div className="mt-2 flex gap-2">
            {device ? (
              <select aria-label={`${profile.name}: shared folder`} className="field min-w-0 flex-1" value={profile.place?.kind === "folder" ? profile.place.label : ""} onChange={(event) => set({ place: { kind: "folder", label: event.target.value } })}>
                <option value="" disabled>Choose a shared folder</option>
                {profile.place?.kind === "folder" && !device.folders.includes(profile.place.label) ? <option value={profile.place.label}>{profile.place.label} (not shared)</option> : null}
                {device.folders.map((label) => <option key={label} value={label}>{label}</option>)}
              </select>
            ) : <span className="min-w-0 flex-1 truncate py-2 font-mono text-muted">{profile.place?.kind === "folder" ? profile.place.path ?? profile.place.label : "Choose a computer first"}</span>}
            <button type="button" className="btn shrink-0" disabled={profile.deviceId ? !device?.online : !hostCode} onClick={() => setPickingFolder(true)}><FolderOpen size={13} /> Choose…</button>
          </div>
        ) : null}
        <FolderPicker
          open={pickingFolder && (profile.deviceId ? Boolean(device?.online) : hostCode)}
          onClose={() => setPickingFolder(false)}
          target={device ? { kind: "device", deviceId: device.id } : { kind: "local" }}
          computerName={device?.name ?? "this computer"}
          title="Choose where it works"
          action="Choose"
          share={device !== null}
          onPick={(folder) => {
            set({ place: { kind: "folder", label: folder.label ?? folder.name, path: folder.path } });
            setPickingFolder(false);
          }}
        />
      </div>
      {inCloud ? null : (
        <>
      <div>
        <div className="mb-1 font-medium text-muted">Mode</div>
        <Choice label={`${profile.name}: mode`} value={profile.mode} options={MODES} onChange={(mode) => set({ mode })} />
      </div>
      <div>
        <div className="mb-1 font-medium text-muted">Git</div>
        <Choice label={`${profile.name}: git`} value={profile.delivery} options={GIT} onChange={(delivery) => set({ delivery, pullRequest: null })} />
      </div>
        </>
      )}
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {inCloud ? null : (
          <>
            <label className="flex items-center gap-2">
              <Toggle checked={profile.sandbox} onChange={(sandbox) => set({ sandbox })} label={`${profile.name}: sandbox`} /> Sandbox
            </label>
            <label className="flex items-center gap-2">
              <Toggle checked={profile.network} onChange={(network) => set({ network })} label={`${profile.name}: internet`} /> Internet
            </label>
          </>
        )}
        <label className="flex items-center gap-2">
          <Toggle checked={profile.markDone} onChange={(markDone) => set({ markDone })} label={`${profile.name}: move to Done`} /> Move the task to Done
        </label>
      </div>
      {inCloud ? null : (
        <>
          <div>
            <div className="mb-1 font-medium text-muted">Connected-app tools</div>
            <ToolsPicker scope="profile" variant="field" value={profile.toolsOff ?? []} onChange={(toolsOff) => set({ toolsOff: toolsOff.length ? toolsOff : undefined })} />
          </div>
          <div>
            <div className="mb-1 font-medium text-muted">Skills for Code threads</div>
            <SkillsPicker scope="profile" variant="field" value={profile.skills ?? null} onChange={(skills) => set({ skills: skills ?? undefined })} />
          </div>
          <ProfileTeam
            profile={profile}
            agents={agents}
            computer={device?.name ?? null}
            blocked={devices.data ? profileTeamBlock(profile, { computer: device ? { name: device.name, capabilities: device.capabilities } : null, local: desktopShell() && devices.data.serverRunner }) : null}
            onChange={(team) => set({ team })}
          />
          <SecretNames profile={profile} onChange={(secrets) => set({ secrets: secrets.length ? secrets : undefined })} />
        </>
      )}
      <p className="text-[11.5px] text-faint">Branches, pull requests, instructions and limits are in Assign to agent → More options; save them there with “Save to”.</p>
    </div>
  );
}

/**
 * The team runs with this profile start with (Assign's Team row and Quick assign); none without roles or in a space
 * shared with you. Off, with the reason, for a profile whose team cannot work as saved (lib/team-assign.ts).
 */
function ProfileTeam({ profile, agents, computer, blocked, onChange }: { profile: RunProfile; agents: PickerAgent[]; computer: string | null; blocked: TeamBlock | null; onChange: (team: TeamChoice | undefined) => void }) {
  const roles = useTeamRoles();
  if (!roles.length) return null;
  return (
    <div data-testid="profile-team">
      <div className="mb-1 font-medium text-muted">Team</div>
      <TeamPicker scope="profile" variant="field" value={profile.team ?? TEAM_OFF} onChange={(next) => onChange(teamIsOn(next, roles) ? teamToSend(next, roles) : undefined)} roles={roles} agents={agents} computer={computer} blocked={blocked} />
    </div>
  );
}

/** The saved secrets a run with this profile may have on the computer, by name (docs/35 §8.7). */
function SecretNames({ profile, onChange }: { profile: RunProfile; onChange: (names: string[]) => void }) {
  const saved = (profile.secrets ?? []).join(", ");
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const commit = () => {
    const names = [...new Set(text.split(/[\s,]+/).map((name) => name.trim().toUpperCase()).filter((name) => /^[A-Z][A-Z0-9_]{1,63}$/.test(name)))].slice(0, 20);
    setText(names.join(", "));
    if (names.join(", ") !== saved) onChange(names);
  };
  return (
    <label className="block">
      <span className="mb-1 flex items-center gap-1 font-medium text-muted">Secrets these runs may have<InfoTip text="Names of secrets saved on the computer (the ensemble secrets command). Listed: a run gets only these. Empty: the computer decides, every saved secret in its compatibility mode and none in named mode." /></span>
      <input className="field w-full font-mono" aria-label={`${profile.name}: secrets`} value={text} placeholder="STRIPE_KEY, NPM_TOKEN" spellCheck={false} onChange={(event) => setText(event.target.value)} onBlur={commit} />
    </label>
  );
}

/** The saved run profiles: up to three, one the default. Each is edited here or in Assign to agent. */
export function RunProfilesSection({ settings, patch }: Props) {
  const on = useModuleOn("workspace");
  const devices = useQuery({ queryKey: ["devices"], queryFn: api.devices, staleTime: 30_000, enabled: on });
  const [renaming, setRenaming] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (renaming) field.current?.select();
  }, [renaming]);
  if (!on) return null;
  const saved = settings.runProfiles;
  const chosen = defaultProfile(saved, settings.defaultRunProfileId, quickProfile(settings.orchestration));
  const rename = (id: string) => {
    const next = name.trim().slice(0, 40);
    if (next) patch({ runProfiles: saved.map((row) => (row.id === id ? { ...row, name: next } : row)) });
    setRenaming(null);
  };
  const update = (next: RunProfile) => patch({ runProfiles: saved.map((row) => (row.id === next.id ? next : row)) });
  const create = () => {
    const base = saved.length ? chosen : quickProfile(settings.orchestration);
    const taken = new Set(saved.map((row) => row.name));
    let label = saved.length ? `Profile ${saved.length + 1}` : "My default";
    for (let index = saved.length + 2; taken.has(label); index += 1) label = `Profile ${index}`;
    const profile: RunProfile = { ...base, id: newProfileId(), name: label };
    patch({ runProfiles: [...saved, profile], ...(saved.length ? {} : { defaultRunProfileId: profile.id }) });
    setOpen(profile.id);
  };
  const remove = async (profile: RunProfile) => {
    if (!(await confirmAction({ title: `Delete the “${profile.name}” profile?`, body: "Runs that already used it are not changed.", confirm: "Delete", danger: true }))) return;
    const list = removeProfile(saved, profile.id);
    patch({ runProfiles: list, ...(chosen.id === profile.id ? { defaultRunProfileId: list[0]?.id ?? null } : {}) });
  };
  return (
    <SectionCard title="Run profiles" info={`Up to ${MAX_RUN_PROFILES} saved ways to run a task. Quick assign and the assistant use the starred default.`}>
      {saved.length ? (
        <ul className="divide-y divide-[var(--line)]" role="radiogroup" aria-label="Default run profile">
          {saved.map((profile) => {
            const isDefault = profile.id === chosen.id;
            const computer = devices.data?.devices.find((row) => row.id === profile.deviceId) ?? null;
            const problem = devices.data ? runPlaceProblem(profile.place, profile.deviceId, computer) : null;
            return (
              <li key={profile.id} className="py-2.5">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isDefault}
                    aria-label={isDefault ? `“${profile.name}” is the default` : `Make “${profile.name}” the default`}
                    title={isDefault ? "The default profile" : "Make this the default"}
                    onClick={() => !isDefault && patch({ defaultRunProfileId: profile.id })}
                    className={cx("grid h-7 w-7 shrink-0 place-items-center rounded-full transition-colors", isDefault ? "text-accent" : "text-faint hover:text-ink")}
                  >
                    <Star size={15} className={isDefault ? "fill-current" : undefined} />
                  </button>
                  <div className="min-w-0 flex-1">
                    {renaming === profile.id ? (
                      <form
                        onSubmit={(event) => {
                          event.preventDefault();
                          rename(profile.id);
                        }}
                      >
                        <input
                          ref={field}
                          value={name}
                          onChange={(event) => setName(event.target.value)}
                          onBlur={() => rename(profile.id)}
                          onKeyDown={(event) => event.key === "Escape" && (event.stopPropagation(), setRenaming(null))}
                          maxLength={40}
                          aria-label="Profile name"
                          className="field h-8 w-full max-w-[16rem] py-0 text-[13px]"
                        />
                      </form>
                    ) : (
                      <button type="button" className="flex items-center gap-2 text-left text-[13.5px] font-medium text-ink" aria-expanded={open === profile.id} onClick={() => setOpen(open === profile.id ? null : profile.id)}>
                        <ChevronRight size={13} className={cx("shrink-0 text-faint transition-transform", open === profile.id && "rotate-90")} />
                        {profile.name}
                        {isDefault ? <span className="rounded-full bg-[var(--accent-soft)] px-2 py-px text-[11px] font-medium text-accent">Default</span> : null}
                      </button>
                    )}
                    <div className="truncate pl-[21px] text-[12px] text-muted">{profileSummary(profile, computer?.name)}</div>
                    {problem ? <div role="alert" className="pl-[21px] text-[12px] text-danger">{problem}</div> : null}
                    {devices.data && profile.deviceId && !computer ? (
                      <select aria-label={`${profile.name}: choose another computer`} className="field mt-1 w-full max-w-64" value="" onChange={(event) => {
                        if (!event.target.value) return;
                        update({ ...profile, deviceId: event.target.value, place: { kind: "checkout" } });
                        setOpen(profile.id);
                      }}>
                        <option value="" disabled>Choose computer</option>
                        {devices.data.devices.map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}
                      </select>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="btn-ghost h-7 px-1.5"
                    aria-label={`Rename “${profile.name}”`}
                    title="Rename"
                    onClick={() => {
                      setName(profile.name);
                      setRenaming(profile.id);
                    }}
                  >
                    <Pencil size={13} />
                  </button>
                  <button type="button" className="btn-ghost h-7 px-1.5" aria-label={`Delete “${profile.name}”`} title="Delete" onClick={() => void remove(profile)}>
                    <Trash2 size={13} />
                  </button>
                </div>
                {open === profile.id ? <ProfileEditor profile={profile} onChange={update} /> : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-[13px] text-muted">No saved profiles: Quick assign uses the built-in one ({profileSummary(chosen)}).</p>
      )}
      {canAddProfile(saved) ? (
        <button type="button" className="btn mt-3" onClick={create}>
          <Plus size={13} /> New profile
        </button>
      ) : (
        <p className="mt-3 text-[12px] text-faint">Three profiles saved. Delete one to make another.</p>
      )}
    </SectionCard>
  );
}
