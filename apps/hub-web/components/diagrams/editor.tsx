"use client";

import { InfoTip, Spinner, Skeleton } from "@/components/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  MIN_VIEWPORT,
  addBlock,
  addTextBox,
  alignItems,
  connectBlocks,
  createGroup,
  currentPorts,
  distributeItems,
  errorCount,
  looksLikeMermaid,
  moveItems,
  parseDiagram,
  patchDiagram,
  printDiagram,
  reconnectEdge,
  removeItems,
  renameItem,
  resizeItem,
  restack,
  setAlign,
  setColor,
  setEdgeLook,
  setGroup,
  setShape,
  setSpacing,
  setDiagramCurve,
  sameSize,
  setTextStyle,
  setTitle,
  nodeSize,
  textSize,
  textStyle,
  toggleLock,
  type Diagnostic,
  type DiagnosticFix,
  type DiagramModel,
  type PortName,
  type ShapeId,
} from "@ensemble/block-diagrams";
import { isLocked, layoutOverlaps, refitGroups } from "@ensemble/block-diagrams/layout";
import { SHORTCUTS, eventMatchesChord } from "@ensemble/shared-types";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CloudOff, Copy, Download, Eye, LayoutGrid, Lock, LockOpen, Maximize2, Minimize2, MonitorSmartphone, MoveDown, MoveRight, PenLine, RotateCw, Shapes, Type, X } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { IdeSpace, ThemeControl } from "@/components/code/ide-theme";
import { useToast } from "@/components/toast";
import { ApiError, api, inItemView } from "@/lib/api";
import type { SaveStatus as InkSaveStatus } from "@/lib/draw/sync";
import { useModuleState } from "@/lib/use-module";
import { InkLayer, type InkHostHistory, type InkMode } from "@/components/ink";
import { isApplePlatform } from "@/lib/platform";
import { DiagramCanvas, ZoomPill, type DiagramCanvasHandle } from "./canvas";
import { ChartPreview } from "./chart-preview";
import { DiagramInkProvider, type DiagramInkHandle } from "./diagram-ink";
import { useDeviceDrawingTools } from "@/lib/drawing-tools";
import type { DiagramCodeHandle } from "./diagram-code";
import { DiagramFreshness, DiagramMoreMenu } from "./diagram-more";
import { DiagramExportMenu, EXPORT_KINDS } from "./download-menu";
import { FormatBar, type FormatAction } from "./format-bar";
import { downloadDiagram, type DiagramExportKind } from "./export-image";
import { SHAPES, ShapeGlyph } from "./glyph";
import { layoutInBackground } from "./layout-client";
import { EditHistory, afterSave, retryDelay, type StepKind } from "./history";
import { FloatMenu, ToolButton, ToolDivider, shortcutLabel } from "./toolbar";
import { useSpaceAccess } from "@/lib/access";
import { PagePeople } from "../sharing/page-people";
import { ShareButton } from "../sharing/share-dialog";
import { windowFrame } from "@/lib/window-frame";
import { browserFullscreenAllowed } from "@/lib/fullscreen";
import { useInkRowHide } from "@/components/drawing-tools";
import { useInkRowBackground } from "@/components/paper/background-picker";

const DiagramCode = dynamic(() => import("./diagram-code").then((mod) => mod.DiagramCode), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full" />,
});



/** Which way Reorganize flows, from the Layout menu. */
const FLOWS = [
  { direction: "down", label: "Flow down", icon: ArrowDown },
  { direction: "right", label: "Flow right", icon: ArrowRight },
  { direction: "up", label: "Flow up", icon: ArrowUp },
  { direction: "left", label: "Flow left", icon: ArrowLeft },
] as const;

const CURVE_CHOICES = [
  { curve: "straight", label: "Straight" },
  { curve: "curved", label: "Curved" },
  { curve: "elbow", label: "Elbow" },
] as const;

/** Spacing presets: Normal is layout's own default (no `spacing` line). */
const SPACINGS = [
  { label: "Compact", spacing: { node: 20, layer: 28 } },
  { label: "Normal", spacing: null },
  { label: "Roomy", spacing: { node: 56, layer: 72 } },
] as const;

/** One click from the dock. Every shape is in Add block. */
const QUICK_SHAPES: ShapeId[] = ["rectangle", "rounded", "diamond", "circle", "cylinder"];

/** Which floating menu on the canvas is open. One at a time. */
type CanvasMenu = "shapes" | "layout" | "export" | null;

type SaveState = "idle" | "saving" | "saved" | "error" | "device";

function SaveStatus({ state }: { state: SaveState }) {
  const text = state === "saving" ? "Saving…" : state === "error" ? "Not saved" : state === "device" ? "Saved on this device" : "Saved";
  return (
    <span className="dg-save" data-state={state} role="status" title="Edits save automatically">
      {state === "error" || state === "device" ? <CloudOff size={13} aria-hidden /> : state === "saving" ? <span className="dg-save-dot" aria-hidden /> : <Check size={13} aria-hidden />}
      {text}
    </span>
  );
}

