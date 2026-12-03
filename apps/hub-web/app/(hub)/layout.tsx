"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { VerificationBanner } from "@/components/verification-banner";
import { createPortal } from "react-dom";
import { useModalFocus } from "@/lib/modal-focus";
import { X } from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { AssistantDock } from "@/components/assistant/assistant-dock";
import { LiveProvider } from "@/components/live";
import { PresenceHost } from "@/components/sharing/presence-host";
import { FollowHost } from "@/components/sharing/people";
import { CommandPalette, ShortcutSheet } from "@/components/shell/command-palette";
import { ContextMenuHost } from "@/components/context-menu/context-menu";
import { QuickCapture } from "@/components/shell/quick-capture";
import { ShortcutsHost } from "@/components/shell/shortcuts-host";
import { Notifier } from "@/components/shell/notifier";
import { PeekProvider, usePeek, useResizablePeek } from "@/components/shell/peek";
import { toggleSidebarRail } from "@/lib/sidebar-rail";
import { desktopExport } from "@/lib/desktop-export";
import { SeasonBanner } from "@/components/shell/season-banner";
import { PagesPanel } from "@/components/pages/pages-panel";
import { APPEARANCE_KEY, DEFAULT_APPEARANCE, publishAppearance, usePersistentState } from "@/lib/prefs";
import type { AppearanceSettings } from "@ensemble/shared-types";
import { Sidebar } from "@/components/shell/sidebar";
import { SearchLanding } from "@/components/shell/search-match";
import { TopBar } from "@/components/shell/topbar";
import { FeatureGate } from "@/components/features/gate";
import { FeatureTour } from "@/components/features/tour";
import dynamic from "next/dynamic";
import "@/components/calendar/agenda.css";
import "@/components/desk/desk.css";
import "@/components/shell/workspace-shelf.css";
import "@/components/nodes/nodes.css";
import "@/components/onboarding/tour.css";
import "@/components/assistant/assistant-work.css";
import "@/components/history/version-history.css";
import { CelebrateHost } from "@/components/motion/celebrate";
import { Splash } from "@/components/motion/skeletons";
import { ModalScope, Skeleton, cx } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { FailureScreen } from "@/components/load-error";
import { loadFailureKind } from "@/lib/load-failure";
import { clearBrowserTabSession } from "@/lib/tab-session";
import { switchSpace } from "@/lib/spaces";
import { ShellLabelsProvider } from "@/lib/shell-labels";
import { InteractionTracker, useTrackOpen } from "@/lib/telemetry";
import { ActivePlaceGate } from "@/components/active-place-gate";
import { useNodesTab } from "@/components/nodes/node-shelf";
import { NodesBoundary } from "@/components/nodes/nodes-states";
import { isNodesPath } from "@/lib/node-bridge";
import { peekPanel, warmPeek } from "@/lib/warm";

const OnboardingTour = dynamic(() => import("@/components/onboarding/guided-tour").then((module) => module.OnboardingTour), { ssr: false });
const NodeFrameHost = dynamic(() => import("@/components/nodes/node-frame-host"), { ssr: false });

/**
 * The Nodes tab's frame (components/nodes/node-frame-host.tsx): mounted the first time a `/nodes` page opens,
 * then kept, hidden, on every other tab; gone with the account or space it opened in. While a `/nodes` page
 * shows, the sidebar folds to its rail, as on the Agents tab (`data-code-panel`, lib/sidebar-rail.ts).
 */
