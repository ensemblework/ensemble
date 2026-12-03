"use client";

/**
 * The Nodes tab's frame: Ensemble Node's site at `GUEST/<path>?embed=ensemble`, talking to the Hub only through
 * `postMessage` (lib/node-bridge.ts). The hub layout mounts it the first time a `/nodes` page opens and keeps
 * it, hidden, while the person is on other tabs, so coming back is instant and drafts, scroll and live state
 * survive. The frame's own Hub links come back as `open` and go through the Hub's router.
 */
import { useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  HELLO_TIMEOUT_MS,
  addressedPath,
  NODE_HOME,
  NODES_PATH,
  frameSrc,
  guestOrigin,
  guestPathFor,
  hostMessage,
  hubAddressFor,
  isNodesPath,
  nodesTitle,
  openTarget,
  readGuestMessage,
  standaloneUrl,
  themeMode,
  type GuestMessage,
  type HostMessage,
  type ThemeMode,
} from "@/lib/node-bridge";
import { setNodesTitle } from "@/lib/node-title";
import { setNodeAttention, useNodesTab } from "./node-shelf";
import { NodesFailed, NodesSkeleton } from "./nodes-states";

/** The Node page the Hub's own address names, or null outside `/nodes`. */
const addressed = () => guestPathFor(window.location.pathname, window.location.search, window.location.hash);
const hubAddress = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

