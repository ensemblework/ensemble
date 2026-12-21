"use client";

import { useQueryClient } from "@tanstack/react-query";
import { EditorContent, useEditor, type Editor, type JSONContent } from "@tiptap/react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useRef, type MutableRefObject } from "react";
import type { PageDocument, PageMention } from "@ensemble/shared-types";
import { api, currentLink, inItemView } from "@/lib/api";
import { diagramMentionIds, editorExtensions, type EntitySource } from "./extensions";
import { BlockControls } from "./block-controls";
import { inviteForPublicAI } from "../sharing/join-invitation";
import { LinkPopover } from "./link-popover";
import { SelectionBar } from "./selection-bar";
import { PAGE_BODY_ATTRIBUTE } from "./page-body";
import { FileChooser } from "./file-chooser";
import { acceptsDocument, replaceDocument, type EditorControl } from "./replace-doc";
import { RemoteCarets } from "./remote-carets";
import { CollabSync, type CollabBinding } from "./collab";
import { useModuleState } from "@/lib/use-module";
import { useDrawingTools } from "@/lib/drawing-tools";
import { MAX_PAGE_DEPTH } from "./nested-page";
import { usePeek } from "../shell/peek";
import { markFreshPage } from "../pages/fresh-page";
import { useToast } from "../toast";
import { openContextMenu } from "../context-menu/menu-store";
import { usePageMenu } from "../context-menu/page-menu";
import { warmSpelling } from "../context-menu/spelling";
import { editorMenu } from "./editor-menu";
import { EnsembleAsk } from "./ensemble-ask";
import { PageInk } from "./page-ink/page-ink";

const CommentLayer = dynamic(() => import("../comments/comment-layer").then((mod) => mod.CommentLayer), { ssr: false });
const InlineEnsemble = dynamic(() => import("../comments/inline-ensemble").then((mod) => mod.InlineEnsemble), { ssr: false });

/**
 * The Notion-style page body: `/` for blocks, `@` for linked mentions of
 * people, projects, repos, tasks, deliverables, skills, files and dates. Mentions
 * are real nodes with ids, so the Context graph can draw them as edges.
 * Files dropped or pasted in upload and land as file cards.
 */