function NodesSlot() {
  const pathname = usePathname();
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

function MobileNavigation({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useModalFocus(ref, true, onClose);
  return createPortal(
    <ModalScope.Provider value="mobile-navigation">
    <div ref={ref} data-modal-layer="mobile-navigation" role="dialog" aria-modal="true" aria-label="Navigation" tabIndex={-1}
      className="fixed inset-0 z-[70] bg-black/45" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="relative h-full w-fit shadow-pop" onClick={(event) => { if ((event.target as HTMLElement).closest("a[href]")) onClose(); }}>
        <button type="button" className="icon-btn absolute right-2 top-4 z-10" aria-label="Close menu" onClick={onClose}><X size={16} /></button>
        <Sidebar mobile />
      </div>
    </div>
    </ModalScope.Provider>, document.body,
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [drawer, setDrawer] = useState(false);
  const [pagesOpen, setPagesOpen] = useState(() => pathname.startsWith("/pages"));
  const [appearance] = usePersistentState<AppearanceSettings>(APPEARANCE_KEY, DEFAULT_APPEARANCE);
  const panelSide = appearance.pagesPanelSide;
  useEffect(() => {
    const root = document.documentElement;
    if (pagesOpen) root.dataset.pagesPanel = panelSide;
    else delete root.dataset.pagesPanel;
    return () => { delete root.dataset.pagesPanel; };
  }, [pagesOpen, panelSide]);
  // On a phone the /pages list is Pages, full screen; the panel would only cover most of it.
  useEffect(() => {
    const open = () => { setDrawer(false); if (!window.matchMedia("(max-width: 767px)").matches) setPagesOpen(true); };
    window.addEventListener("ensemble:pages-open", open);
    return () => window.removeEventListener("ensemble:pages-open", open);
  }, []);
  useEffect(() => { setPagesOpen(!window.matchMedia("(max-width: 767px)").matches && pathname.startsWith("/pages")); }, [pathname]);
  const pagesPanel = pagesOpen ? <PagesPanel side={panelSide} onClose={() => setPagesOpen(false)} onSide={() => {
    const next = { ...appearance, pagesPanelSide: panelSide === "left" ? "right" as const : "left" as const };
    publishAppearance(next);
    void api.saveSettings({ appearance: { pagesPanelSide: next.pagesPanelSide } }).catch(() => undefined);
  }} /> : null;
  const [Peek, setPeek] = useState<typeof peekPanel>(() => peekPanel);
  const [palette, setPalette] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [shortcuts, setShortcuts] = useState(false);
  const [capture, setCapture] = useState(false);
  useTrackOpen("palette.open", palette);
  useTrackOpen("shortcuts.open", shortcuts);
  useTrackOpen("capture.open", capture);
  useTrackOpen("nav.drawer.open", drawer);
  useTrackOpen("pages.panel.open", pagesOpen);
  const { peekId, kind, fullscreen } = usePeek();
  const area = useRef<HTMLDivElement>(null);
  const { width, dragging, onPointerDown, onKeyDown, reset, min, max } = useResizablePeek(area);
  const peeking = Boolean(peekId);

  useEffect(() => { setDrawer(false); }, [pathname]);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 768px)");
    const close = () => { if (query.matches) setDrawer(false); };
    query.addEventListener("change", close);
    return () => query.removeEventListener("change", close);
  }, []);

  useEffect(() => {
    if (!peekId || Peek) return;
    let live = true;
    void warmPeek().then(() => {
      if (live && peekPanel) setPeek(() => peekPanel);
    });
    return () => {
      live = false;
    };
  }, [peekId, Peek]);

  useEffect(() => {
    const openPalette = (event: Event) => {
      if (!desktopExport()) setDrawer(false);
      const query = (event as CustomEvent<{ query?: string } | null>).detail?.query;
      setPaletteQuery(typeof query === "string" ? query.slice(0, 200) : "");
      setPalette(true);
    };
    const openCapture = () => setCapture(true);
    const openHelp = () => setShortcuts(true);
    window.addEventListener("ensemble:palette", openPalette);
    window.addEventListener("ensemble:ask", openPalette);
    window.addEventListener("ensemble:capture", openCapture);
    window.addEventListener("ensemble:help", openHelp);
    const closeNavigation = () => setDrawer(false);
    window.addEventListener("ensemble:close-navigation", closeNavigation);
    return () => {
      window.removeEventListener("ensemble:palette", openPalette);
      window.removeEventListener("ensemble:ask", openPalette);
      window.removeEventListener("ensemble:capture", openCapture);
      window.removeEventListener("ensemble:help", openHelp);
      window.removeEventListener("ensemble:close-navigation", closeNavigation);
    };
  }, []);

  // Signup and a new space are full-screen: no sidebar, top bar, or assistant.
  if (pathname === "/start" || pathname === "/spaces/new") {
    return (
      <div className="h-screen overflow-y-auto bg-bg" data-focused-frame>
        <FeatureGate>{children}</FeatureGate>
      </div>
    );
  }

  return (
    <div className="frame-clip flex h-dvh bg-bg">
      <a
        href="#main-content"
        onClick={(event) => {
          // Settings and Code read the address hash as a section, so focus without writing one.
          event.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-2 focus:z-[90] focus:rounded-lg focus:border focus:border-line-strong focus:bg-panel focus:px-3 focus:py-1.5 focus:text-[13px] focus:font-medium focus:text-ink focus:shadow-pop"
      >
        Skip to content
      </a>
      <SearchLanding />
      <div className="main-sidebar-slot h-full shrink-0 max-md:hidden">
        <Sidebar />
      </div>
      {pagesOpen && panelSide === "left" ? pagesPanel : null}
      {drawer ? <MobileNavigation onClose={() => setDrawer(false)} /> : null}
      <div ref={area} className="relative flex min-w-0 flex-1">
        <div className={cx("relative flex min-w-0 flex-1 flex-col", peeking && fullscreen && "hidden")}>
          <TopBar
            drawerOpen={drawer}
            onToggleSidebar={() => {
              if (window.matchMedia("(max-width: 767px)").matches) setDrawer((open) => !open);
              else toggleSidebarRail();
            }}
          />
          <SeasonBanner />
          <VerificationBanner />
          <main id="main-content" tabIndex={-1} data-theme-canvas className="relative min-h-0 min-w-0 flex-1 overflow-y-auto focus:outline-none">
            <FeatureGate>{children}</FeatureGate>
            <NodesSlot />
          </main>
          <AssistantDock />
        </div>
        {peeking ? (
          <div
            className={cx("task-peek absolute inset-y-0 right-0 z-30 flex border-l border-line bg-bg shadow-pop max-md:!w-full", fullscreen && "is-full")}
          >
            {fullscreen ? null : (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Page width"
                aria-valuemin={min}
                aria-valuemax={max}
                aria-valuenow={width}
                data-page-width={width}
                tabIndex={0}
                title="Drag to resize. Arrow keys nudge. Double-click resets."
                onPointerDown={onPointerDown}
                onKeyDown={onKeyDown}
                onDoubleClick={reset}
                className="page-resize group relative z-40 w-2.5 shrink-0 cursor-col-resize touch-none"
              >
                <div
                  data-resize-line=""
                  className={cx(
                    "pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2",
                    dragging ? "bg-accent" : "bg-transparent group-hover:bg-line-strong group-focus-visible:bg-accent/80",
                  )}
                />
              </div>
            )}
            <div className="min-w-0 flex-1">
              {Peek ? (
                <Peek id={peekId!} kind={kind} />
              ) : (
                <div className="p-4">
                  <Skeleton className="h-8 w-48" />
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>
      {pagesOpen && panelSide === "right" ? pagesPanel : null}
      <ShortcutsHost
        onPalette={() => setPalette((value) => !value)}
        onHelp={() => setShortcuts((value) => !value)}
        onCapture={() => setCapture(true)}
        onAsk={() => window.dispatchEvent(new CustomEvent("ensemble:ask"))}
      />
      <CommandPalette open={palette} initialQuery={paletteQuery} onClose={() => setPalette(false)} />
      <ContextMenuHost />
      <ShortcutSheet open={shortcuts} onClose={() => setShortcuts(false)} />
      <QuickCapture open={capture} onClose={() => setCapture(false)} />
      <FeatureTour />
      <OnboardingTour />
    </div>
  );
}

/** The owner's own surfaces: never shown in a space someone shared with you. */
const OWNER_ONLY_PAGES = ["/today", "/metrics", "/connect", "/marketplace", "/trash", "/start", "/welcome", "/nodes"];

/** Renders immediately. A 401 on the shell query sends the browser to /login. */
function AuthGate({ children }: { children: React.ReactNode }) {
  const client = useQueryClient();
  const shell = useQuery({
    queryKey: ["shell"],
    queryFn: api.shell,
    staleTime: 30_000,
  });
  useEffect(() => {
    if (!shell.data) return;
    // The shell's user has no profile: keep the one /api/auth/me already loaded.
    const known = client.getQueryData<{ user?: { profile?: unknown } }>(["me"]);
    client.setQueryData(["me"], {
      user: { ...shell.data.user, ...(known?.user?.profile ? { profile: known.user.profile } : {}) },
      via: shell.data.via,
      modules: shell.data.modules,
      verificationRequired: shell.data.verificationRequired,
    });
  }, [client, shell.data]);
  const pathname = usePathname();
  const unauthorized = shell.error instanceof ApiError && shell.error.status === 401;
  useEffect(() => {
    if (unauthorized) {
      clearBrowserTabSession();
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    }
  }, [unauthorized]);
  // A link that names a space (a notification from a shared space): open that space first.
  const spaceId = shell.data?.space?.id;
  useEffect(() => {
    if (!spaceId) return;
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get("openSpace");
    if (!wanted) return;
    params.delete("openSpace");
    if (wanted === spaceId) {
      window.history.replaceState(null, "", `${pathname}${params.toString() ? `?${params.toString()}` : ""}`);
      return;
    }
    const rest = params.toString();
    void switchSpace(wanted, `${pathname}${rest ? `?${rest}` : ""}`).catch(() => undefined);
  }, [spaceId, pathname]);
  // In a space shared with you, the owner's private pages are not there: the board is home.
  const guest = Boolean(shell.data?.space?.shared);
  useEffect(() => {
    if (guest && OWNER_ONLY_PAGES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
      window.location.replace("/board");
    }
  }, [guest, pathname]);
  useEffect(() => {
    if (shell.data && shell.data.onboardingComplete === false && pathname !== "/start") {
      window.location.href = "/start";
    }
  }, [shell.data, pathname]);
  if (unauthorized) return null;
  const trouble = shell.isError || shell.failureCount > 0;
  // A 500 is the server failing, not the network: say so, and let the person retry.
  const serverError = trouble && loadFailureKind(shell.error ?? shell.failureReason) === "server";
  if (trouble && !shell.data) return <FailureScreen error={shell.error ?? shell.failureReason} what="your workspace" onRetry={() => void shell.refetch()} retrying={shell.isFetching} />;
  return (
    <>
      <Splash active={shell.isLoading && !shell.data && !trouble} />
      <ShellLabelsProvider labels={shell.data?.labels}>{children}</ShellLabelsProvider>
      {/* After the page in the DOM, so Skip to content stays the first stop for Tab. */}
      {trouble ? (
        <div role="status" className="fixed left-1/2 top-3 z-[80] flex -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-panel px-3 py-1.5 text-[13px] text-ink shadow-pop" data-motion-slot="net.connection" data-state={serverError ? "server-error" : "reconnecting"}>
          {serverError ? (
            <>
              Ensemble is temporarily unavailable.
              <button type="button" className="font-medium text-accent hover:underline disabled:opacity-60" disabled={shell.isFetching} onClick={() => void shell.refetch()}>
                {shell.isFetching ? "Retrying…" : "Retry"}
              </button>
            </>
          ) : (
            "Reconnecting to Ensemble…"
          )}
        </div>
      ) : null}
      {shell.data ? <CelebrateHost /> : null}
    </>
  );
}

export default function HubLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <ActivePlaceGate>
      <AuthGate>
        <LiveProvider>
          <InteractionTracker />
          <Notifier />
          <PresenceHost />
          <FollowHost />
          <PeekProvider>
            <Frame>{children}</Frame>
          </PeekProvider>
        </LiveProvider>
      </AuthGate>
      </ActivePlaceGate>
    </Suspense>
  );
}
