"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, Check, CloudOff, Download } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Refusal, StoredElement } from "@ensemble/drawing";
import { Spinner, cx } from "@/components/ui";
import { useToast } from "@/components/toast";
import { useLive } from "@/components/live";
import { useSpaceAccess } from "@/lib/access";
import { ApiError, api } from "@/lib/api";
import { ensembleLink, hubHref, pairedNodeOrigin } from "@/lib/ensemble-links";
import { LIVE_REOPENED_EVENT, WHITEBOARD_FRAME_EVENT, liveClientId } from "@/lib/events";
import { WHITEBOARD_QUERY, whiteboardsApi, type Whiteboard } from "@/lib/api-whiteboards";
import { SAVE_LABELS, type DrawingSync, type SaveStatus } from "@/lib/draw/sync";
import { useDrawingSync } from "@/lib/draw/use-drawing";
import { PEN_KEY, readyToSave, thumbnailWait, type CanvasCursor, type CanvasFile, type CanvasHandle, type CanvasMenuEntry } from "./canvas-types";
import { BoardLive, fullBoardLine, type LiveState } from "./live";
import { BoardPeople } from "./people";
import { blobToDataUrl, missingPictures, preparePicture } from "./images";
import { loadAdapter } from "./load";
import { WhiteboardTitle } from "./title";
import { useDrawingBackground } from "@/lib/draw/background";
import { BackgroundButton } from "../paper/background-picker";

// The whiteboard editor (docs/stylus-drawing-build.md, D4): Excalidraw (Engine B) behind its adapter, the
// elements kept by `DrawingSync` for kind `whiteboard`, pictures and the list thumbnail stored as drawing blobs.

const ExcalidrawCanvas = dynamic(() => loadAdapter(), {
  ssr: false,
  loading: () => <CanvasLoading />,
});

function CanvasLoading() {
  return (
    <div className="wb-loading" role="status" aria-label="Opening the whiteboard">
      <Spinner size={18} />
    </div>
  );
}

