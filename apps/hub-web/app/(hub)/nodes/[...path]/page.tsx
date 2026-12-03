"use client";

import { NodesRoute } from "@/components/nodes/nodes-route";

/** A Node page in the Nodes tab: `/nodes/r/<room>` shows Node's `/r/<room>` (`lib/node-bridge.ts`). */
export default function NodesPathPage() {
  return <NodesRoute />;
}
