"use client";

import { useSyncExternalStore } from "react";

/** A desktop's pointer: it hovers and is fine (a mouse or trackpad). Touch and pen-only devices are not. */
export const FINE_POINTER = "(hover: hover) and (pointer: fine)";

function query(): MediaQueryList | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(FINE_POINTER) : null;
}

function subscribe(listener: () => void): () => void {
  const list = query();
  list?.addEventListener("change", listener);
  return () => list?.removeEventListener("change", listener);
}

/**
 * Whether this device's main pointer hovers and is fine, so keyboard hints ("Esc", "⌘Z") are worth showing: false
 * on an iPad or a phone, and on the server.
 */
export function useFinePointer(): boolean {
  return useSyncExternalStore(subscribe, () => query()?.matches ?? false, () => false);
}
