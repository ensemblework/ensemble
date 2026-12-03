"use client";

/**
 * The open Node page's name (`navigated.title`: a chat's or a node's name, a section), for the top bar's
 * "Nodes / Atlas". Set by the Nodes tab's frame host while it shows; cleared when it hides.
 */
import { useSyncExternalStore } from "react";

let current: string | null = null;
const listeners = new Set<() => void>();

export function setNodesTitle(title: string | null | undefined): void {
  const next = title?.replace(/\s+/g, " ").trim().slice(0, 120) || null;
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

export function useNodesTitle(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => null,
  );
}
