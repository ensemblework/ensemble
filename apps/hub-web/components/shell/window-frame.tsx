/** @jsxRuntime automatic */
/** @jsxImportSource react */
"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { openAppMenu, pushedWindowState, windowCommand, windowFrame, WINDOW_STATE_EVENT, type WindowFrame } from "@/lib/window-frame";

/*
 * The desktop app's window has no OS title bar when `lib/window-frame.ts` says so. Then the top row of
 * the window (the top bar, a peek's header, the Pages panel's header, the sidebar's strip under the
 * macOS traffic lights) moves the window, and on Windows and Linux the window's buttons sit over the
 * top-right corner, above everything else, so they stay reachable on every screen.
 */

const rows = new Set<Element>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const rowShowing = () => rows.size > 0;

/** The window's frame once the page runs in the desktop app; null in a browser and on the first render. */
export function useWindowFrame(): WindowFrame | null {
  const [frame, setFrame] = useState<WindowFrame | null>(null);
  useEffect(() => setFrame(windowFrame()), []);
  return frame;
}

/**
 * Makes a header part of the window's top row: dragging it moves the window, double-clicking it
 * maximises, and its buttons and links still work. Spread the result on the header element.
 */
export function useTitleRow<T extends HTMLElement>() {
  const frame = useWindowFrame();
  const [node, setNode] = useState<T | null>(null);
  useEffect(() => {
    if (!frame || !node) return;
    const observer = new ResizeObserver(() => {
      // A header in a hidden column (a full-screen peek hides the top bar) is not on screen.
      const showing = node.getClientRects().length > 0 && node.getBoundingClientRect().height > 0;
      if (showing === rows.has(node)) return;
      if (showing) rows.add(node);
      else rows.delete(node);
      notify();
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      if (rows.delete(node)) notify();
    };
  }, [frame, node]);
  const ref = useCallback((element: T | null) => setNode(element), []);
  return { ref, "data-tauri-drag-region": frame ? "deep" : undefined } as const;
}

/** The empty strip at the top of the sidebar where macOS draws the traffic lights (window-frame.css). */
export function TitleBarStrip() {
  const frame = useWindowFrame();
  if (frame?.titleBar !== "overlay") return null;
  return <div className="titlebar-strip" data-tauri-drag-region aria-hidden />;
}

function useWindowState(frame: WindowFrame | null) {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!frame) return;
    // The app tells the page the window's state and marks full screen itself (window-state.js in src-tauri).
    const pushed = pushedWindowState();
    if (pushed) {
      setMaximized(pushed.maximized);
      const onState = () => setMaximized(pushedWindowState()?.maximized === true);
      window.addEventListener(WINDOW_STATE_EVENT, onState);
      return () => window.removeEventListener(WINDOW_STATE_EVENT, onState);
    }
    // Older desktop builds tell the page nothing: it asks the window once a resize settles.
    const root = document.documentElement;
    let live = true;
    const read = () => {
      if (frame.titleBar === "custom") void windowCommand<boolean>("is_maximized").then((value) => { if (live) setMaximized(value === true); }).catch(() => undefined);
      // Full screen hides the traffic lights, so the room kept for them goes too.
      else void windowCommand<boolean>("is_fullscreen").then((value) => { if (live) root.toggleAttribute("data-window-fullscreen", value === true); }).catch(() => undefined);
    };
    read();
    // Once a resize settles, not on every step of a drag along the edge; and again when the window gets the focus,
    // since macOS may still be leaving full screen when the last resize settles.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => { clearTimeout(timer); timer = setTimeout(read, 120); };
    window.addEventListener("resize", settle);
    window.addEventListener("focus", read);
    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener("resize", settle);
      window.removeEventListener("focus", read);
      root.removeAttribute("data-window-fullscreen");
    };
  }, [frame]);
  return maximized;
}

const GLYPH = { width: 10, height: 10, viewBox: "0 0 10 10", fill: "none", stroke: "currentColor", strokeWidth: 1, "aria-hidden": true } as const;

function WindowButtons({ frame, maximized }: { frame: WindowFrame; maximized: boolean }) {
  // Like the OS's own title bar buttons, they are not in the Tab order; the keyboard has Alt+F4 and the OS shortcuts.
  return (
    <div className="window-controls" data-os={frame.os} role="group" aria-label="Window">
      <button type="button" tabIndex={-1} className="window-control" data-control="menu" aria-label="Ensemble menu" title="Ensemble menu"
        onClick={(event) => void openAppMenu(event.currentTarget.getBoundingClientRect()).catch(() => undefined)}>
        <svg {...GLYPH} fill="currentColor" stroke="none"><circle cx="5" cy="1.5" r="1" /><circle cx="5" cy="5" r="1" /><circle cx="5" cy="8.5" r="1" /></svg>
      </button>
      <button type="button" tabIndex={-1} className="window-control" data-control="minimize" aria-label="Minimize" title="Minimize" onClick={() => void windowCommand("minimize").catch(() => undefined)}>
        <svg {...GLYPH}><path d="M0 5.5h10" /></svg>
      </button>
      <button type="button" tabIndex={-1} className="window-control" data-control="maximize" aria-label={maximized ? "Restore" : "Maximize"} title={maximized ? "Restore" : "Maximize"}
        onClick={() => void windowCommand("toggle_maximize").catch(() => undefined)}>
        {maximized ? <svg {...GLYPH}><path d="M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2" /></svg> : <svg {...GLYPH}><path d="M.5.5h9v9h-9z" /></svg>}
      </button>
      <button type="button" tabIndex={-1} className="window-control" data-control="close" aria-label="Close" title="Close" onClick={() => void windowCommand("close").catch(() => undefined)}>
        <svg {...GLYPH}><path d="M.5.5l9 9M9.5.5l-9 9" /></svg>
      </button>
    </div>
  );
}

/**
 * Mounted once at the root. Windows and Linux: the window's buttons. Every platform: over a layer that
 * fills the window, a band that moves it; on a screen without a top row (sign-in, the start of
 * onboarding, an error), a strip along the top that does the same.
 */
export function WindowFrameChrome() {
  const frame = useWindowFrame();
  const row = useSyncExternalStore(subscribe, rowShowing, () => false);
  const maximized = useWindowState(frame);
  if (!frame) return null;
  return (
    <>
      {/* Shown by window-frame.css while a `data-window-layer` is open: no script watches the page. */}
      <div className="window-band" data-tauri-drag-region aria-hidden />
      {row ? null : <div className="window-drag-strip" data-tauri-drag-region aria-hidden />}
      {frame.titleBar === "custom" ? <WindowButtons frame={frame} maximized={maximized} /> : null}
    </>
  );
}
