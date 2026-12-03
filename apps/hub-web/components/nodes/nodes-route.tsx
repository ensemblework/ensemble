"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { NodesSkeleton } from "./nodes-states";
import { useNodesTab } from "./node-shelf";

/**
 * What a `/nodes` page itself draws: the skeleton, until the frame the hub layout keeps covers it. Where
 * Ensemble Node is not offered (the desktop app, a space shared with you, a server without Node) it goes to Today.
 */
export function NodesRoute() {
  const router = useRouter();
  const { offered, shelf, ready } = useNodesTab();
  const away = ready && !offered;
  useEffect(() => {
    if (away) router.replace("/today");
  }, [away, router]);
  // Hidden by nodes.css once the frame's own host is on the page.
  return away || shelf.isError ? null : (
    <div data-nodes-route>
      <NodesSkeleton />
    </div>
  );
}
