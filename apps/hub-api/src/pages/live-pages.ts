import type { PageDocument } from "@ensemble/shared-types";

/**
 * The live document of a page open for co-editing (`collab.ts` registers its hub's), for writers that read the
 * stored copy: a whole-page write takes its block ids from the live page, so a page the live session named a
 * moment ago (and has not written back yet) keeps those ids instead of getting new ones.
 */
type LiveKey = { space: string; kind: "page" | "task"; id: string };
let lookup: (key: LiveKey) => PageDocument | null = () => null;

export function setLivePages(next: (key: LiveKey) => PageDocument | null): void {
  lookup = next;
}

export function livePage(key: LiveKey): PageDocument | null {
  return lookup(key);
}
