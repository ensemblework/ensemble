"use client";

import { useQueryClient } from "@tanstack/react-query";
import { catalogRole, catalogSkill, type CatalogSkill } from "@ensemble/skill-library";
import { ROLE_INSTRUCTIONS_MAX, skillKind, type AgentRolePatch, type AgentRoleSkill, type ReasoningEffort } from "@ensemble/shared-types";
import { ChevronRight, CornerDownRight, Ellipsis, Plus, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AgentPicker, TuningPicker, modelOf, type AgentChoice, type PickerAgent } from "@/components/agent/agent-picker";
import { ROLES_KEY } from "@/components/agent/team-picker";
import { useToast } from "@/components/toast";
import { InfoTip, Popover, Segmented, SettingRow, Spinner, Toggle, cx } from "@/components/ui";
import { api, type SkillSummary } from "@/lib/api";
import { plural } from "@/lib/format";
import { dropPending, usePendingSkills, type PendingSkill } from "@/lib/role-skill-adds";
import type { RoleRecord } from "@/lib/roles";
import { libraryName } from "../library";
import { useSkillList } from "../skill-data";
import { SAVE_DELAY_MS } from "../learned-skills";
import { moveInMenu } from "./menu-keys";
import { RoleSkillsPicker } from "./role-skills-picker";
import { takeNameFocus } from "./role-focus";

/** Longest name and one line the editor takes (the API allows a little more). */
const NAME_MAX = 60;
const SUMMARY_MAX = 160;

const TIPS = {
  skills: "The role gets these skills when it works: Learned and Library skills, or one from the catalog, which joins your Library. A skill that is off stays off.",
  runsOn: "Same as the lead: the thread's agent and model. A role whose agent is not on that computer fails its hand-off and says why; Ensemble never swaps in another model, except the backup you set below for when the agent is out of usage.",
  lead: "The Orchestrator is the lead's own role: in a team, the lead plans with its skills and instructions, and it is never handed work. Set an agent here and new team threads, and team assignments left to Auto, lead on it; you can still change it there. Where that agent is not on the computer, Ensemble says so and never swaps in another.",
  handOff: "Prefer: the lead hands this kind of work to the role when it fits. Always: the lead never does this kind of work itself.",
  canEdit: "Off: the role reads, runs checks and reports, and its edits are refused. It never gets a broader mode than the lead's thread.",
  backup: "Used only when the role's agent is out of its plan's usage on that computer: a usage limit it reports as used up, or its last run there ending on the plan's limit. The lead is told, and the step shows it ran on the backup. None: the step fails and says why.",
};

const SECTION = "mt-[18px] border-t border-line";
const CHIP = "inline-flex h-[26px] max-w-full items-center gap-[5px] rounded-md bg-[color-mix(in_srgb,var(--kind-skill)_16%,transparent)] pl-2 pr-1 text-[12.5px] text-ink";
const CHIP_X = "inline-flex size-[18px] shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-ink";

/** The fields a change puts on the role in the list at once, before the API answers. */
function applied(role: RoleRecord, patch: AgentRolePatch, skills: AgentRoleSkill[] | null): RoleRecord {
  const next: RoleRecord = { ...role, ...(patch as Partial<RoleRecord>) };
  if (patch.agent === null) Object.assign(next, { model: null, effort: null });
  if (patch.backupAgent === null) Object.assign(next, { backupModel: null, backupEffort: null });
  if (skills) next.skills = skills;
  return next;
}

/**
 * Saves a role's fields, one request at a time (`api.patchRole`), showing each change at once. A change
 * that clashes with one made elsewhere asks which to keep (`chooseSave`); one that fails is undone.
 */
export function useRoleSave(role: RoleRecord) {
  const client = useQueryClient();
  const toast = useToast();
  const [saving, setSaving] = useState(0);
  const inFlight = useRef(0);
  const id = role.id;
  const save = useCallback(
    (patch: AgentRolePatch, skills: AgentRoleSkill[] | null = null) => {
      client.setQueryData<{ roles: RoleRecord[] }>(ROLES_KEY, (current) => (current ? { roles: current.roles.map((row) => (row.id === id ? applied(row, patch, skills) : row)) } : current));
      inFlight.current += 1;
      setSaving((count) => count + 1);
      return api.patchRole(id, patch).then(
        ({ role: saved }) => {
          inFlight.current -= 1;
          // The last answer has every change before it; an earlier one would undo a later change on screen.
          if (!inFlight.current) client.setQueryData<{ roles: RoleRecord[] }>(ROLES_KEY, (current) => (current ? { roles: current.roles.map((row) => (row.id === saved.id ? saved : row)) } : current));
          setSaving((count) => count - 1);
          return saved;
        },
        (error: Error) => {
          inFlight.current -= 1;
          setSaving((count) => count - 1);
          void client.invalidateQueries({ queryKey: ROLES_KEY });
          toast(error.message, { tone: "error" });
          throw error;
        },
      );
    },
    [client, id, toast],
  );
  return { save, saving: saving > 0 };
}

