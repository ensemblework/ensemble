"use client";

/**
 * What the desktop app's window asks of the Hub it shows (docs/DESKTOP.md §3.1), as `window.__ENSEMBLE_HUB__`, only
 * inside the app. The app calls it with `eval` and falls back when it is missing (an older Hub): `openNode` shows a
 * Node page in the Nodes tab through the Hub's own router, so an open peek, an assistant draft and the Node frame stay
 * (the fallback reloads the page); `downloaded` says a file was saved (the fallback is a system notification);
 * `zoomed` shows the window's new zoom level for a moment (the fallback is a small label the app draws itself);
 * `openSettings` opens a Settings section the app's tray names (the fallback loads its address).
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { hubAddressFor, nodePath } from "@/lib/node-bridge";
import { appPlatform, inAccountApp, inLocalApp, revealDownload } from "@/lib/native-app";
import { emitToast, type ToastOptions } from "@/lib/toast-bus";
import { publishZoom } from "@/lib/app-zoom";

export type DesktopHub = {
  version: 1;
  /** A Node page (`/r/abc?x=1#m-2`, Node's own path) in the Nodes tab; false when it is not one or the tab is not here. */
  openNode: (path: unknown) => boolean;
  /** A file the app saved (`id` for its Show button), or could not save; `name` may be unknown. */
  downloaded: (file: unknown) => boolean;
  /** The window's zoom changed (or stayed at a bound): the level, in percent. */
  zoomed: (level: unknown) => boolean;
  /** The tray's Settings item: Settings › Account › Keep awake, the one section it may name. */
  openSettings: (section: unknown) => boolean;
};

/** The Settings sections the app may open, and where each is. */
const APP_SETTINGS: Readonly<Record<string, string>> = { "keep-awake": "/settings?tab=account#keep-awake" };

type Where = { pathname: string; search: string; hash: string };
type Hooks = { push: (href: string) => void; where: () => Where; nodes: boolean; toast: (text: string, options?: ToastOptions) => void; reveal: (id: number) => Promise<"shown" | "missing" | "failed">; platform: string | null; zoom: (level: number) => void };

const MAX_NAME = 255;

/** The hook's rules, without the window: tested in `desktop-host.test.tsx`. */
export function desktopHub(hooks: Hooks): DesktopHub {
  return {
    version: 1,
    openNode(path) {
      const page = hooks.nodes ? nodePath(path) : null;
      if (!page) return false;
      const here = hooks.where();
      const target = hubAddressFor(page, here.search);
      if (target !== `${here.pathname}${here.search}${here.hash}`) hooks.push(target);
      return true;
    },
    downloaded(file) {
      if (!file || typeof file !== "object") return false;
      const row = file as Record<string, unknown>;
      if (typeof row.ok !== "boolean") return false;
      const name = typeof row.name === "string" ? row.name.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, MAX_NAME) : "";
      const folder = typeof row.folder === "string" && row.folder ? row.folder.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, MAX_NAME) : "Downloads";
      if (!row.ok) {
        hooks.toast(name ? `Could not save ${name}` : "Could not save the file", { tone: "error" });
        return true;
      }
      const id = name && typeof row.id === "number" && Number.isInteger(row.id) && row.id > 0 ? row.id : null;
      const label = hooks.platform === "macos" ? "Show in Finder" : "Show in folder";
      // A file moved, renamed or deleted since cannot be shown: say so rather than do nothing.
      const show = (id: number) => void hooks.reveal(id).then((result) => {
        if (result === "missing") hooks.toast(`Could not find ${name}`, { tone: "error" });
        else if (result === "failed") hooks.toast(`Could not show ${name}`, { tone: "error" });
      });
      hooks.toast(name ? `Saved ${name} to ${folder}` : `Saved a file to ${folder}`, { tone: "ok", ...(id !== null ? { action: { label, run: () => show(id) } } : {}) });
      return true;
    },
    zoomed(level) {
      const shown = publishZoom(level);
      if (shown === null) return false;
      hooks.zoom(shown);
      return true;
    },
    openSettings(section) {
      const target = typeof section === "string" && Object.hasOwn(APP_SETTINGS, section) ? APP_SETTINGS[section]! : null;
      if (!target) return false;
      hooks.push(target);
      return true;
    },
  };
}

type HubWindow = Window & { __ENSEMBLE_HUB__?: DesktopHub };

/** Registers `__ENSEMBLE_HUB__` while the signed-in Hub shows in the desktop app's window, and shows its zoom level. */
export function DesktopHost() {
  const router = useRouter();
  const [zoom, setZoom] = useState<{ level: number; at: number } | null>(null);
  const hide = useRef<number | undefined>(undefined);
  useEffect(() => {
    const account = inAccountApp();
    if (!account && !inLocalApp()) return;
    const hub = desktopHub({
      push: (href) => router.push(href),
      where: () => ({ pathname: window.location.pathname, search: window.location.search, hash: window.location.hash }),
      nodes: account,
      toast: emitToast,
      reveal: revealDownload,
      platform: appPlatform(),
      zoom: (level) => {
        setZoom({ level, at: Date.now() });
        window.clearTimeout(hide.current);
        hide.current = window.setTimeout(() => setZoom(null), 1200);
      },
    });
    const target = window as HubWindow;
    target.__ENSEMBLE_HUB__ = hub;
    return () => {
      window.clearTimeout(hide.current);
      if (target.__ENSEMBLE_HUB__ === hub) delete target.__ENSEMBLE_HUB__;
    };
  }, [router]);
  return zoom ? <ZoomLevel key={zoom.at} level={zoom.level} /> : null;
}

/**
 * The window's zoom for a moment after it changes: a small label under the top bar, centred. It keeps one size at every
 * level (scaled by 1 / zoom), as a browser's zoom bubble does, so 50% is as readable as 200%.
 */
export function ZoomLevel({ level }: { level: number }) {
  return (
    <div role="status" aria-live="polite" className="zoom-level pointer-events-none fixed left-1/2 z-[2400] rounded-full border border-line bg-raised px-3 py-1.5 text-[13px] font-semibold tabular-nums text-ink shadow-pop" style={{ top: "calc(var(--titlebar-h, 44px) + 12px)", transform: `translateX(-50%) scale(${(100 / level).toFixed(4)})`, transformOrigin: "top center" }}>
      <span className="sr-only">Zoom </span>{level}%
    </div>
  );
}
