"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, api, request, SIGNED_OUT_EVENT } from "@/lib/api";
import { acquirePlace, nextPlaceInput, PLACE_BLOCKED_EVENT, placeNeedsChoice, type OpenPlace, type PlaceAnswer } from "@/lib/active-place";
import { isSilentCancellation } from "@/lib/fetch-cancel";
import { FailureScreen } from "./load-error";
import { InfoTip, Skeleton } from "./ui";

export function ActivePlaceGate({ children, allowAnonymous = false }: { children: ReactNode; allowAnonymous?: boolean }) {
  const [entered, setEntered] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const [places, setPlaces] = useState<OpenPlace[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const join = useRef<(replace?: string) => Promise<void>>(async () => {});

  useEffect(() => {
    let live = true;
    let stop: (() => void) | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let surface: "hub" | "desktop" = "hub";
    let generation = 0;
    let controller: AbortController | null = null;
    let takeover = false;
    let wake = false;
    const block = (answer: PlaceAnswer) => {
      if (!live) return;
      if (answer.code === "PLACE_ACCOUNT_CHANGED") { window.location.reload(); return; }
      window.dispatchEvent(new CustomEvent(SIGNED_OUT_EVENT));
      setAllowed(false);
      setChoosing(true);
      setPlaces(answer.places ?? []);
      setError(null);
    };
    const admit = () => {
      setEntered(true);
      setAllowed(true);
      setError(null);
      setPlaces([]);
      setChoosing(false);
    };
    const post = (replace: string | undefined, signal: AbortSignal) => {
      const input = nextPlaceInput(surface);
      return request<PlaceAnswer>(replace ? "/api/auth/places/continue" : "/api/auth/places", {
        method: "POST", json: { ...input, ...(replace ? { replace } : {}) }, surviveNavigation: true, signal,
      });
    };
    // A hung heartbeat (a laptop that slept on an open request) must not swallow the one that runs on wake.
    const heartbeat = (replace?: string): Promise<void> => {
      if (!live) return Promise.resolve();
      if (takeover && !replace) { wake = true; return Promise.resolve(); }
      const mine = ++generation;
      controller?.abort();
      const ac = new AbortController();
      controller = ac;
      takeover = Boolean(replace);
      const timeout = setTimeout(() => ac.abort(), 20_000);
      setBusy(true);
      const run = (async () => {
        try {
          let answer: PlaceAnswer;
          try {
            answer = await post(replace, ac.signal);
          } catch (cause) {
            if (!(cause instanceof ApiError) || cause.status !== 409 || (cause.data as PlaceAnswer | null)?.code !== "PLACE_EXPIRED") throw cause;
            // The lease lapsed, or a hide/close used a newer sequence. One newer heartbeat reclaims this window.
            answer = await post(replace, ac.signal);
          }
          if (!live || mine !== generation) return;
          if (!answer.allowed) {
            if (placeNeedsChoice(answer.code)) block(answer);
            return;
          }
          admit();
        } catch (cause) {
          if (!live || mine !== generation) return;
          if (isSilentCancellation(cause)) return;
          if (cause instanceof ApiError && (cause.status === 401 || (allowAnonymous && cause.status === 403))) {
            window.dispatchEvent(new CustomEvent(SIGNED_OUT_EVENT));
            if (allowAnonymous) {
              clearInterval(timer);
              stop?.();
              stop = undefined;
              admit();
            } else window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
          } else if (cause instanceof ApiError && cause.status === 409) {
            const refused = cause.data as PlaceAnswer;
            if (placeNeedsChoice(refused?.code)) block(refused);
          } else {
            setError(cause instanceof Error ? cause : new Error("Could not check your open places."));
          }
        } finally {
          clearTimeout(timeout);
          if (mine === generation) {
            controller = null;
            takeover = false;
            if (live) setBusy(false);
            if (wake && live) { wake = false; void heartbeat(); }
          }
        }
      })();
      return run;
    };
    const beacon = (path: string) => {
      if (!stop) return;
      const body = new Blob([JSON.stringify(nextPlaceInput(surface))], { type: "application/json" });
      navigator.sendBeacon(path, body);
    };
    // A real close releases the slot. Back-forward cache keeps the page, so it keeps the place too.
    const release = (event?: Event) => {
      if (event && "persisted" in event && (event as PageTransitionEvent).persisted) return;
      beacon("/api/auth/places/release");
    };
    // Refresh the lease as the tab hides, before timers are frozen. A 1-2 minute pause then stays this place.
    const onVisibility = () => {
      if (document.visibilityState === "hidden") beacon("/api/auth/places");
      else void heartbeat();
    };
    const onReturn = () => { if (document.visibilityState !== "hidden") void heartbeat(); };
    const onBlock = (event: Event) => {
      const answer = (event as CustomEvent<PlaceAnswer>).detail;
      if (!answer) return;
      if (answer.code === "PLACE_ACCOUNT_CHANGED") { window.location.reload(); return; }
      // Another request noticed a lapsed lease. Rejoin this window; the chooser is only when that would pass the cap.
      if (!placeNeedsChoice(answer.code)) { void heartbeat(); return; }
      block(answer);
    };
    const start = async () => {
      try {
        const me = await api.me();
        if (!live) return;
        if (me.localOnly || me.via !== "session") { setAllowed(true); setEntered(true); return; }
        const desktop = (window as Window & { __ENSEMBLE_DESKTOP__?: unknown }).__ENSEMBLE_DESKTOP__;
        surface = desktop ? "desktop" : "hub";
        const unlock = await acquirePlace(me.user?.id);
        if (!live) { unlock(); return; }
        stop = unlock;
        join.current = heartbeat;
        window.addEventListener("pagehide", release);
        window.addEventListener("pageshow", onReturn);
        window.addEventListener("focus", onReturn);
        window.addEventListener("online", onReturn);
        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener(PLACE_BLOCKED_EVENT, onBlock);
        await heartbeat();
        if (!live || !stop) return;
        timer = setInterval(() => void heartbeat(), 10_000);
      } catch (cause) {
        if (!live) return;
        if (cause instanceof ApiError && cause.status === 401) {
          if (allowAnonymous) { setEntered(true); setAllowed(true); }
          else window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
        } else {
          setError(cause instanceof Error ? cause : new Error("Could not open Ensemble."));
          join.current = async () => { await start(); };
        }
      }
    };
    void start();
    return () => {
      live = false;
      clearInterval(timer);
      controller?.abort();
      window.removeEventListener("pagehide", release);
      window.removeEventListener("pageshow", onReturn);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("online", onReturn);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener(PLACE_BLOCKED_EVENT, onBlock);
      release();
      stop?.();
    };
  }, [allowAnonymous]);

  const retry = async () => {
    setBusy(true);
    try { await join.current(); }
    finally { setBusy(false); }
  };
  if (!entered && error && !choosing) return <FailureScreen error={error} onRetry={() => void retry()} retrying={busy} what="your workspace" />;

  return <>
    {entered ? <div className="contents" inert={!allowed} aria-hidden={!allowed || undefined}>{children}</div> : null}
    {allowed && error ? <div role="status" className="fixed bottom-4 left-1/2 z-[110] flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-3 rounded-lg border border-line bg-panel p-3 text-sm text-muted shadow-pop">
      {error.message}
      <button type="button" className="btn" disabled={busy} onClick={() => void join.current()}>Retry</button>
    </div> : null}
    {!allowed ? (
      <main className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-bg p-4" data-window-layer="">
        <section className="w-full max-w-lg rounded-xl border border-line bg-panel p-6 shadow-pop" aria-label="Open places">
          {choosing ? <>
            <h1 className="flex items-center gap-2 text-lg font-semibold">Choose where to continue <InfoTip text="You can keep Ensemble open in three web or desktop places. Ensemble Node, on its own site or in the Nodes tab, is live in one window at a time and never takes one of these places. Closing a place, or three minutes without a heartbeat, frees its slot. Coming back to this window keeps its place when there is room. Continue here replaces the least recently heard Ensemble place; a row's button replaces that place. Other tabs, Node and the CLI stay signed in." /></h1>
            <p className="mt-2 text-sm text-muted">{places.length ? "Continue here by signing out one open place." : "Continue here to reopen this place."}</p>
            <ul className="mt-4 divide-y divide-line">
              {places.map((place) => <li key={place.windowId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0"><p className="font-medium">{place.surface === "node" ? "Ensemble Node" : place.surface === "desktop" ? "Desktop app" : "Ensemble web"}</p><p className="text-sm text-muted">{place.label}</p></div>
                <button type="button" className="btn min-h-11" disabled={busy} onClick={() => void join.current(place.windowId)}>Sign out this place</button>
              </li>)}
            </ul>
            <button type="button" className="btn-primary mt-4 min-h-11" disabled={busy} onClick={() => void join.current("oldest")}>{busy ? "Checking…" : "Continue here"}</button>
          </> : error ? <h1 className="text-lg font-semibold">Could not open Ensemble</h1> : <Skeleton className="h-16 w-full" />}
          {error ? <p className="mt-3 text-sm text-danger" role="alert">{error.message}</p> : null}
          {error || places.length ? <button type="button" className="btn-ghost mt-3 min-h-11" disabled={busy} onClick={() => void join.current()}>Check again</button> : null}
        </section>
      </main>
    ) : null}
  </>;
}