/**
 * A one-line field that saves when it loses focus or on Enter. Escape puts back what was saved; an empty
 * name keeps the old one. It wraps instead of cutting its text off when the editor is narrow.
 */
function FieldSave({ value: saved, label, placeholder, maxLength, required = false, className, onSave, inputRef }: { value: string; label: string; placeholder?: string; maxLength: number; required?: boolean; className: string; onSave: (value: string) => void; inputRef?: React.RefObject<HTMLTextAreaElement | null> }) {
  const [value, setValue] = useState(saved);
  const editing = useRef(false);
  const own = useRef<HTMLTextAreaElement>(null);
  const box = inputRef ?? own;
  useEffect(() => {
    if (!editing.current) setValue(saved);
  }, [saved]);
  // As tall as its text, borders included, whatever the width.
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const fit = () => {
      const style = getComputedStyle(node);
      node.style.height = "auto";
      node.style.height = `${node.scrollHeight + (Number.parseFloat(style.borderTopWidth) || 0) + (Number.parseFloat(style.borderBottomWidth) || 0)}px`;
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, [box, value]);
  const commit = () => {
    const next = value.trim();
    if (required && !next) return setValue(saved);
    if (next !== saved) onSave(next);
    setValue(next);
  };
  return (
    <textarea
      ref={box}
      rows={1}
      value={value}
      aria-label={label}
      placeholder={placeholder}
      maxLength={maxLength}
      onChange={(event) => setValue(event.target.value.replace(/\s*\n\s*/g, " "))}
      onFocus={() => (editing.current = true)}
      onBlur={() => {
        editing.current = false;
        commit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
        if (event.key === "Escape") setValue(saved);
      }}
      className={cx("field block w-full resize-none overflow-hidden", className)}
    />
  );
}

/** A role's agent as the picker holds it; null is the same as the lead's. */
function roleChoice(role: RoleRecord): AgentChoice | null {
  return role.agent ? { provider: role.agent, model: role.model ?? "", effort: role.effort ?? "default" } : null;
}

/** The role's backup as the picker holds it; null is none. */
function backupChoice(role: RoleRecord): AgentChoice | null {
  return role.backupAgent ? { provider: role.backupAgent, model: role.backupModel ?? "", effort: role.backupEffort ?? "default" } : null;
}

function backupPatch(choice: AgentChoice | null): AgentRolePatch {
  if (!choice) return { backupAgent: null };
  return { backupAgent: choice.provider, backupModel: choice.model.trim() || null, backupEffort: choice.effort === "default" ? null : (choice.effort as ReasoningEffort) };
}

function choicePatch(choice: AgentChoice | null): AgentRolePatch {
  if (!choice) return { agent: null };
  return { agent: choice.provider, model: choice.model.trim() || null, effort: choice.effort === "default" ? null : (choice.effort as ReasoningEffort) };
}

/** The name a skill shows on its chip: a Library skill's catalog name when it came from the catalog. */
function chipName(skill: AgentRoleSkill, records: Map<string, SkillSummary>): string {
  const record = records.get(skill.id);
  return record && skillKind(record) === "library" ? libraryName(record) : skill.name;
}

/**
 * A role's editor (SPEC §6.2): name and one line save on blur or Enter, the rest at once, and the
 * instructions `SAVE_DELAY_MS` after typing stops. Typing waiting to be saved is saved when another role
 * opens or the page closes, and the server's copy replaces the box only when nothing typed is waiting.
 */
