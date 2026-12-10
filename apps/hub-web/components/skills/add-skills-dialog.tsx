"use client";

import { skillKind } from "@ensemble/shared-types";
import { catalogInput, catalogSkill, parseSkillInput, readSkillSource, type CatalogSkill, type SkillCandidate, type SkillInput, type SourceRead } from "@ensemble/skill-library";
import { useQueryClient } from "@tanstack/react-query";
import { Check, CircleAlert, CircleCheck, Copy, Link as LinkIcon, Lock, Search, TriangleAlert, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { useToast } from "@/components/toast";
import { Dialog, InfoTip, SkeletonRows, Spinner, cx } from "@/components/ui";
import { ApiError, api, type AddLibrarySkillsResult, type SkillSummary } from "@/lib/api";
import { plural } from "@/lib/format";
import { addBatches, candidateFromText, freeSlug, inLibrary, inputLabel, nameTaken, readFailure, sourceLabel, tooLong, type ReadNote } from "./add-skills";
import { SkillPreview } from "./add-preview";
import { CatalogBrowse, CategoryChips } from "./catalog-browse";
import { githubFetch, libraryName } from "./library";
import { SourcePick, VIEW_FOOTER, VIEW_SCROLL, candidateName } from "./source-pick";
import { SKILL_LIST_KEY, addSkillRows, applySkill } from "./skill-data";

const FIELD_TIP = "Paste a GitHub repository, folder or SKILL.md link, a skills.sh page, or a command such as npx skills add owner/repo. You can also drop a SKILL.md file here. Your browser reads public repositories from GitHub; private ones need the CLI.";

type Note =
  | ReadNote
  | { kind: "reading"; text: string }
  | { kind: "added"; text: string; retry?: () => void };

/** Where Back returns to from a preview, and what it focuses there. */
type Back = { to: "browse"; catalogId?: string } | { to: "pick"; read: SourceRead; path: string };

type View =
  | { kind: "browse" }
  | { kind: "reading" }
  | { kind: "pick"; read: SourceRead }
  | { kind: "preview"; candidate: SkillCandidate | null; name: string; source: string; back: Back };

const NARROW = "(max-width: 767px)";
function useNarrow(): boolean {
  return useSyncExternalStore(
    (listener) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const query = window.matchMedia(NARROW);
      query.addEventListener("change", listener);
      return () => query.removeEventListener("change", listener);
    },
    () => typeof window.matchMedia === "function" && window.matchMedia(NARROW).matches,
    () => false,
  );
}

/**
 * Add skills (SPEC §4): one field that searches the catalog or reads a source (a GitHub or skills.sh link,
 * `owner/repo`, an `npx skills add` command, a dropped SKILL.md), a pick list for a source with several
 * skills, and a preview before adding. The browser reads GitHub itself; the server only stores the result.
 */
