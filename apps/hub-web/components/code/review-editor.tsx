"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

/**
 * The Code tab's editor (docs/16 §1): one document, the file on disk, compared with what it is
 * reviewed against (before the run, plus the changes accepted so far; for a checkout, the index).
 *
 * - Changes view: unchanged stretches fold away; each change shows the lines it replaced above it.
 *   An agent's change, exactly as the agent made it, has Accept (Alt+Y) and Reject (Alt+N). Anything
 *   else that differs is "Your edit" with Revert (Alt+N): git cannot tell who typed, so a change that
 *   is not exactly the agent's is yours. Whether a change is decided is read from the text itself:
 *   reject it and the old lines are back in the document (Ctrl+Z brings the change back); accept it
 *   and it becomes part of what is compared against, and leaves the view.
 * - File view (F4): the same document, whole, with folding and change bars in the gutter.
 *
 * F7 / Shift+F7 move between changes; past the last one, `onEdge` moves to the next file.
 *
 * Code picked in either view goes to the agent, as Orca offers it (MIT, Copyright (c) 2026 Lovecast
 * Inc.): when a selection settles, a small bar beside it offers *Add to chat* (Ctrl/⌘+L) and *Ask*, a
 * question about those lines sent at once.
 */
import { acceptChunk, Chunk, getChunks, getOriginalDoc, goToNextChunk, goToPreviousChunk, originalDocChangeEffect, rejectChunk, unifiedMergeView } from "@codemirror/merge";
import { ChangeSet, Compartment, EditorState, Prec, RangeSetBuilder, StateEffect, StateField, Text, type Extension, type RangeSet } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, gutterLineClass, gutterWidgetClass, keymap, WidgetType, type DecorationSet } from "@codemirror/view";
import { basicSetup } from "@uiw/react-codemirror";
import { MessageSquare, Quote, SendHorizontal, X } from "lucide-react";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { codeMirrorTheme } from "@/components/code/codemirror-theme";
import { languageExtension, plainEditorTheme, typeface } from "@/components/code/file-editor";
import { useAppMode, useIdeTheme } from "@/components/code/ide-theme-context";
import { useKeyLabel } from "@/components/code/quick-open";
import { remeasureOnFontLoad } from "@/lib/editor-font";

export type ReviewMode = "changes" | "file";

export type ChunkCounts = { agent: number; yours: number };

export type ReviewEditorHandle = {
  /** Accept the agent's change at the cursor. */
  accept(): boolean;
  /** Reject the agent's change, or revert your edit, at the cursor. */
  reject(): boolean;
  next(): void;
  previous(): void;
  focus(): void;
  /** The text now (what a save writes). */
  text(): string;
  /** What is picked (empty when nothing is) and the line it starts on. */
  selected(): { text: string; line: number; endLine: number };
  /** Types `text` over the selection, as a paste does (an empty string deletes it). */
  insert(text: string): void;
};

type Props = {
  path: string;
  /** What the file is compared against. */
  original: string;
  /** The file now. */
  value: string;
  /** The file before the run and as the run left it, to tell the agent's changes from yours. Null for a checkout. */
  start: string | null;
  agent: string | null;
  kind: "review" | "repo";
  mode: ReviewMode;
  readOnly: boolean;
  fontSize: number;
  /** Move the cursor to this line and show it (a search result, a file opened at a line). */
  reveal?: { line: number; nonce: number } | null;
  onChange: (text: string) => void;
  onAccept: (original: string) => void;
  onCursor: (line: number, column: number) => void;
  onSave: () => void;
  onEdge: (direction: 1 | -1) => void;
  onCounts: (counts: ChunkCounts) => void;
  /** Code picked here goes to the agent: into its message box, or with `ask`, sent at once. */
  onQuote?: (picked: Picked, ask?: string) => void;
};

export type Picked = { text: string; line: number; endLine: number };
type Offer = Picked & { top: number; left: number };

