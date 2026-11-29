"use client";

import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  chartFrame,
  duplicateGroups,
  moveItem,
  placeNew,
  poolColumns,
  resizeItem,
  tileSchema,
  workspaceSchema,
  emptyWorkspace,
  isWorkspace,
  parseRef,
  MAX_DATASETS,
  MAX_H,
  MAX_TILES,
  MIN_H,
  MIN_W,
  GRID_COLS,
  type LinkChoice,
  type PackItem,
  type PoolDataset,
  type WorkspaceConfig,
  type WorkspaceTile,
} from "@ensemble/shared-types";
import { AddTileDialog } from "@/components/plots/add-tile";
import { UploadDialog } from "@/components/plots/upload-dialog";
import { ExportDialog } from "@/components/plots/export-dialog";
import { FigureBesideToggle, FigureOutput, RunButton, useFigureBeside, useFigureRun } from "@/components/plots/figure-run";
import { SplitHandle, useSplit } from "@/components/plots/split";
import { plotTileActions, plotTileMenu } from "@/components/plots/tile-menu";
import { TileOptions } from "@/components/desk/arrange";
import { openContextMenu } from "@/components/context-menu/menu-store";
import { canvasSource } from "@/lib/plots/tile-code";
import { InfoTip, InlineEdit, MenuItem, Popover } from "@/components/ui";
import "./plots.css";
import { BarChart3, Check, ChevronDown, Code2, Copy, Download, Eye, GripVertical, Image as ImageIcon, LayoutGrid, Link2, Maximize2, MessageSquarePlus, Plus, Upload, X } from "lucide-react";
import Link from "next/link";
import { readPlotTheme, seriesSwatchColor, usePlotTheme } from "@/lib/plots/theme";
import { api, ApiError } from "@/lib/api";
import { measureBoxes, perFrame, playFlip, type Box } from "@/lib/motion/drag";
import { PLOTS_WORKSPACE_KEY, plotsWorkspaceOwner, readPlotsWorkspaceCache, writePlotsWorkspaceCache } from "@/lib/tab-session";
import { useToast } from "@/components/toast";
import { useSpaceAccess } from "@/lib/access";
import { ShareButton } from "@/components/sharing/share-dialog";
import { TileResize } from "@/components/tile-resize";

const CodePane = dynamic(() => import("./code-pane").then((mod) => mod.PlotCodePane), { ssr: false });
const ChartView = dynamic(() => import("./chart-view").then((mod) => mod.ChartView), { ssr: false });
const FocusEditor = dynamic(() => import("./focus-editor").then((mod) => mod.FocusEditor), { ssr: false });

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The plots workspace took too long to answer.")), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** `PUT /api/plots/workspace` refuses a longer script, and the whole canvas would stop saving. */
const MAX_CANVAS_CODE = 100_000;
const ROW = 78;
const GUTTER = 12;

type WorkspaceAnswer = Awaited<ReturnType<typeof api.plotWorkspace>>;

/** A failed save, in words for the person rather than the validator's. */
function saveFailure(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 400 || error.status === 422) return "This change could not be saved. Undo it and try again.";
    if (error.status === 403) return "This plot space is view only, so changes are not saved.";
    if (error.status === 404) return "This plot space is no longer on your account.";
  }
  return error instanceof Error ? error.message : "The canvas could not be saved.";
}

/** "loss", "loss and accuracy", "loss, accuracy and f1". */
function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function packOf(tiles: WorkspaceTile[]) {
  return tiles.map((tile) => ({ id: tile.id, x: tile.col, y: tile.row, w: tile.w, h: tile.h }));
}

function withPack(tiles: WorkspaceTile[], packed: Array<{ id: string; x: number; y: number; w: number; h: number }>): WorkspaceTile[] {
  return tiles.map((tile) => {
    const item = packed.find((entry) => entry.id === tile.id);
    return item ? { ...tile, col: item.x, row: item.y, w: item.w, h: item.h } : tile;
  });
}

class PlotBoundary extends Component<{ children: ReactNode }, { message: string | null }> {
  state = { message: null as string | null };
  static getDerivedStateFromError(error: Error) {
    return { message: error.message || "The canvas didn’t open." };
  }
  render() {
    if (!this.state.message) return this.props.children;
    return (
      <div className="px-8 py-8" data-plot-error>
        <p className="text-[14px] font-medium text-ink">The canvas didn’t open.</p>
        <p className="mt-1 max-w-md text-[13px] text-muted">{this.state.message}</p>
        <button type="button" className="btn mt-3" onClick={() => this.setState({ message: null })}>
          Try again
        </button>
      </div>
    );
  }
}

type SharedPlots = { spaceId: string; role: "view" | "edit" };