export function BlockEditor({
  initial,
  entities,
  onChange,
  onMentionClick,
  placeholder = "Type / for blocks, @ to mention…",
  editable = true,
  page,
  comments = true,
  remote,
  control,
  collab,
}: {
  initial: PageDocument;
  entities: EntitySource;
  onChange: (doc: PageDocument) => void;
  onMentionClick?: (mention: PageMention) => void;
  placeholder?: string;
  editable?: boolean;
  /** `depth`: how deep the page sits (a top-level page or a task is 1); `/page` stops at the deepest level. */
  page?: { kind: string; id: string; depth?: number };
  /** False: no comments on this page, only inline `@ensemble` requests (meeting notes). */
  comments?: boolean;
  /** Someone else's saved version. Applied in place (your selection kept), never saved back. */
  remote?: { doc: PageDocument; stamp: number } | null;
  /** Set while the editor is up, for merging someone else's save into what you are typing. */
  control?: MutableRefObject<EditorControl | null>;
  /** Live co-editing (`components/pages/use-collab.ts`): `initial` is the live document at `collab.version`. */
  collab?: CollabBinding | null;
}) {
  const toast = useToast();
  const router = useRouter();
  const client = useQueryClient();
  const clientRef = useRef(client);
  clientRef.current = client;
  const [chooser, setChooser] = useState<number | null>(null);
  const closeChooser = useCallback(() => setChooser(null), []);
  const changeRef = useRef(onChange);
  const clickRef = useRef(onMentionClick);
  const pageRef = useRef(page);
  const linked = useRef("");
  // Diagram links, @diagram cards, and the "New diagram" item follow the diagrams module.
  const diagramsState = useModuleState("diagrams");
  const diagramsOn = diagramsState === true;
  const diagramsRef = useRef(diagramsOn);
  diagramsRef.current = diagramsOn;
  const diagramsStateRef = useRef(diagramsState);
  diagramsStateRef.current = diagramsState;
  const plotsState = useModuleState("plots");
  const plotsStateRef = useRef(plotsState);
  plotsStateRef.current = plotsState;
  // Insert space is for the pen: offered while this device can draw (`useDrawingTools`). Spaces already on a page always show.
  const drawingsOn = useDrawingTools() === true;
  const drawingsRef = useRef(drawingsOn);
  drawingsRef.current = drawingsOn;
  const baseline = useRef<string | null>(null);
  pageRef.current = page;
  const [live, setLive] = useState<Editor | null>(null);
  const peek = usePeek();
  const pageMenu = usePageMenu();
  // Whether the selection was empty when the right button went down: a word the browser picks on a
  // right-click (macOS) is not text the person picked.
  const emptyAtRightDown = useRef(false);
  const peekRef = useRef(peek);
  peekRef.current = peek;
  changeRef.current = onChange;
  clickRef.current = onMentionClick;

  const editor = useEditor({
    immediatelyRender: false,
    editable,
    extensions: [
      ...editorExtensions(entities, placeholder, () => diagramsStateRef.current, () => plotsStateRef.current, {
        client: () => clientRef.current,
        choose: (_editor, pos) => setChooser(pos),
      }, {
        client: () => clientRef.current,
        // `/page`: a page inside this page or task (from a project or meeting notes, a page of its own),
        // linked where the caret was and opened beside it.
        create: page && !currentLink() ? (instance, pos) => void createNestedPage(instance, pos) : null,
        allowed: () => (pageRef.current?.depth ?? 1) < MAX_PAGE_DEPTH,
      }, {
        allowed: () => drawingsRef.current && !currentLink(),
      }),
      // `@ensemble …` reads as a request only where Enter sends one: a page, task or meeting notes, not a public link.
      EnsembleAsk.configure({ active: () => Boolean(pageRef.current) && !currentLink() }),
      ...(collab ? [CollabSync.configure({ version: collab.version, clientID: collab.clientID })] : []),
    ],
    content: initial as JSONContent,
    editorProps: {
      attributes: { class: "ProseMirror", spellcheck: "true", role: "textbox", "aria-multiline": "true", "aria-label": "Page content", [PAGE_BODY_ATTRIBUTE]: "" },
      handleKeyDown(view, event) {
        if (currentLink() && event.key === "Enter" && !event.shiftKey && !event.isComposing && /@(?:ask\s+)?ensemble\b|@diagrams?\b/i.test(view.state.selection.$from.parent.textContent)) {
          event.preventDefault();
          return inviteForPublicAI();
        }
        return false;
      },
      handleClick(_view, _pos, event) {
        // ProseMirror calls this for every button: a right-click opens the menu, not the mention.
        if (event.button !== 0) return false;
        const anchor = (event.target as HTMLElement).closest("a.mention") as HTMLAnchorElement | null;
        if (!anchor) return false;
        event.preventDefault();
        const kind = anchor.dataset.kind as PageMention["kind"] | undefined;
        const id = anchor.dataset.id;
        if (kind && id) clickRef.current?.({ kind, id, label: anchor.dataset.label ?? "" });
        return true;
      },
    },
    onCreate({ editor: instance }) {
      baseline.current = JSON.stringify(instance.getJSON());
      setLive(instance);
      syncDiagramLinks(instance.getJSON() as PageDocument);
    },
    onUpdate({ editor: instance }) {
      // onCreate records the normalised document. Updates that arrive before
      // that, or that only repeat it, are not edits and must not save.
      if (baseline.current === null) return;
      const doc = instance.getJSON() as PageDocument;
      const serialized = JSON.stringify(doc);
      if (serialized === baseline.current) return;
      baseline.current = serialized;
      changeRef.current(doc);
      syncDiagramLinks(doc);
    },
  });

  async function createNestedPage(instance: Editor, pos: number) {
    const current = pageRef.current;
    const parent = current?.kind === "page" ? { parentId: current.id } : current?.kind === "task" ? { parentTaskId: current.id } : {};
    try {
      const { page: child } = await api.createPage(parent);
      if (instance.isDestroyed) return;
      const at = Math.min(pos, instance.state.doc.content.size);
      instance.chain().focus().insertContentAt(at, { type: "pageLink", attrs: { pageId: child.id, label: child.title || "Untitled" } }).run();
      markFreshPage(child.id);
      void clientRef.current.invalidateQueries({ queryKey: ["pages"] });
      peekRef.current.open(child.id, "page");
    } catch (error) {
      toast(error instanceof Error ? error.message : "The page could not be made.", { tone: "error" });
    }
  }

  function syncDiagramLinks(doc: PageDocument) {
    const current = pageRef.current;
    // Diagram links are space-wide; one shared page cannot rewrite them.
    if (!current || !diagramsRef.current || inItemView()) return;
    const ids = diagramMentionIds(doc);
    const key = `${current.kind}:${current.id}:${ids.join(",")}`;
    if (linked.current === key) return;
    linked.current = key;
    const targetKind = current.kind;
    if (!["task", "deliverable", "project", "repo", "page"].includes(targetKind)) return;
    void api.syncDiagramLinks({ targetKind, targetId: current.id, diagramIds: ids }).catch((error: Error) => {
      linked.current = "";
      toast(error.message, { tone: "error" });
    });
  }

  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  // A page you can write in loads the spelling dictionary in the background, so the first right-click on a misspelled word already has suggestions.
  useEffect(() => {
    if (!editable) return;
    const timer = window.setTimeout(warmSpelling, 1500);
    return () => window.clearTimeout(timer);
  }, [editable]);

  useEffect(() => {
    if (!editor || !collab || editor.isDestroyed) return;
    return collab.attach(editor);
  }, [editor, collab]);

  useEffect(() => {
    if (!editor || !remote || editor.isDestroyed) return;
    if (JSON.stringify(remote.doc) === baseline.current) return;
    if (replaceDocument(editor, remote.doc)) baseline.current = JSON.stringify(editor.getJSON());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, remote?.stamp]);

  useEffect(() => {
    if (!control || !editor) return;
    const handle: EditorControl = {
      read: () => editor.getJSON() as PageDocument,
      accepts: (doc) => acceptsDocument(editor, doc),
      replace: (doc) => {
        if (editor.isDestroyed || !replaceDocument(editor, doc)) return false;
        baseline.current = JSON.stringify(editor.getJSON());
        return true;
      },
    };
    control.current = handle;
    return () => {
      if (control.current === handle) control.current = null;
    };
  }, [editor, control]);

  useEffect(() => {
    // The shell can load after the editor. Reconcile links once the diagrams module is known to be on.
    if (diagramsOn && editor && baseline.current !== null) syncDiagramLinks(editor.getJSON() as PageDocument);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagramsOn, editor]);

  return (
    <div className={page && comments ? "comment-host" : undefined}>
      <div className={page && comments ? "page-with-comments" : undefined}>
        <PageInk page={page} editable={editable} editor={live} onMention={(mention) => clickRef.current?.(mention)} navigate={router.push}>
        <div
          className="block-editor-body"
          onPointerDownCapture={(event) => {
            if (event.button === 2 && live) emptyAtRightDown.current = live.state.selection.empty;
          }}
          onContextMenu={(event) => {
            if (!live || currentLink()) return;
            const picked = emptyAtRightDown.current;
            emptyAtRightDown.current = false;
            openContextMenu(event, () =>
              editorMenu(live, event.nativeEvent, {
                page,
                title: () => pageMenu?.title() || document.querySelector<HTMLElement>("#main-content h1, [data-page-title]")?.innerText?.trim() || "this page",
                editable,
                commentable: Boolean(page && comments && !currentLink()),
                pageMenu: pageMenu ? { label: pageMenu.label, sections: pageMenu.sections } : null,
                pickedByClick: picked,
                openMention: (mention) => clickRef.current?.(mention),
                navigate: router.push,
                peek: (id, kind) => peekRef.current.open(id, kind),
                toast,
              }),
            );
          }}
        >
          <EditorContent editor={editor} />
          {live && editable ? <BlockControls editor={live} comment={Boolean(page && comments && !currentLink())} /> : null}
        </div>
        </PageInk>
        {live && editable ? <LinkPopover editor={live} navigate={router.push} /> : null}
        {live && editable ? <SelectionBar editor={live} comment={Boolean(page && comments && !currentLink())} /> : null}
        {live && chooser !== null ? <FileChooser editor={live} pos={chooser} onClose={closeChooser} /> : null}
        {live && page ? <RemoteCarets editor={live} page={page} /> : null}
        {/* Comments name people: never on a public link. */}
        {page && live && !currentLink() ? (
          comments ? <CommentLayer editor={live} pageKind={page.kind} pageId={page.id} canComment={editable} selectionButton={false} /> : <InlineEnsemble editor={live} pageKind={page.kind} pageId={page.id} />
        ) : null}
      </div>
    </div>
  );
}
