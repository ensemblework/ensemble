"use client";

/**
 * Where the Nodes tab's frame lives (components/nodes/node-frame-host.tsx): mounted the first time a `/nodes` page
 * opens, then kept, hidden, on every other tab; gone with the account or space it opened in. While a `/nodes` page
 * shows, the sidebar folds to its rail, as on the Agents tab (`data-code-panel`, lib/sidebar-rail.ts).
 */
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { desktopExport } from "@/lib/desktop-export";
import { isNodesPath } from "@/lib/node-bridge";
import { useNodesTab } from "./node-shelf";
import { NodesBoundary } from "./nodes-states";

const NodeFrameHost = dynamic(() => import("./node-frame-host"), { ssr: false });

export function NodesSlot() {
  const pathname = usePathname() ?? "";
  const onNodes = isNodesPath(pathname);
  const { offered, account } = useNodesTab();
  const [opened, setOpened] = useState<string | null>(null);
  useEffect(() => {
    if (onNodes && offered && account) setOpened(account);
  }, [onNodes, offered, account]);
  useEffect(() => {
    if (!onNodes || desktopExport()) return;
    const root = document.documentElement;
    delete root.dataset.sidebarHover;
    root.dataset.codePanel = "open";
    return () => {
      delete root.dataset.codePanel;
    };
  }, [onNodes]);
  if (!offered || !opened || opened !== account) return null;
  return (
    <NodesBoundary key={opened} active={onNodes}>
      <NodeFrameHost active={onNodes} />
    </NodesBoundary>
  );
}
