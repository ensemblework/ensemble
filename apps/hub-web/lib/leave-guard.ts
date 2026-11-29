"use client";

import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";

/**
 * Work on screen that leaving would lose (unsaved spreadsheet edits, uploads still sending), by key,
 * with the question to ask. Closing the tab, links inside the app, browser Back, the command palette
 * and actions that open another page all ask before leaving it.
 */
const held = new Map<string, string>();
const GUARD = "__ensembleLeaveGuard";
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** True while something on screen would be lost by leaving: actions that open another page wait. */
export function useLeaveHeld(): boolean {
  return useSyncExternalStore(subscribe, () => held.size > 0, () => false);
}

/** The question for the work held now, or null when nothing would be lost. */
export function leaveQuestion(): string | null {
  return held.size ? [...held.values()].at(-1)! : null;
}

/** True when nothing is held, or the person chose to leave it. Leaving lets go of what was held. */
export function confirmLeave(): boolean {
  const question = leaveQuestion();
  if (!question) return true;
  if (!window.confirm(question)) return false;
  held.clear();
  changed();
  return true;
}

/** Holds `key` while `question` is set; null lets it go. */
export function useLeaveGuard(key: string, question: string | null): void {
  // Leaving unmounts the screen: then the copy on top is the router's to replace, not ours to remove.
  const gone = useRef(false);
  useLayoutEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  useEffect(() => {
    if (!question) return;
    held.set(key, question);
    changed();
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!held.has(key)) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const click = (event: MouseEvent) => {
      if (!held.has(key) || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!link || link.getAttribute("target") === "_blank" || link.hasAttribute("download")) return;
      if (confirmLeave()) return;
      event.preventDefault();
      event.stopPropagation();
    };
    // Back: a copy of this entry sits on top, so Back first lands on this same page and can ask.
    // The copy keeps the router's own state, so the router redraws the same page and nothing moves.
    const top = () => ({ ...(window.history.state ?? {}), [GUARD]: key });
    window.history.pushState(top(), "", window.location.href);
    let leaving = false;
    const popState = () => {
      if (leaving || !held.has(key)) return;
      if (confirmLeave()) {
        leaving = true;
        window.history.back();
      } else window.history.pushState(top(), "", window.location.href);
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", click, true);
    window.addEventListener("popstate", popState);
    return () => {
      held.delete(key);
      changed();
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", click, true);
      window.removeEventListener("popstate", popState);
      // Saved, discarded or done: the copy on top goes, so Back works as before.
      if (!leaving && !gone.current && window.history.state?.[GUARD] === key) window.history.back();
    };
  }, [key, question]);
}
