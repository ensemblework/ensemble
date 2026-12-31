"use client";

/** @jsxRuntime automatic */
/** @jsxImportSource react */

/**
 * The Skills picker (docs/04 §2.3, docs/16 §9): which skills one Code thread or run profile's agent is pointed to
 * besides the ones its messages name. Ensemble's own skills for agents can be switched off and read here; the
 * owner's can be added to every turn, left to suggestions, or kept out; suggestions can be switched off. The server
 * applies the choice to the turn's Skills block and to ensemble_find_skill and ensemble_load_skill.
 */
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronDown, Eye, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { threadSkillsCount, type ThreadSkills } from "@ensemble/shared-types";
import { MarkdownText } from "@/components/markdown-text";
import { SKILL_LIST_KEY } from "@/components/skills/skill-data";
import { Dialog, InfoTip, Popover, SkeletonRows, Toggle, cx } from "@/components/ui";
import { api, ApiError, type EnsembleSkill } from "@/lib/api";
import { setSkillAdded, setSkillOn, setSuggest, skillIsAdded, skillIsOn, skillsLabel } from "@/lib/thread-skills";

export type SkillsScope = "thread" | "profile";

const SCOPE: Record<SkillsScope, { title: string; tip: string }> = {
  thread: { title: "Skills for this thread", tip: "Kept with this thread until you change them. A new thread starts with its run profile's choice." },
  profile: { title: "Skills for this profile", tip: "Code threads that start with this profile get these. Ones already started keep their own." },
};
const COMMON = "A skill you @mention, one linked on the thread's task and a role's skills always come with the turn, even when switched off here.";

export const ENSEMBLE_SKILLS_KEY = ["skills", "ensemble"] as const;

export function useEnsembleSkills(enabled = true) {
  return useQuery({ queryKey: ENSEMBLE_SKILLS_KEY, queryFn: api.ensembleSkills, enabled, staleTime: 10 * 60_000, retry: false });
}

/** How one of the owner's skills goes with the thread. */
type OwnerMode = "suggest" | "always" | "never";
const OWNER_MODES: Array<{ id: OwnerMode; label: string }> = [
  { id: "suggest", label: "When it fits" },
  { id: "always", label: "Every turn" },
  { id: "never", label: "Never" },
];

export function SkillsPicker({
  value,
  onChange,
  scope,
  variant = "chip",
  align = "left",
  disabled = false,
}: {
  value: ThreadSkills | null;
  onChange: (next: ThreadSkills | null) => void;
  scope: SkillsScope;
  /** chip: the Code agent's composer; field: a form (run profiles). */
  variant?: "chip" | "field";
  align?: "left" | "right";
  disabled?: boolean;
}) {
  const ensemble = useEnsembleSkills();
  const [viewing, setViewing] = useState<EnsembleSkill | null>(null);
  const count = threadSkillsCount(value);
  const label = skillsLabel(value);
  // Skills off in this space: the route is not there, and nothing here applies.
  if (ensemble.error instanceof ApiError && ensemble.error.status === 404) return null;
  return (
    <>
      <Popover
        width={380}
        maxHeight={500}
        align={align}
        trigger={(open, toggle) => {
          const shared = { type: "button" as const, onClick: toggle, disabled, "aria-haspopup": "dialog" as const, "aria-expanded": open, title: `Skills: ${label}`, "data-testid": "skills-picker" };
          if (variant === "chip") {
            return (
              <button {...shared} className="agent-chip" aria-label={`Skills, ${label}`}>
                <BookOpen size={13} aria-hidden />
                {count ? <span className="tools-count">{count}</span> : null}
              </button>
            );
          }
          return (
            <button {...shared} className="field flex h-9 w-full items-center gap-2 px-2.5 text-left text-[13px]" aria-label={`Skills, ${label}`}>
              <BookOpen size={13} className="shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              <ChevronDown size={13} className="shrink-0 text-faint" aria-hidden />
            </button>
          );
        }}
      >
        {() => <SkillsPanel value={value} onChange={onChange} scope={scope} ensemble={ensemble.data?.skills} loading={ensemble.isLoading} failed={ensemble.isError} onView={setViewing} />}
      </Popover>
      <EnsembleSkillDialog skill={viewing} onClose={() => setViewing(null)} />
    </>
  );
}