export function RoleEditor({
  role,
  agents,
  onDuplicate,
  onDelete,
  onAddCatalog,
  onRetry,
}: {
  role: RoleRecord;
  agents: PickerAgent[];
  onDuplicate: () => void;
  onDelete: () => void;
  /** A catalog skill picked for the role: it joins the Library, then the role. */
  onAddCatalog: (skill: CatalogSkill) => void;
  onRetry: (catalogId: string) => void;
}) {
  const toast = useToast();
  const { save, saving } = useRoleSave(role);
  const skillList = useSkillList();
  const records = new Map((skillList.data?.skills ?? []).map((skill) => [skill.id, skill]));
  const pending = usePendingSkills(role.id);
  const template = role.templateId ? catalogRole(role.templateId) : undefined;
  const nameRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!takeNameFocus(role.id)) return;
    nameRef.current?.focus();
    nameRef.current?.select();
  }, [role.id]);

  const [instructions, setInstructions] = useState(role.instructions);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  /** Typed and not yet sent. */
  const waiting = useRef<string | null>(null);
  /** Sent and not yet answered. */
  const sending = useRef(0);
  useEffect(() => {
    if (waiting.current === null && sending.current === 0) setInstructions(role.instructions);
  }, [role.instructions]);
  const send = useCallback(() => {
    window.clearTimeout(timer.current);
    const value = waiting.current;
    waiting.current = null;
    if (value === null) return;
    sending.current += 1;
    setDirty(false);
    save({ instructions: value }).then(
      () => {
        sending.current -= 1;
      },
      () => {
        sending.current -= 1;
        // Waiting again, so leaving sends it. Newer typing already holds the whole text.
        if (waiting.current === null) waiting.current = value;
        setDirty(true);
      },
    );
  }, [save]);
  const type = (value: string) => {
    setInstructions(value);
    setDirty(true);
    waiting.current = value;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(send, SAVE_DELAY_MS);
  };

  // Leaving: what is typed is saved, not dropped (another role opened, the tab hidden or closed). A role
  // being deleted is already out of the list: its waiting text goes with it.
  const id = role.id;
  const client = useQueryClient();
  const leaving = useRef(toast);
  leaving.current = toast;
  useEffect(() => {
    const leave = () => {
      window.clearTimeout(timer.current);
      const value = waiting.current;
      waiting.current = null;
      if (value !== null) api.saveRoleOnLeave(id, value);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      window.clearTimeout(timer.current);
      const value = waiting.current;
      waiting.current = null;
      const listed = client.getQueryData<{ roles: RoleRecord[] }>(ROLES_KEY)?.roles.some((row) => row.id === id) ?? false;
      if (value !== null && listed) void api.patchRole(id, { instructions: value }).catch((error: Error) => leaving.current(error.message, { tone: "error" }));
    };
  }, [client, id]);

  const skillIds = role.skills.map((skill) => skill.id);
  const setSkills = (ids: string[]) => {
    const byId = new Map(role.skills.map((skill) => [skill.id, skill]));
    const next = ids.flatMap((skillId) => {
      const known = byId.get(skillId);
      if (known) return [known];
      const record = records.get(skillId);
      return record ? [{ id: record.id, name: record.name, kind: skillKind(record), enabled: record.enabled }] : [];
    });
    void save({ skillIds: next.map((skill) => skill.id) }, next).catch(() => undefined);
  };

  const choice = roleChoice(role);
  const chosenModel = choice ? modelOf(agents, choice) : null;
  const tuningModel = chosenModel ? { ...chosenModel, contexts: [] } : null;
  const backup = backupChoice(role);
  const backupModel = backup ? modelOf(agents, backup) : null;
  const backupTuning = backupModel ? { ...backupModel, contexts: [] } : null;
  const state = dirty ? "Unsaved changes" : saving ? "Saving…" : "Saved";
  // Threads that chose the role in the last week, when the API counts them.
  const used = (role as RoleRecord & { usedThisWeek?: number }).usedThisWeek;

  return (
    <div className="tile min-w-0 rounded-lg bg-panel p-5" data-role-editor={role.id}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <FieldSave inputRef={nameRef} value={role.name} label="Role name" maxLength={NAME_MAX} required className="text-[16px] font-semibold" onSave={(name) => void save({ name }).catch(() => undefined)} />
          <FieldSave value={role.summary} label="What it does" placeholder="What it does, in one line" maxLength={SUMMARY_MAX} className="mt-1.5 text-[13px]" onSave={(summary) => void save({ summary }).catch(() => undefined)} />
          <p className="mt-1.5 px-0.5 text-[12px] text-faint">{template ? `From the ${template.name} template` : "Your own role"}</p>
        </div>
        <Popover
          align="right"
          width={180}
          trigger={(open, toggle) => (
            <button type="button" className="icon-btn shrink-0" aria-label={`More for ${role.name}`} title="Duplicate or delete" aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
              <Ellipsis size={15} aria-hidden />
            </button>
          )}
        >
          {(close) => (
            <div role="menu" aria-label={`More for ${role.name}`} onKeyDown={moveInMenu}>
              <button type="button" role="menuitem" className="row-tile flex w-full items-center rounded-md px-2 py-1.5 text-left text-[13px]" onClick={() => { close(); onDuplicate(); }}>Duplicate</button>
              <button type="button" role="menuitem" className="row-tile flex w-full items-center rounded-md px-2 py-1.5 text-left text-[13px] hover:text-danger" onClick={() => { close(); onDelete(); }}>Delete</button>
            </div>
          )}
        </Popover>
      </div>

      <section className={cx(SECTION, "pt-4")} aria-labelledby={`${id}-skills`}>
        <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-medium">
          <h3 id={`${id}-skills`}>Skills</h3>
          <InfoTip text={TIPS.skills} label="About role skills" />
          <span className="ml-auto font-normal text-faint">{role.skills.length + pending.filter((row) => row.state === "adding").length}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5" data-testid="role-skills">
          {!role.skills.length && !pending.length ? <span className="text-[12.5px] text-faint">No skills yet.</span> : null}
          {role.skills.map((skill) => {
            const name = chipName(skill, records);
            return (
              <span key={skill.id} className={CHIP} title={skill.kind === "learned" ? "Learned" : librarySourceTitle(records.get(skill.id))}>
                <span className="min-w-0 truncate">{name}</span>
                {skill.kind === "learned" ? <span className="text-[11px] text-faint">Learned</span> : null}
                {!skill.enabled ? <span className="text-[11px] text-faint">Off</span> : null}
                <button type="button" className={CHIP_X} aria-label={`Remove ${name}`} onClick={() => setSkills(skillIds.filter((skillId) => skillId !== skill.id))}>
                  <X size={11} aria-hidden />
                </button>
              </span>
            );
          })}
          {pending.map((row) => <PendingChip key={row.catalogId} row={row} onRetry={() => onRetry(row.catalogId)} onRemove={() => dropPending(role.id, row.catalogId)} />)}
          <RoleSkillsPicker
            value={skillIds}
            onChange={setSkills}
            pending={pending}
            onCatalog={onAddCatalog}
            trigger={(open, toggle) => (
              <button type="button" className="btn-ghost px-2 py-0.5 text-[12.5px]" aria-haspopup="dialog" aria-expanded={open} onClick={toggle}>
                <Plus size={13} aria-hidden /> Add skill
              </button>
            )}
          />
        </div>
      </section>

      <section className={cx(SECTION, "pt-4")} aria-labelledby={`${id}-runs`}>
        <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-medium">
          <h3 id={`${id}-runs`}>Runs on</h3>
          <InfoTip text={role.leads ? TIPS.lead : TIPS.runsOn} label="About Runs on" />
        </div>
        <div className="flex flex-col gap-2 sm:flex-row" data-testid={role.leads ? "role-lead-runs-on" : undefined}>
          <div className="min-w-0 flex-1">
            <AgentPicker
              label="Agent and model"
              agents={agents}
              value={choice}
              // The lead's own role: the thread's agent unless it names one; any other role: the lead's.
              auto={role.leads ? { title: "The thread's agent", text: "as picked where you write", choice: null } : { title: "Same as the lead", text: "the thread's agent and model", choice: null }}
              onChange={(next) => void save(choicePatch(next)).catch(() => undefined)}
            />
          </div>
          {choice ? <TuningPicker label="Thinking" value={choice} model={tuningModel} allowFast={false} onChange={(next) => void save({ effort: next.effort === "default" ? null : (next.effort as ReasoningEffort) }).catch(() => undefined)} /> : null}
        </div>
        {role.leads ? null : (
          <>
            <div className="mb-1.5 mt-3 flex items-center gap-1.5 text-[12.5px] font-medium">
              <h4 id={`${id}-backup`}>When it is out of usage</h4>
              <InfoTip text={TIPS.backup} label="About the backup" />
            </div>
            <div className="flex flex-col gap-2 sm:flex-row" data-testid="role-backup">
              <div className="min-w-0 flex-1">
                <AgentPicker
                  label="Backup agent and model"
                  agents={agents}
                  value={backup}
                  auto={{ title: "No backup", text: "the step fails and says why", choice: null }}
                  onChange={(next) => void save(backupPatch(next)).catch(() => undefined)}
                />
              </div>
              {backup ? <TuningPicker label="Backup thinking" value={backup} model={backupTuning} allowFast={false} onChange={(next) => void save({ backupEffort: next.effort === "default" ? null : (next.effort as ReasoningEffort) }).catch(() => undefined)} /> : null}
            </div>
          </>
        )}
      </section>

      {role.leads ? null : (
        <section className={cx(SECTION, "pt-1")} aria-label="Hand-off and files">
          <div className="divide-y divide-[var(--line)]">
            <SettingRow title="Hand-off" info={TIPS.handOff}>
              <Segmented label="Hand-off" value={role.mode} options={[{ id: "prefer", label: "Prefer" }, { id: "always", label: "Always" }]} onChange={(mode) => void save({ mode }).catch(() => undefined)} />
            </SettingRow>
            <SettingRow title="Can change files" info={TIPS.canEdit}>
              <Toggle label="Can change files" checked={role.canEdit} onChange={(canEdit) => void save({ canEdit }).catch(() => undefined)} />
            </SettingRow>
          </div>
        </section>
      )}

      <section className={cx(SECTION, "pt-3")}>
        <button type="button" onClick={() => setInstructionsOpen(!instructionsOpen)} aria-expanded={instructionsOpen} aria-controls={`${id}-instructions`} className="flex items-center gap-1 text-[13px] font-medium">
          <ChevronRight size={13} className={cx("transition-transform", instructionsOpen && "rotate-90")} aria-hidden />
          Instructions
          <span className="ml-1 font-normal text-faint">{instructions.length ? `${instructions.length.toLocaleString("en-US")} ${instructions.length === 1 ? "character" : "characters"}` : "None"}</span>
        </button>
        {instructionsOpen ? (
          <div className="mt-2" id={`${id}-instructions`}>
            <textarea
              value={instructions}
              aria-label="Instructions"
              maxLength={ROLE_INSTRUCTIONS_MAX}
              placeholder="What this role should always do or avoid. Its skills and one line already go to the agent."
              onChange={(event) => type(event.target.value)}
              className="field h-[132px] w-full resize-y text-[13px] leading-5"
            />
            <div className="mt-1 flex min-h-6 items-center justify-between gap-2 text-[12px]">
              {!instructions && template?.instructions ? (
                <button type="button" className="btn-ghost -ml-1.5 px-1.5 py-0.5 text-[12px]" onClick={() => type(template.instructions)}>
                  <CornerDownRight size={13} aria-hidden /> Start from the template text
                </button>
              ) : <span />}
              <span className="text-faint">{instructions.length.toLocaleString("en-US")} / {ROLE_INSTRUCTIONS_MAX.toLocaleString("en-US")}</span>
            </div>
          </div>
        ) : null}
      </section>

      <div className="mt-3 flex flex-wrap gap-x-3 text-[12.5px] text-muted">
        <span data-testid="role-save-state">{state}</span>
        {typeof used === "number" ? <span className="text-faint">{used ? `Used by ${plural(used, "thread")} this week` : "Not used yet"}</span> : null}
      </div>
    </div>
  );
}

function librarySourceTitle(record: SkillSummary | undefined): string | undefined {
  const source = record?.source;
  if (source?.kind === "github") return source.repo;
  return undefined;
}

/** A catalog skill on its way into the role, or one that could not be added (with Retry). */
function PendingChip({ row, onRetry, onRemove }: { row: PendingSkill; onRetry: () => void; onRemove: () => void }) {
  const name = catalogSkill(row.catalogId)?.name ?? row.name;
  if (row.state === "adding") {
    return (
      <span className={cx(CHIP, "pr-2")} title="Adding it to your library" data-pending="adding">
        <span className="min-w-0 truncate">{name}</span>
        <Spinner size={12} />
      </span>
    );
  }
  return (
    <span className={cx(CHIP, "border border-[color:var(--danger)]")} title={row.error ?? "Could not add it to your library."} data-pending="failed">
      <span className="min-w-0 truncate">{name}</span>
      <button type="button" className="rounded px-1 text-[11.5px] font-medium text-danger hover:underline" onClick={onRetry} aria-label={`Retry adding ${name}`}>
        Retry
      </button>
      <button type="button" className={CHIP_X} aria-label={`Remove ${name}`} onClick={onRemove}>
        <X size={11} aria-hidden />
      </button>
    </span>
  );
}
