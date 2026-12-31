"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError } from "@node/lib/api";
import { ENSEMBLE_API, ENSEMBLE_APP } from "@node/lib/config";
import { acquirePlace, joinStillCounts, nextPlaceInput, PLACE_BLOCKED_EVENT, PLACE_HANDOFF_EVENT, placeAsk, placeRefusal, setPlaceAllowed, type PlaceAnswer, type PlaceStatus, type PlaceTrigger } from "@node/lib/active-place";
import { embeddedNow, HOST_SHOWN_EVENT, openInEnsemble, pageSeen, reportSignedOut } from "@node/lib/embed-client";
import { loginPath } from "@node/lib/next-path";
import type { Me } from "@node/lib/types";
import { NodeAvatar } from "./node-avatar";
import { Button, Notice } from "./ui";
import { Splash } from "./motion/skeletons";
import { here } from "@node/lib/native";

const Access = createContext(true);
export const usePlaceAccess = () => useContext(Access);

/** A resting face: Node is live somewhere else, and this window waits. */
const RESTING = { shape: "orb", color: "#D7B56F", eyes: "dot" } as const;

/**
 * Node is live in one place per account at a time: a tab, a window or Ensemble's Nodes tab. Another
 * window shows "open in another window" with Use here (takes the place) and Go to Today. The app
 * stays mounted and inert behind it, so drafts and open files come back. Taking the place never stops
 * a node's work: that belongs to the server and the computer.
 */
