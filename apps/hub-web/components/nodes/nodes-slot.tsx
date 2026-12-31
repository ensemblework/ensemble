"use client";

/**
 * One Node frame (or, with the native view on, Node's own pages) for chats, the Node settings panel and shared
 * routines, kept hidden on other tabs;
 * gone with the account or space it opened in. While a `/nodes` page
 * shows, the sidebar folds to its rail, as on the Agents tab (`data-code-panel`, lib/sidebar-rail.ts).
 */
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useState, type CSSProperties } from "react";
import { desktopExport } from "@/lib/desktop-export";
import { isNodesPath } from "@/lib/node-bridge";
import { useNodesNative } from "@/lib/nodes-native";
import { useNodesTab } from "./node-shelf";
import { NodesBoundary } from "./nodes-states";
import { useNodeSurface } from "./node-surface";

const NodeFrameHost = dynamic(() => import("./node-frame-host"), { ssr: false });
// Node's own pages in the Hub's page, when the person turned the native view on (beta, lib/nodes-native.ts).
const NodeNativeHost = dynamic(() => import("./node-native-host"), { ssr: false });

export function NodesSlot() {
  const pathname = usePathname() ?? "";
  const onNodes = isNodesPath(pathname);
  const { target } = useNodeSurface();
  const active = onNodes || Boolean(target);
  const [bounds, setBounds] = useState<CSSProperties>();
  const { offered, account } = useNodesTab();
  const native = useNodesNative();
  const [opened, setOpened] = useState<string | null>(null);
  useEffect(() => {
    if (active && offered && account) setOpened(account);
  }, [active, offered, account]);
  useLayoutEffect(() => {
    if (!target || onNodes) {
      setBounds(undefined);
      return;
    }
    const main = target.closest("main");
    if (!main) return;
    const measure = () => {
      const box = target.getBoundingClientRect();
      const parent = main.getBoundingClientRect();
      setBounds({ inset: "auto", left: box.left - parent.left + main.scrollLeft, top: box.top - parent.top + main.scrollTop, width: box.width, height: box.height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    observer.observe(main);
    main.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      main.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [target, onNodes]);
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
    <NodesBoundary key={opened} active={active} style={onNodes ? undefined : bounds}>
      {native ? <NodeNativeHost active={active} style={onNodes ? undefined : bounds} /> : <NodeFrameHost active={active} style={onNodes ? undefined : bounds} />}
    </NodesBoundary>
  );
}