/** Where the bar for a selection sits in the editor's box: above its first line, or under its last near the top, never over it. */
function offerFor(view: EditorView, box: HTMLElement): Offer | null {
  const range = view.state.selection.main;
  if (range.empty) return null;
  const text = view.state.sliceDoc(range.from, range.to);
  if (!text.trim()) return null;
  let start: { top: number; bottom: number; left: number } | null = null;
  let end: { top: number; bottom: number; left: number } | null = null;
  try {
    start = view.coordsAtPos(range.from);
    end = view.coordsAtPos(range.to) ?? start;
  } catch {
    // Not laid out (a hidden tab): no place to show it; Ctrl/⌘+L still works.
    return null;
  }
  if (!start || !end) return null;
  const rect = box.getBoundingClientRect();
  const above = start.top - rect.top - 38;
  const top = above >= 4 ? above : end.bottom - rect.top + 6;
  const left = Math.max(8, Math.min((above >= 4 ? start.left : end.left) - rect.left - 12, rect.width - 260));
  if (top > rect.height - 8 || end.bottom < rect.top) return null;
  return { text, line: view.state.doc.lineAt(range.from).number, endLine: view.state.doc.lineAt(range.to).number, top, left };
}

const DIFF = { scanLimit: 500 };

/** What a chunk says: the text it takes out and the text it puts in, wherever it sits. */
function signature(a: Text, b: Text, chunk: Chunk): string {
  return `${a.sliceString(chunk.fromA, chunk.toA)}\u0000${b.sliceString(chunk.fromB, chunk.toB)}`;
}

function agentSignatures(start: string | null, agent: string | null): Set<string> {
  if (start === null && agent === null) return new Set();
  const a = Text.of((start ?? "").split("\n"));
  const b = Text.of((agent ?? "").split("\n"));
  return new Set(Chunk.build(a, b, DIFF).map((chunk) => signature(a, b, chunk)));
}

type Classified = { chunk: Chunk; agent: boolean };

function classify(state: EditorState, agentSigs: Set<string>, kind: "review" | "repo"): Classified[] {
  const found = getChunks(state);
  if (!found) return [];
  const original = getOriginalDoc(state);
  return found.chunks.map((chunk) => ({ chunk, agent: kind === "review" && agentSigs.has(signature(original, state.doc, chunk)) }));
}

