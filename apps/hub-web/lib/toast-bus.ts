"use client";

export type ToastTone = "info" | "error" | "ok";
/** How long a toast stays, unless it is pointed at: its bar runs down over this time. */
export const TOAST_MS = 3000;
/** A notice with an action (Undo, Redo) stays long enough to reach it. */
export const ACTION_TOAST_MS = 8000;

/** `durationMs`: how long it stays; `TOAST_MS` by default, `ACTION_TOAST_MS` with an action. */
export type ToastOptions = { tone?: ToastTone; action?: { label: string; run: () => void }; durationMs?: number };

type Push = (text: string, options?: ToastOptions) => void;

let push: Push | null = null;

export function bindToast(fn: Push | null) {
  push = fn;
}

export function emitToast(text: string, options?: ToastOptions) {
  push?.(text, options);
}
