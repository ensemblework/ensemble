"use client";

import { useLayoutEffect, useRef, type FocusEvent } from "react";

/**
 * Keeps keyboard focus in a list whose rows leave once answered. When the focused control's row goes, focus moves
 * to the row that took its place (or the last row), not to the page's body; the row itself takes focus, so a second
 * key press does not answer the next request. Rows are the list's children with `data-focus-row` and `tabIndex={-1}`.
 * `rows` changes whenever the rows do (their keys, joined).
 */
export function useKeepFocus(rows: string) {
  const ref = useRef<HTMLDivElement>(null);
  const focused = useRef<{ element: HTMLElement; index: number } | null>(null);
  const onFocusCapture = (event: FocusEvent<HTMLDivElement>) => {
    const list = ref.current;
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-focus-row]");
    if (!list || !row) return;
    focused.current = { element: event.target as HTMLElement, index: [...list.children].indexOf(row) };
  };
  useLayoutEffect(() => {
    const list = ref.current;
    const last = focused.current;
    if (!list || !last || last.element.isConnected) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const all = [...list.children].filter((row): row is HTMLElement => row instanceof HTMLElement && row.hasAttribute("data-focus-row"));
    focused.current = null;
    all[Math.min(last.index, all.length - 1)]?.focus();
  }, [rows]);
  return { ref, onFocusCapture };
}