class ChunkBar extends WidgetType {
  constructor(
    readonly agent: boolean,
    readonly kind: "review" | "repo",
    readonly at: number,
    readonly act: (action: "accept" | "reject", at: number) => void,
  ) {
    super();
  }
  eq(other: ChunkBar): boolean {
    return other.agent === this.agent && other.kind === this.kind && other.at === this.at;
  }
  toDOM(): HTMLElement {
    // A line of no height above the change; its actions float at its right edge, as Cursor's and Orca's do.
    const bar = document.createElement("div");
    bar.className = `cm-chunkBar ${this.agent ? "cm-chunkBar-agent" : "cm-chunkBar-yours"}`;
    const pill = document.createElement("div");
    pill.className = "cm-chunkBar-pill";
    bar.appendChild(pill);
    if (this.kind === "review" && !this.agent) {
      const label = document.createElement("span");
      label.className = "cm-chunkBar-label";
      label.textContent = "Your edit";
      pill.appendChild(label);
    }
    const button = (text: string, keys: string, title: string, action: "accept" | "reject") => {
      const element = document.createElement("button");
      element.type = "button";
      element.title = title;
      element.className = `cm-chunkBar-button cm-chunkBar-${action}`;
      element.append(text);
      const hint = document.createElement("kbd");
      hint.textContent = keys;
      element.appendChild(hint);
      element.onmousedown = (event) => {
        event.preventDefault();
        this.act(action, this.at);
      };
      pill.appendChild(element);
    };
    if (this.kind === "repo") {
      button("Stage", "⌥Y", "Stage this change (Alt+Y)", "accept");
      button("Discard", "⌥N", "Put the staged lines back (Alt+N)", "reject");
    } else if (this.agent) {
      button("Accept", "⌥Y", "Keep this change (Alt+Y)", "accept");
      button("Reject", "⌥N", "Put the old lines back (Alt+N). Ctrl+Z brings the change back.", "reject");
    } else {
      button("Revert", "⌥N", "Put these lines back as they were (Alt+N)", "reject");
    }
    return bar;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

/** Asks the change marks to be worked out again (the merge view had not measured yet). */
const refreshMarks = StateEffect.define<null>();

/**
 * Marks your edits in blue and puts each change's actions at its right edge (Changes view), in a block
 * widget of no height. Block widgets change the layout, so they come from a state field, not a view plugin.
 */
function chunkDecorations(getAgentSigs: () => Set<string>, kind: "review" | "repo", act: (action: "accept" | "reject", at: number) => void, controls: () => boolean) {
  const build = (state: EditorState): DecorationSet => {
    const ranges = [];
    const show = controls();
    const doc = state.doc;
    for (const { chunk, agent } of classify(state, getAgentSigs(), kind)) {
      const at = Math.min(chunk.fromB, doc.length);
      const first = doc.lineAt(at);
      if (show) ranges.push(Decoration.widget({ widget: new ChunkBar(agent, kind, at, act), side: -2, block: true }).range(first.from));
      if (agent || kind !== "review" || chunk.toB <= chunk.fromB) continue;
      // Your edit: every line of it, in blue.
      for (let line = first; ; line = doc.line(line.number + 1)) {
        ranges.push(Decoration.line({ class: "cm-yoursLine" }).range(line.from));
        if (line.number >= doc.lines || line.to + 1 >= chunk.toB) break;
      }
    }
    return Decoration.set(ranges, true);
  };
  return StateField.define<DecorationSet>({
    create: build,
    update: (marks, tr) => (tr.docChanged || tr.effects.length || tr.reconfigured ? build(tr.state) : marks),
    provide: (field) => EditorView.decorations.from(field),
  });
}

const reviewChrome = EditorView.baseTheme({
  ".cm-chunkBar": { position: "relative", height: "0", zIndex: "3" },
  ".cm-chunkBar-pill": {
    position: "absolute",
    top: "3px",
    right: "12px",
    display: "flex",
    alignItems: "center",
    gap: "2px",
    padding: "2px",
    border: "1px solid var(--line-strong, rgba(127,127,127,.3))",
    borderRadius: "7px",
    background: "var(--panel, #1f1f1f)",
    boxShadow: "0 6px 16px -8px rgba(0,0,0,.55)",
    fontFamily: "var(--font-app, system-ui)",
    fontSize: "11px",
    lineHeight: "18px",
    opacity: "0.9",
  },
  ".cm-chunkBar-pill:hover": { opacity: "1" },
  ".cm-chunkBar-label": { padding: "0 6px", color: "rgb(56, 132, 255)" },
  ".cm-chunkBar-button": { display: "inline-flex", alignItems: "center", gap: "5px", border: "0", borderRadius: "5px", padding: "0 7px", background: "transparent", color: "var(--muted, inherit)", cursor: "pointer", font: "inherit" },
  ".cm-chunkBar-button kbd": { font: "inherit", fontSize: "10px", opacity: "0.6" },
  ".cm-chunkBar-button:hover": { background: "var(--hover, rgba(127,127,127,.15))", color: "var(--ink, inherit)" },
  ".cm-chunkBar-accept:hover": { color: "var(--ok, #3fb950)" },
  ".cm-chunkBar-reject:hover": { color: "var(--danger, #f85149)" },
  ".cm-yoursLine": { backgroundColor: "rgba(56, 132, 255, 0.1) !important" },
  "&.cm-reviewFile .cm-deletedChunk": { display: "none" },
  "&.cm-reviewFile .cm-insertedLine, &.cm-reviewFile .cm-changedLine": { backgroundColor: "transparent !important" },
});

/** Folded unchanged lines read as one quiet row, not a bar of marks. Above @codemirror/merge's own look. */
const quietCollapse = Prec.high(
  EditorView.theme({
    ".cm-collapsedLines": {
      padding: "3px 12px 3px 22px",
      borderTop: "1px solid var(--line, rgba(127,127,127,.2))",
      borderBottom: "1px solid var(--line, rgba(127,127,127,.2))",
      background: "var(--hover, rgba(127,127,127,.08))",
      color: "var(--faint, #8c8c8c)",
      fontFamily: "var(--font-app, system-ui)",
      fontSize: "11.5px",
    },
    ".cm-collapsedLines:hover": { color: "var(--ink, inherit)" },
    ".cm-collapsedLines:before, .cm-collapsedLines:after": { content: "none" },
  }),
);

/** A class on every gutter cell beside a line (its number, its change bar): how a diff tints its line numbers. */
class DiffCell extends GutterMarker {
  constructor(readonly elementClass: string) {
    super();
  }
}
const addedCell = new DiffCell("cm-diffAddCell");
const removedCell = new DiffCell("cm-diffDelCell");

function addedCells(state: EditorState): RangeSet<GutterMarker> {
  const out = new RangeSetBuilder<GutterMarker>();
  const doc = state.doc;
  for (const chunk of getChunks(state)?.chunks ?? []) {
    if (chunk.toB <= chunk.fromB) continue;
    for (let line = doc.lineAt(Math.min(chunk.fromB, doc.length)); ; line = doc.line(line.number + 1)) {
      out.add(line.from, line.from, addedCell);
      if (line.number >= doc.lines || line.to + 1 >= chunk.toB) break;
    }
  }
  return out.finish();
}

/**
 * The Changes view drawn as GitHub, Cursor and Orca draw a diff, quietly: added lines on a soft green with
 * a green line number and a +, removed lines (the original text, shown above) on a soft red with a −, and
 * the words that changed inside a line a shade stronger. The File view (`.cm-reviewFile`) keeps only the bars.
 */
const githubDiff: Extension = [
  StateField.define<RangeSet<GutterMarker>>({
    create: addedCells,
    update: (cells, tr) => (tr.docChanged || tr.effects.length || tr.reconfigured ? addedCells(tr.state) : cells),
    provide: (field) => gutterLineClass.from(field),
  }),
  // The removed lines are one widget (@codemirror/merge's DeletionWidget, the one built from `buildDOM`).
  gutterWidgetClass.of((_view, widget) => ("buildDOM" in widget ? removedCell : null)),
  EditorView.baseTheme({
    "&.cm-merge-b:not(.cm-reviewFile) .cm-content > .cm-line, &.cm-merge-b:not(.cm-reviewFile) .cm-deletedChunk .cm-deletedLine": { position: "relative", paddingLeft: "22px" },
    "&.cm-merge-b:not(.cm-reviewFile) .cm-changedLine::before, &.cm-merge-b:not(.cm-reviewFile) .cm-deletedChunk .cm-deletedLine::before": {
      position: "absolute",
      left: "6px",
      width: "10px",
      textAlign: "center",
      pointerEvents: "none",
      userSelect: "none",
    },
    "&.cm-merge-b:not(.cm-reviewFile) .cm-changedLine::before": { content: '"+"' },
    "&.cm-merge-b:not(.cm-reviewFile) .cm-deletedChunk .cm-deletedLine::before": { content: '"−"' },
    "&.cm-merge-b:not(.cm-reviewFile) .cm-deletedChunk": { paddingLeft: "0" },
    "&.cm-merge-b:not(.cm-reviewFile) .cm-changedText, &.cm-merge-b:not(.cm-reviewFile) .cm-deletedChunk .cm-deletedText": { borderRadius: "2px" },
    "&dark.cm-merge-b:not(.cm-reviewFile) .cm-changedLine": { backgroundColor: "rgba(46, 160, 67, 0.12)" },
    "&dark.cm-merge-b:not(.cm-reviewFile) .cm-changedLine::before": { color: "#3fb950" },
    "&dark.cm-merge-b:not(.cm-reviewFile) .cm-changedLine .cm-changedText": { background: "rgba(46, 160, 67, 0.2)" },
    "&dark.cm-merge-b:not(.cm-reviewFile) .cm-deletedChunk": { backgroundColor: "rgba(248, 81, 73, 0.09)" },
    "&dark.cm-merge-b:not(.cm-reviewFile) .cm-deletedChunk .cm-deletedLine::before": { color: "#f85149" },
    "&dark.cm-merge-b:not(.cm-reviewFile) .cm-deletedChunk .cm-deletedLine .cm-deletedText": { background: "rgba(248, 81, 73, 0.2)", textDecoration: "none" },
    "&dark.cm-merge-b:not(.cm-reviewFile) .cm-gutterElement.cm-diffAddCell": { backgroundColor: "rgba(63, 185, 80, 0.12)", color: "#9be9a8" },
    "&dark.cm-merge-b:not(.cm-reviewFile) .cm-gutterElement.cm-diffDelCell": { backgroundColor: "rgba(248, 81, 73, 0.1)" },
    "&light.cm-merge-b:not(.cm-reviewFile) .cm-changedLine": { backgroundColor: "#e6ffec" },
    "&light.cm-merge-b:not(.cm-reviewFile) .cm-changedLine::before": { color: "#1a7f37" },
    "&light.cm-merge-b:not(.cm-reviewFile) .cm-changedLine .cm-changedText": { background: "#ccf5d6" },
    "&light.cm-merge-b:not(.cm-reviewFile) .cm-deletedChunk": { backgroundColor: "#ffebe9" },
    "&light.cm-merge-b:not(.cm-reviewFile) .cm-deletedChunk .cm-deletedLine::before": { color: "#cf222e" },
    "&light.cm-merge-b:not(.cm-reviewFile) .cm-deletedChunk .cm-deletedLine .cm-deletedText": { background: "rgba(255, 129, 130, 0.25)", textDecoration: "none" },
    "&light.cm-merge-b:not(.cm-reviewFile) .cm-gutterElement.cm-diffAddCell": { backgroundColor: "#e6ffec", color: "#1a7f37" },
    "&light.cm-merge-b:not(.cm-reviewFile) .cm-gutterElement.cm-diffDelCell": { backgroundColor: "#ffebe9" },
    // Your own edits stay blue, marker included.
    "&.cm-merge-b:not(.cm-reviewFile) .cm-yoursLine::before": { color: "rgb(56, 132, 255)" },
    // The bar beside a change matches its tint.
    "&dark .cm-changedLineGutter": { background: "#3fb950" },
    "&dark .cm-deletedLineGutter": { background: "#f85149" },
    "&light .cm-changedLineGutter": { background: "#1a7f37" },
    "&light .cm-deletedLineGutter": { background: "#cf222e" },
  }),
];

export const ReviewEditor = forwardRef<ReviewEditorHandle, Props>(function ReviewEditor(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const pressing = useRef(false);
  /** Offers the bar for the selection as it is now (none while the pointer is still down, or nothing is picked). */
  const settle = useCallback(() => {
    const editor = view.current;
    if (!editor || !box.current || pressing.current || !latest.current.onQuote) return;
    setOffer(offerFor(editor, box.current));
  }, []);
  const keyLabel = useKeyLabel();
  /** Hands the selection to the agent (the message box refuses one over `QUOTE_MAX` in lib/code-quote.ts with a note). */
  const quote = useCallback((picked: Picked, ask?: string): boolean => {
    if (!latest.current.onQuote) return false;
    setOffer(null);
    setAsking(null);
    latest.current.onQuote({ text: picked.text, line: picked.line, endLine: picked.endLine }, ask);
    return true;
  }, []);
  const view = useRef<EditorView | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const ide = useIdeTheme();
  const appMode = useAppMode();
  const agentSigs = useMemo(() => agentSignatures(props.start, props.agent), [props.start, props.agent]);
  const sigsRef = useRef(agentSigs);
  sigsRef.current = agentSigs;
  const compartments = useMemo(() => ({ theme: new Compartment(), mode: new Compartment(), editable: new Compartment(), size: new Compartment() }), []);

  const counts = (state: EditorState) => {
    const all = classify(state, sigsRef.current, latest.current.kind);
    latest.current.onCounts({ agent: all.filter((row) => row.agent).length, yours: all.filter((row) => !row.agent).length });
  };

  const act = (action: "accept" | "reject", at?: number): boolean => {
    const editor = view.current;
    if (!editor || latest.current.readOnly) return false;
    const pos = at ?? editor.state.selection.main.head;
    const found = classify(editor.state, sigsRef.current, latest.current.kind).find(({ chunk }) => pos >= chunk.fromB && pos <= Math.max(chunk.toB, chunk.fromB));
    if (!found) return false;
    // Your own edit is never "accepted": it is already yours. Alt+Y only keeps an agent's change (or stages, in a checkout).
    if (action === "accept" && !found.agent && latest.current.kind === "review") return false;
    if (action === "accept") {
      if (!acceptChunk(editor, pos)) return false;
      latest.current.onAccept(getOriginalDoc(editor.state).toString());
    } else if (!rejectChunk(editor, pos)) return false;
    return true;
  };

  const modeExtension = (mode: ReviewMode, original: string): Extension => [
    unifiedMergeView({
      original,
      mergeControls: false,
      gutter: true,
      highlightChanges: mode === "changes",
      syntaxHighlightDeletions: true,
      diffConfig: DIFF,
      ...(mode === "changes" ? { collapseUnchanged: { margin: 3, minSize: 6 } } : {}),
    }),
    mode === "file" ? EditorView.editorAttributes.of({ class: "cm-reviewFile" }) : [],
  ];

  const themeExtension = () => {
    const custom = ide?.editor ? codeMirrorTheme(ide) : null;
    return custom ? [custom, typeface] : plainEditorTheme(appMode);
  };

  // The document and what it is compared against are set when the editor opens; a new file or a
  // reload from disk opens a new editor (the parent keys it).
  useEffect(() => {
    if (!host.current) return;
    const current = latest.current;
    const state = EditorState.create({
      doc: current.value,
      extensions: [
        basicSetup({ foldGutter: true, highlightActiveLine: true, autocompletion: false }),
        ...languageExtension(current.path),
        compartments.theme.of(themeExtension()),
        compartments.size.of(EditorView.theme({ "&": { fontSize: `${current.fontSize}px` } })),
        compartments.editable.of([EditorView.editable.of(!current.readOnly), EditorState.readOnly.of(current.readOnly)]),
        compartments.mode.of(modeExtension(current.mode, current.original)),
        chunkDecorations(() => sigsRef.current, current.kind, (action, at) => void act(action, at), () => latest.current.mode === "changes" && !latest.current.readOnly),
        reviewChrome,
        githubDiff,
        quietCollapse,
        remeasureOnFontLoad,
        EditorView.lineWrapping,
        Prec.highest(
          keymap.of([
            { key: "Alt-y", run: () => act("accept") },
            { key: "Alt-n", run: () => act("reject") },
            {
              key: "F7",
              run: (editor) => {
                const before = editor.state.selection.main.head;
                goToNextChunk(editor);
                if (editor.state.selection.main.head <= before) latest.current.onEdge(1);
                return true;
              },
            },
            {
              key: "Shift-F7",
              run: (editor) => {
                const before = editor.state.selection.main.head;
                goToPreviousChunk(editor);
                if (editor.state.selection.main.head >= before) latest.current.onEdge(-1);
                return true;
              },
            },
            {
              key: "Mod-s",
              run: () => {
                latest.current.onSave();
                return true;
              },
            },
            {
              key: "Mod-l",
              run: (editor) => {
                const range = editor.state.selection.main;
                if (range.empty || !latest.current.onQuote) return false;
                return quote({ text: editor.state.sliceDoc(range.from, range.to), line: editor.state.doc.lineAt(range.from).number, endLine: editor.state.doc.lineAt(range.to).number });
              },
            },
          ]),
        ),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) latest.current.onChange(update.state.doc.toString());
          if (update.selectionSet || update.docChanged) {
            const head = update.state.selection.main.head;
            const line = update.state.doc.lineAt(head);
            latest.current.onCursor(line.number, head - line.from + 1);
            // A keyboard selection is offered as it changes; a pointer's when it is let go.
            if (update.docChanged) setOffer(null);
            else window.requestAnimationFrame(settle);
          }
          if (update.docChanged || update.transactions.some((tr) => tr.effects.length)) counts(update.state);
        }),
      ],
    });
    const editor = new EditorView({ state, parent: host.current });
    view.current = editor;
    const down = () => {
      pressing.current = true;
      setOffer(null);
    };
    const up = () => {
      if (!pressing.current) return;
      pressing.current = false;
      window.requestAnimationFrame(settle);
    };
    const scrolled = () => window.requestAnimationFrame(settle);
    editor.dom.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    editor.scrollDOM.addEventListener("scroll", scrolled, { passive: true });
    // Chunks are computed once the merge view has its first measure.
    const timer = window.setTimeout(() => {
      editor.dispatch({ effects: refreshMarks.of(null) });
      counts(editor.state);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      editor.dom.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
      editor.scrollDOM.removeEventListener("scroll", scrolled);
      editor.destroy();
      view.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const original = getOriginalDoc(editor.state)?.toString() ?? props.original;
    editor.dispatch({ effects: compartments.mode.reconfigure(modeExtension(props.mode, original)) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.mode]);

  useEffect(() => {
    view.current?.dispatch({ effects: compartments.theme.reconfigure(themeExtension()) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ide, appMode]);

  useEffect(() => {
    view.current?.dispatch({ effects: compartments.size.reconfigure(EditorView.theme({ "&": { fontSize: `${props.fontSize}px` } })) });
  }, [props.fontSize, compartments]);

  useEffect(() => {
    view.current?.dispatch({ effects: compartments.editable.reconfigure([EditorView.editable.of(!props.readOnly), EditorState.readOnly.of(props.readOnly)]) });
  }, [props.readOnly, compartments]);

  // What is compared against changed elsewhere (an accept saved, then reloaded): follow it without a new editor.
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const now = getOriginalDoc(editor.state);
    if (!now || now.toString() === props.original) return;
    const changes = ChangeSet.of({ from: 0, to: now.length, insert: props.original }, now.length);
    editor.dispatch({ effects: originalDocChangeEffect(editor.state, changes) });
  }, [props.original]);

  useEffect(() => {
    const editor = view.current;
    if (!editor || !props.reveal) return;
    const line = editor.state.doc.line(Math.min(Math.max(1, props.reveal.line), editor.state.doc.lines));
    editor.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: "center" }) });
    editor.focus();
  }, [props.reveal]);

