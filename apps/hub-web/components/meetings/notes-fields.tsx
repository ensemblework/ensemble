"use client";

import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderKanban, Trash2 } from "lucide-react";
import { markdownParagraphsDocument, type PageDocument, type PageMention } from "@ensemble/shared-types";
import { api, type MeetingSessionRecord } from "@/lib/api";
import { useEntities } from "@/lib/entities";
import { meetingDoc } from "@/lib/export/items";
import { blockEditor, warmPeek } from "@/lib/warm";
import { textToDoc } from "../editor/doc";
import { mentionHref } from "../editor/editor-commands";
import { PageContent } from "../pages/page-content";
import { PageTitleField } from "../pages/title-field";
import { ExportMenu } from "../export-menu";
import { ShareButton } from "../sharing/share-dialog";
import { AskNodeButton } from "../nodes/ask-node";
import { confirmAction } from "../ask-dialog";
import { useToast } from "../toast";
import { MenuItem, Popover, Skeleton } from "../ui";
import { DrawButton } from "../editor/page-ink/draw-button";
import { BackgroundButton } from "../paper/background-picker";

/** Which project these notes belong to; they then also show on that project's page. */
function MeetingProject({ session }: { session: MeetingSessionRecord }) {
  const client = useQueryClient();
  const toast = useToast();
  const [wanted, setWanted] = useState(false);
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects, enabled: wanted || Boolean(session.projectId) });
  const set = useMutation({
    mutationFn: (projectId: string | null) => api.setMeetingProject(session.id, projectId),
    onSuccess: (result) => {
      client.setQueryData<Awaited<ReturnType<typeof api.meetingSession>>>(["meeting-session", session.id], (cached) => cached ? { ...cached, session: { ...cached.session, projectId: result.session.projectId } } : cached);
      void client.invalidateQueries({ queryKey: ["meeting-sessions"] });
      void client.invalidateQueries({ predicate: (query) => query.queryKey[0] === "project" });
    },
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  const current = projects.data?.projects.find((row) => row.id === session.projectId);
  const active = (projects.data?.projects ?? []).filter((row) => row.status !== "done" || row.id === session.projectId);
  return (
    <Popover width={260} trigger={(open, toggle) => (
      <button type="button" className="btn" aria-expanded={open} onPointerDown={() => setWanted(true)} onFocus={() => setWanted(true)} onClick={toggle}>
        <FolderKanban size={14} /> {session.projectId ? current?.name ?? "Project" : "Add to project"}
      </button>
    )}>
      {(close) => <>
        {projects.isPending ? <p className="px-2 py-2 text-[12.5px] text-muted">Loading…</p> : active.length ? active.map((row) => (
          <MenuItem key={row.id} active={row.id === session.projectId} hint={row.id === session.projectId ? "✓" : undefined} onClick={() => { set.mutate(row.id === session.projectId ? null : row.id); close(); }}>{row.name}</MenuItem>
        )) : <p className="px-2 py-2 text-[12.5px] text-muted">No projects yet. Start one in Context › Projects.</p>}
      </>}
    </Popover>
  );
}

/** The page editor's props this field uses. Tests pass a stand-in; the app loads the block editor. */
export type NotesEditor = ComponentType<{
  initial: PageDocument;
  entities: ReturnType<typeof useEntities>["get"];
  onChange: (doc: PageDocument) => void;
  onMentionClick?: (mention: PageMention) => void;
  placeholder?: string;
  editable?: boolean;
  page?: { kind: string; id: string };
  comments?: boolean;
  remote?: { doc: PageDocument; stamp: number } | null;
}>;

function useNotesEditor(given?: NotesEditor): NotesEditor | null {
  const [Editor, setEditor] = useState<NotesEditor | null>(() => given ?? (blockEditor as NotesEditor | null));
  useEffect(() => {
    if (Editor) return;
    let live = true;
    void warmPeek().then(() => {
      if (live && blockEditor) setEditor(() => blockEditor as NotesEditor);
    });
    return () => {
      live = false;
    };
  }, [Editor]);
  return Editor;
}

const docOf = (session: MeetingSessionRecord): PageDocument => session.content ?? textToDoc(session.notes);

type Draft = { title: string; content: PageDocument };
// Retain an unsuccessful draft across SPA navigation; only an authorized session renders it.
const drafts = new Map<string, Draft>();
const bases = new Map<string, { title: string; content: PageDocument | null; notes: string }>();
const writes = new Map<string, Promise<unknown>>();
/** The open notes' save, so a delete from the shelf saves what is waiting first. */
const savers = new Map<string, () => Promise<boolean>>();

/** Saves typing that waits in the notes on screen; true when nothing is left unsaved. */
export function saveMeetingNotesNow(sessionId: string): Promise<boolean> {
  return savers.get(sessionId)?.() ?? Promise.resolve(true);
}

/** An editor can reopen while the previous instance is still saving. */
function saveInOrder<T>(id: string, save: () => Promise<T>): Promise<T> {
  const previous = writes.get(id) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(save);
  writes.set(id, next);
  void next.finally(() => { if (writes.get(id) === next) writes.delete(id); }).catch(() => undefined);
  return next;
}

/**
 * A meeting's title and notes. The notes are a page (the block editor): `/` for blocks, `@` to
 * mention, `@ensemble` to ask in place. No comments. Saves go in order, 600 ms after typing stops.
 */
export function MeetingNotesFields({ session, onRemoved, editor, details }: { session: MeetingSessionRecord; onRemoved: () => void; editor?: NotesEditor; details?: ReactNode }) {
  const client = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const entities = useEntities();
  const Editor = useNotesEditor(editor);
  // Notes saved as Markdown in plain paragraphs (before the editor read Markdown) open as real
  // blocks, saved once.
  const [repaired] = useState(() => (drafts.has(session.id) ? null : markdownParagraphsDocument(session.content)));
  const [draft, setDraft] = useState<Draft>(() => drafts.get(session.id) ?? { title: session.title, content: repaired ?? docOf(session) });
  const [initial] = useState(() => draft.content);
  const known = useRef(JSON.stringify(session.content ?? null));
  const [remote, setRemote] = useState<{ doc: PageDocument; stamp: number } | null>(null);
  const latest = useRef(draft);
  const pending = useRef(drafts.has(session.id));
  const saving = useRef<Promise<boolean> | null>(null);
  const mounted = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [status, setStatus] = useState(pending.current ? "Unsaved changes" : "Edits save automatically");
  const [failed, setFailed] = useState(false);
  const [removing, setRemoving] = useState(false);
  const savedTitle = useRef(session.title);
  const base = useRef(bases.get(session.id) ?? { title: session.title, content: session.content ?? null, notes: session.notes });

  const flush = async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current);
    if (saving.current) { if (!(await saving.current)) return false; return flush(); }
    if (!pending.current) return true;
    const submitted = latest.current;
    const snapshot = { ...submitted, title: submitted.title.trim() || savedTitle.current };
    pending.current = false;
    if (mounted.current) { setStatus("Saving…"); setFailed(false); }
    const work = (async () => {
      try {
        const result = await saveInOrder(session.id, () => api.updateMeeting(session.id, snapshot, base.current));
        base.current = { title: result.session.title, content: result.session.content ?? null, notes: result.session.notes };
        bases.set(session.id, base.current);
        savedTitle.current = result.session.title;
        known.current = JSON.stringify(result.session.content ?? null);
        if (!pending.current) {
          latest.current = { title: result.session.title, content: docOf(result.session) };
          setDraft(latest.current);
          setRemote({ doc: latest.current.content, stamp: Date.now() });
        }
        client.setQueryData<Awaited<ReturnType<typeof api.meetingSession>>>(["meeting-session", session.id], (cached) => cached ? { ...cached, session: result.session } : cached);
        if (drafts.get(session.id) === submitted) { drafts.delete(session.id); bases.delete(session.id); }
        if (mounted.current) setStatus(pending.current ? "Unsaved changes" : "Saved");
        void client.invalidateQueries({ queryKey: ["meeting-sessions"] });
        return true;
      } catch (error) {
        pending.current = true;
        if (!drafts.has(session.id)) drafts.set(session.id, latest.current);
        if (mounted.current) { setStatus(`Not saved: ${(error as Error).message}`); setFailed(true); }
        else toast("Meeting notes were not saved. Reopen the meeting to retry.", { tone: "error" });
        return false;
      }
    })();
    saving.current = work;
    const ok = await work;
    saving.current = null;
    return ok && (pending.current ? flush() : true);
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;

  const edit = (next: Draft) => {
    latest.current = next;
    drafts.set(session.id, next);
    bases.set(session.id, base.current);
    pending.current = true;
    setDraft(next);
    setStatus("Unsaved changes");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flushRef.current(); }, 600);
  };

  useEffect(() => {
    mounted.current = true;
    savers.set(session.id, () => flushRef.current());
    if (repaired) edit({ title: session.title, content: repaired });
    else if (pending.current) void flushRef.current();
    const leave = (event: BeforeUnloadEvent) => {
      if (!pending.current && !saving.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", leave);
    return () => {
      mounted.current = false;
      savers.delete(session.id);
      window.removeEventListener("beforeunload", leave);
      if (timer.current) clearTimeout(timer.current);
      void flushRef.current();
    };
  }, []);

  // Notes changed elsewhere (the assistant, another tab) show here when nothing is waiting to save.
  useEffect(() => {
    const incoming = JSON.stringify(session.content ?? null);
    if (pending.current || saving.current) return;
    base.current = { title: session.title, content: session.content ?? null, notes: session.notes };
    savedTitle.current = session.title;
    // The copy that gets saved takes the new title too, or the next keystroke would save the old one back.
    latest.current = { ...latest.current, title: session.title };
    setDraft((value) => ({ ...value, title: session.title }));
    if (incoming === known.current || !session.content) return;
    known.current = incoming;
    latest.current = { ...latest.current, content: session.content };
    setRemote({ doc: session.content, stamp: Date.now() });
  }, [session.content, session.title, session.notes]);

  const onMentionClick = useCallback((mention: PageMention) => {
    const href = mentionHref(mention);
    if (href) router.push(href);
  }, [router]);

  const remove = async () => {
    if (removing) return;
    if (!(await flushRef.current())) return;
    if (!(await confirmAction({ title: "Delete meeting notes?", body: "Move these notes to Trash? You can restore them until the retention period expires.", confirm: "Move to Trash", danger: true }))) return;
    setRemoving(true);
    try {
      await api.deleteMeeting(session.id);
      drafts.delete(session.id);
      void client.invalidateQueries();
      toast("Meeting notes moved to Trash.", { action: { label: "Undo", run: () => {
        void api.restoreDeleted({ kind: "meeting", id: session.id }).then(() => { void client.invalidateQueries(); }).catch((error: Error) => toast(error.message, { tone: "error" }));
      } } });
      onRemoved();
    } catch (error) { toast((error as Error).message, { tone: "error" }); }
    finally { setRemoving(false); }
  };

  return <>
    <div className="flex flex-wrap items-center gap-2">
      <div className="w-full"><PageTitleField value={draft.title} restoreValue={savedTitle.current} label="Meeting title" onDraft={(title) => edit({ ...latest.current, title })} onSave={(title) => edit({ ...latest.current, title })} onCommit={() => { void flushRef.current(); }} /></div>
      <ExportMenu load={() => meetingDoc({ ...session, title: latest.current.title, content: latest.current.content })} />
      <MeetingProject session={session} />
      <ShareButton target={{ kind: "meeting", resourceId: session.id, title: draft.title }} />
      <AskNodeButton subject={{ kind: "meeting", id: session.id, title: draft.title || "Meeting notes" }} />
      <DrawButton page={{ kind: "meeting", id: session.id }} />
      <BackgroundButton target={{ kind: "meeting", id: session.id }} />
      <button type="button" className="icon-btn ml-auto" disabled={removing} aria-label="Delete notes" title="Move these notes to Trash" onClick={() => void remove()}><Trash2 size={14} aria-hidden /></button>
    </div>
    {details}
    <PageContent status={status} error={failed} actions={failed ? <button type="button" className="btn" onClick={() => void flushRef.current()}>Retry save</button> : null} onBlur={() => { void flushRef.current(); }}>
      {Editor ? (
        <Editor
          initial={initial}
          entities={entities.get}
          onChange={(content) => edit({ ...latest.current, content })}
          onMentionClick={onMentionClick}
          placeholder="Type your notes. / for blocks, @ to mention, @ensemble to ask…"
          page={{ kind: "meeting", id: session.id }}
          comments={false}
          remote={remote}
        />
      ) : <Skeleton className="h-40 w-full" />}
    </PageContent>
  </>;
}