/** Light or dark, as the Hub shows it now. */
function useHubTheme(): "light" | "dark" {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  useEffect(() => {
    const read = () => setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

function SaveState({ status, reason }: { status: SaveStatus; reason: string | null }) {
  const trouble = status === "failed" || status === "off" || status === "device";
  return (
    <span className="wb-save" data-state={status} role="status" title={reason ?? "Changes save as you draw"}>
      {trouble ? <CloudOff size={13} aria-hidden /> : status === "saving" ? <span className="wb-save-dot" aria-hidden /> : <Check size={13} aria-hidden />}
      <span className="wb-save-text">{SAVE_LABELS[status]}</span>
    </span>
  );
}

/** Resolves true once DrawingSync has nothing unsent and nothing in flight; false if saving stops or `ms` pass first. */
function whenSaved(sync: DrawingSync, ms = 15_000): Promise<boolean> {
  return new Promise((resolve) => {
    let unsubscribe = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    let done = false;
    const finish = (saved: boolean) => {
      if (done) return;
      done = true;
      unsubscribe();
      clearTimeout(timer);
      resolve(saved);
    };
    const check = () => {
      const { status } = sync.getSnapshot();
      if (status === "saved") finish(true);
      else if (status === "failed" || status === "off") finish(false);
    };
    unsubscribe = sync.subscribe(check);
    timer = setTimeout(() => finish(false), ms);
    check();
  });
}

function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Whiteboard"}.excalidraw`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const NO_LIVE: LiveState = { joined: false, editing: false, limit: 5, screens: 0, people: [], pointers: new Map(), strokes: [], signedOut: false };
const noLive = () => NO_LIVE;
const noSubscribe = () => () => {};

export function WhiteboardEditor({ id }: { id: string }) {
  const router = useRouter();
  const client = useQueryClient();
  const toast = useToast();
  const access = useSpaceAccess();
  const theme = useHubTheme();
  const meta = useQuery({ queryKey: WHITEBOARD_QUERY.one(id), queryFn: () => whiteboardsApi.one(id), retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2 });
  const board = meta.data?.whiteboard ?? null;
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000 });
  const me = shell.data?.user.id ?? null;
  const stream = useLive();

  const handle = useRef<CanvasHandle | null>(null);
  const [handleReady, setHandleReady] = useState(false);
  /** Pictures the server holds for this board. */
  const stored = useRef(new Set<string>());
  const uploading = useRef(new Map<string, Promise<void>>());
  const fetching = useRef(new Set<string>());
  /**
   * A picture's id as Excalidraw gave it (the file it was inserted from) to the id it is stored under (an SVG made
   * a PNG, a large photo Excalidraw downscaled). Inserting the same file again reuses the first id: re-pointed on settle.
   */
  const aliases = useRef(new Map<string, string>());
  const lastInput = useRef<"pen" | "pointer" | undefined>(undefined);
  const [penFirst, setPenFirst] = useState<boolean | null>(null);

  /** Fetches the pictures image elements show that this canvas does not hold yet. */
  const fetchPictures = useCallback(
    (elements: readonly StoredElement[]) => {
      const canvas = handle.current;
      if (!canvas) return;
      const wanted = missingPictures(elements as never, canvas.files()).filter((fileId) => !fetching.current.has(fileId));
      for (const fileId of wanted) {
        fetching.current.add(fileId);
        void whiteboardsApi
          .image(id, fileId)
          .then(async (blob) => {
            stored.current.add(fileId);
            handle.current?.addFiles([{ id: fileId, mimeType: blob.type, dataURL: await blobToDataUrl(blob), created: Date.now() }]);
          })
          .catch(() => fetching.current.delete(fileId));
      }
    },
    [id],
  );

  // Only elements the server never stored are refused here (an edit of a stored one comes back through onRemote
  // as the server's copy): they leave the canvas, and the person is told why.
  const onRefused = (refusals: Refusal[]) => {
    handle.current?.remove(refusals.map((refusal) => refusal.id));
    const reason = refusals[0]?.reason;
    if (reason) toast(refusals.length === 1 ? `A change could not be saved. ${reason}` : `${refusals.length} changes could not be saved. ${reason}`, { tone: "error" });
  };

  const liveRef = useRef<BoardLive | null>(null);
  const paper = useDrawingBackground({ kind: "whiteboard", id });
  const { sync, snapshot } = useDrawingSync("whiteboard", id, {
    onRemote: (elements) => {
      handle.current?.applyRemote(elements);
      liveRef.current?.arrived(elements);
      fetchPictures(elements);
    },
    onReset: (elements) => {
      handle.current?.reset(elements);
      fetchPictures(elements);
    },
    onRefused,
    lastInput: () => lastInput.current,
  });

  useEffect(() => {
    try {
      setPenFirst(window.localStorage.getItem(PEN_KEY) === "1");
    } catch {
      setPenFirst(false);
    }
  }, []);

  const archived = Boolean(board?.archivedAt);
  const wantsEdit = Boolean(board) && access.canEdit && !archived;
  const wantsEditRef = useRef(wantsEdit);
  wantsEditRef.current = wantsEdit;

  // Live collaboration: this screen watches the board while it is open; up to five people hold a place to draw.
  const [live, setLive] = useState<BoardLive | null>(null);
  useEffect(() => {
    if (!me || !board) return;
    const next = new BoardLive({ boardId: id, me, client: liveClientId(), api: whiteboardsApi.live(id), wantsEdit: () => wantsEditRef.current });
    setLive(next);
    void next.start();
    const onFrame = (event: Event) => {
      const detail = (event as CustomEvent<{ event: string; data: unknown }>).detail;
      if (detail) next.frame(detail.event, detail.data);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void next.renew();
    };
    // The stream came back (the API restarted, the network returned): the server may have lost who is here, so
    // this screen says so at once instead of at its next renewal.
    const onReopened = () => void next.renew();
    const onLeave = () => next.stop({ keepalive: true });
    // Back from the back/forward cache (Safari, iPad): the board opens again.
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) void next.start();
    };
    window.addEventListener(WHITEBOARD_FRAME_EVENT, onFrame);
    window.addEventListener(LIVE_REOPENED_EVENT, onReopened);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", onLeave);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener(WHITEBOARD_FRAME_EVENT, onFrame);
      window.removeEventListener(LIVE_REOPENED_EVENT, onReopened);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pagehide", onLeave);
      window.removeEventListener("pageshow", onShow);
      // Leaving the board inside the Hub: this screen's last marks go first (DrawingSync flushes as it unmounts),
      // then the place is given back.
      window.setTimeout(() => next.stop(), 1_500);
      next.dispose();
      setLive(null);
    };
    // A board that was found once stays this screen's until it closes; archiving changes `wantsEdit` on the next renewal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, me, Boolean(board)]);
  liveRef.current = live;
  const liveState = useSyncExternalStore(live?.subscribe ?? noSubscribe, live?.getState ?? noLive, noLive);
  // Asking again at once when archiving or restoring changes whether this screen may draw.
  useEffect(() => {
    if (live && liveState.joined) void live.renew();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsEdit]);

  const readOnly = !access.canEdit || archived || snapshot.stopped || snapshot.status === "off" || (liveState.joined && !liveState.editing);
  const full = liveState.joined && !liveState.editing && wantsEdit;

  // A place was given (a person left): saving goes on at once.
  const wasEditing = useRef(false);
  useEffect(() => {
    if (liveState.editing && !wasEditing.current) sync?.resume();
    wasEditing.current = liveState.editing;
  }, [liveState.editing, sync]);
  // The server refused a save for want of a place (it restarted, the watch lapsed while hidden): ask for one again.
  const lastAsk = useRef(0);
  useEffect(() => {
    if (snapshot.status !== "device" || !live || !wantsEdit || Date.now() - lastAsk.current < 5_000) return;
    lastAsk.current = Date.now();
    void live.renew();
  }, [snapshot.status, snapshot.reason, live, wantsEdit]);

  // Other people's cursors, with their name and the colour the board gave them (drawn over the canvas: Excalidraw
  // would colour them its own way).
  const cursors = useMemo<CanvasCursor[]>(() => {
    const byAccount = new Map(liveState.people.map((person) => [person.accountId, person]));
    const out: CanvasCursor[] = [];
    for (const [key, pointer] of liveState.pointers) {
      const person = byAccount.get(pointer.accountId);
      if (!person?.editing || pointer.accountId === me) continue;
      out.push({ key, name: person.name, color: person.color, x: pointer.x, y: pointer.y, down: pointer.down });
    }
    return out;
  }, [liveState.people, liveState.pointers, me]);

  /** Stores pictures the person inserted, then lets their image elements be saved. */
  const storePictures = (files: CanvasFile[]) => {
    for (const file of files) {
      if (stored.current.has(file.id) || uploading.current.has(file.id)) continue;
      const job = (async () => {
        let storedAs: string | null = null;
        try {
          const picture = await preparePicture(file);
          storedAs = picture.fileId;
          const canvas = handle.current;
          if (picture.from) {
            aliases.current.set(picture.from, picture.fileId);
            canvas?.addFiles([picture.file]);
            canvas?.setImageFile(picture.from, { fileId: picture.fileId, status: "pending" });
          }
          if (!stored.current.has(picture.fileId)) await whiteboardsApi.saveImage(id, picture.fileId, picture.bytes);
          stored.current.add(picture.fileId);
          handle.current?.setImageFile(picture.fileId, { fileId: picture.fileId, status: "saved" });
        } catch (error) {
          const canvas = handle.current;
          const gone = new Set([file.id, ...(storedAs ? [storedAs] : [])]);
          aliases.current.delete(file.id);
          const ids = (canvas?.scene() ?? []).filter((element) => element.type === "image" && gone.has((element as { fileId?: string }).fileId ?? "")).map((element) => element.id);
          canvas?.remove(ids);
          toast(`That picture could not be added. ${error instanceof Error ? error.message : ""}`.trim(), { tone: "error" });
        } finally {
          uploading.current.delete(file.id);
        }
      })();
      uploading.current.set(file.id, job);
    }
  };

  const onSettle = (elements: readonly StoredElement[]) => {
    if (readOnly || !sync) return;
    // An image inserted again from a file stored under another id: point it at the stored picture first (that
    // change settles on its own and comes back here).
    for (const element of elements) {
      const fileId = element.type === "image" && !element.isDeleted ? (element as { fileId?: string | null }).fileId : null;
      const storedAs = fileId ? aliases.current.get(fileId) : undefined;
      if (fileId && storedAs) {
        handle.current?.setImageFile(fileId, { fileId: storedAs, status: stored.current.has(storedAs) ? "saved" : "pending" });
        return;
      }
    }
    sync.update(readyToSave(elements, stored.current));
  };

  const onReady = (canvas: CanvasHandle) => {
    handle.current = canvas;
    setHandleReady(true);
    // Whatever arrived while the editor loaded, deletions of what the canvas holds included.
    const elements = sync?.getSnapshot().elements ?? [];
    const onCanvas = new Set(canvas.scene().map((element) => element.id));
    canvas.applyRemote(elements.filter((element) => !element.isDeleted || onCanvas.has(element.id)));
    fetchPictures(canvas.scene());
  };

  // Seed the server's copies once the page is read.
  const seeded = useRef(false);
  useEffect(() => {
    if (!snapshot.loaded || seeded.current) return;
    seeded.current = true;
    for (const element of snapshot.elements) {
      const fileId = element.type === "image" ? (element as { fileId?: string | null }).fileId : null;
      if (fileId) stored.current.add(fileId);
    }
  }, [snapshot.loaded, snapshot.elements]);

  // The list's thumbnail: made on idle once the board is saved, at most every 30 seconds, and on leaving a board
  // whose picture is older than its page.
  const made = useRef<{ seq: number | null; at: number | null }>({ seq: null, at: null });
  const latest = useRef({ seq: snapshot.seq, thumbnailSeq: board?.thumbnailSeq ?? null, readOnly: true });
  latest.current = { seq: snapshot.seq, thumbnailSeq: board?.thumbnailSeq ?? null, readOnly };

  // Leaving the board (in the Hub, or the tab going away): the last change reaches DrawingSync before it flushes.
  // Layout cleanups run before the sync's own; the capture listeners run before its pagehide and visibility ones.
  useLayoutEffect(
    () => () => {
      const canvas = handle.current;
      if (!canvas) return;
      canvas.settle();
      const { seq, thumbnailSeq, readOnly: viewOnly } = latest.current;
      if (viewOnly || seq === 0 || (thumbnailSeq !== null && thumbnailSeq >= seq) || (made.current.seq ?? -1) >= seq) return;
      // The scene is read now, before the canvas goes; the picture is made and sent after.
      void canvas
        .thumbnail()
        .then((picture) => (picture ? whiteboardsApi.saveThumbnail(id, seq, picture) : null))
        .catch(() => undefined);
    },
    [id],
  );
  useEffect(() => {
    const settleNow = () => handle.current?.settle();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") settleNow();
    };
    window.addEventListener("pagehide", settleNow, true);
    document.addEventListener("visibilitychange", onVisibility, true);
    return () => {
      window.removeEventListener("pagehide", settleNow, true);
      document.removeEventListener("visibilitychange", onVisibility, true);
    };
  }, []);
  useEffect(() => {
    if (!board || readOnly) return;
    const wait = thumbnailWait({
      seq: snapshot.seq,
      saved: snapshot.status === "saved",
      thumbnailSeq: board.thumbnailSeq,
      madeSeq: made.current.seq,
      madeAt: made.current.at,
      now: Date.now(),
      empty: (handle.current?.scene() ?? snapshot.elements).every((element) => element.isDeleted),
    });
    if (wait === null) return;
    const seq = snapshot.seq;
    let cancelIdle: (() => void) | null = null;
    const timer = window.setTimeout(() => {
      const run = () => {
        const canvas = handle.current;
        if (!canvas || sync?.getSnapshot().seq !== seq || sync.getSnapshot().status !== "saved") return;
        made.current = { seq, at: Date.now() };
        void canvas
          .thumbnail()
          .then((picture) => (picture ? whiteboardsApi.saveThumbnail(id, seq, picture) : null))
          .catch(() => undefined);
      };
      // Safari has no requestIdleCallback.
      if (typeof window.requestIdleCallback === "function") {
        const idle = window.requestIdleCallback(run, { timeout: 5_000 });
        cancelIdle = () => window.cancelIdleCallback(idle);
      } else {
        const later = window.setTimeout(run, 0);
        cancelIdle = () => window.clearTimeout(later);
      }
    }, wait);
    return () => {
      window.clearTimeout(timer);
      cancelIdle?.();
    };
  }, [board, readOnly, snapshot.seq, snapshot.status, snapshot.elements, id, sync]);

  // The background is shared: a pick here is saved for everyone, a pick elsewhere arrives through the list's notice.
  const backgroundTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onBackground = (color: string) => {
    if (readOnly) return;
    if (backgroundTimer.current) clearTimeout(backgroundTimer.current);
    backgroundTimer.current = setTimeout(() => {
      void whiteboardsApi
        .update(id, { background: color })
        .then((result) => client.setQueryData(WHITEBOARD_QUERY.one(id), result))
        .catch((error: unknown) => toast(error instanceof Error ? error.message : "Couldn't change the background.", { tone: "error" }));
    }, 400);
  };

  const setArchived = async (value: boolean) => {
    try {
      if (value) {
        // The last marks are saved before the board stops taking them: pictures still uploading, the scene's last
        // change, and every send, the one in flight included (a send after the archive would be refused).
        await Promise.allSettled([...uploading.current.values()]);
        handle.current?.settle();
        if (sync) {
          await sync.flush();
          if (!(await whenSaved(sync))) {
            toast("Some changes are not saved yet, so the whiteboard was not archived. Try again in a moment.", { tone: "error" });
            return;
          }
        }
      }
      const result = await whiteboardsApi.update(id, { archived: value });
      client.setQueryData(WHITEBOARD_QUERY.one(id), result);
      void client.invalidateQueries({ queryKey: ["whiteboards"] });
      if (value) {
        router.push("/whiteboard");
        toast("Whiteboard archived", { action: { label: "Undo", run: () => void whiteboardsApi.update(id, { archived: false }).then(() => client.invalidateQueries({ queryKey: ["whiteboards"] })) } });
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't change that whiteboard.", { tone: "error" });
    }
  };

  const mayArchive = !liveState.joined || liveState.editing;
  const menu = useMemo<CanvasMenuEntry[]>(
    // While people are drawing, archiving is theirs (it ends everyone's drawing): a screen without a place has no Archive.
    () => (access.canEdit && !archived && mayArchive ? [{ id: "archive", label: "Archive whiteboard", icon: <Archive size={14} aria-hidden />, onSelect: () => void setArchived(true) }] : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [access.canEdit, archived, id, mayArchive],
  );

  // A record, a Hub page or an `ensemble://` handle opens in the Hub, as links in pages do; anything else keeps
  // Excalidraw's own handling (a new tab).
  const onLink = (link: string) => {
    const origin = window.location.origin;
    const target = ensembleLink(link, { origin, nodeOrigin: pairedNodeOrigin(origin) });
    const href = hubHref(target?.to === "record" || target?.to === "page" ? target.href : null);
    if (!href) return false;
    router.push(href);
    return true;
  };

  const onPen = () => {
    try {
      window.localStorage.setItem(PEN_KEY, "1");
    } catch {
      // A private window: the pen is found again next time.
    }
  };

  if (meta.error && !board) {
    const gone = meta.error instanceof ApiError && meta.error.status === 404;
    return (
      <div className="wb-missing">
        <h1 className="wb-missing-title">{gone ? "Whiteboard not available" : "Couldn't open this whiteboard"}</h1>
        <p className="wb-missing-text">{gone ? "It may have been removed, or it is in another space." : meta.error instanceof Error ? meta.error.message : "Try again in a moment."}</p>
        <Link href="/whiteboard" className="btn mt-5">
          Back to whiteboards
        </Link>
      </div>
    );
  }

  // The canvas waits for the first watch answer, so a person without a place never starts drawing.
  const ready = Boolean(board && snapshot.loaded && penFirst !== null && (liveState.joined || !me));
  return (
    <div className="wb-editor">
      <header className="wb-bar">
        {board ? <WhiteboardTitle board={board} canEdit={access.canEdit && !archived} /> : <span className="wb-title-skeleton" aria-hidden />}
        <div className="wb-bar-end">
          {me ? <BoardPeople people={liveState.people} me={me} limit={liveState.limit} /> : null}
          {snapshot.loaded ? <SaveState status={snapshot.status} reason={snapshot.reason} /> : null}
          {access.canEdit && !archived ? <BackgroundButton target={{ kind: "whiteboard", id }} align="right" /> : null}
          {snapshot.status === "failed" ? (
            <button type="button" className="btn wb-bar-btn" onClick={() => download(board?.title || "Whiteboard", sync ? { ...sync.exportFile(), files: handle.current?.files() ?? {} } : null)}>
              <Download size={14} aria-hidden />
              <span>Download my version</span>
            </button>
          ) : null}
        </div>
      </header>
      {full ? (
        <div className="wb-notice" role="status">
          <span>{fullBoardLine(liveState.people, liveState.limit)}</span>
        </div>
      ) : null}
      {archived ? (
        <div className="wb-notice" role="note">
          <span>This whiteboard is archived. It can be read but not changed.</span>
          {access.canEdit ? (
            <button type="button" className="btn wb-bar-btn" onClick={() => void setArchived(false)}>
              <ArchiveRestore size={14} aria-hidden />
              Restore
            </button>
          ) : null}
        </div>
      ) : null}
      <div className={cx("wb-stage", readOnly && "is-read-only")} onPointerDownCapture={(event) => (lastInput.current = event.pointerType === "pen" ? "pen" : "pointer")}>
        {ready && board ? (
          <ExcalidrawCanvas
            key={id}
            initialElements={snapshot.elements}
            background={board.background}
            paper={paper}
            theme={theme}
            readOnly={readOnly}
            penFirst={Boolean(penFirst)}
            onReady={onReady}
            onSettle={onSettle}
            onFiles={storePictures}
            onBackground={onBackground}
            onPen={onPen}
            onLink={onLink}
            onDropRefused={() => toast("Only pictures can be dropped on a whiteboard.", { tone: "error" })}
            menu={menu}
            isCollaborating={stream.connected && liveState.joined}
            liveStrokes={liveState.strokes}
            liveCursors={cursors}
            onPointer={(pointer) => live?.pointer(pointer)}
            onDrawing={(element) => live?.drawing(element)}
          />
        ) : (
          <CanvasLoading />
        )}
      </div>
    </div>
  );
}

export type { Whiteboard };
