import { useSyncExternalStore } from "react";

/**
 * Draw mode per page (docs/stylus-drawing-build.md, D2 "Without a pen"): the page's Draw control turns it on
 * so a mouse or a finger draws; the tool row's Done turns it off. Kept outside React so the page's header
 * and its editor, which sit apart in the tree, share it.
 */
const on = new Set<string>();
const listeners = new Set<() => void>();

export const drawKey = (page: { kind: string; id: string }) => `${page.kind}:${page.id}`;

export function setDrawMode(key: string, value: boolean): void {
  if (on.has(key) === value) return;
  if (value) on.add(key);
  else on.delete(key);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDrawMode(key: string | null): boolean {
  return useSyncExternalStore(subscribe, () => (key ? on.has(key) : false), () => false);
}
