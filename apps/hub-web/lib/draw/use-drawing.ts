"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Refusal, StoredElement } from "@ensemble/drawing";
import { api, currentLink, currentShare } from "../api";
import { drawApi, type DrawApi, type DrawingChangedNotice, type DrawingRouteKind } from "../api-draw";
import { DRAWING_CHANGED_EVENT, LIVE_REOPENED_EVENT } from "../events";
import { useLeaveGuard } from "../leave-guard";
import { rememberBackground } from "./background";
import { openOutbox } from "./outbox";
import { DrawingSync, type SyncSnapshot } from "./sync";

export type DrawingSyncOptions = {
  /** Which page of a file (its source page); 0 for every other target. */
  pageIndex?: number;
  /** A file's page sizes, sent when its drawing document is made on the first stroke. */
  pageSizes?: Array<{ width: number; height: number }>;
  /**
   * Replace the canvas's copies by id with these, as given, without an undo step: changes from elsewhere, the
   * server's winning copies, a refused edit's stored copy (the edit is reverted, the mark stays), and this tab's
   * elements after saving cleaned them. The store has already merged them.
   */
  onRemote?: (elements: StoredElement[]) => void;
  /** The page was read again whole: replace what the canvas shows. */
  onReset?: (elements: StoredElement[]) => void;
  /** Elements that were never stored and can never be: take them off the canvas and say why. */
  onRefused?: (refusals: Refusal[]) => void;
  /** The input of the last stroke, sent with the next save. */
  lastInput?: () => "pen" | "pointer" | undefined;
  /** For tests and the phone bridge: another client of the drawing routes. */
  client?: DrawApi;
};

const EMPTY: SyncSnapshot = {
  loaded: false,
  status: "saved",
  reason: null,
  elements: [],
  seq: 0,
  document: null,
  page: null,
  refused: [],
  replaced: 0,
  unsent: 0,
  stale: [],
  stopped: false,
  outboxFailed: false,
};
const idle = () => () => {};
const empty = () => EMPTY;

/**
 * The ink on one target, for the ink layer and the whiteboard. Mount the canvas with `snapshot.elements` once
 * `snapshot.loaded`, call `sync.update(changed)` when a stroke ends or a change settles, and show
 * `SAVE_LABELS[snapshot.status]`. A target with no ink yet loads empty; its drawing is made on the first
 * stroke. Unmounting sends what waits in the background; it is already in the outbox.
 */
export function useDrawingSync(kind: DrawingRouteKind | null, id: string | null, options: DrawingSyncOptions = {}) {
  // A public link and a single shared item have no shell to ask (the API refuses it there): their ink is keyed by
  // the link or the share. A link only reads it.
  const link = currentLink();
  const share = currentShare();
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000, enabled: !link && !share });
  const account = shell.data?.user.id;
  const scope = link ? `link:${link}` : share ? `share:${share}` : account ? `${account}:${shell.data?.space?.id ?? account}` : null;
  const handlers = useRef(options);
  handlers.current = options;
  const pageIndex = options.pageIndex ?? 0;
  const client = options.client ?? drawApi;
  const [sync, setSync] = useState<DrawingSync | null>(null);
  const [outboxMissing, setOutboxMissing] = useState(false);

  useEffect(() => {
    if (!kind || !id || !scope) return;
    let current: DrawingSync | null = null;
    let cancelled = false;
    void openOutbox().then((outbox) => {
      if (cancelled) return;
      setOutboxMissing(outbox === null);
      current = new DrawingSync({
        target: { kind, id },
        pageIndex,
        scope,
        api: client,
        outbox,
        pageSizes: () => handlers.current.pageSizes,
        onRemote: (elements) => handlers.current.onRemote?.(elements),
        onReset: (elements) => handlers.current.onReset?.(elements),
        onRefused: (refusals) => handlers.current.onRefused?.(refusals),
        lastInput: () => handlers.current.lastInput?.(),
      });
      setSync(current);
      void current.load();
    });
    return () => {
      cancelled = true;
      if (current) {
        void current.flush();
        current.dispose();
      }
      setSync(null);
    };
  }, [kind, id, pageIndex, scope, client]);

  useEffect(() => {
    if (!sync) return;
    const onChanged = (event: Event) => sync.notice((event as CustomEvent<DrawingChangedNotice>).detail);
    const onResume = () => sync.resume();
    const onHide = () => void sync.flush({ keepalive: true });
    const onVisibility = () => {
      if (document.visibilityState === "hidden") onHide();
      else onResume();
    };
    window.addEventListener(DRAWING_CHANGED_EVENT, onChanged);
    window.addEventListener(LIVE_REOPENED_EVENT, onResume);
    window.addEventListener("online", onResume);
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener(DRAWING_CHANGED_EVENT, onChanged);
      window.removeEventListener(LIVE_REOPENED_EVENT, onResume);
      window.removeEventListener("online", onResume);
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [sync]);

  const snapshot = useSyncExternalStore(sync?.subscribe ?? idle, sync?.getSnapshot ?? empty, empty);
  // The paper behind the ink, for this screen's backgrounds and pickers (`useDrawingBackground`).
  const background = snapshot.loaded ? (snapshot.document?.background ?? "none") : null;
  useEffect(() => {
    if (kind && id && background && pageIndex === 0) rememberBackground({ kind, id }, background);
  }, [kind, id, background, pageIndex]);
  // The outbox is what keeps unsent marks when the tab goes; without one, or when it cannot be written (full, private mode), leaving asks first.
  const atRisk = (outboxMissing || snapshot.outboxFailed) && snapshot.unsent > 0;
  useLeaveGuard(`drawing:${kind ?? ""}:${id ?? ""}:${pageIndex}`, atRisk ? "Some of your marks are not saved yet. Leave anyway?" : null);
  return { sync, snapshot };
}