  useImperativeHandle(ref, () => ({
    accept: () => act("accept"),
    reject: () => act("reject"),
    next: () => {
      if (view.current) goToNextChunk(view.current);
    },
    previous: () => {
      if (view.current) goToPreviousChunk(view.current);
    },
    focus: () => view.current?.focus(),
    text: () => view.current?.state.doc.toString() ?? latest.current.value,
    selected: () => {
      const editor = view.current;
      if (!editor) return { text: "", line: 1, endLine: 1 };
      const range = editor.state.selection.main;
      return { text: editor.state.sliceDoc(range.from, range.to), line: editor.state.doc.lineAt(range.from).number, endLine: editor.state.doc.lineAt(range.to).number };
    },
    insert: (text) => {
      const editor = view.current;
      if (!editor || editor.state.readOnly) return;
      editor.dispatch(editor.state.replaceSelection(text), { scrollIntoView: true, userEvent: text ? "input.paste" : "delete.cut" });
      editor.focus();
    },
  }));

  const lines = offer ? (offer.line === offer.endLine ? `line ${offer.line}` : `lines ${offer.line}-${offer.endLine}`) : "";
  return (
    <div ref={box} className="relative h-full min-h-0">
      <div ref={host} className="h-full min-h-0 overflow-hidden [&_.cm-editor]:h-full" data-testid="review-editor" data-mode={props.mode} />
      {offer && props.onQuote ? (
        <div className="code-quote-bar" style={{ top: offer.top, left: offer.left }} role="toolbar" aria-label="The selection" data-testid="code-quote-bar">
          {asking === null ? (
            <>
              <button type="button" className="code-quote-button" onMouseDown={(event) => event.preventDefault()} onClick={() => quote(offer)} title={`Add ${lines} to the chat`}>
                <Quote size={12} aria-hidden /> Add to chat <kbd className="code-kbd">{keyLabel("mod+l")}</kbd>
              </button>
              <span className="code-quote-sep" aria-hidden />
              <button type="button" className="code-quote-button" onMouseDown={(event) => event.preventDefault()} onClick={() => setAsking("")} title={`Ask the agent about ${lines}`}>
                <MessageSquare size={12} aria-hidden /> Ask
              </button>
            </>
          ) : (
            <form
              className="flex items-center gap-1"
              onSubmit={(event) => {
                event.preventDefault();
                if (asking.trim()) quote(offer, asking.trim());
              }}
            >
              <input
                autoFocus
                value={asking}
                maxLength={2000}
                onChange={(event) => setAsking(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setAsking(null);
                    view.current?.focus();
                  }
                }}
                placeholder={`Ask about ${lines}`}
                aria-label={`Ask the agent about ${lines}`}
                className="code-quote-input"
              />
              <button type="submit" className="code-quote-send" disabled={!asking.trim()} aria-label="Send to the agent" title="Send to the agent (Enter)">
                <SendHorizontal size={12} />
              </button>
              <button type="button" className="icon-btn h-6 w-6" aria-label="Cancel" title="Cancel (Esc)" onClick={() => setAsking(null)}>
                <X size={12} />
              </button>
            </form>
          )}
        </div>
      ) : null}
    </div>
  );
});
