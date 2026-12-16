"use client";

/**
 * The shared Node frame: chats, Node settings and routines use one browser lease, with `postMessage`
 * as the only bridge to the Hub. Its Hub links return as `open` and go through the Hub's router.
 */
import { useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type CSSProperties } from "react";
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
  surfaceColors,
  themeMode,
  type GuestMessage,
  type HostMessage,
  type ThemeMode,
} from "@/lib/node-bridge";
import { inAccountApp } from "@/lib/native-app";
import { changeAppZoom } from "@/lib/app-zoom";
import { setNodesTitle } from "@/lib/node-title";
import { onCompose, takeCompose } from "@/lib/node-compose";
import { setNodeAttention, useNodesTab } from "./node-shelf";
import { NodesFailed, NodesSkeleton } from "./nodes-states";

/** The Node page the Hub's own address names, including its shared Settings and Routines surfaces. */
const addressed = () => guestPathFor(window.location.pathname, window.location.search, window.location.hash);
const hubAddress = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

export default function NodeFrameHost({ active, style }: { active: boolean; style?: CSSProperties }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? "";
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
  const chats = useRef<{ path: string; title?: string }>({ path: NODE_HOME });
  const navigating = useRef<string | null>(null);
  const navigationTimer = useRef<number | undefined>(undefined);
  const afterNavigation = useRef<() => void>(() => undefined);
  const requested = useRef(NODE_HOME);
  const greeted = useRef(false);
  const visible = useRef(active);
  const mode = useRef<ThemeMode | null>(null);
  const hubTitle = useRef<string | null>(null);

  const send = (message: HostMessage) => {
    if (origin) frame.current?.contentWindow?.postMessage(hostMessage(message), origin);
  };
  const sendSurfaceTheme = (path: string) => {
    if (path.startsWith("/settings") || path.startsWith("/routines")) send({ type: "surface-theme", colors: surfaceColors() });
  };
  const navigate = (path: string) => {
    navigating.current = path;
    setReady(false);
    setLate(false);
    window.clearTimeout(navigationTimer.current);
    navigationTimer.current = window.setTimeout(() => setLate(true), HELLO_TIMEOUT_MS);
    send({ type: "navigate", path });
    sendSurfaceTheme(path);
  };

  /** A draft Ask a node started for the chat the frame now shows (lib/node-compose.ts): sent once, as it opens. */
  const compose = () => {
    if (!greeted.current || navigating.current) return;
    const due = takeCompose(shown.current.path);
    if (due) send({ type: "compose", roomId: due.roomId, text: due.text });
  };

  /** The frame's page into the Hub's address (`/nodes<path>`, without the Hub's own query), the tab's title and the top bar. */
  const follow = (said: string, title?: string) => {
    // As the Hub's address names it (no Hub keys, Node's home as itself), so `sync` compares like with like.
    const path = addressedPath(said);
    if (navigating.current && path !== navigating.current) return;
    navigating.current = null;
    window.clearTimeout(navigationTimer.current);
    setReady(true);
    shown.current = { path, title: title ?? (path === shown.current.path ? shown.current.title : undefined) };
    compose();
    if (isNodesPath(new URL(hubAddressFor(path, ""), "https://hub.invalid").pathname)) chats.current = shown.current;
    if (!visible.current) return;
    const target = hubAddressFor(path, window.location.search);
    const targetPath = new URL(target, window.location.origin).pathname;
    if (window.location.pathname !== targetPath && !(isNodesPath(window.location.pathname) && isNodesPath(targetPath))) {
      router.replace(target);
      return;
    }
    if (hubAddress() !== target) window.history.replaceState(null, "", target);
    if (!isNodesPath(window.location.pathname)) return;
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
    if (wanted && wanted !== (navigating.current ?? shown.current.path)) navigate(wanted);
  };

  const hear = (message: GuestMessage) => {
    switch (message.type) {
      // The frame says hello until it hears init (every 1.5 s, a few times), and again after a reload: each one is answered.
      case "hello": {
        const first = !greeted.current;
        greeted.current = true;
        setLate(false);
        mode.current = themeMode(document.documentElement);
        send({ type: "init", mode: mode.current, sharedSurfaces: true, ...(inAccountApp() ? { host: "desktop" as const } : {}) });
        send({ type: "visible", visible: visible.current });
        sendSurfaceTheme(message.path);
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
        if (target?.in === "hub") {
          afterNavigation.current();
          router.push(target.path);
        }
        // The click in the frame still counts as the person's: a new tab opens.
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
        // The Hub's own session check: a 401 there signs this window out too (app/(hub)/layout.tsx).
        void client.refetchQueries({ queryKey: ["shell"] });
        return;
      case "zoom":
        // The desktop app's window zooms as a whole; outside it this does nothing.
        void changeAppZoom(message.change);
        return;
    }
  };
  // Listeners and effects below call the latest of these without subscribing again on every render.
  const latest = useRef({ send, follow, hear, sync, navigate, sendSurfaceTheme, compose });
  latest.current = { send, follow, hear, sync, navigate, sendSurfaceTheme, compose };

  // Asked while the frame already shows that chat (Ask a node from a peek over the tab): no navigation follows, so send it now.
  useEffect(() => onCompose(() => latest.current.compose()), []);

  // What to load: the Hub's own address under /nodes (a deep link), else the page the frame last showed.
  useEffect(() => {
    if (!origin) return;
    const start = addressed() ?? shown.current.path;
    requested.current = start;
    shown.current = { path: start };
    greeted.current = false;
    navigating.current = null;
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
      if (!greeted.current) return;
      if (next !== mode.current) {
        mode.current = next;
        latest.current.send({ type: "theme", mode: next });
      }
      latest.current.sendSurfaceTheme(shown.current.path);
    };
    const observer = new MutationObserver(changed);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-color-theme", "style"] });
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
    const { send, follow, sync, navigate } = latest.current;
    if (greeted.current && changed) send({ type: "visible", visible: active });
    if (!active || !isNodesPath(pathname ?? "")) {
      if (hubTitle.current !== null) document.title = hubTitle.current;
      hubTitle.current = null;
      setNodesTitle(null);
      if (!active) return;
    }
    if (!greeted.current) return;
    const { pathname: path, search, hash } = window.location;
    // Back to the tab by its plain address: the page it showed, not Node's home.
    if (path === NODES_PATH && !search && !hash) {
      if (shown.current.path !== chats.current.path) {
        window.history.replaceState(null, "", hubAddressFor(chats.current.path, ""));
        navigate(chats.current.path);
        return;
      }
      navigating.current = null;
      return follow(chats.current.path, chats.current.title);
    }
    sync();
    if (entering && !navigating.current) follow(shown.current.path, shown.current.title);
  }, [active, pathname, search]);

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
      if (url.origin === window.location.origin && guestPathFor(url.pathname, url.search, url.hash)) later();
    };
    const onHistory = () => window.setTimeout(() => latest.current.sync(), 0);
    afterNavigation.current = later;
    // Where the browser reports every same-page move (the Navigation API), a router push without a click is seen too.
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onHistory);
    window.addEventListener("hashchange", onHistory);
    navigation?.addEventListener("currententrychange", onHistory);
    return () => {
      window.clearTimeout(timer);
      afterNavigation.current = () => undefined;
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onHistory);
      window.removeEventListener("hashchange", onHistory);
      navigation?.removeEventListener("currententrychange", onHistory);
    };
  }, []);

  useEffect(
    () => () => {
      if (hubTitle.current !== null) document.title = hubTitle.current;
      window.clearTimeout(navigationTimer.current);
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
    <div className="nodes-host" hidden={!active} style={style}>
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
