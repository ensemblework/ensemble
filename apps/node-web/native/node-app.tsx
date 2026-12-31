"use client";

/**
 * Ensemble Node drawn inside the Hub's own page, without a frame (issue #492): the Hub's Nodes tab mounts this when
 * its native view is on. The same pages, shell and bridge contract as the frame (lib/embed.ts): the Hub gives Node
 * its page and its light or dark, and hears Node's messages (`open`, `navigated`, `attention`) as direct calls.
 * Everything Node draws lives in one element, `#node-root`, which carries Node's own theme and styles
 * (native/native.css), so the Hub's and Node's never mix.
 */
import "@node/app/globals.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from "react";
import ChatPage from "@node/app/(app)/chat/page";
import RoomPage from "@node/app/(app)/r/[roomId]/page";
import NodePage from "@node/app/(app)/n/[nodeId]/page";
import CardPage from "@node/app/(app)/c/[cardId]/page";
import NewPage from "@node/app/(app)/new/page";
import SearchPage from "@node/app/(app)/search/page";
import SettingsPage from "@node/app/(app)/settings/page";
import RoutinesPage from "@node/app/(app)/routines/page";
import SessionsPage from "@node/app/(app)/sessions/page";
import ComputersPage from "@node/app/(app)/computers/page";
import ConnectionsPage from "@node/app/(app)/connections/page";
import RequestsPage from "@node/app/(app)/requests/page";
import { ActivePlaceGate } from "@node/components/active-place-gate";
import { AppearanceProvider } from "@node/components/appearance-provider";
import { EmbedLayer } from "@node/components/embed-bridge";
import { AppShell } from "@node/components/shell";
import { ApiError } from "@node/lib/api";
import { connectNativeHost } from "@node/lib/embed-client";
import type { GuestMessage, HostBody, SurfaceColors, ThemeMode } from "@node/lib/embed";
import { setNative } from "@node/lib/native";
import { APPEARANCE_STYLES } from "@node/lib/appearance";
import { NodeNavProvider, type NodeNav } from "@node/lib/nav";
import { matchNative, splitPath, type NativeRoute } from "./routes";

export type { GuestMessage, SurfaceColors, ThemeMode };
export type HostMessage = HostBody;

const NATIVE_APPEARANCE = APPEARANCE_STYLES.replaceAll(":root", "#node-root");

const PAGES: Record<NativeRoute, ComponentType> = {
  chat: ChatPage,
  room: RoomPage,
  node: NodePage,
  card: CardPage,
  new: NewPage,
  search: SearchPage,
  settings: SettingsPage,
  routines: RoutinesPage,
  sessions: SessionsPage,
  computers: ComputersPage,
  connections: ConnectionsPage,
  requests: RequestsPage,
};

/** One client for the whole Hub session: Node's data stays cached while the Hub shows another tab. */
let client: QueryClient | null = null;
function nodeClient(): QueryClient {
  client ??= new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: true,
        retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
      },
    },
  });
  return client;
}

export type NodeNativeAppProps = {
  /** Node's page with its query and hash (`/r/abc?x=1`), from the Hub's address. */
  path: string;
  /** Show another Node page: the Hub moves its own address (`replace`: no new history entry). */
  navigate: (path: string, options: { replace: boolean; scroll?: boolean }) => void;
  /** Node's messages to the Hub, as the frame would post them. */
  onMessage: (message: GuestMessage) => void;
  /** The Hub's address for a Node page, for links. */
  href: (path: string) => string;
  mode: ThemeMode;
  /** The Hub's colours, for Node's Settings and Routines inside the Hub's Settings. */
  colors: SurfaceColors | null;
  /** Node's Settings and Routines are drawn inside the Hub's own Settings and Routines. */
  sharedSurfaces: boolean;
  /** The standalone Node site, for Open in a new window. */
  standalone: string | null;
  /** Hands the Hub a way to send Node a message (a draft to `compose`), once Node is on the page. */
  connect?: (deliver: ((message: HostBody) => void) | null) => void;
  className?: string;
};

export default function NodeNativeApp(props: NodeNativeAppProps) {
  const root = useRef<HTMLDivElement>(null);
  const portal = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const channel = useRef<{ deliver: (message: HostBody) => void; disconnect: () => void } | null>(null);
  const [ready, setReady] = useState(false);

  // Before any of Node's own effects: its root, its page and its line to the Hub.
  useLayoutEffect(() => {
    if (!root.current || !portal.current) return;
    setNative({
      root: root.current,
      portal: portal.current,
      location: () => splitPath(latest.current.path),
      replace: (path) => latest.current.navigate(path, { replace: true, scroll: false }),
      standalone: latest.current.standalone,
    });
    const { mode, colors, sharedSurfaces } = latest.current;
    root.current.dataset.theme = mode;
    channel.current = connectNativeHost((message) => latest.current.onMessage(message), { mode, colors, sharedSurfaces, hostVisible: true });
    latest.current.connect?.(channel.current.deliver);
    setReady(true);
    return () => {
      latest.current.connect?.(null);
      channel.current?.disconnect();
      channel.current = null;
      setNative(null);
    };
  }, []);

  useEffect(() => {
    if (ready) channel.current?.deliver({ type: "theme", mode: props.mode });
  }, [ready, props.mode]);
  useEffect(() => {
    if (ready && props.colors) channel.current?.deliver({ type: "surface-theme", colors: props.colors });
  }, [ready, props.colors]);

  const { pathname, search } = splitPath(props.path);
  const { route, params } = matchNative(pathname);
  const nav = useMemo<NodeNav>(() => {
    const go = (href: string, replace: boolean, options?: { scroll?: boolean }) => latest.current.navigate(href, { replace, ...(options?.scroll === undefined ? {} : { scroll: options.scroll }) });
    return {
      pathname,
      search: new URLSearchParams(search) as NodeNav["search"],
      params,
      href: (path) => latest.current.href(path),
      router: {
        push: (href, options) => go(href, false, options),
        replace: (href, options) => go(href, true, options),
        back: () => window.history.back(),
        forward: () => window.history.forward(),
        refresh: () => undefined,
        prefetch: () => undefined,
      },
    };
    // `params` is derived from `pathname`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, search]);
  const Page = PAGES[route];

  return (
    <div ref={root} id="node-root" data-embed="ensemble" className={props.className}>
      {/* Node's palettes and accents (the site paints them in its <head>), on Node's root. */}
      <style dangerouslySetInnerHTML={{ __html: NATIVE_APPEARANCE }} />
      {ready ? (
        <QueryClientProvider client={nodeClient()}>
          <NodeNavProvider value={nav}>
            <AppearanceProvider>
              <ActivePlaceGate>
                <AppShell>
                  <Suspense fallback={null}>
                    <Page />
                  </Suspense>
                </AppShell>
              </ActivePlaceGate>
              <EmbedLayer />
            </AppearanceProvider>
          </NodeNavProvider>
        </QueryClientProvider>
      ) : null}
      <div ref={portal} data-node-portals />
    </div>
  );
}
