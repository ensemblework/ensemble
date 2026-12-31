"use client";

/**
 * The Nodes tab's native view (beta, lib/nodes-native.ts): Ensemble Node's own pages drawn in the Hub's page, from
 * apps/node-web/native, where the frame host (node-frame-host.tsx) would show Node's site in an iframe. The same
 * bridge contract, as direct calls: the Hub's address is Node's page (`/nodes/r/abc` is `/r/abc`, Settings › Nodes
 * is `/settings`), a move in Node moves the Hub's address, and Node's `open`, `navigated` and `attention` do what
 * they do for the frame. Mounted only while it shows, so none of Node's shortcuts listen on another tab; Node's
 * data stays cached in between.
 */
import dynamic from "next/dynamic";
import { useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { GuestMessage, HostMessage, NodeNativeAppProps, SurfaceColors } from "@node/native/node-app";
import { changeAppZoom } from "@/lib/app-zoom";
import { guestOrigin, guestPathFor, hubAddressFor, isNodesPath, NODE_HOME, nodesTitle, openTarget, surfaceColors, themeMode, type ThemeMode } from "@/lib/node-bridge";
import { onCompose, takeCompose } from "@/lib/node-compose";
import { setNodesTitle } from "@/lib/node-title";
import { setNodeAttention, useNodesTab } from "./node-shelf";
import { NodesSkeleton } from "./nodes-states";

const NodeNativeApp = dynamic<NodeNativeAppProps>(() => import("@node/native/node-app"), { ssr: false, loading: () => <NodesSkeleton /> });

const hashNow = () => (typeof window === "undefined" ? "" : window.location.hash);

export default function NodeNativeHost({ active, style }: { active: boolean; style?: CSSProperties }) {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const search = useSearchParams()?.toString() ?? "";
  const client = useQueryClient();
  const { shelf } = useNodesTab();
  const [hash, setHash] = useState(hashNow);
  const [mode, setMode] = useState<ThemeMode>(() => (typeof document === "undefined" ? "dark" : themeMode(document.documentElement)));
  const [colors, setColors] = useState<SurfaceColors | null>(null);
  const deliver = useRef<((message: HostMessage) => void) | null>(null);
  const hubTitle = useRef<string | null>(null);
  // The Node page the tab last showed: back on `/nodes` by its plain address, the chats are where they were.
  const last = useRef(NODE_HOME);

  const addressed = guestPathFor(pathname, search ? `?${search}` : "", hash);
  const onPlainNodes = pathname === "/nodes" && !search && !hash;
  const path = onPlainNodes ? last.current : (addressed ?? last.current);
  if (active && isNodesPath(pathname)) last.current = path;

  useEffect(() => {
    const changed = () => setHash(hashNow());
    window.addEventListener("hashchange", changed);
    window.addEventListener("popstate", changed);
    return () => {
      window.removeEventListener("hashchange", changed);
      window.removeEventListener("popstate", changed);
    };
  }, []);
  // Next's router writes the address after the render that asked: the hash is read again once it has.
  useEffect(() => setHash(hashNow()), [pathname, search]);

  // The Hub's light or dark and, for Node's Settings and Routines inside the Hub's own, its colours.
  useEffect(() => {
    const read = () => {
      setMode(themeMode(document.documentElement));
      try {
        setColors(surfaceColors());
      } catch {
        setColors(null);
      }
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-color-theme", "style"] });
    window.addEventListener("ensemble:pref", read);
    return () => {
      observer.disconnect();
      window.removeEventListener("ensemble:pref", read);
    };
  }, []);

  const navigate = useCallback<NodeNativeAppProps["navigate"]>((guest, { replace, scroll }) => {
    const target = hubAddressFor(guest, window.location.search);
    const url = new URL(target, window.location.origin);
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` === target) return;
    if (replace) router.replace(target, scroll === undefined ? undefined : { scroll });
    else router.push(target, scroll === undefined ? undefined : { scroll });
    setHash(url.hash);
  }, [router]);

  // A draft Ask a node started for the chat Node now shows (lib/node-compose.ts): handed over once, as it opens.
  const compose = useCallback(() => {
    const due = takeCompose(path);
    if (due && deliver.current) deliver.current({ type: "compose", roomId: due.roomId, text: due.text });
  }, [path]);
  useEffect(() => compose(), [compose]);
  useEffect(() => onCompose(compose), [compose]);

  const onMessage = useCallback((message: GuestMessage) => {
    switch (message.type) {
      case "navigated":
        if (!isNodesPath(window.location.pathname)) return;
        hubTitle.current ??= document.title;
        document.title = nodesTitle(message.title);
        setNodesTitle(message.title ?? null);
        return;
      case "open": {
        const target = openTarget(message.path, window.location.origin);
        if (target?.in === "hub") router.push(target.path);
        else if (target) window.open(target.url, "_blank", "noopener");
        return;
      }
      case "attention":
        setNodeAttention(client, message);
        return;
      case "assistant-conversation":
        window.dispatchEvent(new window.CustomEvent("ensemble:assistant-open-conversation", { detail: { id: message.id } }));
        return;
      case "signed-out":
        void client.refetchQueries({ queryKey: ["shell"] });
        return;
      case "zoom":
        void changeAppZoom(message.change);
        return;
      default:
        return;
    }
  }, [client, router]);

  // Leaving the tab: the Hub's own title again.
  useEffect(() => {
    if (active && isNodesPath(pathname)) return;
    if (hubTitle.current !== null) document.title = hubTitle.current;
    hubTitle.current = null;
    setNodesTitle(null);
  }, [active, pathname]);

  const standalone = guestOrigin(shelf.data?.nodeUrl);
  const connect = useCallback((send: ((message: HostMessage) => void) | null) => {
    deliver.current = send;
    if (send) compose();
  }, [compose]);

  return (
    <div className="nodes-host nodes-native" hidden={!active} style={style}>
      {active ? (
        <NodeNativeApp
          path={path}
          navigate={navigate}
          onMessage={onMessage}
          href={(guest) => hubAddressFor(guest, "")}
          mode={mode}
          colors={colors}
          sharedSurfaces
          standalone={standalone}
          connect={connect}
          className="nodes-native-root"
        />
      ) : null}
    </div>
  );
}
