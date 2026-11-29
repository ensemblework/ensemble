"use client";

import { useMutation, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { ChevronRight, Eye, PenLine, Plus, Search, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/toast";
import { Empty, QueryError, SkeletonRows, Tag, Toggle, cx } from "@/components/ui";
import { api, type SkillRecord } from "@/lib/api";
import { ShareButton } from "@/components/sharing/share-dialog";
import { dateTime, plural, relative } from "@/lib/format";
import { askText } from "@/components/ask-dialog";
import { ExportMenu } from "@/components/export-menu";
import { skillDoc } from "@/lib/export/items";
import { MarkdownText } from "@/components/markdown-text";
import { skillPreview } from "@/lib/skill-preview";

const VIEW_KEY = "ensemble.skills.view";
/** The body saves this long after the person stops typing. */
export const SAVE_DELAY_MS = 900;

/** Where a skill came from, in words (`provenance`). */
export function skillOrigin(skill: Pick<SkillRecord, "provenance" | "minedFrom">): string {
  if (skill.provenance === "declared") return "Written by you";
  if (skill.provenance === "mined") return skill.minedFrom ? `Learned from ${plural(skill.minedFrom, "completed item")}` : "Learned from your work";
  if (skill.provenance === "bootstrap") return "Starter skill";
  return "Draft";
}

/** Skills whose name, description or instructions have the search words. */
export function matchSkills(skills: SkillRecord[], search: string): SkillRecord[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return skills;
  return skills.filter((skill) => {
    const text = `${skill.name}\n${skill.description}\n${skill.body}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/**
 * The list in the order it first loaded: turning a skill off (the server lists enabled skills first)
 * does not move it while the page is open. A skill made since goes first.
 */
export function stableOrder(skills: SkillRecord[], seen: string[]): SkillRecord[] {
  const known = new Map(seen.map((id, index) => [id, index]));
  const fresh = skills.filter((skill) => !known.has(skill.id));
  const kept = skills.filter((skill) => known.has(skill.id)).sort((a, b) => known.get(a.id)! - known.get(b.id)!);
  return [...fresh, ...kept];
}

export function useSkillOrder(skills: SkillRecord[] | undefined): SkillRecord[] {
  const seen = useRef<string[]>([]);
  if (!skills) return [];
  const ordered = stableOrder(skills, seen.current);
  seen.current = ordered.map((skill) => skill.id);
  return ordered;
}

export function SkillList({ query, skills, selectedId, onCreated, onDeleted }: { query: UseQueryResult<{ skills: SkillRecord[] }>; skills: SkillRecord[]; selectedId: string | null; onCreated: (id: string) => void; onDeleted: (id: string) => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const list = matchSkills(skills, search);
  const toggle = useMutation({
    mutationFn: (input: { id: string; enabled: boolean }) => api.patchSkill(input.id, { enabled: input.enabled }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["skills"] }),
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteSkill(id),
    onSuccess: (_result, id) => {
      client.setQueryData<{ skills: SkillRecord[] }>(["skills"], (current) => current ? { skills: current.skills.filter(skill => skill.id !== id) } : current);
      onDeleted(id);
      void client.invalidateQueries({ queryKey: ["skills"] });
      void client.invalidateQueries({ queryKey: ["entities"] });
      void client.invalidateQueries({ queryKey: ["graph"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const create = useMutation({
    mutationFn: async () => {
      const name = await askText({ title: "New skill", label: "What should the agent get good at?", placeholder: "Writing release notes", confirm: "Create skill" });
      if (!name) return null;
      return api.createSkill(name);
    },
    onSuccess: (created) => {
      if (!created) return;
      void client.invalidateQueries({ queryKey: ["skills"] });
      onCreated(created.skill.id);
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  return (
    <div>
      <div className="tile compound-field flex items-center gap-1.5 rounded-md bg-panel px-2 py-1.5">
        <Search size={13} className="text-faint" aria-hidden />
        <input
          value={search}
          aria-label="Search skills"
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search skills…"
          className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint"
        />
      </div>
      <div className="mb-2 mt-3 flex items-center justify-between text-[12.5px] text-muted">
        <span>{search.trim() ? `${list.length} of ${plural(skills.length, "skill")}` : plural(list.length, "skill")}</span>
        <button type="button" className="btn-ghost py-0.5" onClick={() => create.mutate()}>
          <Plus size={13} /> New skill
        </button>
      </div>
      {query.error ? (
        <QueryError error={query.error} retry={() => void query.refetch()} />
      ) : query.isLoading ? (
        <SkeletonRows count={6} />
      ) : list.length === 0 ? (
        skills.length ? <p className="rounded-md border border-dashed border-line px-3 py-3 text-[13px] text-muted" role="status">No skills match “{search.trim()}”.</p> : <Empty>No skills yet. Create one to teach the agent how you like things done.</Empty>
      ) : (
        <div className="space-y-2">
          {list.map((skill) => (
            <div
              key={skill.id}
              className={cx("tile group relative rounded-md px-3 py-2.5", skill.id === selectedId ? "bg-accent-soft" : "bg-panel")}
              data-active={skill.id === selectedId || undefined}
              data-skill-card={skill.id}
            >
              <div className="flex min-w-0 items-center justify-between gap-2 pr-7">
                <Link href={`/skills?skill=${skill.id}`} replace scroll={false} className="min-w-0 flex-1 break-words text-[13.5px] font-semibold after:absolute after:inset-0" aria-current={skill.id === selectedId ? "true" : undefined}>{skill.name}</Link>
                <span className="relative z-10 shrink-0">
                  <Toggle label={`Enable ${skill.name}`} checked={toggle.isPending && toggle.variables?.id === skill.id ? toggle.variables.enabled : skill.enabled} disabled={toggle.isPending && toggle.variables?.id === skill.id} onChange={(enabled) => toggle.mutate({ id: skill.id, enabled })} />
                </span>
              </div>
              <button type="button" className="icon-btn absolute right-2 top-2 z-10 h-7 w-7 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(pointer:coarse)]:opacity-100" aria-label={`Delete ${skill.name} permanently`} title="Delete permanently" disabled={remove.isPending && remove.variables === skill.id} onClick={() => remove.mutate(skill.id)}><Trash2 size={13} aria-hidden /></button>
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

/** The open skill, or why there is none: still loading, deleted, or no skills at all. */
export function SkillPane({ loaded, skill, requested }: { loaded: boolean; skill: SkillRecord | null; requested: string | null }) {
  if (skill) return <SkillDetail key={skill.id} skill={skill} />;
  if (loaded && requested) {
    return (
      <div className="tile rounded-lg bg-panel p-5 text-[13.5px] text-muted" role="status">
        This skill was deleted.
      </div>
    );
  }
  return <div />;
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
    onSuccess: () => client.invalidateQueries({ queryKey: ["skills"] }),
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
 * The editor saves the body `SAVE_DELAY_MS` after typing stops. Typing waiting to be saved is saved
 * when the person opens another skill or leaves the page, and the server's copy replaces the editor
 * only when nothing typed is waiting.
 */
export function SkillDetail({ skill }: { skill: SkillRecord }) {
  const client = useQueryClient();
  const toast = useToast();
  const [body, setBody] = useState(skill.body);
  const [state, setState] = useState<"saved" | "saving" | "dirty">("saved");
  const [history, setHistory] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const [view, setViewState] = useState<"edit" | "preview">("edit");
  const timer = useRef<number | undefined>(undefined);
  /** Typed and not yet sent. */
  const pending = useRef<string | null>(null);
  /** Sent and not yet answered. */
  const sending = useRef(0);
  useEffect(() => {
    if (window.localStorage.getItem(VIEW_KEY) === "preview") setViewState("preview");
  }, []);
  const setView = (next: "edit" | "preview") => {
    setViewState(next);
    window.localStorage.setItem(VIEW_KEY, next);
  };
  const preview = view === "preview" ? skillPreview(body) : null;

  useEffect(() => {
    if (pending.current === null && sending.current === 0) {
      setBody(skill.body);
      setState("saved");
    }
  }, [skill.body]);

  const save = useMutation({
    mutationFn: (value: string) => api.saveSkillBody(skill.id, value),
    onMutate: () => {
      sending.current += 1;
      setState("saving");
    },
    onSuccess: () => {
      sending.current -= 1;
      if (pending.current === null && sending.current === 0) setState("saved");
      void client.invalidateQueries({ queryKey: ["skills"] });
    },
    onError: (error, value) => {
      sending.current -= 1;
      // Waiting again, so leaving the skill or the page sends it. Newer typing already holds the whole body.
      if (pending.current === null) pending.current = value;
      setState("dirty");
      toast((error as Error).message, { tone: "error" });
    },
  });
  const send = useCallback(() => {
    window.clearTimeout(timer.current);
    const value = pending.current;
    pending.current = null;
    if (value !== null) save.mutate(value);
  }, [save]);

  // Leaving: what is typed is saved, not dropped (another skill opened, the tab hidden or closed).
  const id = skill.id;
  const leaving = useRef({ client, toast });
  leaving.current = { client, toast };
  useEffect(() => {
    const leave = () => {
      window.clearTimeout(timer.current);
      const value = pending.current;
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
      if (value !== null) void api.saveSkillBody(id, value).then(() => queries.invalidateQueries({ queryKey: ["skills"] }), (error: Error) => notify(error.message, { tone: "error" }));
    };
  }, [id]);

  const restore = useMutation({
    mutationFn: (version: number) => {
      // The restored text replaces the editor: typing waiting to be saved must not write over it.
      window.clearTimeout(timer.current);
      pending.current = null;
      return api.restoreSkill(skill.id, version, skill.version);
    },
    onSuccess: (result) => {
      setBody(result.skill.body);
      setState("saved");
      setViewing(null);
      void client.invalidateQueries({ queryKey: ["skills"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const shown = viewing === null ? null : skill.versions.find((row) => row.version === viewing) ?? null;

  return (
    <div className="tile min-w-0 rounded-lg bg-panel p-5" data-skill-detail={skill.id}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-64 space-y-1.5">
          <FieldSave skill={skill} field="name" label="Skill name" placeholder="Name" className="text-[16px] font-semibold" />
          <FieldSave skill={skill} field="description" label="Description" placeholder="When should agents use it?" className="text-[13px]" />
        </div>
        <div className="flex shrink-0 items-center gap-1 max-sm:ml-auto">
          <div className="flex overflow-hidden rounded-md border border-line text-[12px]" role="group" aria-label="View">
            {(["edit", "preview"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={view === value}
                onClick={() => setView(value)}
                className={cx("flex items-center gap-1 px-2 py-0.5 [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:px-3", view === value ? "bg-hover font-medium text-ink" : "text-muted hover:text-ink")}
              >
                {value === "edit" ? <PenLine size={11} /> : <Eye size={11} />} {value === "edit" ? "Edit" : "Preview"}
              </button>
            ))}
          </div>
          <ExportMenu load={() => skillDoc({ ...skill, body })} />
          <ShareButton target={{ kind: "skill", resourceId: skill.id, title: skill.name }} />
        </div>
      </div>
      {preview ? (
        <div className="mt-3 max-h-[70vh] min-h-[340px] overflow-auto rounded-md border border-line bg-bg" data-testid="skill-preview">
          <article className="code-preview-markdown !px-6 !py-5">
            <MarkdownText text={preview.text} className="space-y-3 text-[14px] leading-[1.7]" />
          </article>
        </div>
      ) : (
        <textarea
          value={body}
          aria-label="Instructions"
          onChange={(event) => {
            setBody(event.target.value);
            setState("dirty");
            pending.current = event.target.value;
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(send, SAVE_DELAY_MS);
          }}
          spellCheck={false}
          className="field mt-3 h-[340px] w-full resize-y font-mono text-[12.5px] leading-5"
        />
      )}
      <div className="mt-1.5 flex flex-wrap gap-x-3 text-[12.5px] text-muted">
        <span data-testid="skill-save-state">{state === "saved" ? "Saved" : state === "saving" ? "Saving…" : "Unsaved changes"}</span>
        <span className="text-faint" title={skill.lastUsedAt ? dateTime(skill.lastUsedAt) : undefined}>{skill.lastUsedAt ? `Last used ${relative(skill.lastUsedAt)}` : "Not used by a run yet"}</span>
      </div>

      <button type="button" onClick={() => setHistory(!history)} aria-expanded={history} className="mt-3 flex items-center gap-1 text-[13px] font-medium">
        <ChevronRight size={13} className={cx("transition-transform", history && "rotate-90")} />
        Version history
      </button>
      {history ? (
        <div className="mt-2 space-y-1">
          {skill.versions.map((version) => (
            <div key={version.id} className={cx("row-tile flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-[12.5px]", viewing === version.version && "bg-hover")}>
              <span className="min-w-0">
                v{version.version} · {version.note ?? "edit"} · <span className="text-muted">{dateTime(version.createdAt)}</span>
              </span>
              {version.version === skill.version ? (
                <Tag tone="green">current</Tag>
              ) : (
                <button type="button" className="btn-ghost py-0 text-[12px]" aria-pressed={viewing === version.version} onClick={() => setViewing(viewing === version.version ? null : version.version)}>
                  View
                </button>
              )}
            </div>
          ))}
          {shown ? (
            <section className="mt-2 rounded-md border border-line bg-bg" aria-label={`Version ${shown.version}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 text-[12.5px]">
                <span className="font-medium">v{shown.version} · {shown.note ?? "edit"}</span>
                <span className="flex items-center gap-1">
                  <button type="button" className="btn py-0.5 text-[12px]" disabled={restore.isPending} onClick={() => restore.mutate(shown.version)}>
                    Restore v{shown.version}
                  </button>
                  <button type="button" className="icon-btn" aria-label="Close version" onClick={() => setViewing(null)}>
                    <X size={13} />
                  </button>
                </span>
              </div>
              <article className="code-preview-markdown max-h-[360px] overflow-auto !px-5 !py-4" data-testid="skill-version-body">
                <MarkdownText text={skillPreview(shown.body).text} className="space-y-3 text-[13.5px] leading-[1.65]" />
              </article>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