export default function NodeFrameHost({ active }: { active: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const client = useQueryClient();
  const { shelf } = useNodesTab();
  const origin = guestOrigin(shelf.data?.nodeUrl);
  const frame = useRef<HTMLIFrameElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [src, setSrc] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [late, setLate] = useState(false);
  // The frame's page and title as it last said them; the page it was asked to load; whether it has said hello.
  const shown = useRef<{ path: string; title?: string }>({ path: NODE_HOME });
  const requested = useRef(NODE_HOME);
  const greeted = useRef(false);
  const visible = useRef(active);
  const mode = useRef<ThemeMode | null>(null);
  const hubTitle = useRef<string | null>(null);

  const send = (message: HostMessage) => {
    if (origin) frame.current?.contentWindow?.postMessage(hostMessage(message), origin);
  };

  /** The frame's page into the Hub's address (`/nodes<path>`, without the Hub's own query), the tab's title and the top bar. */
  const follow = (said: string, title?: string) => {
    // As the Hub's address names it (no Hub keys, Node's home as itself), so `sync` compares like with like.
    const path = addressedPath(said);
    shown.current = { path, title: title ?? (path === shown.current.path ? shown.current.title : undefined) };
    if (!visible.current) return;
    const target = hubAddressFor(path, window.location.search);
    if (hubAddress() !== target) window.history.replaceState(null, "", target);
    hubTitle.current ??= document.title;
    document.title = nodesTitle(shown.current.title);
    setNodesTitle(shown.current.title);
  };

  /**
   * The Hub's address names another Node page (a link into a chat, a message's `#m-<id>`): the frame goes there.
   * Only while the tab shows: a hidden frame is moved when it is shown again, so it never adds history out of sight.
   */
  const sync = () => {
    if (!visible.current || !greeted.current) return;
    const wanted = addressed();
    if (wanted && wanted !== shown.current.path) {
      shown.current = { path: wanted };
      send({ type: "navigate", path: wanted });
    }
  };

  const hear = (message: GuestMessage) => {
    switch (message.type) {
      // The frame says hello until it hears init (every 1.5 s, a few times), and again after a reload: each one is answered.
      case "hello": {
        const first = !greeted.current;
        greeted.current = true;
        setReady(true);
        setLate(false);
        mode.current = themeMode(document.documentElement);
        send({ type: "init", mode: mode.current });
        send({ type: "visible", visible: visible.current });
        // The Hub's address moved while the frame loaded (a link into another chat): go there, else stay where the frame is.
        const wanted = first && visible.current ? addressed() : null;
        if (wanted && wanted !== requested.current && wanted !== addressedPath(message.path)) {
          shown.current = { path: addressedPath(message.path) };
          sync();
        } else follow(message.path);
        return;
      }
      case "navigated":
        follow(message.path, message.title ?? "");
        return;
      case "open": {
        const target = openTarget(message.path, window.location.origin);
        if (target?.in === "hub") router.push(target.path);
        // The click in the frame still counts as the person's: a new tab opens.
        else if (target) window.open(target.url, "_blank", "noopener");
        return;
      }
      case "attention":
        setNodeAttention(client, message);
        return;
      case "signed-out":
        // The Hub's own session check: a 401 there signs this window out too (app/(hub)/layout.tsx).
        void client.refetchQueries({ queryKey: ["shell"] });
        return;
    }
  };
  // Listeners and effects below call the latest of these without subscribing again on every render.
  const latest = useRef({ send, follow, hear, sync });
  latest.current = { send, follow, hear, sync };

  // What to load: the Hub's own address under /nodes (a deep link), else the page the frame last showed.
  useEffect(() => {
    if (!origin) return;
    const start = addressed() ?? shown.current.path;
    requested.current = start;
    shown.current = { path: start };
    greeted.current = false;
    setReady(false);
    setLate(false);
    setSrc(frameSrc(origin, start, themeMode(document.documentElement)));
    const timer = window.setTimeout(() => setLate(!greeted.current), HELLO_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [origin, attempt]);

  useEffect(() => {
    if (!origin) return;
    const onMessage = (event: MessageEvent) => {
      const message = readGuestMessage(event, { origin, source: frame.current?.contentWindow ?? null });
      if (message) latest.current.hear(message);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [origin]);

  // The Hub's light or dark mode, again whenever it changes.
  useEffect(() => {
    const changed = () => {
      const next = themeMode(document.documentElement);
      if (!greeted.current || next === mode.current) return;
      mode.current = next;
      latest.current.send({ type: "theme", mode: next });
    };
    const observer = new MutationObserver(changed);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    window.addEventListener("ensemble:pref", changed);
    return () => {
      observer.disconnect();
      window.removeEventListener("ensemble:pref", changed);
    };
  }, []);

  // Shown or hidden, and links into the tab from elsewhere in the Hub (`/nodes/r/<room>`).
  useEffect(() => {
    const changed = active !== visible.current;
    const entering = active && changed;
    visible.current = active;
    const { send, follow, sync } = latest.current;
    if (greeted.current && changed) send({ type: "visible", visible: active });
    if (!active) {
      if (hubTitle.current !== null) document.title = hubTitle.current;
      hubTitle.current = null;
      setNodesTitle(null);
      return;
    }
    if (!greeted.current) return;
    const { pathname: path, search, hash } = window.location;
    // Back to the tab by its plain address: the page it showed, not Node's home.
    if (entering && path === NODES_PATH && !search && !hash) return follow(shown.current.path, shown.current.title);
    sync();
    if (entering) follow(shown.current.path, shown.current.title);
  }, [active, pathname]);

  // A move the pathname does not show: Back or Forward between messages, or a link to another message of the open
  // chat (`#m-<id>`). The router writes the address a moment after the click, so the click waits for it.
  useEffect(() => {
    let timer: number | undefined;
    const later = () => {
      window.clearTimeout(timer);
      const before = window.location.href;
      let tries = 0;
      const check = () => {
        if (window.location.href !== before) return latest.current.sync();
        if (++tries < 20) timer = window.setTimeout(check, 50);
      };
      timer = window.setTimeout(check, 0);
    };
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const url = new URL((link as HTMLAnchorElement).href, window.location.href);
      if (url.origin === window.location.origin && isNodesPath(url.pathname)) later();
    };
    const onHistory = () => window.setTimeout(() => latest.current.sync(), 0);
    // Where the browser reports every same-page move (the Navigation API), a router push without a click is seen too.
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onHistory);
    window.addEventListener("hashchange", onHistory);
    navigation?.addEventListener("currententrychange", onHistory);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onHistory);
      window.removeEventListener("hashchange", onHistory);
      navigation?.removeEventListener("currententrychange", onHistory);
    };
  }, []);

  useEffect(
    () => () => {
      if (hubTitle.current !== null) document.title = hubTitle.current;
      setNodesTitle(null);
    },
    [],
  );

  const failed = (late && !ready) || (!origin && shelf.isError);
  const retry = () => {
    if (!origin) void shelf.refetch();
    setAttempt((value) => value + 1);
  };
  return (
    <div className="nodes-host" hidden={!active}>
      {src ? (
        <iframe
          key={attempt}
          ref={frame}
          src={src}
          title="Ensemble Node"
          className="nodes-frame"
          data-ready={ready || undefined}
          // Defence in depth: Node may open new windows and download files, but never navigate the Hub's tab itself.
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"
          allow="clipboard-read; clipboard-write; fullscreen"
        />
      ) : null}
      {ready ? null : failed ? <NodesFailed onRetry={retry} standalone={origin ? standaloneUrl(origin, shown.current.path) : null} /> : <NodesSkeleton />}
    </div>
  );
}
