"use client";

import { type KeyboardEvent, type RefObject, useLayoutEffect, useRef } from "react";

const FOCUSABLE = "button:not(:disabled)";

/** Controls a container query hides (the folded colours on a phone) are skipped. jsdom lays nothing out. */
function visible(button: HTMLElement): boolean {
  return button.getClientRects().length > 0 || navigator.userAgent.includes("jsdom");
}

/**
 * One Tab stop for a toolbar (WAI-ARIA roving tabindex): the control last focused there, else the checked
 * radio, else the first, has `tabindex="0"`; the rest have `-1`. Arrow keys, Home, and End move focus.
 */
export function useRovingFocus(ref: RefObject<HTMLElement | null>): (event: KeyboardEvent<HTMLElement>) => void {
  const last = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const buttons = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (!buttons.length) return;
    const current =
      (last.current && buttons.includes(last.current) ? last.current : null) ??
      buttons.find((button) => button.getAttribute("aria-checked") === "true") ??
      buttons[0]!;
    for (const button of buttons) button.tabIndex = button === current ? 0 : -1;
    const remember = (event: FocusEvent) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>(FOCUSABLE);
      if (!target || !root.contains(target)) return;
      last.current = target;
      for (const button of root.querySelectorAll<HTMLElement>(FOCUSABLE)) button.tabIndex = button === target ? 0 : -1;
    };
    root.addEventListener("focusin", remember);
    return () => root.removeEventListener("focusin", remember);
  });

  return (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "ArrowUp" && event.key !== "ArrowDown" && event.key !== "Home" && event.key !== "End") return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(visible);
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (at + (forward ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };
}