export function AddSkillsDialog({ open, onClose, onAdded, initial, library, skills }: {
  open: boolean;
  /** `addedId`: the last skill added, to open in the Library. */
  onClose: (addedId?: string) => void;
  /** An add still on its way when the dialog closed has landed: the skill to open. */
  onAdded?: (id: string) => void;
  /** `input`: a link or `owner/repo` to fill in (read at once when it is on GitHub); `catalogId`: a catalog skill to preview. */
  initial?: { input?: string; catalogId?: string };
  library: SkillSummary[];
  /** Every skill (Learned and Library), for names already in use. */
  skills: SkillSummary[];
}) {
  const client = useQueryClient();
  const toast = useToast();
  const narrow = useNarrow();
  const [text, setText] = useState(initial?.input ?? "");
  const [category, setCategory] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: "browse" });
  const [note, setNote] = useState<Note | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const reading = useRef<AbortController | null>(null);
  const lastAdded = useRef<string | undefined>(undefined);
  const closed = useRef(false);
  /** What gets focus after the next view change; by default the view's heading. */
  const focusNext = useRef<(() => void) | null>(null);

  const parsed = useMemo(() => parseSkillInput(text), [text]);
  const input = parsed.ok ? parsed.input : null;
  const repo = input?.kind === "github" ? input.repo : null;
  // A link Ensemble cannot read here (GitLab, a local folder, project guidance) says why under the field.
  const refusal = !parsed.ok && parsed.error !== "empty" && parsed.error !== "not_understood" ? parsed.message : null;

  // An add on its way keeps going after Close: it lands in the list and opens (`onAdded`).
  const close = () => {
    closed.current = true;
    reading.current?.abort();
    onClose(lastAdded.current);
  };

  const changeView = (next: View, then?: () => void) => {
    focusNext.current = then ?? null;
    setView(next);
  };
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    scroller.current?.scrollTo?.({ top: 0 });
    const then = focusNext.current;
    focusNext.current = null;
    if (then) then();
    else heading.current?.focus({ preventScroll: true });
  }, [view]);

  const stopReading = () => {
    reading.current?.abort();
    reading.current = null;
  };

  /** Reads a pasted source: one skill opens its preview, several the pick list. */
  const readSource = async (source: SkillInput) => {
    stopReading();
    const controller = new AbortController();
    reading.current = controller;
    const label = inputLabel(source);
    setNote({ kind: "reading", text: `Reading ${label}…` });
    changeView({ kind: "reading" }, () => undefined);
    try {
      const read = await readSkillSource(source, { fetch: githubFetch, signal: controller.signal });
      if (controller.signal.aborted) return;
      setNote(null);
      if (!read.candidates.length) {
        setNote({ kind: "error", text: "No SKILL.md found at this link." });
        changeView({ kind: "browse" }, () => field.current?.focus());
      } else if (read.candidates.length === 1) {
        const candidate = read.candidates[0]!;
        changeView({ kind: "preview", candidate, name: candidateName(candidate), source: read.label, back: { to: "browse" } });
      } else {
        // Skills the link names (`@skill`, `--skill`) start chosen.
        setSelected(new Set(source.skills.length ? read.candidates.filter((candidate) => !tooLong(candidate) && !inLibrary(library, candidate.source)).map((candidate) => candidate.path) : []));
        changeView({ kind: "pick", read });
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setNote(readFailure(error, source));
      changeView({ kind: "browse" }, () => field.current?.focus());
    } finally {
      if (reading.current === controller) reading.current = null;
    }
  };

  /** A catalog skill's preview: shown at once, its text read from GitHub. */
  const openCatalog = async (skill: CatalogSkill) => {
    stopReading();
    const controller = new AbortController();
    reading.current = controller;
    setNote(null);
    changeView({ kind: "preview", candidate: null, name: skill.name, source: skill.source.repo, back: { to: "browse", catalogId: skill.id } });
    try {
      const read = await readSkillSource(catalogInput(skill), { fetch: githubFetch, signal: controller.signal, catalogId: skill.id });
      if (controller.signal.aborted) return;
      const candidate = read.candidates[0];
      if (!candidate) throw new Error("No SKILL.md found at this link.");
      setView((current) => current.kind === "preview" && current.back.to === "browse" && current.back.catalogId === skill.id ? { ...current, candidate } : current);
    } catch (error) {
      if (controller.signal.aborted) return;
      setNote(readFailure(error, catalogInput(skill)));
      changeView({ kind: "browse" }, () => focusCard(skill.id));
    } finally {
      if (reading.current === controller) reading.current = null;
    }
  };

  const focusCard = (catalogId: string) => document.querySelector<HTMLElement>(`[data-catalog-id="${catalogId}"]`)?.focus({ preventScroll: false });

  const back = (from: Back) => {
    stopReading();
    if (from.to === "pick") {
      changeView({ kind: "pick", read: from.read }, () => {
        const row = [...document.querySelectorAll<HTMLElement>("[data-pick-path]")].find((node) => node.dataset.pickPath === from.path);
        (row?.querySelector<HTMLElement>("button") ?? row?.querySelector<HTMLElement>("input"))?.focus();
      });
    }
    else changeView({ kind: "browse" }, from.catalogId ? () => focusCard(from.catalogId!) : () => field.current?.focus());
  };

  // `initial`: a link to read, or a catalog skill to preview, when the dialog opens.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const skill = initial?.catalogId ? catalogSkill(initial.catalogId) : undefined;
    if (skill) void openCatalog(skill);
    // A shared link reads GitHub at once (skills.sh links to a repository read as GitHub); another site waits for Enter.
    else if (input?.kind === "github") void readSource(input);
    // Only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => () => reading.current?.abort(), []);

  /** Adds skills; the dialog stays open on the catalog with what was added. A name in use gets a number on the server. */
  const add = async (items: SkillCandidate[], from: string) => {
    setAdding(true);
    // In requests under the server's caps; a request that fails counts its skills as not added.
    const result: AddLibrarySkillsResult = { added: [], already: [], errors: [] };
    let offset = 0;
    try {
      for (const batch of addBatches(items.map((candidate) => ({ body: candidate.body, source: candidate.source, license: candidate.license })))) {
        const at = offset;
        offset += batch.length;
        try {
          const part = await api.addLibrarySkills(batch);
          result.added.push(...part.added);
          result.already.push(...part.already.map((row) => ({ ...row, index: row.index + at })));
          result.errors.push(...part.errors.map((row) => ({ ...row, index: row.index + at })));
        } catch (error) {
          result.errors.push(...batch.map((_item, index) => ({ index: at + index, error: (error as Error).message })));
        }
      }
    } finally {
      setAdding(false);
    }
    const done = result.added.length + result.already.length;
    const failed = result.errors.flatMap((row) => (items[row.index] ? [items[row.index]!] : []));
    const last = result.added.at(-1)?.id ?? result.already.at(-1)?.id;
    if (last) lastAdded.current = last;
    addSkillRows(client, result.added);
    if (!done) {
      toast(result.errors[0]?.error ?? "Could not add the skill. Try again.", { tone: "error" });
      return;
    }
    if (closed.current) {
      onAdded?.(last!);
      return;
    }
    setText("");
    setSelected(new Set());
    setNote(failed.length
      ? { kind: "added", text: `Added ${done} of ${items.length}. ${failed.map(candidateName).join(", ")} could not be added.`, retry: () => void add(failed, from) }
      : { kind: "added", text: items.length === 1 ? `Added ${candidateName(items[0]!)}.` : `Added ${plural(items.length, "skill")} from ${from}.` });
    changeView({ kind: "browse" }, () => field.current?.focus());
  };

  /** "Replace yours": the Library skill with this name takes the new source and text (its old text stays in history). */
  const replace = async (existing: SkillSummary, candidate: SkillCandidate) => {
    setAdding(true);
    try {
      const result = await api.replaceLibrarySkill(existing.id, { body: candidate.body, source: candidate.source, license: candidate.license, expectedVersion: existing.version });
      lastAdded.current = existing.id;
      applySkill(client, result.skill);
      // Its name may now be another catalog skill's.
      void client.invalidateQueries({ queryKey: SKILL_LIST_KEY });
      if (closed.current) {
        onAdded?.(existing.id);
        return;
      }
      setText("");
      setNote({ kind: "added", text: `Replaced ${libraryName(existing)}.` });
      changeView({ kind: "browse" }, () => field.current?.focus());
    } catch (error) {
      // Another Library skill already comes from that source: open it.
      const held = error instanceof ApiError && error.status === 409 && error.data && typeof (error.data as { id?: unknown }).id === "string" ? (error.data as { id: string }).id : null;
      if (held) {
        lastAdded.current = held;
        if (!closed.current) close();
        else onAdded?.(held);
        return;
      }
      toast((error as Error).message, { tone: "error" });
    } finally {
      setAdding(false);
    }
  };

  const onDrop = async (event: React.DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (!file) return;
    if (!/\.(?:md|markdown|mdc)$/i.test(file.name)) {
      setNote({ kind: "error", text: "Drop a SKILL.md or another Markdown file." });
      return;
    }
    const candidate = candidateFromText(await file.text(), file.name);
    if ("error" in candidate) {
      setNote({ kind: "error", text: candidate.error });
      return;
    }
    stopReading();
    setNote(null);
    changeView({ kind: "preview", candidate, name: candidateName(candidate), source: file.name, back: { to: "browse" } });
  };

  const copy = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast("Could not copy. Select the command and copy it.", { tone: "error" });
    }
  };

  const shownNote: Note | null = note ?? (refusal ? { kind: "error", text: refusal } : null);
  const showSource = view.kind === "browse" && input && !shownNote;

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Add skills"
      width={880}
      className="flex h-[min(640px,84dvh)] flex-col overflow-hidden max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:top-3 max-md:!h-auto max-md:!max-h-none max-md:!w-full max-md:rounded-b-none max-md:rounded-t-xl"
      bodyClassName="!p-0 relative flex min-h-0 flex-1 flex-col"
    >
      <div
        className="contents"
        onDragEnter={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
        onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
        onDrop={(event) => void onDrop(event)}
      >
        <div className="shrink-0 px-4 pt-3.5">
          <div className="compound-field flex h-10 items-center gap-2 rounded-lg border border-line-strong bg-panel pl-3 pr-1.5">
            <Search size={14} className="shrink-0 text-faint" aria-hidden />
            <input
              ref={field}
              value={text}
              aria-label="Search skills, or paste a link"
              placeholder={narrow ? "Search or paste a link" : "Search skills, or paste a GitHub or skills.sh link"}
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-faint max-md:text-[16px]"
              onChange={(event) => {
                setText(event.target.value);
                setNote(null);
                if (view.kind !== "browse") {
                  stopReading();
                  changeView({ kind: "browse" }, () => undefined);
                }
              }}
              onPaste={(event) => {
                const pasted = event.clipboardData.getData("text");
                const target = event.currentTarget;
                const next = target.value.slice(0, target.selectionStart ?? target.value.length) + pasted + target.value.slice(target.selectionEnd ?? target.value.length);
                const result = parseSkillInput(next);
                if (!result.ok) return;
                event.preventDefault();
                setText(next);
                void readSource(result.input);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (input && view.kind === "browse") void readSource(input);
              }}
            />
            {text ? (
              <button type="button" className="icon-btn shrink-0" aria-label="Clear" onClick={() => { setText(""); setNote(null); stopReading(); if (view.kind !== "browse") changeView({ kind: "browse" }, () => field.current?.focus()); else field.current?.focus(); }}>
                <X size={14} aria-hidden />
              </button>
            ) : null}
            <InfoTip text={FIELD_TIP} label="About adding skills" />
          </div>
          {showSource ? (
            <button
              type="button"
              onClick={() => void readSource(input)}
              className="mt-2 flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left text-[13px]"
              style={{ borderColor: "color-mix(in srgb, var(--accent) 40%, var(--line))", background: "color-mix(in srgb, var(--accent) 8%, var(--panel))" }}
            >
              {input.kind === "github" ? <ProviderLogo id="github" size={16} /> : <LinkIcon size={16} className="shrink-0" aria-hidden />}
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">Read {inputLabel(input)}</span>{" "}
                <span className="text-[12px] text-muted">· find its skills{input.kind === "github" ? " on GitHub" : ""}</span>
              </span>
              <kbd className="shrink-0 rounded border border-line bg-raised px-1 font-mono text-[10.5px] text-muted max-md:hidden">Enter</kbd>
            </button>
          ) : null}
          {shownNote ? <NoteLine note={shownNote} copied={copied} onCopy={(command) => void copy(command)} /> : null}
          {view.kind === "browse" && !input ? <div className="mt-3"><CategoryChips value={category} onChange={setCategory} /></div> : null}
        </div>

        {view.kind === "browse" ? (
          <div ref={scroller} className={VIEW_SCROLL}>
            <CatalogBrowse search={input ? "" : text} category={input ? null : category} repo={repo} library={library} onOpen={(skill) => void openCatalog(skill)} headingRef={heading} />
          </div>
        ) : view.kind === "reading" ? (
          <>
            <div className={VIEW_SCROLL}>
              <SkeletonRows count={4} rowClassName="h-12" />
            </div>
            <div className={VIEW_FOOTER}>
              <span className="flex-1" />
              <button type="button" className="btn-ghost" onClick={() => { stopReading(); setNote(null); changeView({ kind: "browse" }, () => field.current?.focus()); }}>Cancel</button>
            </div>
          </>
        ) : view.kind === "pick" ? (
          <SourcePick
            read={view.read}
            library={library}
            skills={skills}
            selected={selected}
            adding={adding}
            headingRef={heading}
            onToggle={(path, on) => setSelected((current) => { const next = new Set(current); if (on) next.add(path); else next.delete(path); return next; })}
            onSelectAll={(on) => setSelected(new Set(on ? view.read.candidates.filter((candidate) => !tooLong(candidate) && !inLibrary(library, candidate.source)).map((candidate) => candidate.path) : []))}
            onPreview={(candidate) => changeView({ kind: "preview", candidate, name: candidateName(candidate), source: view.read.label, back: { to: "pick", read: view.read, path: candidate.path } })}
            onOpen={(id) => { lastAdded.current = id; close(); }}
            onBack={() => back({ to: "browse" })}
            onAdd={() => void add(view.read.candidates.filter((candidate) => selected.has(candidate.path)), view.read.label)}
          />
        ) : (
          <SkillPreview
            candidate={view.candidate}
            name={view.name}
            source={view.source}
            headingRef={heading}
            onBack={() => back(view.back)}
            footer={<PreviewFooter candidate={view.candidate} library={library} skills={skills} adding={adding} onBack={() => back(view.back)}
              onAdd={() => void add([view.candidate!], view.source)}
              onReplace={(existing) => void replace(existing, view.candidate!)}
              onOpen={(id) => { lastAdded.current = id; close(); }} />}
          />
        )}

        {dragging ? (
          <div
            className="absolute inset-2 z-10 flex items-center justify-center rounded-lg border-2 border-dashed border-accent text-[13px] font-medium text-ink"
            style={{ background: "color-mix(in srgb, var(--accent) 8%, var(--raised))" }}
            onDragLeave={() => setDragging(false)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => void onDrop(event)}
          >
            Drop a SKILL.md to read it
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

function NoteLine({ note, copied, onCopy }: { note: Note; copied: boolean; onCopy: (command: string) => void }) {
  if (note.kind === "reading") {
    return <p role="status" className="mt-2 flex min-h-5 items-center gap-2 text-[12.5px]"><Spinner size={14} /> {note.text}</p>;
  }
  if (note.kind === "added") {
    return (
      <p role="status" className="mt-2 flex min-h-5 flex-wrap items-center gap-2 text-[12.5px]">
        <CircleCheck size={14} className="shrink-0 text-ok" aria-hidden /> {note.text}
        {note.retry ? <button type="button" className="btn-ghost py-0 text-[12.5px]" onClick={note.retry}>Try again</button> : null}
      </p>
    );
  }
  if (note.kind === "cli") {
    const Icon = note.lock ? Lock : CircleAlert;
    return (
      <p role="alert" className="mt-2 flex min-h-5 flex-wrap items-center gap-2 text-[12.5px]">
        <Icon size={14} className={cx("shrink-0", note.lock ? "text-muted" : "text-danger")} aria-hidden />
        <span>{note.text}</span>
        <code className="rounded bg-hover px-[5px] py-px font-mono text-[12px]">{note.command}</code>
        <button type="button" className="icon-btn h-6 w-6" aria-label="Copy the command" onClick={() => onCopy(note.command)}>
          {copied ? <Check size={13} className="text-ok" aria-hidden /> : <Copy size={13} aria-hidden />}
        </button>
      </p>
    );
  }
  return <p role="alert" className="mt-2 flex min-h-5 items-center gap-2 text-[12.5px]"><CircleAlert size={14} className="shrink-0 text-danger" aria-hidden /> {note.text}</p>;
}

function PreviewFooter({ candidate, library, skills, adding, onBack, onAdd, onReplace, onOpen }: {
  candidate: SkillCandidate | null;
  library: SkillSummary[];
  skills: SkillSummary[];
  adding: boolean;
  onBack: () => void;
  onAdd: () => void;
  onReplace: (existing: SkillSummary) => void;
  onOpen: (id: string) => void;
}) {
  const backButton = <button type="button" className="btn-ghost" onClick={onBack}>Back</button>;
  const addLabel = adding ? <><Spinner size={12} /> Adding…</> : "Add to library";
  if (!candidate) {
    return <><span className="flex-1" />{backButton}<button type="button" className="btn-primary" disabled>Add to library</button></>;
  }
  const held = inLibrary(library, candidate.source);
  if (held) {
    return (
      <>
        <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-muted"><CircleCheck size={14} className="shrink-0 text-ok" aria-hidden /> Already in your library.</span>
        <span className="flex-1" />
        {backButton}
        <button type="button" className="btn-primary" onClick={() => onOpen(held.id)}>Open in library</button>
      </>
    );
  }
  if (tooLong(candidate)) {
    return (
      <>
        <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-muted"><CircleAlert size={14} className="shrink-0 text-danger" aria-hidden /> This skill is over 100,000 characters and can&apos;t be added.</span>
        <span className="flex-1" />
        {backButton}
        <button type="button" className="btn-primary" disabled>Add to library</button>
      </>
    );
  }
  const taken = nameTaken(skills, candidate.slug);
  if (taken) {
    const alias = freeSlug(skills, candidate.slug);
    const from = skillKind(taken) === "library" && taken.source ? sourceLabel(taken.source) : null;
    return (
      <>
        <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-muted">
          <TriangleAlert size={14} className="shrink-0 text-warn" aria-hidden />
          <span>You have a skill named <b className="font-medium text-ink">{candidate.slug}</b>{from ? ` from ${from}` : ""}.</span>
        </span>
        <span className="flex-1" />
        {backButton}
        {skillKind(taken) === "library" ? <button type="button" className="btn" disabled={adding} onClick={() => onReplace(taken)}>Replace yours</button> : null}
        <button type="button" className="btn-primary" disabled={adding} onClick={onAdd}>{adding ? addLabel : `Add as ${alias}`}</button>
      </>
    );
  }
  return (
    <>
      <span className="text-[12.5px] text-muted max-sm:hidden">It turns on when you add it. You can turn it off on its card.</span>
      <span className="flex-1" />
      {backButton}
      <button type="button" className="btn-primary" disabled={adding} onClick={onAdd}>{addLabel}</button>
    </>
  );
}