export function ActivePlaceGate({ children }: { children: ReactNode }) {
  const [entered, setEntered] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const [elsewhere, setElsewhere] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [taking, setTaking] = useState(false);
  const join = useRef<(trigger: PlaceTrigger) => Promise<void>>(async () => {});
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    if (allowed || !elsewhere) return;
    // Never pull focus out of the page someone is using (Ensemble around a hidden Nodes tab).
    if (document.hasFocus()) panel.current?.focus({ preventScroll: true });
  }, [allowed, elsewhere]);

  useEffect(() => {
    let live = true;
    let stop: (() => void) | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let inflight: Promise<void> | null = null;
    // Which requests this window may make now: lib/active-place.ts `placeAsk`. `epoch` counts what
    // happened to the window (hand-off, sign-out, a refusal), so a late answer cannot undo it.
    let status: PlaceStatus = "joining";
    let epoch = 0;
    const signIn = () => {
      status = "signed-out";
      epoch += 1;
      clearInterval(timer);
      setPlaceAllowed(false);
      if (embeddedNow()) { reportSignedOut(); return; }
      window.location.href = loginPath(`${here().pathname}${here().search}${here().hash}`);
    };
    const block = (answer: PlaceAnswer) => {
      if (!live) return;
      setPlaceAllowed(false);
      if (placeRefusal(answer?.code) === "account") { window.location.reload(); return; }
      epoch += 1;
      if (status !== "handed-off" && status !== "signed-out") status = "waiting";
      setAllowed(false);
      setElsewhere(true);
      setError(null);
    };
    const check = async (replace?: string) => {
      setBusy(true);
      const sent = { epoch, replace };
      try {
        const answer = await api<PlaceAnswer>(replace ? "/api/auth/places/continue" : "/api/auth/places", {
          body: { ...nextPlaceInput(), ...(replace ? { replace } : {}) },
        });
        if (!live) return;
        if (!answer.allowed) { block(answer); return; }
        if (!joinStillCounts(sent, { epoch, status })) return;
        status = "live";
        setPlaceAllowed(true);
        setEntered(true);
        setAllowed(true);
        setElsewhere(false);
        setError(null);
      } catch (cause) {
        if (!live) return;
        if (cause instanceof ApiError && cause.status === 401) signIn();
        else if (cause instanceof ApiError && cause.code?.startsWith("PLACE_")) block(cause.data as PlaceAnswer);
        else setError(cause instanceof Error ? cause.message : "Could not open Ensemble Node.");
      } finally {
        if (live) setBusy(false);
      }
    };
    // One request at a time; Use here waits for one already on its way, then takes the place.
    const ask = async (trigger: PlaceTrigger) => {
      if (!live) return;
      const plan = placeAsk(status, trigger);
      if (!plan) return;
      while (inflight) {
        await inflight;
        if (!plan.replace) return;
      }
      inflight = check(plan.replace).finally(() => { inflight = null; });
      await inflight;
    };
    // On pagehide (a close, a reload or a navigation away) and on unmount. A keepalive fetch outlives
    // the page, preflight included, so the next window gets the place at once instead of in a minute.
    const release = () => {
      if (!stop) return;
      try {
        const body = new Blob([JSON.stringify(nextPlaceInput())], { type: "application/json" });
        void fetch(`${ENSEMBLE_API}/api/auth/places/release`, { method: "POST", credentials: "include", body, keepalive: true }).catch(() => {
          console.warn("This Node place could not be released. Its lease will expire.");
        });
      } catch {
        console.warn("This Node place could not be released. Its lease will expire.");
      }
    };
    const onBlock = (event: Event) => {
      const answer = (event as CustomEvent<PlaceAnswer>).detail;
      // A lease that lapsed while the computer slept: rejoin if the place is free.
      if (status === "live" && placeRefusal(answer?.code) === "rejoin") { setPlaceAllowed(false); void ask("lapsed"); }
      else block(answer);
    };
    const onHandOff = () => {
      status = "handed-off";
      epoch += 1;
      release();
      block({ allowed: false, places: [] });
    };
    // Someone looks at this window again: a waiting window takes the place only if it is free.
    const onSeen = () => { if (pageSeen()) void ask("seen"); };
    const start = async () => {
      try {
        const me = await api<Me>("/api/auth/me");
        if (!live) return;
        const unlock = await acquirePlace(me.user.id);
        if (!live) { unlock(); return; }
        stop = unlock;
        join.current = ask;
        window.addEventListener("pagehide", release);
        window.addEventListener("pageshow", onSeen);
        window.addEventListener("focus", onSeen);
        document.addEventListener("visibilitychange", onSeen);
        window.addEventListener(HOST_SHOWN_EVENT, onSeen);
        window.addEventListener(PLACE_BLOCKED_EVENT, onBlock);
        window.addEventListener(PLACE_HANDOFF_EVENT, onHandOff);
        await ask("start");
        if (live && status !== "signed-out") timer = setInterval(() => void ask("timer"), 10_000);
      } catch (cause) {
        if (!live) return;
        if (cause instanceof ApiError && cause.status === 401) signIn();
        else {
          setError(cause instanceof Error ? cause.message : "Could not open Ensemble Node.");
          join.current = async () => { await start(); };
        }
      }
    };
    void start();
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("pagehide", release);
      window.removeEventListener("pageshow", onSeen);
      window.removeEventListener("focus", onSeen);
      document.removeEventListener("visibilitychange", onSeen);
      window.removeEventListener(HOST_SHOWN_EVENT, onSeen);
      window.removeEventListener(PLACE_BLOCKED_EVENT, onBlock);
      window.removeEventListener(PLACE_HANDOFF_EVENT, onHandOff);
      release();
      stop?.();
    };
  }, []);

  const takePlace = async () => {
    setTaking(true);
    try { await join.current("use-here"); } finally { setTaking(false); }
  };
  // Inside Ensemble the Hub switches to Today; on the standalone site this tab goes there.
  const today = () => {
    if (embeddedNow()) openInEnsemble("/today");
    else window.location.assign(`${ENSEMBLE_APP}/today`);
  };

  return <Access.Provider value={allowed}>
    {entered ? <div className="contents" inert={!allowed} aria-hidden={!allowed || undefined}>{children}</div> : null}
    {allowed && error ? <div role="status" className="fixed bottom-4 left-1/2 z-[70] flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-line bg-panel p-3 text-sm text-muted shadow-xl">{error}<Button tone="ghost" busy={busy} onClick={() => void join.current("seen")}>Retry</Button></div> : null}
    {!allowed ? <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto overscroll-contain bg-bg p-6">
      {elsewhere ? <section ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="place-title" aria-describedby="place-line" className="flex w-full max-w-sm flex-col items-center text-center outline-none" onKeyDown={event => {
        if (event.key !== "Tab") return;
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
        const first = buttons[0], last = buttons.at(-1);
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.current)) { event.preventDefault(); first?.focus(); }
      }}>
        <NodeAvatar avatar={RESTING} size={56} resting />
        <h1 id="place-title" className="mt-5 text-balance text-xl font-semibold tracking-[-0.01em]">Ensemble Node is open in another window</h1>
        <p id="place-line" className="mt-2 text-balance text-sm text-muted">Your nodes keep working there while you switch.</p>
        <div className="mt-6 flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:justify-center">
          <Button className="min-h-11 sm:min-w-32" busy={taking} onClick={() => void takePlace()}>Use here</Button>
          <Button tone="ghost" className="min-h-11 sm:min-w-32" disabled={taking} onClick={today}>Go to Today</Button>
        </div>
        {error ? <div className="mt-4 w-full text-left"><Notice tone="error">{error}</Notice></div> : null}
      </section> : error ? <section role="alert" className="flex w-full max-w-sm flex-col items-center text-center">
        <h1 className="text-xl font-semibold tracking-[-0.01em]">Could not open Ensemble Node</h1>
        <div className="mt-3 w-full text-left"><Notice tone="error">{error}</Notice></div>
        <Button tone="ghost" className="mt-4 min-h-11" busy={busy} onClick={() => void join.current("seen")}>Try again</Button>
      </section> : <Splash />}
    </div> : null}
  </Access.Provider>;
}