function useRoomy(): { width: number; height: number; ok: boolean } | null {
  const [ok, setOk] = useState<{ width: number; height: number; ok: boolean } | null>(null);
  useEffect(() => {
    const check = () => setOk({ width: window.innerWidth, height: window.innerHeight, ok: window.innerWidth >= MIN_VIEWPORT.width && window.innerHeight >= MIN_VIEWPORT.height });
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  return ok;
}

function mergeLayout(previous: DiagramModel, next: DiagramModel, source: string): DiagramModel {
  if (/^\s*layout\b/im.test(source)) return next;
  const layout = { ...next.layout };
  for (const id of [...Object.keys(next.nodes), ...Object.keys(next.texts), ...Object.keys(next.groups)]) {
    if (!layout[id] && previous.layout[id]) layout[id] = previous.layout[id]!;
  }
  return { ...next, layout };
}

/** The text's save state with the ink's: the less settled of the two. */
function shownSave(text: SaveState, ink: InkSaveStatus | null): SaveState {
  if (text === "error" || ink === "failed") return "error";
  if (text === "saving" || ink === "saving") return "saving";
  if (ink === "device") return "device";
  return text;
}

/**
 * The diagram's ink (build decision D3): one ink layer per editor, always mounted so the canvas never remounts
 * when ink turns on or off. `readOnly` ink shows and takes no input (mode `off`). With `history` its Undo and
 * Redo are the editor's, so ink and canvas edits are one stack.
 */
function DiagramInkRoot({
  on,
  diagramId,
  readOnly,
  link,
  mode,
  onModeChange,
  history,
  handle,
  onStatus,
  onLost,
  stage,
  children,
}: {
  on: boolean;
  diagramId: string;
  readOnly: boolean;
  link: boolean;
  mode: InkMode;
  onModeChange: (mode: InkMode) => void;
  history?: InkHostHistory;
  handle: { current: DiagramInkHandle | null };
  onStatus?: (status: InkSaveStatus | null) => void;
  onLost?: (count: number) => void;
  /** The canvas's stage: the lasso's selection bar stays off the blocks and bars in it. */
  stage: { current: HTMLElement | null };
  children: ReactNode;
}) {
  const avoidRects = useCallback(() => {
    const root = stage.current;
    if (!root) return [];
    return Array.from(root.querySelectorAll(AVOID)).map((element) => element.getBoundingClientRect());
  }, [stage]);
  return (
    <InkLayer.Root mode={on && !readOnly ? mode : "off"} onModeChange={onModeChange} history={on && !readOnly ? history : undefined} avoidRects={avoidRects}>
      <DiagramInkProvider diagramId={diagramId} enabled={on} readOnly={readOnly} link={link} handle={handle} onStatus={onStatus} onLost={onLost}>
        {children}
      </DiagramInkProvider>
    </InkLayer.Root>
  );
}

/** What the lasso's selection bar must not cover: blocks and text boxes, line labels, and the floating bars. */
const AVOID = ".react-flow__node-shape, .react-flow__node-text, .diagram-edge-label, .dg-float";

/** Narrower than this, ink stays read only (a phone); wider, a pen writes even where blocks cannot be edited. */
const INK_MIN_WIDTH = 600;

function typingTarget(target: EventTarget | null): boolean {
  return Boolean((target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable=true], .cm-editor"));
}


export function DiagramEditor({ id, shared }: { id: string; shared?: { role: "view" | "edit"; link?: boolean } }) {
  const access = useSpaceAccess();
  // Ink needs the drawings module; a shared item or public link cannot tell, so it tries and shows none on a refusal.
  const drawings = useModuleState("drawings");
  const inkOn = inItemView() || drawings === true;
  const roomy = useRoomy();
  const canEdit = shared ? shared.role === "edit" : access.canEdit;
  const readOnly = roomy?.ok === false || !canEdit;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const toast = useToast();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["diagram", id], queryFn: () => api.diagram(id) });
  const [text, setText] = useState("");
  const [model, setModel] = useState<DiagramModel | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [version, setVersion] = useState(1);
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  /** Someone else saved a newer version: autosave stops until the person picks what to keep. */
  const [conflict, setConflict] = useState(false);
  const failures = useRef(0);
  const [menu, setMenu] = useState<CanvasMenu>(null);
  const [exporting, setExporting] = useState(false);
  const [focus, setFocus] = useState(false);
  const [textWidth, setTextWidth] = useState(440);
  const [problemsOpen, setProblemsOpen] = useState(false);
  const [codeReady, setCodeReady] = useState(false);
  const [activeProblem, setActiveProblem] = useState<number | null>(null);
  const [selected, setSelected] = useState<{ nodes: string[]; edges: string[] }>({ nodes: [], edges: [] });
  /** Pen (a pen draws, the rest selects), or Draw (the Draw tool: a mouse draws too). */
  const [inkMode, setInkMode] = useState<InkMode>("pen");
  const [inkStatus, setInkStatus] = useState<InkSaveStatus | null>(null);
  const [lostInk, setLostInk] = useState(0);
  // Drawing turned off in the space (known once the ink loads, on a shared item): the ink shows, read only.
  const inkOff = inkStatus === "off";
  // Ink takes input only where the person can edit, the ink has loaded (a stroke before that would never be
  // sent), the window is wider than a phone, and not on a public link (a visitor never writes ink, even on an
  // edit link). Blocks may still be read only in a small window: the text pane needs the room, a pen does not.
  // Drawing tools hidden on this device: the ink shows and takes no input, and there is no Draw tool.
  const deviceTools = useDeviceDrawingTools();
  const inkRowExtras = useInkRowHide();
  const inkReadOnly = !inkOn || !canEdit || Boolean(shared?.link) || inkOff || inkStatus === null || (roomy?.width ?? 0) < INK_MIN_WIDTH || !deviceTools;
  const inkRowPaper = useInkRowBackground({ kind: "diagram", id });
  const inkReadOnlyRef = useRef(inkReadOnly);
  inkReadOnlyRef.current = inkReadOnly;
  const inkRef = useRef<DiagramInkHandle | null>(null);
  const [, setHistoryTick] = useState(0);
  const select = (next: { nodes: string[]; edges: string[] }) => {
    // One selection at a time: picking blocks or lines lets go of strokes taken with the lasso.
    if (next.nodes.length || next.edges.length) inkRef.current?.clearSelection();
    setSelected((current) => {
      const sameNodes = current.nodes.length === next.nodes.length && current.nodes.every((id, index) => id === next.nodes[index]);
      const sameEdges = current.edges.length === next.edges.length && current.edges.every((id, index) => id === next.edges[index]);
      return sameNodes && sameEdges ? current : next;
    });
  };
  const [fitTick, setFitTick] = useState(0);
  /** Blocks without stored positions are being placed: the canvas waits instead of showing a rough stack. */
  const [arranging, setArranging] = useState(false);
  const [busy, setBusy] = useState(false);
  // A saved layout that has blocks or group frames on top of each other offers a one-click tidy up.
  const [overlapNotice, setOverlapNotice] = useState<"hidden" | "shown" | "dismissed">("hidden");
  const loaded = useRef(false);
  const epoch = useRef(0);
  const printed = useRef("");
  /** Mermaid text was pasted in and converted since the last save: the next save says so, so it is where the diagram starts. */
  const imported = useRef(false);
  /** The text that import made, so undo and redo carry the flag: stepping back past it is not an import any more. */
  const importedText = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const codeRef = useRef<DiagramCodeHandle>(null);
  const parseTimer = useRef<number | null>(null);
  const sawProblems = useRef(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<DiagramCanvasHandle>(null);
  const focusRef = useRef(false);
  const conflictRef = useRef(false);
  const menuRef = useRef<CanvasMenu>(null);
  const textWidthRef = useRef(440);
  const textRef = useRef("");
  // One history for the text pane and the canvas.
  const history = useRef(new EditHistory());
  const restoring = useRef(false);
  const versionRef = useRef(1);
  const modelRef = useRef<DiagramModel | null>(null);
  const selectedRef = useRef(selected);
  modelRef.current = model;
  selectedRef.current = selected;
  dirtyRef.current = dirty;
  textRef.current = text;
  versionRef.current = version;
  focusRef.current = focus;
  conflictRef.current = conflict;
  menuRef.current = menu;
  textWidthRef.current = textWidth;

  useEffect(() => {
    if (focus) return;
    const timer = window.setTimeout(() => setCodeReady(true), 32);
    return () => window.clearTimeout(timer);
  }, [focus]);

  useEffect(() => {
    const row = query.data?.diagram;
    if (!row || loaded.current) return;
    loaded.current = true;
    const parsed = parseDiagram(row.source);
    const mermaid = looksLikeMermaid(row.source);
    const initial = mermaid ? printDiagram(parsed.model) : row.source;
    printed.current = initial;
    setText(initial);
    setModel(parsed.model);
    setDiagnostics(mermaid ? [] : parsed.diagnostics);
    setVersion(row.version);
    const missing = Object.keys(parsed.model.nodes).some((nodeId) => !parsed.model.layout[nodeId]) || Object.keys(parsed.model.texts).some((textId) => !parsed.model.layout[textId]);
    if (!missing) {
      if (layoutOverlaps(parsed.model).length) setOverlapNotice("shown");
      return;
    }
    const ticket = ++epoch.current;
    setArranging(true);
    // Never wait forever: after a few seconds the rough positions are better than nothing.
    const giveUp = window.setTimeout(() => setArranging(false), 6_000);
    const settle = () => {
      window.clearTimeout(giveUp);
      setArranging(false);
    };
    // Only the blocks without a position are placed; every saved position stays.
    void layoutInBackground(parsed.model, undefined, true).then((laid) => {
      // One render: the placed blocks, the fit and the canvas showing again.
      settle();
      if (ticket !== epoch.current) return;
      if (dirtyRef.current || modelRef.current?.meta.title !== parsed.model.meta.title) return;
      // Keep a broken document as the user wrote it. Printing would rewrite typos and drop the lines they still need to fix.
      // Positions computed on open are for the canvas only. Writing them back
      // would mark a diagram the person has not edited as unsaved.
      setModel(laid);
      setFitTick((value) => value + 1);
    }, settle);
  }, [query.data, id]);

  const adopt = (source: string, nextVersion: number) => {
    epoch.current += 1;
    imported.current = false;
    importedText.current = null;
    const parsed = parseDiagram(source);
    printed.current = source;
    textRef.current = source;
    versionRef.current = nextVersion;
    setText(source);
    setModel(parsed.model);
    setDiagnostics(parsed.diagnostics);
    setVersion(nextVersion);
    setDirty(false);
    setSaveState("saved");
    setConflict(false);
    failures.current = 0;
    setFitTick((value) => value + 1);
    setOverlapNotice(layoutOverlaps(parsed.model).length ? "shown" : "hidden");
    void client.invalidateQueries({ queryKey: ["diagram", id] });
  };

  const save = useMutation({
    mutationFn: async () => {
      const current = modelRef.current;
      if (!current) return null;
      const source = textRef.current;
      const sentVersion = versionRef.current;
      const importing = imported.current;
      imported.current = false;
      try {
        const result = await api.updateDiagram(id, {
          source,
          title: current.meta.title.trim() || "Untitled diagram",
          version: sentVersion,
          ...(importing ? { imported: "mermaid" as const } : {}),
        });
        return { result, source, sentVersion };
      } catch (error) {
        // Not saved: the next save still carries the import.
        if (importing) imported.current = true;
        throw error;
      }
    },
    onSuccess: (payload) => {
      if (!payload) return;
      failures.current = 0;
      // Whether the editor caught up is decided before the new version is kept: deciding after
      // compared the new version with the old one, so it never caught up and saved again forever.
      const settled = afterSave({ text: textRef.current, version: versionRef.current }, { source: payload.source, sentVersion: payload.sentVersion, version: payload.result.diagram.version });
      versionRef.current = settled.version;
      setVersion(settled.version);
      if (settled.caughtUp) {
        setDirty(false);
        setSaveState("saved");
      }
      void client.invalidateQueries({ queryKey: ["diagrams"] });
    },
    onError: (error) => {
      setSaveState("error");
      if (error instanceof ApiError && error.status === 409) {
        // Saving again would fail the same way. The bar over the canvas asks what to keep.
        setConflict(true);
        return;
      }
      failures.current += 1;
      // Once per run of failures; the save state says "Not saved" until one goes through.
      if (failures.current === 1) toast(error instanceof Error ? error.message : "Couldn't save the diagram.", { tone: "error" });
    },
  });

  useEffect(() => {
    if (!dirty || !model || save.isPending || conflict) return;
    const delay = failures.current ? retryDelay(failures.current) : 800;
    if (!failures.current) setSaveState("saving");
    const timer = window.setTimeout(() => {
      setSaveState("saving");
      save.mutate();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [dirty, text, model, version, save.isPending, conflict]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Take the version saved elsewhere and drop the edits made here. */
  async function reloadSaved() {
    try {
      const { diagram } = await api.diagram(id);
      adopt(diagram.source, diagram.version);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't reload the diagram.", { tone: "error" });
    }
  }

  /** Save these edits over the version saved elsewhere (it stays in Version history). */
  async function keepMine() {
    try {
      const { diagram } = await api.diagram(id);
      versionRef.current = diagram.version;
      setVersion(diagram.version);
      failures.current = 0;
      setConflict(false);
      setDirty(true);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't reach the diagram.", { tone: "error" });
    }
  }

  async function copyMine() {
    try {
      await navigator.clipboard.writeText(textRef.current);
    } catch {
      toast("Couldn't copy the text.", { tone: "error" });
    }
  }

  // Someone else saved this diagram: take their version when you have nothing unsaved.
  useEffect(() => {
    const onRemote = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; version?: number }>).detail;
      if (detail?.id !== id || !detail.version || detail.version <= versionRef.current) return;
      if (dirtyRef.current || save.isPending || conflictRef.current) return;
      void api
        .diagram(id)
        .then(({ diagram }) => {
          if (dirtyRef.current || diagram.version <= versionRef.current) return;
          epoch.current += 1;
          const parsed = parseDiagram(diagram.source);
          printed.current = diagram.source;
          textRef.current = diagram.source;
          versionRef.current = diagram.version;
          setText(diagram.source);
          setModel(parsed.model);
          setDiagnostics(parsed.diagnostics);
          setVersion(diagram.version);
        })
        .catch(() => undefined);
    };
    window.addEventListener("ensemble:diagram", onRemote);
    return () => window.removeEventListener("ensemble:diagram", onRemote);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  /**
   * A canvas edit. Only the statements it touched change in the text (`patchDiagram`), so
   * comments, order and short forms stay; the model is read back from that text.
   */
  /** Returns whether the text changed (and so an undo step was recorded). */
  function commit(next: DiagramModel, kind: StepKind | null = null): boolean {
    // View only: nothing changes, so nothing saves.
    if (readOnlyRef.current) return false;
    // A chart kind has no blocks to add or move; only its text and title change it.
    if (next.chart && (Object.keys(next.nodes).length || Object.keys(next.texts).length || Object.keys(next.groups).length)) return false;
    if (parseTimer.current != null) {
      window.clearTimeout(parseTimer.current);
      parseTimer.current = null;
    }
    const source = patchDiagram(textRef.current, next);
    const parsed = parseDiagram(source);
    // The title box keeps what is being typed, trailing space included; the text has it trimmed.
    const shown = { ...parsed.model, meta: { ...parsed.model.meta, title: next.meta.title } };
    const changed = source !== textRef.current;
    if (changed) {
      if (!restoring.current) history.current.record(textRef.current, kind);
      setDirty(true);
    }
    printed.current = source;
    textRef.current = source;
    modelRef.current = shown;
    setModel(shown);
    setText(source);
    setDiagnostics(parsed.diagnostics);
    return changed;
  }

  /** Undo or redo one step of the shared history: the text, the canvas, or the ink. */
  function step(back: boolean) {
    if (readOnlyRef.current) return;
    const ink = inkRef.current;
    const source = back
      ? history.current.undo(textRef.current, () => ink?.undoInk() ?? false)
      : history.current.redo(textRef.current, () => ink?.redoInk() ?? false);
    setHistoryTick((tick) => tick + 1);
    if (source == null) return;
    if (parseTimer.current != null) {
      window.clearTimeout(parseTimer.current);
      parseTimer.current = null;
    }
    restoring.current = true;
    // The import goes with the text it made: undone, the next save is not one; redone, it is again.
    if (importedText.current !== null) imported.current = source === importedText.current;
    const parsed = parseDiagram(source);
    const current = modelRef.current;
    printed.current = source;
    textRef.current = source;
    setText(source);
    setModel(current ? mergeLayout(current, parsed.model, source) : parsed.model);
    setDiagnostics(parsed.diagnostics);
    setDirty(true);
    restoring.current = false;
  }

  const stepRef = useRef(step);
  stepRef.current = step;
  const canUndo = history.current.canUndo;
  const canRedo = history.current.canRedo;
  const inkHistory = useMemo<InkHostHistory>(
    () => ({
      undo: () => stepRef.current(true),
      redo: () => stepRef.current(false),
      canUndo,
      canRedo,
      recorded: () => {
        history.current.recordInk();
        setHistoryTick((tick) => tick + 1);
      },
    }),
    [canUndo, canRedo],
  );

  /** The Draw tool on or off. Off is Select: a pen still draws, a mouse and a finger select. */
  function setDrawing(on: boolean) {
    if (inkReadOnlyRef.current) return;
    setInkMode(on ? "draw" : "pen");
  }

  function applyParsed(value: string) {
    if (value === printed.current) return;
    const current = modelRef.current;
    const parsed = parseDiagram(value);
    if (looksLikeMermaid(value) && errorCount(parsed.diagnostics) === 0) {
      const converted = printDiagram(parsed.model);
      imported.current = true;
      importedText.current = converted;
      printed.current = converted;
      textRef.current = converted;
      setText(converted);
      setModel(current ? mergeLayout(current, parsed.model, converted) : parsed.model);
      setDiagnostics([]);
      setDirty(true);
      return;
    }
    setModel(current ? mergeLayout(current, parsed.model, value) : parsed.model);
    setDiagnostics(parsed.diagnostics);
    setDirty(true);
  }

  function onText(value: string, immediate = false) {
    if (value !== textRef.current) history.current.record(textRef.current, "typing");
    textRef.current = value;
    setText(value);
    if (parseTimer.current != null) {
      window.clearTimeout(parseTimer.current);
      parseTimer.current = null;
    }
    if (immediate) {
      applyParsed(value);
      return;
    }
    parseTimer.current = window.setTimeout(() => {
      parseTimer.current = null;
      applyParsed(textRef.current);
    }, 70);
  }

  /** Lay the diagram out again; `prepare` sets its direction or spacing first. */
  async function reorganize(fit?: "vertical" | "horizontal", prepare?: (model: DiagramModel) => DiagramModel) {
    const current = modelRef.current;
    if (!current) return;
    setBusy(true);
    try {
      commit(await layoutInBackground(prepare ? prepare(current) : current, fit));
      setFitTick((value) => value + 1);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't reorganize the diagram.", { tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  /** The middle of what the canvas shows, so a new block lands where the person is looking. */
  function viewCentre(size: { w: number; h: number }): { x: number; y: number } {
    const centre = canvasRef.current?.centre() ?? { x: 120, y: 80 };
    return { x: Math.round(centre.x - size.w / 2), y: Math.round(centre.y - size.h / 2) };
  }

  function addShape(shape: ShapeId) {
    const current = modelRef.current;
    if (!current) return;
    const size = nodeSize(shape, "New block");
    commit(addBlock(current, shape, viewCentre(size)));
    setMenu(null);
  }

  function addNote() {
    const current = modelRef.current;
    if (!current) return;
    commit(addTextBox(current, viewCentre(textSize("Note"))));
  }

  function format(action: FormatAction) {
    const current = modelRef.current;
    const pick = selectedRef.current;
    if (!current) return;
    if (action.kind === "label") {
      if (pick.edges[0]) canvasRef.current?.editLabel(pick.edges[0]);
      return;
    }
    if (action.kind === "text") commit(setTextStyle(current, pick.nodes, pick.edges, action.patch));
    if (action.kind === "color") commit(setColor(current, pick.nodes, action.color));
    if (action.kind === "line") commit(setEdgeLook(current, pick.edges, action.patch));
    if (action.kind === "ends") {
      // Fixed: pin each end to the point it is drawn at now. Auto: let both pick the facing sides.
      let next = current;
      for (const edgeId of pick.edges) {
        const ports = action.fixed ? currentPorts(current, edgeId) : { from: null, to: null };
        if (ports) next = setEdgeLook(next, [edgeId], { ports });
      }
      commit(next);
    }
    if (action.kind === "align") commit(alignItems(current, pick.nodes, action.mode));
    if (action.kind === "shape") commit(setShape(current, pick.nodes, action.shape));
    if (action.kind === "textAlign") commit(setAlign(current, pick.nodes, { align: action.align, valign: action.valign }));
    if (action.kind === "stack") commit(restack(current, pick.nodes, action.to));
    if (action.kind === "box") commit(resizeItem(current, action.id, action.box));
    if (action.kind === "sameSize") commit(sameSize(current, pick.nodes, action.axis));
    if (action.kind === "group") {
      const grouped = createGroup(current, pick.nodes);
      if (!grouped.id) return;
      commit(grouped.model);
      const id = grouped.id;
      // Name it straight away; the frame needs a frame of its own on the canvas first.
      window.setTimeout(() => canvasRef.current?.renameGroup(id), 60);
    }
    if (action.kind === "ungroup") commit(removeItems(current, pick.nodes.filter((id) => current.groups[id])));
    if (action.kind === "renameGroup") {
      const id = pick.nodes.find((nodeId) => current.groups[nodeId]);
      if (id) canvasRef.current?.renameGroup(id);
    }
    if (action.kind === "distribute") commit(distributeItems(current, pick.nodes, action.axis));
  }

  /** ⌘B / ⌘I / ⌘U on the canvas: on when any selected text lacks it, off when all have it. */
  function toggleText(key: "bold" | "italic" | "underline") {
    const current = modelRef.current;
    const pick = selectedRef.current;
    if (!current || (!pick.nodes.length && !pick.edges.length)) return;
    const styles = [
      ...pick.nodes.map((nodeId) => current.nodes[nodeId]?.font ?? current.texts[nodeId]?.font),
      ...pick.edges.map((edgeId) => current.edges[edgeId]?.font),
    ].map(textStyle);
    commit(setTextStyle(current, pick.nodes, pick.edges, { [key]: !styles.every((style) => style[key]) }));
  }

  function lockSelection() {
    const current = modelRef.current;
    if (!current || !selectedRef.current.nodes.length) return;
    commit(toggleLock(current, selectedRef.current.nodes));
  }

  function removeSelection() {
    const current = modelRef.current;
    const pick = selectedRef.current;
    if (!current || (!pick.nodes.length && !pick.edges.length)) return;
    let next = pick.nodes.length ? removeItems(current, pick.nodes) : current;
    if (pick.edges.length) {
      next = structuredClone(next);
      for (const edgeId of pick.edges) delete next.edges[edgeId];
    }
    commit(next);
    setSelected({ nodes: [], edges: [] });
  }

  async function enterFocus() {
    setMenu(null);
    focusRef.current = true;
    setFocus(true);
    const stage = stageRef.current;
    const request = stage?.requestFullscreen?.bind(stage);
    // The desktop app's frameless window: the stage stays a window layer below the title row
    // (components/shell/window-frame.css), not the browser's full screen over the window's buttons.
    if (!request || windowFrame() || !browserFullscreenAllowed()) return;
    try {
      await request();
    } catch {
      // The fixed stage still covers the editor chrome.
    }
  }

  async function exitFocus() {
    focusRef.current = false;
    setFocus(false);
    setMenu(null);
    if (!document.fullscreenElement) return;
    try {
      await document.exitFullscreen();
    } catch {
      // Already left the browser fullscreen.
    }
  }

  function toggleFocus() {
    if (focusRef.current) void exitFocus();
    else void enterFocus();
  }

  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement || !focusRef.current) return;
      focusRef.current = false;
      setFocus(false);
      setMenu(null);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    if (!menu) return;
    const close = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-diagram-menu]")) return;
      setMenu(null);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menu]);

  function startResize(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startW = textWidthRef.current;
    const move = (ev: PointerEvent) => {
      const next = Math.min(680, Math.max(280, startW + ev.clientX - startX));
      textWidthRef.current = next;
      setTextWidth(next);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  }

  function onSeparatorKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 24 : -24;
    setTextWidth((width) => {
      const next = Math.min(680, Math.max(280, width + delta));
      textWidthRef.current = next;
      return next;
    });
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const undoChord = (event.metaKey || event.ctrlKey) && !event.altKey && (key === "z" || (key === "y" && !event.shiftKey));
      const target = event.target as HTMLElement | null;
      // After Delete the focused block is gone and focus falls to the page: undo still works.
      const ours = Boolean(target?.closest?.("[data-diagram-editor]")) || target === document.body || target === document.documentElement;
      if (undoChord && ours && !typingTarget(target)) {
        // The chord is the diagram's, as on main, and never reaches the Hub's undo (`POST /api/undo`).
        event.preventDefault();
        event.stopPropagation();
        const back = key === "z" && !event.shiftKey;
        if (!readOnlyRef.current) step(back);
        else if (!inkReadOnlyRef.current) {
          // Blocks are read only (a small window): undo covers the ink alone, the ink layer's own steps.
          const ink = inkRef.current;
          if (back) ink?.undo();
          else ink?.redo();
        }
        return;
      }
      if (typingTarget(event.target)) return;
      const apple = isApplePlatform();
      // Cmd/Ctrl with + (Shift and =, or the keypad) zooms in, as it does for the page.
      const plus = event.key === "+" && (apple ? event.metaKey : event.ctrlKey) && !event.altKey;
      const hit = SHORTCUTS.find((binding) => {
        if (binding.scope !== "diagrams" || !binding.mac) return false;
        if (binding.id === "diagram-zoom-in" && plus) return true;
        return eventMatchesChord(event, apple ? binding.mac : binding.other!, apple);
      });
      if (!hit) return;
      const ink = inkRef.current;
      if (hit.id === "diagram-focus-exit") {
        if (menuRef.current) {
          event.preventDefault();
          const trigger = document.querySelector<HTMLElement>('[data-diagram-menu] [aria-expanded="true"]');
          setMenu(null);
          trigger?.focus({ preventScroll: true });
          return;
        }
        // Esc lets go of strokes taken with the lasso, then leaves the Draw tool, then canvas only; never from a
        // dialog, and not while the drawing tools' colour menu is open (its own Esc closes it).
        const inDialog = Boolean(target?.closest?.('[role="dialog"], [aria-modal="true"]'));
        const popover = document.querySelector('.ink-style-button[aria-expanded="true"]') !== null;
        if (ours && !inDialog && !popover && ink?.selected) {
          event.preventDefault();
          ink.clearSelection();
          return;
        }
        if (ours && !inDialog && !popover && ink?.mode === "draw") {
          event.preventDefault();
          ink.setMode("pen");
          return;
        }
        if (!focusRef.current) return;
        event.preventDefault();
        void exitFocus();
        return;
      }
      // Alt+Shift+D is the Draw tool's only where ink can be drawn; elsewhere the key is left alone.
      if (hit.id === "diagram-draw" && (!ink || inkReadOnlyRef.current)) return;
      event.preventDefault();
      if ((hit.id === "diagram-delete" || hit.id === "diagram-backspace") && ink?.selected) {
        ink.deleteSelection();
        return;
      }
      if (hit.id === "diagram-draw") setDrawing(ink!.mode !== "draw");
      if (hit.id === "diagram-format") codeRef.current?.format();
      if (hit.id === "diagram-comment") codeRef.current?.comment();
      if (hit.id === "diagram-reorganize") void reorganize();
      if (hit.id === "diagram-lock") lockSelection();
      if (hit.id === "diagram-text") addNote();
      if (hit.id === "diagram-focus") void toggleFocus();
      if (hit.id === "diagram-delete" || hit.id === "diagram-backspace") removeSelection();
      if (hit.id === "diagram-bold") toggleText("bold");
      if (hit.id === "diagram-italic") toggleText("italic");
      if (hit.id === "diagram-underline") toggleText("underline");
      if (hit.id === "diagram-zoom-in") canvasRef.current?.zoomIn();
      if (hit.id === "diagram-zoom-out") canvasRef.current?.zoomOut();
      if (hit.id === "diagram-zoom-fit") canvasRef.current?.fit();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []); // handlers read refs; the listener stays for the life of the editor

  useEffect(() => {
    if (overlapNotice === "shown" && model && !layoutOverlaps(model).length) setOverlapNotice("hidden");
  }, [model, overlapNotice]);

  useEffect(() => {
    if (!diagnostics.length) {
      sawProblems.current = false;
      setActiveProblem(null);
      return;
    }
    if (!sawProblems.current) {
      sawProblems.current = true;
      setProblemsOpen(true);
    }
    setActiveProblem((current) => (current != null && diagnostics[current] ? current : null));
  }, [diagnostics]);

  useEffect(() => () => {
    if (parseTimer.current != null) window.clearTimeout(parseTimer.current);
  }, []);

  function jump(index: number) {
    const item = diagnostics[index];
    if (!item) return;
    setActiveProblem(index);
    codeRef.current?.focusLine(item.line, item.from, item.to);
  }

  function applyFix(fix: DiagnosticFix) {
    const view = codeRef.current?.getView();
    if (!view) return;
    const length = view.state.doc.length;
    const from = Math.max(0, Math.min(fix.from, length));
    const to = Math.max(from, Math.min(fix.to, length));
    view.dispatch({ changes: { from, to, insert: fix.insert }, scrollIntoView: true });
    view.focus();
  }

  async function exportAs(kind: DiagramExportKind) {
    if (!model) return;
    setExporting(true);
    try {
      await downloadDiagram(model, kind, inkRef.current?.elements());
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't export the diagram.", { tone: "error" });
    } finally {
      setExporting(false);
    }
  }

  if (query.isError) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center">
        <div>
          <h1 className="text-[22px] font-semibold">Diagram not available</h1>
          <p className="mt-2 text-[14px] text-muted">{query.error instanceof Error ? query.error.message : "Couldn't open this diagram."}</p>
          <Link href="/diagrams" className="btn mt-5">
            Back to diagrams
          </Link>
        </div>
      </div>
    );
  }

  if (!model || roomy === null) {
    return (
      <div className="p-8">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="mt-4 h-64 w-full" />
      </div>
    );
  }

  const title = model.meta.title || "Untitled diagram";
  const drawShortcut = shortcutLabel("diagram-draw");
  const drawing = inkMode === "draw";
  // Draw: a pen always draws; Draw on lets a mouse (and a finger, before a pen) draw too, and off (a second press,
  // Esc or Done) is selecting again. One button, so the dock stays one row beside the zoom group on an iPad.
  const pointerTools = inkReadOnly ? null : (
    <span className="dg-dock-modes" role="group" aria-label="Pointer">
      <ToolButton
        label="Draw"
        hint={drawing ? "Back to selecting (Esc)" : "Draw with the mouse; a pen always draws"}
        shortcut={drawShortcut}
        tip="top"
        tipAlign="start"
        active={drawing}
        aria-pressed={drawing}
        onClick={() => setDrawing(!drawing)}
      >
        <PenLine size={17} aria-hidden />
      </ToolButton>
    </span>
  );
  const zoomOnly = (
    <div className="dg-bottom">
      {pointerTools ? (
        <div className="dg-float dg-dock" role="toolbar" aria-label="Drawing">
          {pointerTools}
        </div>
      ) : null}
      <ZoomPill />
    </div>
  );
  const inkRootProps = {
    on: inkOn,
    diagramId: id,
    readOnly: inkReadOnly,
    link: Boolean(shared?.link),
    mode: inkMode,
    onModeChange: setInkMode,
    handle: inkRef,
    onStatus: setInkStatus,
    onLost: setLostInk,
    stage: stageRef,
  };

  if (!roomy.ok) {
    return (
      <IdeSpace diagram className="flex h-full min-h-0 flex-col">
        <header className="dg-topbar is-compact">
          {shared && <Link href="/diagrams" className="dg-back" aria-label="Back to diagrams"><ChevronLeft size={18} aria-hidden /></Link>}
          <h1 className="dg-topbar-title min-w-0 flex-1 truncate">{title}</h1>
          <button type="button" className="btn-primary dg-primary" disabled={exporting} onClick={() => void exportAs("svg")}>
            <Download size={15} aria-hidden />
            {exporting ? "Downloading…" : "SVG"}
          </button>
        </header>
        <p className="dg-preview-note">
          <MonitorSmartphone size={14} aria-hidden className="shrink-0" />
          <span>Preview only. Editing needs a bigger window.</span>
          <InfoTip text={`Pan and zoom to look around. Editing needs a window of at least ${MIN_VIEWPORT.width} × ${MIN_VIEWPORT.height} px.`} />
        </p>
        <div ref={stageRef} className="diagram-stage min-h-0 flex-1" data-arranging={arranging || undefined}>
          {/* Blocks are read only here; on a tablet in portrait or Split View a pen still writes. */}
          <DiagramInkRoot {...inkRootProps}>
            {model.chart ? (
              <ChartPreview model={model} />
            ) : (
              <>
                {inkReadOnly ? null : <InkLayer.ToolRow className="dg-ink-dock" context="diagram" {...inkRowExtras} {...inkRowPaper} />}
                <DiagramCanvas ref={canvasRef} model={model} readOnly readable fitTick={fitTick} onSelection={select} onRename={() => undefined} onMove={() => undefined} onConnect={() => undefined} overlay={zoomOnly} />
              </>
            )}
          </DiagramInkRoot>
        </div>
      </IdeSpace>
    );
  }

  const lockShortcut = shortcutLabel("diagram-lock");
  const picked = selected.nodes.filter((nodeId) => model.nodes[nodeId] || model.texts[nodeId] || model.groups[nodeId]);
  const allLocked = picked.length > 0 && picked.every((nodeId) => isLocked(model, nodeId));
  // aria-disabled rather than disabled, so the reason shows on hover and focus.
  const lockLabel = !picked.length ? "Lock in place" : allLocked ? "Unlock the selection" : "Lock the selection";
  const lockHint = picked.length ? lockLabel : "Select blocks, text boxes or groups, then lock them in place";
  const problemCount = diagnostics.length;
  const problemLabel = problemCount === 0 ? "No problems" : problemCount === 1 ? "1 problem" : `${problemCount} problems`;
  const markedId = activeProblem == null ? null : diagnostics[activeProblem]?.target ?? null;
  const toggleMenu = (next: Exclude<CanvasMenu, null>) => setMenu((open) => (open === next ? null : next));

  const dock = readOnly ? null : (
    <div className="dg-float dg-dock" role="toolbar" aria-label="Canvas tools" data-diagram-menu>
      {pointerTools ? (
        <>
          {pointerTools}
          <ToolDivider />
        </>
      ) : null}
      <span className="dg-dock-quick" role="group" aria-label="Shapes">
        {QUICK_SHAPES.map((shape) => {
          const label = SHAPES.find((item) => item.shape === shape)?.label ?? shape;
          return (
            <ToolButton key={shape} label={`Add ${label}`} hint={label} tip="top" onClick={() => addShape(shape)}>
              <ShapeGlyph shape={shape} size={20} />
            </ToolButton>
          );
        })}
      </span>
      <span className="dg-menu-anchor">
        <ToolButton label="Add block" hint="All shapes" tip="top" className="has-chevron" aria-haspopup="menu" aria-expanded={menu === "shapes"} active={menu === "shapes"} onClick={() => toggleMenu("shapes")}>
          <Shapes size={17} aria-hidden />
          <ChevronUp size={12} aria-hidden className="dg-chevron" />
        </ToolButton>
        {menu === "shapes" ? (
          <FloatMenu label="Add block" className="dg-shape-grid">
            {SHAPES.map((item) => (
              <button key={item.shape} type="button" role="menuitem" className="dg-shape-option" onClick={() => addShape(item.shape)}>
                <ShapeGlyph shape={item.shape} size={24} />
                <span>{item.label}</span>
              </button>
            ))}
          </FloatMenu>
        ) : null}
      </span>
      <ToolButton label="Text box" shortcut={shortcutLabel("diagram-text")} tip="top" onClick={addNote}>
        <Type size={17} aria-hidden />
      </ToolButton>
      <ToolDivider />
      <ToolButton
        label={lockLabel}
        hint={lockHint}
        shortcut={lockShortcut}
        tip="top"
        active={allLocked}
        aria-pressed={picked.length ? allLocked : undefined}
        aria-disabled={!picked.length}
        onClick={lockSelection}
      >
        {allLocked ? <Lock size={16} aria-hidden /> : <LockOpen size={16} aria-hidden />}
      </ToolButton>
      <ToolDivider />
      <span className="dg-menu-anchor dg-split">
        <ToolButton label={busy ? "Reorganizing…" : "Reorganize"} hint="Reorganize the layout" shortcut={shortcutLabel("diagram-reorganize")} tip="top" disabled={busy} onClick={() => void reorganize()}>
          {busy ? <Spinner size={16} /> : <LayoutGrid size={16} aria-hidden />}
        </ToolButton>
        <ToolButton label="Layout direction" tip="top" tipAlign="end" className="is-chevron" disabled={busy} aria-haspopup="menu" aria-expanded={menu === "layout"} active={menu === "layout"} onClick={() => toggleMenu("layout")}>
          <ChevronUp size={13} aria-hidden />
        </ToolButton>
        {menu === "layout" ? (
          <FloatMenu label="Layout" align="end">
            <button type="button" role="menuitem" className="dg-menu-item" onClick={() => { setMenu(null); void reorganize(); }}>
              <LayoutGrid size={15} aria-hidden />
              <span className="dg-menu-text">Reorganize<small>Lay out again; locked blocks stay put</small></span>
              <kbd>{shortcutLabel("diagram-reorganize")}</kbd>
            </button>
            <button type="button" role="menuitem" className="dg-menu-item" onClick={() => { setMenu(null); void reorganize("vertical"); }}>
              <MoveDown size={15} aria-hidden />
              <span className="dg-menu-text">Fit vertically<small>Flow from top to bottom</small></span>
            </button>
            <button type="button" role="menuitem" className="dg-menu-item" onClick={() => { setMenu(null); void reorganize("horizontal"); }}>
              <MoveRight size={15} aria-hidden />
              <span className="dg-menu-text">Fit horizontally<small>Flow from left to right</small></span>
            </button>
            <div className="dg-menu-section" role="group" aria-label="Flow">
              <span className="dg-menu-label">Flow</span>
              {FLOWS.map((flow) => (
                <button
                  key={flow.direction}
                  type="button"
                  role="menuitem"
                  className="dg-menu-chip"
                  aria-label={flow.label}
                  title={flow.label}
                  aria-pressed={model.meta.direction === flow.direction}
                  onClick={() => {
                    setMenu(null);
                    void reorganize(undefined, (current) => ({ ...current, meta: { ...current.meta, direction: flow.direction } }));
                  }}
                >
                  <flow.icon size={14} aria-hidden />
                </button>
              ))}
            </div>
            <div className="dg-menu-section" role="group" aria-label="Lines">
              <span className="dg-menu-label">Lines</span>
              {CURVE_CHOICES.map((choice) => (
                <button
                  key={choice.curve}
                  type="button"
                  role="menuitem"
                  className="dg-menu-chip is-text"
                  aria-pressed={model.meta.curve === choice.curve}
                  title={`Every line drawn the usual way becomes ${choice.label.toLowerCase()}`}
                  onClick={() => {
                    setMenu(null);
                    commit(setDiagramCurve(model, choice.curve));
                  }}
                >
                  {choice.label}
                </button>
              ))}
            </div>
            <div className="dg-menu-section" role="group" aria-label="Spacing">
              <span className="dg-menu-label">Spacing</span>
              {SPACINGS.map((choice) => (
                <button
                  key={choice.label}
                  type="button"
                  role="menuitem"
                  className="dg-menu-chip is-text"
                  aria-pressed={(model.meta.spacing?.node ?? null) === (choice.spacing?.node ?? null)}
                  title={`${choice.label} spacing, then reorganize`}
                  onClick={() => {
                    setMenu(null);
                    void reorganize(undefined, (current) => setSpacing(current, choice.spacing));
                  }}
                >
                  {choice.label}
                </button>
              ))}
            </div>
          </FloatMenu>
        ) : null}
      </span>
    </div>
  );

  return (
    <DiagramInkRoot {...inkRootProps} history={readOnly ? undefined : inkHistory}>
    <IdeSpace diagram className="flex h-full min-h-0 flex-col">
      {focus ? null : (
        <header className="dg-topbar">
          <div className="dg-crumbs">
            <input
              value={model.meta.title}
              aria-label="Diagram title"
              placeholder="Untitled diagram"
              className="dg-title"
              onChange={(event) => commit(setTitle(model, event.target.value), "title")}
              readOnly={readOnly}
            />
          </div>
          {readOnly ? (
            <span className="dg-badge"><Eye size={13} aria-hidden />View only</span>
          ) : (
            <SaveStatus state={shownSave(saveState, inkStatus)} />
          )}
          <div className="dg-topbar-actions">
            <PagePeople kind="diagram" id={id} />
            {shared ? null : (
              <span className="dg-share">
                <ShareButton target={{ kind: "diagram", resourceId: id, title: model.meta.title }} />
              </span>
            )}
            <ToolButton label="Canvas only" shortcut={shortcutLabel("diagram-focus")} tipAlign="end" onClick={() => void enterFocus()}>
              <Maximize2 size={16} aria-hidden />
            </ToolButton>
            {/* Explain, duplicate and history act on the whole space: not from a shared item or a public link. */}
            {shared ? null : (
              <DiagramMoreMenu
                id={id}
                model={model}
                onAdopt={adopt}
                beforeDuplicate={async () => {
                  // Strokes still waiting in the browser are sent first, so the copy has them.
                  await inkRef.current?.flush();
                }}
                lostInk={lostInk > 0 && !inkReadOnly ? { count: lostInk, show: () => inkRef.current?.showLost(), remove: () => inkRef.current?.deleteLost() } : undefined}
                background={canEdit}
              />
            )}
            <DiagramExportMenu model={model} ink={() => inkRef.current?.elements() ?? []} exporting={exporting} onExport={(kind) => void exportAs(kind)} />
          </div>
        </header>
      )}
      {focus || shared ? null : <DiagramFreshness id={id} title={title} />}
      <div className="flex min-h-0 flex-1">
        {focus ? null : (
          <>
            <div className="flex min-h-0 shrink-0 flex-col" style={{ width: textWidth }}>
              <div className="dg-pane-head">
                <span className="dg-pane-title">Diagram text</span>
                <ThemeControl />
              </div>
              {codeReady ? (
                <DiagramCode ref={codeRef} value={text} diagnostics={diagnostics} model={model} onChange={(value) => onText(value)} onUndo={() => step(true)} onRedo={() => step(false)} />
              ) : (
                <Skeleton className="min-h-0 flex-1" />
              )}
              {problemsOpen ? (
                <ul id="diagram-problems" className="diagram-problems" aria-label="Problems">
                  {diagnostics.length ? (
                    diagnostics.map((item, index) => (
                      <li key={`${item.line}-${item.from ?? 0}-${index}`} className="flex items-start">
                        <button
                          type="button"
                          className={index === activeProblem ? "diagram-problem is-active" : "diagram-problem"}
                          onClick={() => jump(index)}
                        >
                          <span className={`shrink-0 text-[11px] font-semibold uppercase diagram-problem-${item.severity}`}>
                            {item.severity === "info" ? "Note" : item.severity}
                          </span>
                          <span className="text-[12.5px] leading-5">
                            Line {item.line}. {item.message}
                          </span>
                        </button>
                        {item.fixes?.map((fix) => (
                          <button key={fix.title} type="button" className="diagram-quick-fix" onClick={() => applyFix(fix)}>
                            {fix.title}
                          </button>
                        ))}
                      </li>
                    ))
                  ) : (
                    <li className="px-3 py-2 text-[12.5px] text-muted">No problems in this diagram.</li>
                  )}
                </ul>
              ) : null}
              <button
                type="button"
                className="dg-problems-toggle"
                data-count={problemCount || undefined}
                aria-expanded={problemsOpen}
                aria-controls="diagram-problems"
                onClick={() => setProblemsOpen((open) => !open)}
              >
                <ChevronRight size={12} aria-hidden className={problemsOpen ? "rotate-90" : ""} />
                {problemLabel}
              </button>
            </div>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize text pane"
              aria-valuemin={280}
              aria-valuemax={680}
              aria-valuenow={textWidth}
              tabIndex={0}
              className="diagram-split"
              onPointerDown={startResize}
              onKeyDown={onSeparatorKey}
            />
          </>
        )}
        <div ref={stageRef} className={focus ? "diagram-stage is-focus" : "diagram-stage"} data-arranging={arranging || undefined} data-window-layer={focus ? "" : undefined}>
          {arranging ? (
            <span className="diagram-arranging" role="status">
              Arranging blocks…
            </span>
          ) : null}
          {model.chart ? (
            <ChartPreview model={model} />
          ) : (
            <>
            {inkReadOnly ? null : <InkLayer.ToolRow className="dg-ink-dock" context="diagram" {...inkRowExtras} {...inkRowPaper} />}
            <DiagramCanvas
              ref={canvasRef}
              diagramId={id}
              readOnly={readOnly}
              model={model}
              markedId={markedId}
              fitTick={fitTick}
              onSelection={select}
              onRename={(nodeId, label) => commit(renameItem(model, nodeId, label))}
              onMove={(moves, nudge) => {
                // A block dropped into a group's frame joins it; dropped outside its own, it leaves. One undo step.
                let next = moveItems(model, moves);
                for (const move of moves) if (move.group !== undefined) next = setGroup(next, [move.id], move.group);
                // Free ink drawn inside a dragged group's frame goes with the frame, in the same undo step.
                const frames = refitGroups(model).layout;
                const carried = moves.flatMap((move) => {
                  const box = model.groups[move.id] ? frames[move.id] : undefined;
                  return box ? [{ box, dx: move.x - box.x, dy: move.y - box.y }] : [];
                });
                const changed = commit(next, nudge ? "nudge" : null);
                if (changed && carried.length && !inkReadOnlyRef.current) {
                  history.current.joinInk();
                  inkRef.current?.carryFree(carried);
                  history.current.endJoin();
                }
              }}
              onResize={(nodeId, box) => commit(resizeItem(model, nodeId, box))}
              onLabel={(edgeId, label) => commit(setEdgeLook(model, [edgeId], { label }))}
              onAt={(edgeId, at) => commit(setEdgeLook(model, [edgeId], { at }))}
              onVia={(edgeId, via) => commit(setEdgeLook(model, [edgeId], { via }))}
              onReconnect={(edgeId, end, target) => commit(reconnectEdge(model, edgeId, end, target))}
              onBend={(edgeId, bend) => commit(setEdgeLook(model, [edgeId], { bend }))}
              onConnect={(from: { node: string; port: PortName | null }, to: { node: string; port: PortName | null }) => {
                const next = connectBlocks(model, from, to);
                if (next) commit(next);
              }}
              overlay={
                <div className="dg-bottom">
                  {dock}
                  <ZoomPill />
                </div>
              }
            />
            </>
          )}
          {readOnly || model.chart ? null : <FormatBar model={model} nodes={selected.nodes} edges={selected.edges} onAction={format} />}
          {overlapNotice === "shown" && !readOnly && !model.chart ? (
            <div className="dg-float dg-overlap" role="status">
              <LayoutGrid size={15} className="shrink-0 text-accent" aria-hidden />
              <span className="min-w-0">Some blocks overlap.</span>
              <button type="button" className="btn-primary dg-overlap-fix" disabled={busy} title="Lay the diagram out again, keeping locked blocks where they are" onClick={() => void reorganize()}>
                {busy ? "Tidying…" : "Tidy up"}
              </button>
              <ToolButton label="Dismiss" tip={false} className="is-small" onClick={() => setOverlapNotice("dismissed")}>
                <X size={14} aria-hidden />
              </ToolButton>
            </div>
          ) : null}
          {conflict && !readOnly ? (
            <div className="dg-float dg-overlap dg-conflict" role="alert">
              <CloudOff size={15} className="shrink-0 text-danger" aria-hidden />
              <span className="min-w-0">This diagram changed somewhere else. Your edits are not saved.</span>
              <button type="button" className="btn dg-overlap-fix" onClick={() => void reloadSaved()} title="Open the saved version and drop the edits made here">
                <RotateCw size={13} aria-hidden />
                Reload
              </button>
              <button type="button" className="btn-primary dg-overlap-fix" onClick={() => void keepMine()} title="Save these edits; the other version stays in Version history">
                Keep mine
              </button>
              <ToolButton label="Copy my text" tip="top" className="is-small" onClick={() => void copyMine()}>
                <Copy size={14} aria-hidden />
              </ToolButton>
            </div>
          ) : null}
          {focus ? (
            <>
              <div className="dg-float dg-focus-head">
                <span className="dg-focus-name" title={title}>{title}</span>
                {readOnly ? <span className="dg-badge"><Eye size={13} aria-hidden />View only</span> : <SaveStatus state={shownSave(saveState, inkStatus)} />}
              </div>
              <div className="dg-float dg-focus-actions" role="toolbar" aria-label="Canvas only" data-diagram-menu>
                <span className="dg-menu-anchor">
                  <ToolButton label="Export" text tip={false} aria-haspopup="menu" aria-expanded={menu === "export"} active={menu === "export"} disabled={exporting} onClick={() => toggleMenu("export")}>
                    {exporting ? <Spinner size={15} /> : <Download size={15} aria-hidden />}
                    Export
                    <ChevronDown size={13} aria-hidden className="dg-chevron" />
                  </ToolButton>
                  {menu === "export" ? (
                    <FloatMenu label="Export" side="bottom" align="end">
                      {EXPORT_KINDS.map((kind) => (
                        <button
                          key={kind.id}
                          type="button"
                          role="menuitem"
                          className="dg-menu-item"
                          disabled={exporting}
                          onClick={() => {
                            setMenu(null);
                            void exportAs(kind.id);
                          }}
                        >
                          <kind.icon size={15} aria-hidden />
                          <span className="dg-menu-text">{kind.label}</span>
                        </button>
                      ))}
                    </FloatMenu>
                  ) : null}
                </span>
                <ToolDivider />
                <ToolButton label="Exit canvas only" hint="Leave canvas only" shortcut="Esc" text tipAlign="end" onClick={() => void exitFocus()}>
                  <Minimize2 size={15} aria-hidden />
                  Exit
                </ToolButton>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </IdeSpace>
    </DiagramInkRoot>
  );
}
