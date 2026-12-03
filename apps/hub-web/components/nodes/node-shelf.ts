"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { ApiError, api, type NodeShelf } from "@/lib/api";
import { desktopExport } from "@/lib/desktop-export";

/** The Nodes shelf item's query (`GET /api/node/shelf`); `components/live.tsx` reads it again on `activity.changed`. */
export const NODE_SHELF_KEY = ["node-shelf"] as const;

/** Statuses that mean Node is not here for this person: signed out, a narrow key, or a server without Node. */
const ABSENT = new Set([401, 403, 404]);

/**
 * Whether the Hub offers the Nodes tab, and its shelf data. Ensemble Node is hosted only: never in the
 * packaged desktop app, never in a space someone shared with you, and only where the API names Node's website.
 */
export function useNodesTab() {
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000 });
  const guest = Boolean(shell.data?.space?.shared);
  const enabled = !desktopExport() && Boolean(shell.data) && !guest;
  const shelf = useQuery({
    queryKey: NODE_SHELF_KEY,
    queryFn: api.nodeShelf,
    staleTime: 30_000,
    enabled,
    retry: (failures, error) => !(error instanceof ApiError && ABSENT.has(error.status)) && failures < 2,
  });
  const absent = (shelf.error instanceof ApiError && ABSENT.has(shelf.error.status)) || (shelf.isSuccess && !shelf.data.nodeUrl);
  // Known either way: the desktop app, a guest, or the shelf answered.
  const ready = desktopExport() || (Boolean(shell.data) && (guest || !shelf.isPending));
  return { offered: enabled && !absent, ready, shelf, account: shell.data?.user?.id ? `${shell.data.user.id}:${shell.data.space?.id ?? ""}` : null };
}

/** A live count from the Node frame (`attention`) moves the shelf's badge without a request. */
export function setNodeAttention(client: QueryClient, counts: Pick<NodeShelf, "needsYou" | "working">): void {
  client.setQueryData<NodeShelf>(NODE_SHELF_KEY, (old) => (old ? { ...old, needsYou: counts.needsYou, working: counts.working } : old));
}