export function SkillsPanel({
  value,
  onChange,
  scope,
  ensemble,
  loading,
  failed,
  onView,
}: {
  value: ThreadSkills | null;
  onChange: (next: ThreadSkills | null) => void;
  scope: SkillsScope;
  ensemble: readonly EnsembleSkill[] | undefined;
  loading: boolean;
  failed: boolean;
  onView: (skill: EnsembleSkill) => void;
}) {
  const owned = useQuery({ queryKey: SKILL_LIST_KEY, queryFn: api.skillList, staleTime: 60_000 });
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const mine = useMemo(() => (owned.data?.skills ?? []).filter((skill) => skill.enabled), [owned.data]);
  const shownMine = needle ? mine.filter((skill) => `${skill.name} ${skill.description}`.toLowerCase().includes(needle)) : mine;
  const copy = SCOPE[scope];
  const modeOf = (id: string): OwnerMode => (skillIsAdded(value, id) ? "always" : skillIsOn(value, id) ? "suggest" : "never");
  const setMode = (id: string, mode: OwnerMode) => onChange(mode === "always" ? setSkillAdded(value, id, true) : mode === "never" ? setSkillOn(value, id, false) : setSkillOn(setSkillAdded(value, id, false), id, true));

  return (
    <div className="flex flex-col" data-testid="skills-panel">
      <div className="flex items-center gap-1.5 px-3 pb-1.5 pt-2">
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">{copy.title}</span>
        <InfoTip text={`${copy.tip} ${COMMON}`} />
      </div>
      <div className="max-h-[360px] overflow-y-auto pb-1">
        <p className="px-3 pb-1 pt-1.5 text-[11px] font-medium text-faint">Ensemble&apos;s skills</p>
        {loading ? <div className="px-3 py-2"><SkeletonRows count={3} rowClassName="h-8" /></div> : null}
        {failed ? <p className="px-3 py-2 text-[12px] text-muted">Ensemble&apos;s skills could not be loaded. Try again.</p> : null}
        <ul role="list" aria-label="Ensemble's skills">
          {(ensemble ?? []).map((skill) => {
            const on = skillIsOn(value, skill.name);
            return (
              <li key={skill.name} className="flex items-center gap-2 px-3 py-1.5 hover:bg-hover" data-testid="skills-ensemble-row">
                <span className="min-w-0 flex-1">
                  <span className={cx("block truncate text-[12.5px]", on ? "text-ink" : "text-faint")}>{skill.name}</span>
                  <span className="block truncate text-[11px] text-faint" title={skill.description}>{skill.description}</span>
                </span>
                <button type="button" className="icon-btn h-6 w-6 shrink-0" onClick={() => onView(skill)} aria-label={`Read ${skill.name}`} title="Read what it says">
                  <Eye size={13} aria-hidden />
                </button>
                <Toggle small checked={on} onChange={(next) => onChange(setSkillOn(value, skill.name, next))} label={`${skill.name}: ${on ? "on" : "off"}`} />
              </li>
            );
          })}
        </ul>
        <p className="px-3 pb-1 pt-2.5 text-[11px] font-medium text-faint">Your skills</p>
        {mine.length > 8 ? (
          <label className="compound-field mx-2 mb-1.5 flex h-8 items-center gap-1.5 rounded-md border border-line px-2">
            <Search size={13} className="shrink-0 text-faint" aria-hidden />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a skill" aria-label="Find a skill" className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-faint" />
          </label>
        ) : null}
        {owned.isLoading ? <div className="px-3 py-2"><SkeletonRows count={2} rowClassName="h-8" /></div> : null}
        {owned.data && !mine.length ? (
          <p className="px-3 py-1.5 text-[12px] text-muted">
            You have no skills yet. <Link className="text-accent hover:underline" href="/skills">Add one</Link>
          </p>
        ) : null}
        {mine.length > 0 && !shownMine.length ? <p className="px-3 py-1.5 text-[12px] text-muted">Nothing matches.</p> : null}
        <ul role="list" aria-label="Your skills">
          {shownMine.map((skill) => {
            const mode = modeOf(skill.id);
            return (
              <li key={skill.id} className="flex items-center gap-2 px-3 py-1.5 hover:bg-hover" data-testid="skills-owner-row">
                <span className="min-w-0 flex-1">
                  <span className={cx("block truncate text-[12.5px]", mode === "never" ? "text-faint" : "text-ink")}>{skill.name}</span>
                  {skill.description ? <span className="block truncate text-[11px] text-faint" title={skill.description}>{skill.description}</span> : null}
                </span>
                <select className="field h-7 shrink-0 px-1.5 text-[11.5px]" value={mode} onChange={(event) => setMode(skill.id, event.target.value as OwnerMode)} aria-label={`${skill.name}: when it comes with a turn`}>
                  {OWNER_MODES.map((row) => <option key={row.id} value={row.id}>{row.label}</option>)}
                </select>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="flex items-center gap-2 border-t border-line px-3 py-2">
        <span className="min-w-0 flex-1 text-[12px] text-muted">Suggest skills that fit each message</span>
        <Toggle small checked={value?.suggest !== false} onChange={(next) => onChange(setSuggest(value, next))} label={`Suggestions: ${value?.suggest !== false ? "on" : "off"}`} />
      </div>
      <div className="flex items-center gap-3 border-t border-line px-3 py-2 text-[12px]">
        {threadSkillsCount(value) ? (
          <button type="button" className="text-accent hover:underline" onClick={() => onChange(null)}>
            Back to Ensemble&apos;s picks
          </button>
        ) : null}
        <span className="flex-1" />
        <Link className="text-muted hover:text-ink hover:underline" href="/skills">
          Manage skills
        </Link>
      </div>
    </div>
  );
}

/** One of Ensemble's own skills, read-only: what it says, where it comes from and its licence. */
export function EnsembleSkillDialog({ skill, onClose }: { skill: EnsembleSkill | null; onClose: () => void }) {
  return (
    <Dialog open={Boolean(skill)} onClose={onClose} title={skill ? skill.name : ""} width={640}>
      {skill ? (
        <div className="flex flex-col gap-3" data-testid="ensemble-skill">
          <p className="text-[12.5px] text-muted">
            Ensemble&apos;s own skill, read-only: <code>skills/{skill.name}/SKILL.md</code> · {skill.license}
            {skill.references.length ? ` · ${skill.references.length} ${skill.references.length === 1 ? "reference" : "references"}` : ""}
          </p>
          <p className="text-[13px] text-ink">{skill.description}</p>
          <div className="rounded-md border border-line p-3">
            <MarkdownText text={skill.body} linkCards={false} className="space-y-3 text-[13px] leading-[1.6]" />
          </div>
          <p className="text-[12px] text-faint">Switch it off for a thread with Skills in the message box. To change what it says, write a skill of your own on the Skills page and add it to the thread.</p>
        </div>
      ) : null}
    </Dialog>
  );
}
