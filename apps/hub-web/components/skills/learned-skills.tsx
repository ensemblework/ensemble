"use client";

import { skillKind } from "@ensemble/shared-types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Eye, PenLine, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/components/toast";
import { Empty, QueryError, SkeletonRows, Tag, Toggle, cx } from "@/components/ui";
import { api, type SkillComputerUses, type SkillRecord, type SkillSummary } from "@/lib/api";
import { RequestCancelledError } from "@/lib/fetch-cancel";
import { ShareButton } from "@/components/sharing/share-dialog";
import { dateTime, plural, relative } from "@/lib/format";
import { askText } from "@/components/ask-dialog";
import { ExportMenu } from "@/components/export-menu";
import { skillDoc } from "@/lib/export/items";
import { MarkdownText } from "@/components/markdown-text";
import { skillPreview } from "@/lib/skill-preview";
import { VersionHistory } from "./version-history";
import { applySkill, olderThan, searchTexts, searchWords, skillGone, useSkill, useTrashSkill } from "./skill-data";
import { CountLine, NoMatch, useSkillsPage, type ListStatus } from "./skills-page";

const VIEW_KEY = "ensemble.skills.view";
/** The body saves this long after the person stops typing. */
export const SAVE_DELAY_MS = 900;

/** Where a skill came from, in words (`provenance`). */
export function skillOrigin(skill: Pick<SkillRecord, "provenance" | "minedFrom">): string {
  // Library skills are listed on their own tab with their own chips; never as a learned one.
  if (skillKind(skill) === "library") return "Library";
  if (skill.provenance === "declared") return "Written by you";
  if (skill.provenance === "mined") return skill.minedFrom ? `Learned from ${plural(skill.minedFrom, "completed item")}` : "Learned from your work";
  // `bootstrap`: a skill Ensemble wrote for the person.
  return "Starter skill";
}

type LearnedRow = Pick<SkillSummary, "id" | "name" | "description">;
const learnedText = searchTexts<LearnedRow>((row) => `${row.name}\n${row.description}`);

/**
 * Skills whose name or description has every search word, and those whose instructions matched
 * (`textMatches`: the server's search and the open skill's text).
 */
export function matchSkills<T extends LearnedRow>(skills: T[], search: string, textMatches?: ReadonlySet<string> | null): T[] {
  const words = searchWords(search);
  if (!words.length) return skills;
  return skills.filter((skill) => {
    if (textMatches?.has(skill.id)) return true;
    const text = learnedText(skill);
    return words.every((word) => text.includes(word));
  });
}


/**
 * The list in the order it first loaded: turning a skill off (the server lists enabled skills first)
 * does not move it while the page is open. A skill made since goes first.
 */
export function stableOrder<T extends { id: string }>(skills: T[], seen: string[]): T[] {
  const known = new Map(seen.map((id, index) => [id, index]));
  const fresh = skills.filter((skill) => !known.has(skill.id));
  const kept = skills.filter((skill) => known.has(skill.id)).sort((a, b) => known.get(a.id)! - known.get(b.id)!);
  return [...fresh, ...kept];
}

export function useSkillOrder<T extends { id: string }>(skills: T[] | undefined): T[] {
  const seen = useRef<string[]>([]);
  return useMemo(() => {
    if (!skills) return [];
    const ordered = stableOrder(skills, seen.current);
    seen.current = ordered.map((skill) => skill.id);
    return ordered;
  }, [skills]);
}