function PlotWorkspaceInner({ shared }: { shared?: SharedPlots }) {
  const toast = useToast();
  const client = useQueryClient();
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000, enabled: !shared });
  const userId = shell.data?.space?.id ?? shell.data?.user.id ?? null;
  const access = useSpaceAccess();
  // One plot space shared with you: that space only, and changes only with edit access.
  const readOnly = shared ? shared.role !== "edit" : !access.canEdit;
  const [spaceId, setSpaceId] = useState<string | undefined>(() => shared?.spaceId ?? (typeof window === "undefined" ? undefined : new URLSearchParams(window.location.search).get("space") ?? undefined));
  const spaces = useQuery({ queryKey: ["plots"], queryFn: api.plots, enabled: !shared });
  const workspace = useQuery({
    queryKey: ["plot-workspace", spaceId],
    queryFn: () => withTimeout(api.plotWorkspace(spaceId), 12_000),
    retry: 1,
    networkMode: "always",
    staleTime: 30_000,
    // Another tab, device or the assistant may have changed the space since: read it again on return.
    refetchOnMount: "always",
    placeholderData: () => (typeof window === "undefined" || spaceId ? undefined : readPlotsWorkspaceCache(window.sessionStorage, userId)),
  });
  const [config, setConfig] = useState<WorkspaceConfig | null>(null);
  const [code, setCode] = useState("");
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [title, setTitle] = useState("Plots");
  const [switching, setSwitching] = useState(false);
  const saveFlight = useRef(Promise.resolve());
  const [uploadOpen, setUploadOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(() => typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("tile"));
  const [codeOpen, setCodeOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [linksHidden, setLinksHidden] = useState(false);
  const [preview, setPreview] = useState<PackItem[] | null>(null);
  const [ghost, setGhost] = useState<PackItem | null>(null);
  // The tile being moved or resized keeps its own place and size until the release; the ghost shows where it lands.
  const [held, setHeld] = useState<{ id: string; mode: "move" | "resize"; col: number; row: number; w: number; h: number } | null>(null);
  // Where the tiles were drawn before a layout change, so the change can glide (FLIP) instead of jumping.
  const flipFrom = useRef<Map<string, Box> | null>(null);
  const hydrated = useRef(false);
  const fromServer = useRef(false);
  const savedSnapshot = useRef("");
  /** The canvas as it is on screen, to tell a copy read from the server from edits not saved yet. */
  const localSnapshot = useRef("");
  localSnapshot.current = config ? JSON.stringify({ config, code }) : "";
  /** The answer this tab's own save put in the query cache: already on screen, so not hydrated again. */
  const ownAnswer = useRef<WorkspaceAnswer | null>(null);
  /**
   * The copy the canvas was drawn from, or this tab last saved: every save names it as its base, so a
   * read skipped to keep unsaved edits (another device's change) ends in the conflict prompt, not an overwrite.
   */
  const drawnBase = useRef<WorkspaceAnswer["workspace"] | null>(null);
  const saving = useRef(0);
  /** An edit waiting for the autosave timer. Leaving the canvas or the page sends it at once. */
  const pending = useRef<{ body: { id: string; config: WorkspaceConfig; code: string }; snapshot: string } | null>(null);
  const spaceKey = useRef(spaceId);
  spaceKey.current = spaceId;
  const loadedSpace = useRef<string | null>(null);
  loadedSpace.current = workspaceId;
  const canvasRef = useRef<HTMLDivElement>(null);
  const tilesRef = useRef<WorkspaceTile[]>([]);
  const cellRef = useRef(80);
  const [width, setWidth] = useState(960);

  useEffect(() => {
    const owner = typeof window === "undefined" ? null : plotsWorkspaceOwner(window.sessionStorage);
    if (userId && owner && owner !== userId) {
      try {
        window.sessionStorage.removeItem(PLOTS_WORKSPACE_KEY);
      } catch {
        // private mode
      }
      hydrated.current = false;
      fromServer.current = false;
      void client.resetQueries({ queryKey: ["plot-workspace"] });
      return;
    }
    const row = workspace.data?.workspace;
    if (!row) return;
    if (workspace.isFetched) fromServer.current = true;
    if (workspace.data === ownAnswer.current) return;
    if (hydrated.current && !workspace.isFetched) return;
    // A copy read again from the server never replaces edits that are not saved yet, or one being saved.
    if (hydrated.current && (saving.current > 0 || pending.current || localSnapshot.current !== savedSnapshot.current)) return;
    const parsed = workspaceSchema.safeParse(row.config);
    const nextConfig = parsed.success ? parsed.data : emptyWorkspace();
    const nextCode = row.code || "";
    savedSnapshot.current = JSON.stringify({ config: nextConfig, code: nextCode });
    setConfig(nextConfig);
    setCode(nextCode);
    setWorkspaceId(row.id);
    setTitle(row.title);
    drawnBase.current = row;
    hydrated.current = true;
    if (!workspace.isFetched || !workspace.data) return;
    writePlotsWorkspaceCache(window.sessionStorage, userId, workspace.data);
  }, [workspace.data, workspace.isFetched, client, userId]);

  useEffect(() => {
    if (!config) return;
    const warm = () => {
      void import("echarts");
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warm, { timeout: 1200 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(warm, 180);
    return () => window.clearTimeout(id);
  }, [config]);

  useEffect(() => {
    const node = canvasRef.current;
    if (!node) return;
    const measure = () => setWidth(node.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [config]);

  /** Saves one copy of the canvas, after any save still on its way, and keeps the query cache in step with it. */
  const persist = (body: { id: string; config: WorkspaceConfig; code: string }, keepalive = false) => {
    const key = ["plot-workspace", spaceKey.current] as const;
    saving.current += 1;
    saveFlight.current = saveFlight.current.then(async () => {
      const base = drawnBase.current?.id === body.id ? drawnBase.current : null;
      const saved = await api.savePlotWorkspace(body, { keepalive, base });
      if (drawnBase.current?.id === saved.workspace.id) drawnBase.current = saved.workspace;
      client.setQueryData<WorkspaceAnswer>(key, (current) => {
        if (!current || current.workspace.id !== saved.workspace.id) return current;
        const next = { workspace: { ...current.workspace, ...saved.workspace } };
        ownAnswer.current = next;
        if (!key[1]) writePlotsWorkspaceCache(window.sessionStorage, userId, next);
        return next;
      });
    }).catch((error: unknown) => {
      savedSnapshot.current = "";
      toast(saveFailure(error), { tone: "error" });
    }).finally(() => {
      saving.current -= 1;
    });
  };

  /** Sends the edit waiting for the timer now. `keepalive`: the page is going away. */
  const flush = (keepalive = false) => {
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    savedSnapshot.current = next.snapshot;
    persist(next.body, keepalive);
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;

  useEffect(() => {
    if (!hydrated.current || !fromServer.current || !config || !workspaceId || switching || readOnly) return;
    const snapshot = JSON.stringify({ config, code });
    if (snapshot === savedSnapshot.current) {
      pending.current = null;
      return;
    }
    pending.current = { body: { id: workspaceId, config, code }, snapshot };
    const timer = window.setTimeout(() => flushRef.current(), 450);
    return () => window.clearTimeout(timer);
  }, [config, code, workspaceId, switching, readOnly]);

  // An edit made just before leaving the canvas, or closing the page, is still saved.
  useEffect(() => {
    const onHide = () => flushRef.current(true);
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      flushRef.current();
    };
  }, []);

  const openSpace = async (id?: string, create = false) => {
    if (switching) return;
    setSwitching(true);
    try {
      // The space being left saves only what changed in it, so opening a space never reorders the list.
      if (!readOnly) flush();
      await saveFlight.current;
      const nextId = create ? (await api.createPlotSpace()).plot.id : id;
      hydrated.current = false;
      fromServer.current = false;
      savedSnapshot.current = "";
      pending.current = null;
      setConfig(null);
      setWorkspaceId(null);
      setSelected(null);
      setFocus(null);
      setSpaceId(nextId);
      if (nextId) {
        const url = new URL(window.location.href);
        url.searchParams.set("space", nextId);
        url.searchParams.delete("tile");
        window.history.replaceState(window.history.state, "", url);
      }
      await client.invalidateQueries({ queryKey: ["plots"] });
      await client.invalidateQueries({ queryKey: ["entities"] });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not open this plot space.", { tone: "error" });
    } finally {
      setSwitching(false);
    }
  };

  const ids = config?.datasetIds ?? [];
  const idsKey = ids.join(",");
  const seenIds = useRef<string | null>(null);
  useEffect(() => {
    if (seenIds.current === null) {
      seenIds.current = idsKey;
      return;
    }
    if (seenIds.current !== idsKey) {
      seenIds.current = idsKey;
      setLinksHidden(false);
    }
  }, [idsKey]);

  // Each table loads on its own: a slow or failed one does not hold back or hide the others.
  const tables = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["plot-dataset-table", id],
      queryFn: async () => (await api.plotDataset(id, true)).dataset as PoolDataset,
      staleTime: 60_000,
      retry: (count: number, error: unknown) => !(error instanceof ApiError && error.status === 404) && count < 1,
    })),
  });
  const tablesKey = tables.map((table) => `${table.status}:${table.dataUpdatedAt}`).join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const datasets = useMemo(() => tables.flatMap((table) => (table.data ? [table.data] : [])), [tablesKey]);
  const tablesLoading = tables.some((table) => table.isPending);
  const failedTables = tables.flatMap((table, index) => (table.isError && !(table.error instanceof ApiError && table.error.status === 404) ? [index] : []));
  // A table removed from the account (by the assistant, or in another tab) leaves the canvas instead of blocking its saves.
  const missingKey = tables.flatMap((table, index) => (table.error instanceof ApiError && table.error.status === 404 ? [ids[index]!] : [])).join(",");
  useEffect(() => {
    if (!missingKey || readOnly) return;
    const missing = new Set(missingKey.split(","));
    setConfig((current) => (current ? { ...current, datasetIds: current.datasetIds.filter((id) => !missing.has(id)) } : current));
  }, [missingKey, readOnly]);
  const groups = useMemo(() => duplicateGroups(datasets), [datasets]);
  const columns = useMemo(() => poolColumns(datasets, config?.links ?? {}), [datasets, config?.links]);
  const focused = config?.tiles.find((tile) => tile.id === focus) ?? null;
  // Keyed on the tile without its code, so typing in its Code tab does not rebuild the chart's table.
  const focusedSettings = focused ? JSON.stringify({ ...focused, code: null }) : null;
  const canvasLinks = config?.links;
  const focusedView = useMemo(
    () => (focusedSettings && canvasLinks ? chartFrame(datasets, JSON.parse(focusedSettings) as WorkspaceTile, canvasLinks) : null),
    [focusedSettings, datasets, canvasLinks],
  );
  tilesRef.current = config?.tiles ?? [];
  const theme = usePlotTheme();
  const canvasRun = useFigureRun(workspaceId);
  const [figureBeside, setFigureBeside] = useFigureBeside();
  const codeRow = useRef<HTMLDivElement>(null);
  const [codeShare, setCodeShare, codeDefault] = useSplit("ensemble.plots.codeShare", 0.55);
  // Only while the Code view or the export is open: the script embeds every tile's table.
  const canvasDefault = useMemo(
    () => (config && (codeOpen || exportOpen) ? canvasSource(config.tiles, { datasets, links: config.links, accent: theme.accent, dark: theme.dark }) : ""),
    [config, codeOpen, exportOpen, datasets, theme.accent, theme.dark],
  );
  const canvasEdited = code !== "" && code !== canvasDefault;
  const canvasCode = code || canvasDefault;

  const update = (patch: Partial<WorkspaceConfig>) => setConfig((current) => (current ? { ...current, ...patch } : current));

  const clearSample = async () => {
    if (!config?.sample) return;
    const previous = config.datasetIds;
    setConfig(workspaceSchema.parse({ kind: "workspace", tiles: [], datasetIds: [], links: {}, sample: false }));
    setSelected(null);
    setFocus(null);
    await Promise.all(previous.map((id) => api.deletePlotDataset(id).catch(() => undefined)));
  };

  const addTile = (
    choice: { chart: WorkspaceTile["chart"]; paper: WorkspaceTile["paper"]; label: string; xLog?: boolean; yLog?: boolean; error?: "bar" | "band"; id: string },
    xRef: string | null,
    yRefs: string[],
    errorRef: string | null,
    seedRef: string | null,
  ) => {
    const id = Math.random().toString(36).slice(2, 10);
    const nameOf = (ref: string | null) => (ref ? columns.find((column) => column.id === ref)?.name ?? parseRef(ref).name : "");
    // Named by what it shows ("loss and accuracy by step"), so two tiles of one chart type can be told apart.
    const measures = listNames(yRefs.map(nameOf).filter(Boolean));
    const named = choice.id === "confusion" || !measures ? choice.label : xRef ? `${measures} by ${nameOf(xRef)}` : measures;
    setConfig((current) => {
      if (!current || current.tiles.length >= MAX_TILES) return current;
      const packed = placeNew(packOf(current.tiles), id, 6, 4);
      const spot = packed.find((item) => item.id === id)!;
      const tile = tileSchema.parse({
        id,
        col: spot.x,
        row: spot.y,
        w: spot.w,
        h: spot.h,
        chart: choice.chart,
        paper: choice.paper,
        xLog: Boolean(choice.xLog),
        yLogLeft: Boolean(choice.yLog),
        xRef,
        yRefs,
        errorRef,
        seedRef,
        title: named.slice(0, 120),
        annotations: choice.id === "reliability" ? [{ id: "diag", kind: "linear", m: 1, c: 0, label: "ideal", color: readPlotTheme().muted, style: "dashed" }] : [],
        series: yRefs.map(() => ({ y: "y", axis: "left" as const, ...(choice.error ? { errorKind: choice.error } : {}) })),
      });
      return { ...current, tiles: withPack([...current.tiles, tile], packed) };
    });
    setSelected(id);
  };

  /** `skip`: the tile under the pointer, which is not FLIPped while it follows the pointer. */
  const rememberTiles = (skip?: string) => {
    const grid = canvasRef.current?.querySelector(".pl-grid");
    if (!grid) return;
    flipFrom.current = measureBoxes(grid.querySelectorAll<HTMLElement>(":scope > [data-plot-tile]"), (node) => node.dataset.plotTile);
    if (skip) flipFrom.current.delete(skip);
  };
  useLayoutEffect(() => {
    const before = flipFrom.current;
    if (!before) return;
    flipFrom.current = null;
    const grid = canvasRef.current?.querySelector(".pl-grid");
    if (grid) playFlip(grid.querySelectorAll<HTMLElement>(":scope > [data-plot-tile]"), (node) => node.dataset.plotTile, before);
  });

  const layoutTiles = (packed: ReturnType<typeof packOf>) => {
    rememberTiles();
    setPreview(null);
    setGhost(null);
    setConfig((current) => (current ? { ...current, tiles: withPack(current.tiles, packed) } : current));
  };

  /**
   * Moving a tile by its header or resizing it by its corner. A moved tile follows the pointer exactly
   * (translate, written in the event); a resized one keeps its size, and a dashed ghost shows the snapped
   * place either way. The other tiles re-pack only when the snapped place changes, and glide there.
   */
  const gesture = (id: string, mode: "move" | "resize", event: React.PointerEvent) => {
    if (event.button !== 0) return;
    if (mode === "move" && (event.target as HTMLElement).closest("button, input, select")) return;
    event.preventDefault();
    const items = packOf(tilesRef.current);
    const origin = items.find((item) => item.id === id);
    const node = (event.currentTarget as HTMLElement).closest<HTMLElement>("[data-plot-tile]");
    if (!origin || !node) return;
    const handle = event.currentTarget as HTMLElement;
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // the pointer already ended
    }
    const startX = event.clientX;
    const startY = event.clientY;
    const cellNow = cellRef.current;
    let active = false;
    let shownKey = "";
    const placed = (dx: number, dy: number) => (
      mode === "move"
        ? moveItem(items, id, origin.x + Math.round(dx / cellNow), origin.y + Math.round(dy / ROW))
        : resizeItem(items, id, origin.w + Math.round(dx / cellNow), origin.h + Math.round(dy / ROW))
    );
    // Hit the grid once a frame, and render only when the snapped arrangement changes.
    const repack = perFrame((dx: number, dy: number) => {
      const packed = placed(dx, dy);
      const key = packed.map((item) => `${item.id}:${item.x},${item.y},${item.w},${item.h}`).join("|");
      if (key === shownKey) return;
      shownKey = key;
      rememberTiles(id);
      setPreview(packed);
      setGhost(packed.find((item) => item.id === id) ?? null);
    });
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!active) {
        if (Math.hypot(dx, dy) < 3) return;
        active = true;
        document.documentElement.dataset.tileGesture = mode;
        setHeld({ id, mode, col: origin.x, row: origin.y, w: origin.w, h: origin.h });
      }
      if (mode === "move") node.style.translate = `${dx}px ${dy}px`;
      repack(dx, dy);
    };
    const finish = (ev: PointerEvent | null) => {
      repack.cancel();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      if (!active) return;
      delete document.documentElement.dataset.tileGesture;
      // Measured with the drag offset still on, so the tile lands from where it was let go.
      rememberTiles();
      node.style.translate = "";
      setHeld(null);
      if (ev) {
        const before = flipFrom.current;
        layoutTiles(placed(ev.clientX - startX, ev.clientY - startY));
        flipFrom.current = before;
      } else {
        setPreview(null);
        setGhost(null);
      }
    };
    const up = (ev: PointerEvent) => finish(ev);
    const cancel = () => finish(null);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !active) return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };

  if (!config) {
    if (workspace.isError || (workspace.isFetched && !workspace.data?.workspace)) {
      const detail = workspace.error instanceof Error ? workspace.error.message : "The plots workspace did not load.";
      return (
        <div className="px-8 py-8" data-plot-error>
          <p className="text-[14px] font-medium text-ink">The canvas didn’t open.</p>
          <p className="mt-1 max-w-md text-[13px] text-muted">{detail}</p>
          <button type="button" className="btn mt-3" onClick={() => void workspace.refetch()}>
            Try again
          </button>
        </div>
      );
    }
    return <div className="px-8 py-8 text-[13px] text-muted">Opening the canvas…</div>;
  }

  // A phone has no room for the 12-column grid: tiles stack at full width, in reading order, and keep their saved places.
  const stacked = width > 0 && width < 640;
  const cell = stacked ? width / 12 : Math.max(48, width / 12);
  cellRef.current = cell;
  const shown = preview ? withPack(config.tiles, preview) : config.tiles;
  const places = new Map<string, { col: number; row: number; w: number; h: number }>();
  if (stacked) {
    let row = 0;
    for (const tile of [...shown].sort((a, b) => a.row - b.row || a.col - b.col)) {
      const h = Math.max(4, Math.min(tile.h, 7));
      places.set(tile.id, { col: 0, row, w: 12, h });
      row += h;
    }
  }
  const height = Math.max(420, shown.reduce((max, tile) => {
    const place = places.get(tile.id) ?? tile;
    return Math.max(max, (place.row + place.h) * ROW);
  }, 0) + 32);
  const showLinks = groups.length > 0 && !linksHidden;
  const tilesFull = config.tiles.length >= MAX_TILES;
  const tablesFull = config.datasetIds.length >= MAX_DATASETS;

  return (
    <div className="flex h-[calc(100dvh-4.5rem)] min-h-0 flex-col px-4 pb-4 pt-3" data-plot-canvas inert={switching}>
      <header className="pl-topbar">
        <div className="pl-heading">
          {shared ? (
            <h1 className="display pl-title">{title}</h1>
          ) : (
            <>
              {readOnly ? <h1 className="display pl-title">{title}</h1> : <InlineEdit value={title} onSave={(next) => {
                if (!workspaceId) return;
                void api.updatePlot(workspaceId, { title: next }).then(() => {
                  setTitle(next);
                  void client.invalidateQueries({ queryKey: ["plots"] });
                  void client.invalidateQueries({ queryKey: ["entities"] });
                }).catch((error: Error) => toast(error.message, { tone: "error" }));
              }} className="display pl-title" />}
              <Popover
                width={260}
                trigger={(open, toggle) => (
                  <button type="button" className="pl-icon-btn" aria-label="Switch plot space" aria-expanded={open} title="Switch space" disabled={switching} onClick={toggle} data-plot-spaces>
                    <ChevronDown size={16} aria-hidden />
                  </button>
                )}
              >
                {(close) => (
                  <div className="p-1" role="menu" aria-label="Plot spaces">
                    <div className="pl-menu-label">Plot spaces</div>
                    {[
                      ...(!(spaces.data?.plots ?? []).some((space) => space.id === workspaceId) ? [{ id: workspaceId ?? "", title }] : []),
                      ...(spaces.data?.plots ?? []).filter((space) => isWorkspace(space.config)),
                    ].map((space) => (
                      <button
                        key={space.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={space.id === workspaceId}
                        className="menu-item text-left" style={{ display: "flex", alignItems: "center", gap: 8 }}
                        onClick={() => { close(); if (space.id !== workspaceId) void openSpace(space.id); }}
                      >
                        <span className="min-w-0 flex-1 truncate">{space.title}</span>
                        {space.id === workspaceId ? <Check size={14} className="shrink-0 text-accent" aria-hidden /> : null}
                      </button>
                    ))}
                    <div className="my-1 border-t border-line" />
                    <button type="button" role="menuitem" className="menu-item text-left" style={{ display: "flex", alignItems: "center", gap: 8 }} onClick={() => { close(); void openSpace(undefined, true); }} data-plot-new-space>
                      <Plus size={14} aria-hidden /> New space
                    </button>
                    {(() => {
                      // Single charts saved outside a space (from a page's @ensemble, the assistant, or Duplicate) open in their own editor.
                      const saved = (spaces.data?.plots ?? []).filter((plot) => !isWorkspace(plot.config));
                      if (!saved.length) return null;
                      return (
                        <>
                          <div className="my-1 border-t border-line" />
                          <div className="pl-menu-label">Saved plots</div>
                          <div className="max-h-56 overflow-y-auto" data-saved-plots>
                            {saved.map((plot) => (
                              <Link key={plot.id} href={`/plots/${plot.id}`} role="menuitem" className="menu-item text-left" style={{ display: "flex", alignItems: "center", gap: 8 }} onClick={close}>
                                <BarChart3 size={14} className="shrink-0 text-muted" aria-hidden />
                                <span className="min-w-0 flex-1 truncate">{plot.title || "Untitled plot"}</span>
                              </Link>
                            ))}
                          </div>
                        </>
                      );
                    })()}
                  </div>
                )}
              </Popover>
            </>
          )}
          {readOnly ? <span className="pl-badge"><Eye size={13} aria-hidden />View only</span> : null}
          {config.sample ? (
            <span className="pl-sample">
              <span className="pl-sample-mark" data-sample-mark>Sample</span>
              <button type="button" className="pl-sample-clear" onClick={() => void clearSample()} data-clear-sample>Clear sample</button>
            </span>
          ) : null}
          {workspaceId && !shared ? <span className="pl-share"><ShareButton target={{ kind: "plot_space", resourceId: workspaceId, title }} /></span> : null}
        </div>
        <div className="pl-actions">
          {showLinks ? (
            <div className="pl-links" data-shared-columns>
              <Popover
                width={360}
                align="right"
                trigger={(_open, toggle) => (
                  <button type="button" className="pl-links-open" onClick={toggle}><Link2 size={13} aria-hidden />Shared columns</button>
                )}
              >
                {() => (
                  <div className="space-y-1 p-1 text-[13px]" style={{ background: "var(--panel)" }}>
                    <p className="px-1 text-[12px] text-muted">A key can join files. A measure should stay separate.</p>
                    {groups.map((group) => {
                      const choice: LinkChoice = config.links[group.name] === "join" && group.sameType ? "join" : "separate";
                      return (
                        <div key={group.name} className="flex flex-wrap items-center gap-2 py-1">
                          <span className="font-medium">{group.name}</span>
                          <button type="button" className={`rounded-md px-2 py-1 ${choice === "separate" ? "bg-accent-soft" : "text-muted"}`} aria-pressed={choice === "separate"} onClick={() => update({ links: { ...config.links, [group.name]: "separate" } })}>Keep separate</button>
                          <button type="button" className={`rounded-md px-2 py-1 ${choice === "join" ? "bg-accent-soft" : "text-muted"}`} aria-pressed={choice === "join"} disabled={!group.sameType} onClick={() => update({ links: { ...config.links, [group.name]: "join" } })}>Join on this column</button>
                          {!group.sameType ? <span className="text-[12px] text-faint">Types differ, so this cannot be a key.</span> : <span className="text-[12px] text-faint">{group.columns.map((column) => column.source).join(" · ")}</span>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Popover>
              <button type="button" className="pl-links-close" aria-label="Dismiss shared columns" onClick={() => setLinksHidden(true)}><X size={13} aria-hidden /></button>
            </div>
          ) : null}
          <div className="pl-seg" role="group" aria-label="View">
            <button type="button" className="pl-seg-btn" aria-pressed={!codeOpen} aria-label="Canvas" title="The tiles" onClick={() => setCodeOpen(false)}><LayoutGrid size={14} aria-hidden /><span className="pl-label">Canvas</span></button>
            <button type="button" className="pl-seg-btn" aria-pressed={codeOpen} aria-label="Code" title="One script for the whole canvas" onClick={() => setCodeOpen(true)}><Code2 size={14} aria-hidden /><span className="pl-label">Code</span></button>
          </div>
          {shared || readOnly ? null : <button type="button" className="pl-btn" aria-label="Upload" disabled={tablesFull} title={tablesFull ? `A plot space holds ${MAX_DATASETS} tables` : "Add a table: a file, a link or a paste"} onClick={() => setUploadOpen(true)} data-plot-upload><Upload size={15} aria-hidden /><span className="pl-label">Upload</span></button>}
          {readOnly ? null : <button type="button" className="pl-btn" disabled={!columns.length || tilesFull} title={tilesFull ? `A plot space holds ${MAX_TILES} tiles` : columns.length ? "Add a chart to the canvas" : "Upload a table first"} onClick={() => setAddOpen(true)} data-plot-add><Plus size={15} aria-hidden />Add tile</button>}
          <button type="button" className="btn-primary pl-primary" disabled={!config.tiles.length} title={config.tiles.length ? "One figure with every tile, for a paper" : "Add a tile first"} onClick={() => setExportOpen(true)} data-export-figure><Download size={15} aria-hidden />Export<span className="pl-wide"> figure</span></button>
        </div>
      </header>
      {failedTables.length ? (
        <p className="pl-load-error" role="alert" data-plot-tables-failed>
          {failedTables.length === 1 ? "A table on this canvas did not load." : `${failedTables.length} tables on this canvas did not load.`}
          <button type="button" className="pl-sample-clear" onClick={() => { for (const index of failedTables) void tables[index]?.refetch(); }}>Retry</button>
        </p>
      ) : null}
      {codeOpen ? (
        <div
          ref={codeRow}
          className={figureBeside ? "flex min-h-0 flex-1 flex-col gap-3 overflow-auto lg:flex-row lg:gap-0 lg:overflow-hidden" : "flex min-h-0 flex-1 flex-col gap-3 overflow-auto"}
          style={{ "--code-share": `${codeShare * 100}%` } as React.CSSProperties}
          data-plot-code
          data-code-edited={canvasEdited ? "1" : "0"}
        >
          <div className={`flex min-h-[320px] min-w-0 flex-col gap-2 rounded-xl border border-line bg-panel p-3 ${figureBeside ? "lg:w-[var(--code-share)] lg:shrink-0" : "flex-[3]"}`}>
            <p className="flex shrink-0 items-center gap-1.5 text-[12px] leading-4 text-muted">
              {canvasEdited ? "Edited script" : "Script for the whole canvas"}
              <InfoTip
                label="About the canvas script"
                text={canvasEdited
                  ? "Edited. Export figure offers this script or the tiles."
                  : "Every tile as a panel of one figure. load(\"name\") reads any dataset on this canvas by the name in the column pool, and save() captures the figure."}
              />
            </p>
            <div className="min-h-0 flex-1">
              <CodePane
                value={canvasCode}
                onChange={(value) => {
                  if (value !== canvasDefault && value.length > MAX_CANVAS_CODE) {
                    toast("The canvas script can be up to 100,000 characters. Shorten it, or edit tiles' code on the tiles.", { tone: "error" });
                    return;
                  }
                  setCode(value === canvasDefault ? "" : value);
                }}
                onRun={() => void canvasRun.run(canvasCode)}
                errorLine={canvasRun.state.line}
                errorText={canvasRun.state.error}
                actions={
                  <>
                    <RunButton running={canvasRun.state.status === "running"} disabled={!workspaceId} onRun={() => void canvasRun.run(canvasCode)} />
                    {canvasEdited ? <button type="button" className="btn px-2 py-0.5 text-[12px]" data-plot-code-reset onClick={() => setCode("")}>Reset to generated</button> : null}
                    <FigureBesideToggle beside={figureBeside} onChange={setFigureBeside} />
                  </>
                }
              />
            </div>
          </div>
          {figureBeside ? <SplitHandle container={codeRow} value={codeShare} fallback={codeDefault} side="left" label="Code width" onChange={setCodeShare} className="pl-split-gap hidden lg:block" /> : null}
          <div className={`flex min-h-[260px] min-w-0 flex-col rounded-xl border border-line bg-panel p-3 ${figureBeside ? "lg:flex-1" : "flex-[2]"}`} data-plot-code-preview>
            <FigureOutput state={canvasRun.state} placeholder="Run the script to draw the figure here." />
          </div>
        </div>
      ) : (
        <div ref={canvasRef} className="pl-canvas relative min-h-0 flex-1 overflow-auto" style={{ minHeight: height }} data-packing={preview ? "1" : undefined}>
          {/* Faint dots mark the grid tiles snap to. */}
          <div className="pl-grid relative" style={{ height, backgroundSize: `${cell}px ${ROW}px` }} data-stacked={stacked ? "1" : undefined}>
            {shown.length === 0 && !readOnly && (columns.length > 0 || ids.length === 0) ? (
              <div className="pl-empty" data-plot-empty>
                {columns.length ? (
                  <button type="button" className="plot-empty-card" onClick={() => setAddOpen(true)}>
                    <span className="plot-empty-icon" aria-hidden><Plus size={20} /></span>
                    <span className="plot-empty-title">Add your first chart</span>
                    <span className="plot-empty-text">{datasets.length === 1 ? `${datasets[0]?.name ?? "Your table"} is ready` : `${datasets.length} tables are ready`}: {columns.length} columns to plot.</span>
                    <span className="plot-empty-cta" aria-hidden><Plus size={14} />Add tile</span>
                  </button>
                ) : (
                  <button type="button" className="plot-empty-card" onClick={() => setUploadOpen(true)}>
                    <span className="plot-empty-icon" aria-hidden><Upload size={20} /></span>
                    <span className="plot-empty-title">Upload a table</span>
                    <span className="plot-empty-text">CSV, Excel, JSON or Parquet. Every chart on this canvas shares it.</span>
                    <span className="plot-empty-cta" aria-hidden><Upload size={14} />Choose data</span>
                  </button>
                )}
              </div>
            ) : null}
            {ghost ? (
              <div
                data-tile-ghost={held?.mode ?? ""}
                className="pointer-events-none absolute rounded-xl border-2 border-dashed"
                style={{
                  left: ghost.x * cell + GUTTER / 2,
                  top: ghost.y * ROW + GUTTER / 2,
                  width: Math.max(0, ghost.w * cell - GUTTER),
                  height: Math.max(0, ghost.h * ROW - GUTTER),
                  borderColor: "var(--accent)",
                  background: "rgb(var(--accent-rgb) / 0.12)",
                  zIndex: 6,
                }}
              >
                {held?.mode === "resize" ? <span className="pl-ghost-size">{ghost.w} × {ghost.h}</span> : null}
              </div>
            ) : null}
            {shown.map((tile) => (
              <Tile
                key={tile.id}
                tile={tile}
                datasets={datasets}
                links={config.links}
                cell={cell}
                selected={selected === tile.id}
                readOnly={readOnly}
                loading={tablesLoading ? "loading" : failedTables.length ? "failed" : null}
                gesture={held?.id === tile.id ? held.mode : undefined}
                onSelect={() => setSelected(tile.id)}
                onOpen={() => setFocus(tile.id)}
                menu={{ workspaceId, canvasTitle: title, readOnly, canDuplicate: !tilesFull }}
                onDuplicate={() => {
                  const id = Math.random().toString(36).slice(2, 10);
                  setConfig((current) => {
                    if (!current || current.tiles.length >= MAX_TILES) return current;
                    const packed = placeNew(packOf(current.tiles), id, tile.w, tile.h);
                    const spot = packed.find((item) => item.id === id)!;
                    const copy = tileSchema.parse({ ...tile, id, col: spot.x, row: spot.y, title: tile.title ? `${tile.title} copy` : "" });
                    return { ...current, tiles: withPack([...current.tiles, copy], packed) };
                  });
                  setSelected(id);
                }}
                onDelete={() => {
                  if (readOnly) return;
                  const from = workspaceId;
                  setConfig((current) => (current ? { ...current, tiles: current.tiles.filter((item) => item.id !== tile.id) } : current));
                  if (selected === tile.id) setSelected(null);
                  toast(`Removed ${tile.title || "chart"}.`, { action: { label: "Undo", run: () => {
                    // The tile goes back only to the space it came from.
                    if (loadedSpace.current !== from) return;
                    setConfig((current) => {
                      if (!current || current.tiles.some((item) => item.id === tile.id)) return current;
                      const position = placeNew(packOf(current.tiles), tile.id, tile.w, tile.h).find((item) => item.id === tile.id)!;
                      return { ...current, tiles: [...current.tiles, { ...tile, col: position.x, row: position.y }] };
                    });
                  } } });
                }}
                onChange={(next) => setConfig((current) => (current ? { ...current, tiles: current.tiles.map((item) => (item.id === next.id ? next : item)) } : current))}
                onLayout={layoutTiles}
                onGesture={stacked || readOnly ? () => undefined : gesture}
                place={held?.id === tile.id ? held : places.get(tile.id)}
                siblings={packOf(config.tiles)}
              />
            ))}
          </div>
        </div>
      )}
      {focused && focusedView ? (
        <FocusEditor
          key={focused.id}
          tile={focused}
          columns={columns}
          frame={focusedView.frame}
          config={focusedView.config}
          warnings={focusedView.warnings}
          datasets={datasets}
          links={config.links}
          workspaceId={workspaceId}
          readOnly={readOnly}
          onChange={(next) => { if (!readOnly) setConfig((current) => (current ? { ...current, tiles: current.tiles.map((item) => (item.id === next.id ? next : item)) } : current)); }}
          onClose={() => setFocus(null)}
        />
      ) : null}
      <UploadDialog
        open={uploadOpen}
        existing={columns.map((column) => ({ name: column.name, type: column.type, source: column.source ?? "" }))}
        tableNames={datasets.map((dataset) => dataset.name)}
        onClose={() => setUploadOpen(false)}
        onAccept={(dataset, links) => {
          setConfig((current) => (current ? { ...current, datasetIds: [...current.datasetIds, dataset.id], links: { ...current.links, ...links } } : current));
          setLinksHidden(false);
        }}
      />
      <AddTileDialog open={addOpen} columns={columns} onClose={() => setAddOpen(false)} onAdd={addTile} />
      <ExportDialog open={exportOpen} workspaceId={workspaceId} tiles={config.tiles} datasets={datasets} links={config.links} canvasCode={canvasEdited ? code : null} onClose={() => setExportOpen(false)} />
    </div>
  );
}

export function PlotWorkspace({ shared }: { shared?: SharedPlots } = {}) {
  return (
    <PlotBoundary>
      <PlotWorkspaceInner shared={shared} />
    </PlotBoundary>
  );
}

function TileChart({ tile, datasets, links, loading, onOpen }: { tile: WorkspaceTile; datasets: PoolDataset[]; links: WorkspaceConfig["links"]; loading: "loading" | "failed" | null; onOpen: () => void }) {
  // Place and size are not part of the chart: moving or resizing a tile must not rebuild it.
  const settings = JSON.stringify({ ...tile, code: null, col: 0, row: 0, w: 0, h: 0 });
  const view = useMemo(() => {
    const drawn = JSON.parse(settings) as WorkspaceTile;
    const next = chartFrame(datasets, drawn, links);
    next.config.series = next.config.series.map((series, index) => ({
      ...series,
      color: drawn.series[index]?.color ?? series.color,
      lineStyle: drawn.series[index]?.lineStyle ?? series.lineStyle,
    }));
    return next;
  }, [settings, datasets, links]);
  if (!view.frame.columns.length) {
    // A table still loading, or one that failed, is not a tile without columns.
    const waiting = loading && [tile.xRef, ...tile.yRefs].some((ref) => ref && !datasets.some((dataset) => dataset.id === parseRef(ref).datasetId));
    if (waiting) return <p className="p-4 text-[13px] text-muted" data-plot-tile-state={loading}>{loading === "loading" ? "Loading the table…" : "The table did not load."}</p>;
    return <p className="p-4 text-[13px] text-muted">Pick columns for this tile.</p>;
  }
  const hidden = view.warnings.length;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative min-h-0 flex-1">
        <ChartView frame={view.frame} config={view.config} variant="tile" />
      </div>
      {hidden ? (
        <button
          type="button"
          className="h-5 shrink-0 truncate px-2 text-left text-[11px] leading-5 text-warn"
          data-plot-warning
          title={view.warnings.join("\n")}
          onClick={(event) => {
            event.stopPropagation();
            onOpen();
          }}
        >
          {hidden === 1 ? "1 series hidden" : `${hidden} series hidden`}
        </button>
      ) : null}
    </div>
  );
}

function Tile({
  tile,
  datasets,
  links,
  cell,
  selected,
  readOnly,
  loading,
  gesture,
  siblings,
  onSelect,
  onOpen,
  onDelete,
  onDuplicate,
  menu,
  onChange,
  onLayout,
  onGesture,
  place,
}: {
  /** Where the tile is drawn when it is not its saved place (stacked on a phone). */
  place?: { col: number; row: number; w: number; h: number };
  tile: WorkspaceTile;
  datasets: PoolDataset[];
  links: WorkspaceConfig["links"];
  cell: number;
  selected: boolean;
  /** The person can only view this space: no quick edit, moving, resizing or removing. */
  readOnly: boolean;
  loading: "loading" | "failed" | null;
  /** This tile is being moved or resized by the pointer. */
  gesture?: "move" | "resize";
  siblings: Array<{ id: string; x: number; y: number; w: number; h: number }>;
  onSelect: () => void;
  onOpen: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  menu: { workspaceId: string | null; canvasTitle: string; readOnly: boolean; canDuplicate: boolean };
  onChange: (tile: WorkspaceTile) => void;
  onLayout: (packed: Array<{ id: string; x: number; y: number; w: number; h: number }>) => void;
  onGesture: (id: string, mode: "move" | "resize", event: React.PointerEvent) => void;
}) {
  const theme = usePlotTheme();
  const toast = useToast();
  const box = place ?? tile;
  const name = tile.title || tile.chart;
  const deps = { tile, datasets, links, theme, ...menu, open: onOpen, duplicate: onDuplicate, remove: onDelete, toast };
  return (
    <article
      data-cm-touch=""
      onContextMenu={(event) =>
        openContextMenu(event, () => {
          onSelect();
          return plotTileMenu(deps);
        })
      }
      className={`plot-tile absolute flex flex-col overflow-hidden ${selected ? "is-selected" : ""}`}
      style={{
        left: box.col * cell + GUTTER / 2,
        top: box.row * ROW + GUTTER / 2,
        width: Math.max(0, box.w * cell - GUTTER),
        height: Math.max(0, box.h * ROW - GUTTER),
        zIndex: gesture ? 4 : 2,
      }}
      data-plot-tile={tile.id}
      data-col={tile.col}
      data-row={tile.row}
      data-w={tile.w}
      data-h={tile.h}
      data-dragging={gesture}
      tabIndex={0}
      onClick={onSelect}
      onDoubleClick={onOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter") { event.preventDefault(); onOpen(); }
        if (readOnly) return;
        if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          onDelete();
        }
        const shift = event.shiftKey;
        const key = event.key;
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)) return;
        event.preventDefault();
        if (shift) {
          const dw = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
          const dh = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
          onLayout(resizeItem(siblings, tile.id, tile.w + dw, tile.h + dh));
        } else {
          const dx = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
          const dy = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
          onLayout(moveItem(siblings, tile.id, tile.col + dx, tile.row + dy));
        }
      }}
    >
      <header className="pl-tile-head" onPointerDown={(event) => onGesture(tile.id, "move", event)}>
        {readOnly ? null : <GripVertical size={14} aria-hidden className="pl-grip" />}
        <span className="pl-tile-title" title={name}>{name}</span>
        {tile.code !== null ? <span className="pl-chip" title="Exports draw this tile's edited code" data-tile-code-edited><Code2 size={11} aria-hidden />Code</span> : null}
        <span className="tile-tools pl-tile-tools" onPointerDown={(event) => event.stopPropagation()}>
          <button type="button" className="pl-icon-btn is-small" aria-label={`Open ${name}`} title="Open (Enter)" onClick={onOpen}><Maximize2 size={14} aria-hidden /></button>
          <TileOptions
            title={name}
            size={{ c: tile.w, r: tile.h }}
            limits={{ minC: MIN_W, maxC: GRID_COLS, minR: MIN_H, maxR: MAX_H }}
            heights
            width={248}
            triggerClassName="pl-icon-btn is-small"
            onResize={readOnly ? undefined : (size) => onLayout(resizeItem(siblings, tile.id, size.c, size.r))}
            onRemove={readOnly ? undefined : onDelete}
            extra={(close) => <TileActions deps={deps} close={close} />}
          />
        </span>
      </header>
      {selected && !readOnly ? (
        <div className="pl-tweak" data-quick-tweak>
          <input className="pl-tweak-title" aria-label="Tile title" value={tile.title} onChange={(event) => onChange({ ...tile, title: event.target.value })} />
          <label className="pl-swatch" title="Series colour">
            <input type="color" aria-label="Series colour" value={seriesSwatchColor({ palette: tile.palette, series: tile.series, colors: {} }, 0, theme)} onChange={(event) => onChange({ ...tile, series: tile.series.map((series, index) => index === 0 ? { ...series, color: event.target.value } : series) })} />
          </label>
          <button type="button" className="pl-toggle" aria-pressed={tile.series[0]?.lineStyle === "dashed"} onClick={() => onChange({ ...tile, series: tile.series.map((series, index) => index === 0 ? { ...series, lineStyle: series.lineStyle === "dashed" ? "solid" : "dashed" } : series) })}>
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden><path d="M2 8 H14" stroke="currentColor" strokeWidth="1.8" strokeDasharray="3 2.2" /></svg>
            Dashed
          </button>
        </div>
      ) : null}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <TileChart tile={tile} datasets={datasets} links={links} loading={loading} onOpen={onOpen} />
      </div>
      {readOnly ? null : <TileResize label="Resize tile" data-tile-resize className="tile-tools pl-resize" onPointerDown={(event) => { event.stopPropagation(); onGesture(tile.id, "resize", event); }} />}
    </article>
  );
}

/** A tile's own actions in its ⋯ menu, between its size and Remove tile. Right-click holds the same and more. */
function TileActions({ deps, close }: { deps: Parameters<typeof plotTileActions>[0] & { canDuplicate: boolean }; close: () => void }) {
  const actions = plotTileActions(deps);
  const run = (action: () => unknown) => () => {
    close();
    void action();
  };
  return (
    <div data-plot-tile-actions>
      <MenuItem onClick={run(deps.open)}><Maximize2 size={14} aria-hidden />Open</MenuItem>
      <MenuItem onClick={run(actions.ask)}><MessageSquarePlus size={14} aria-hidden />Ask Ensemble</MenuItem>
      <div className="flex items-center justify-between gap-2 px-2 py-1 text-[13px]" role="group" aria-label={`Download ${actions.title}`}>
        <span className="flex items-center gap-2"><Download size={14} aria-hidden />Download</span>
        <span className="flex gap-0.5">
          {(["png", "svg", "pdf"] as const).map((format) => (
            <button key={format} type="button" className="rounded-md px-1.5 py-0.5 text-[12px] text-muted hover:bg-hover hover:text-ink disabled:opacity-40" disabled={!deps.workspaceId} onClick={run(actions.download(format))}>{format.toUpperCase()}</button>
          ))}
        </span>
      </div>
      <MenuItem onClick={run(actions.copyImage)} disabled={!actions.canCopyImage}><ImageIcon size={14} aria-hidden />Copy image</MenuItem>
      <MenuItem onClick={run(actions.copyCode)}><Code2 size={14} aria-hidden />Copy code</MenuItem>
      {deps.readOnly ? null : <MenuItem onClick={run(deps.duplicate)} disabled={!deps.canDuplicate}><Copy size={14} aria-hidden />Duplicate</MenuItem>}
    </div>
  );
}