/** Learned's action in the page header: names a new skill and opens it. */
export function NewSkillButton() {
  const client = useQueryClient();
  const toast = useToast();
  const { select } = useSkillsPage();
  const create = useMutation({
    mutationFn: async () => {
      const name = await askText({ title: "New skill", label: "What should the agent get good at?", placeholder: "Writing release notes", confirm: "Create skill" });
      if (!name) return null;
      return api.createSkill(name);
    },
    onSuccess: (created) => {
      if (!created) return;
      applySkill(client, created.skill);
      select(created.skill.id);
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  return (
    <button type="button" className="btn-primary" disabled={create.isPending} onClick={() => create.mutate()}>
      <Plus size={14} aria-hidden /> New skill
    </button>
  );
}

/** Learned skills: the count line and the cards. The search box above it is the page's (`ListSearch`). */
export function SkillList({ query, skills, selectedId, search, textMatches, onDeleted, onRestored }: { query: Pick<ListStatus, "error" | "isLoading" | "refetch">; skills: SkillSummary[]; selectedId: string | null; search: string; textMatches?: ReadonlySet<string> | null; onDeleted: (id: string) => void; onRestored: (id: string) => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const list = useMemo(() => matchSkills(skills, search, textMatches), [skills, search, textMatches]);
  const toggle = useMutation({
    mutationFn: (input: { id: string; enabled: boolean }) => api.patchSkill(input.id, { enabled: input.enabled }),
    onSuccess: (result) => applySkill(client, result.skill),
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const remove = useTrashSkill(onDeleted, onRestored);
  return (
    <div>
      <CountLine>{search.trim() ? `${list.length} of ${plural(skills.length, "skill")}` : plural(list.length, "skill")}</CountLine>
      {query.error ? (
        <QueryError error={query.error} retry={() => void query.refetch()} />
      ) : query.isLoading ? (
        <SkeletonRows count={6} />
      ) : list.length === 0 ? (
        skills.length ? <NoMatch noun="skills" search={search} /> : <Empty>No skills yet. Create one to teach the agent how you like things done.</Empty>
      ) : (
        <div className="space-y-2">
          {list.map((skill) => (
            <div
              key={skill.id}
              className={cx("tile group relative rounded-md px-3 py-2.5", skill.id === selectedId ? "bg-accent-soft" : "bg-panel")}
              data-active={skill.id === selectedId || undefined}
              data-skill-card={skill.id}
              data-item-id={skill.id}
            >
              <div className="flex min-w-0 items-center justify-between gap-2 pr-7">
                <Link href={`/skills?skill=${skill.id}`} replace scroll={false} className="min-w-0 flex-1 break-words text-[13.5px] font-semibold after:absolute after:inset-0" aria-current={skill.id === selectedId ? "true" : undefined}>{skill.name}</Link>
                <span className="relative z-10 shrink-0">
                  <Toggle label={`Enable ${skill.name}`} checked={toggle.isPending && toggle.variables?.id === skill.id ? toggle.variables.enabled : skill.enabled} disabled={toggle.isPending && toggle.variables?.id === skill.id} onChange={(enabled) => toggle.mutate({ id: skill.id, enabled })} />
                </span>
              </div>
              <button type="button" className="icon-btn absolute right-2 top-2 z-10 h-7 w-7 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(pointer:coarse)]:opacity-100" aria-label={`Delete ${skill.name}`} title="Delete" disabled={remove.isPending && remove.variables?.id === skill.id} onClick={() => remove.mutate({ id: skill.id, text: `Deleted ${skill.name}.` })}><Trash2 size={13} aria-hidden /></button>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                <Tag tone={skill.provenance === "mined" ? "purple" : "blue"}>{skillOrigin(skill)}</Tag>
                <span>v{skill.version}</span>
                {!skill.enabled ? <span className="text-faint">Off</span> : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The open skill (`id`, a skill in the list), read with its text and versions; or why there is none:
 * still loading, deleted, or no skills at all. Typing in the list's search never re-renders it.
 */
export const SkillPane = memo(function SkillPane({ loaded, id, requested }: { loaded: boolean; id: string | null; requested: string | null }) {
  const detail = useSkill(id);
  const skill = detail.data?.skill;
  if (skill && skill.id === id) return <SkillDetail key={skill.id} skill={skill} />;
  if ((loaded && requested && !id) || skillGone(detail.error)) {
    return (
      <div className="tile rounded-lg bg-panel p-5 text-[13.5px] text-muted" role="status">
        This skill was deleted.
      </div>
    );
  }
  if (detail.error) return <QueryError error={detail.error} retry={() => void detail.refetch()} />;
  if (id) return <DetailLoading />;
  return <div />;
});

/** The open skill's place while its text loads. */
export function DetailLoading() {
  return (
    <div className="tile min-w-0 rounded-lg bg-panel p-5" aria-busy="true">
      <SkeletonRows count={6} />
    </div>
  );
}

/** Saves a field when it loses focus or on Enter; an empty name keeps the old one. */
function FieldSave({ skill, field, label, placeholder, className }: { skill: SkillRecord; field: "name" | "description"; label: string; placeholder: string; className: string }) {
  const client = useQueryClient();
  const toast = useToast();
  const [value, setValue] = useState(skill[field]);
  const editing = useRef(false);
  const saved = skill[field];
  // A refetch (the body's autosave) never resets what is being typed here.
  useEffect(() => {
    if (!editing.current) setValue(saved);
  }, [saved]);
  const save = useMutation({
    mutationFn: (next: string) => api.patchSkill(skill.id, { [field]: next }),
    onSuccess: (result) => applySkill(client, result.skill),
    onError: (error) => {
      setValue(skill[field]);
      toast((error as Error).message, { tone: "error" });
    },
  });
  const commit = () => {
    const next = value.trim();
    if (field === "name" && !next) return setValue(skill.name);
    if (next !== skill[field]) save.mutate(next);
  };
  return (
    <input
      value={value}
      aria-label={label}
      placeholder={placeholder}
      maxLength={field === "name" ? 200 : 2000}
      onChange={(event) => setValue(event.target.value)}
      onFocus={() => (editing.current = true)}
      onBlur={() => {
        editing.current = false;
        commit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") (event.target as HTMLInputElement).blur();
        if (event.key === "Escape") setValue(skill[field]);
      }}
      className={cx("field w-full", className)}
    />
  );
}

/**
 * A skill's text being edited. It saves `SAVE_DELAY_MS` after typing stops. Typing waiting to be saved is
 * saved when the person opens another skill or leaves the page, and the server's copy replaces the editor
 * only when nothing typed is waiting. A restored version replaces the editor and drops waiting typing.
 *
 * Each save is compared with the copy the editor started from (`base`: the copy it read or took last, or the
 * answer to its own save or restore), never with a copy read while typing waits: text changed elsewhere in
 * the meantime then goes to the person to choose (409 `SAVE_CONFLICT`) instead of being written over.
 * Saves and restores go one at a time, in the order asked.
 *
 * Closing the tab cancels saves on their way (`installFetchGuards`): the newest text not yet saved then goes
 * as a keepalive request without a base, also for a skill the person already left.
 */
export function useSkillBody(skill: SkillRecord) {
  const client = useQueryClient();
  const toast = useToast();
  const [body, setBody] = useState(skill.body);
  const [state, setState] = useState<"saved" | "saving" | "dirty">("saved");
  const timer = useRef<number | undefined>(undefined);
  /** Typed and not yet sent. */
  const pending = useRef<string | null>(null);
  /** Sent and not yet answered. */
  const sending = useRef(0);
  /** The newest text handed to a save that has not answered, and that save. */
  const newest = useRef<{ value: string; sent: Promise<unknown> } | null>(null);
  const base = useRef(skill);
  /** Saves and restores go one at a time, each compared with the answer to the one before. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    // A copy older than the editor's (a read that started before its save) is not taken.
    if (pending.current === null && sending.current === 0 && !olderThan(skill, base.current)) {
      base.current = skill;
      setBody(skill.body);
      setState("saved");
    }
  }, [skill]);

  const id = skill.id;
  const enqueue = useCallback(<T extends { skill: SkillRecord }>(request: () => Promise<T>): Promise<T> => {
    const sent = queue.current.then(async () => {
      const result = await request();
      if (!olderThan(result.skill, base.current)) base.current = result.skill;
      return result;
    });
    queue.current = sent.catch(() => undefined);
    return sent;
  }, []);
  const saveBody = useCallback((value: string) => {
    const sent = enqueue(() => api.saveSkillBody(id, value, base.current));
    const entry = { value, sent };
    newest.current = entry;
    // Answered, or refused: the text is saved, or waits again in `pending`. Cancelled (the tab closing): still the newest.
    const settle = (error?: unknown) => {
      if (newest.current === entry && !(error instanceof RequestCancelledError)) newest.current = null;
    };
    sent.then(() => settle(), settle);
    return sent;
  }, [enqueue, id]);

  const save = useMutation({
    mutationFn: saveBody,
    onMutate: () => {
      sending.current += 1;
      setState("saving");
    },
    onSuccess: (result, value) => {
      sending.current -= 1;
      // Put back by an earlier save that failed: this one saved it.
      if (pending.current === value) pending.current = null;
      if (pending.current === null && sending.current === 0) {
        // The text saved: the typing, or the saved copy when the person chose to keep that one.
        setBody(base.current.body);
        setState("saved");
      }
      applySkill(client, result.skill);
    },
    onError: (error, value) => {
      sending.current -= 1;
      // Waiting again, so leaving the skill or the page sends it: the newest text handed to a save (a later
      // save may be queued behind this one), unless newer typing already waits.
      if (pending.current === null) pending.current = newest.current?.value ?? value;
      setState("dirty");
      if (!(error instanceof RequestCancelledError)) toast((error as Error).message, { tone: "error" });
    },
  });
  const send = useCallback(() => {
    window.clearTimeout(timer.current);
    const value = pending.current;
    pending.current = null;
    if (value !== null) save.mutate(value);
  }, [save]);
  const type = (value: string) => {
    setBody(value);
    setState("dirty");
    pending.current = value;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(send, SAVE_DELAY_MS);
  };

  // Leaving: what is typed is saved, not dropped (another skill opened, the tab hidden or closed).
  const leaving = useRef({ client, toast });
  leaving.current = { client, toast };
  useEffect(() => {
    const leave = () => {
      window.clearTimeout(timer.current);
      const value = pending.current ?? newest.current?.value ?? null;
      pending.current = null;
      if (value !== null) api.saveSkillOnLeave(id, value);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      window.clearTimeout(timer.current);
      const value = pending.current;
      pending.current = null;
      const { client: queries, toast: notify } = leaving.current;
      if (value !== null) {
        void saveBody(value).then((result) => applySkill(queries, result.skill), (error: Error) => {
          if (!(error instanceof RequestCancelledError)) notify(error.message, { tone: "error" });
        });
      }
      // A save still on its way or queued: if the tab closes first, its text goes as a keepalive request.
      const left = newest.current;
      if (!left) return;
      const late = () => api.saveSkillOnLeave(id, left.value);
      window.addEventListener("pagehide", late, { once: true });
      const done = () => window.removeEventListener("pagehide", late);
      left.sent.then(done, (error: unknown) => {
        if (!(error instanceof RequestCancelledError)) done();
      });
    };
  }, [id, saveBody]);

  const restore = useMutation({
    mutationFn: (version: number) => {
      // The restored text replaces the editor: typing waiting to be saved must not write over it. Typing
      // already handed to a save goes first; the version on screen is then that save's answer.
      window.clearTimeout(timer.current);
      pending.current = null;
      return enqueue(() => api.restoreSkill(id, version, base.current.version));
    },
    onSuccess: (result) => {
      // Typing while the restore waited its turn was on the text it replaces.
      window.clearTimeout(timer.current);
      pending.current = null;
      setBody(result.skill.body);
      setState("saved");
      applySkill(client, result.skill);
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  return { body, state, type, restore };
}

/** Edit or Preview, remembered for every skill. */
export function useSkillView(): ["edit" | "preview", (next: "edit" | "preview") => void] {
  const [view, setViewState] = useState<"edit" | "preview">("edit");
  useEffect(() => {
    if (window.localStorage.getItem(VIEW_KEY) === "preview") setViewState("preview");
  }, []);
  const setView = useCallback((next: "edit" | "preview") => {
    setViewState(next);
    window.localStorage.setItem(VIEW_KEY, next);
  }, []);
  return [view, setView];
}

export function ViewSwitch({ view, onChange }: { view: "edit" | "preview"; onChange: (next: "edit" | "preview") => void }) {
  return (
    <div className="flex overflow-hidden rounded-md border border-line text-[12px]" role="group" aria-label="View">
      {(["edit", "preview"] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          onClick={() => onChange(value)}
          className={cx("flex items-center gap-1 px-2 py-0.5 [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:px-3", view === value ? "bg-hover font-medium text-ink" : "text-muted hover:text-ink")}
        >
          {value === "edit" ? <PenLine size={11} /> : <Eye size={11} />} {value === "edit" ? "Edit" : "Preview"}
        </button>
      ))}
    </div>
  );
}

/** The text, rendered (Preview, parsed once per text) or in the editor (Edit). */
export function SkillBody({ view, body, label, onType }: { view: "edit" | "preview"; body: string; label: string; onType: (value: string) => void }) {
  const rendered = useMemo(() => (view === "preview" ? <MarkdownText text={skillPreview(body).text} className="space-y-3 text-[14px] leading-[1.7]" /> : null), [view, body]);
  if (rendered) {
    return (
      <div className="mt-3 max-h-[70vh] min-h-[340px] overflow-auto rounded-md border border-line bg-bg" data-testid="skill-preview">
        <article className="code-preview-markdown !px-6 !py-5">{rendered}</article>
      </div>
    );
  }
  return (
    <textarea
      value={body}
      aria-label={label}
      onChange={(event) => onType(event.target.value)}
      spellCheck={false}
      className="field mt-3 h-[340px] w-full resize-y font-mono text-[12.5px] leading-5"
    />
  );
}

/** How often the owner's computers used the skill (find-skill and runs there), as they reported it. */
export function computerUsesLine(uses: SkillComputerUses): string {
  const times = `${uses.count.toLocaleString()} ${uses.count === 1 ? "time" : "times"}`;
  const where = uses.computers === 1 ? "your computer" : `${uses.computers} of your computers`;
  return `Used ${times} on ${where}, last ${relative(uses.lastAt)}`;
}

export function SaveLine({ state, lastUsedAt, computerUses }: { state: "saved" | "saving" | "dirty"; lastUsedAt?: string | null; computerUses?: SkillComputerUses | null }) {
  return (
    <div className="mt-1.5 flex flex-wrap gap-x-3 text-[12.5px] text-muted">
      <span data-testid="skill-save-state">{state === "saved" ? "Saved" : state === "saving" ? "Saving…" : "Unsaved changes"}</span>
      <span className="text-faint" title={lastUsedAt ? dateTime(lastUsedAt) : undefined}>{lastUsedAt ? `Last used ${relative(lastUsedAt)}` : "Not used by a run yet"}</span>
      {computerUses ? <span className="text-faint" data-testid="skill-computer-uses" title={dateTime(computerUses.lastAt)}>{computerUsesLine(computerUses)}</span> : null}
    </div>
  );
}

export const SkillDetail = memo(function SkillDetail({ skill }: { skill: SkillRecord }) {
  const { body, state, type, restore } = useSkillBody(skill);
  const [view, setView] = useSkillView();
  return (
    <div className="tile min-w-0 rounded-lg bg-panel p-5" data-skill-detail={skill.id}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-64 space-y-1.5">
          <FieldSave skill={skill} field="name" label="Skill name" placeholder="Name" className="text-[16px] font-semibold" />
          <FieldSave skill={skill} field="description" label="Description" placeholder="When should agents use it?" className="text-[13px]" />
        </div>
        <div className="flex shrink-0 items-center gap-1 max-sm:ml-auto">
          <ViewSwitch view={view} onChange={setView} />
          <ExportMenu load={() => skillDoc({ ...skill, body })} />
          <ShareButton target={{ kind: "skill", resourceId: skill.id, title: skill.name }} />
        </div>
      </div>
      <SkillBody view={view} body={body} label="Instructions" onType={type} />
      <SaveLine state={state} lastUsedAt={skill.lastUsedAt} computerUses={skill.computerUses} />
      <VersionHistory skill={skill} restoring={restore.isPending} onRestore={(version) => restore.mutateAsync(version)} />
    </div>
  );
});
