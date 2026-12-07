"use client";

/**
 * The desktop app's window zoom (docs/DESKTOP.md §3.1), 50% to 200% in the browsers' steps. The app picks the level;
 * a page only asks for a step in or out, or 100% again (`zoom` in src-tauri), and hears the level back. Browsers and
 * desktop builds without it see nothing: `appZoomSupported` is false there.
 */
import { useSyncExternalStore } from "react";
import { inAccountApp, inLocalApp } from "./native-app";

export type ZoomChange = "in" | "out" | "reset";
export const ZOOM_MIN = 50;
export const ZOOM_MAX = 200;
export const ZOOM_DEFAULT = 100;

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
type ZoomWindow = Window & { __ENSEMBLE_DESKTOP__?: { zoom?: unknown }; __TAURI__?: { core?: { invoke?: Invoke } } };

function invoker(): Invoke | null {
  if (typeof window === "undefined") return null;
  const invoke = (window as ZoomWindow).__TAURI__?.core?.invoke;
  return typeof invoke === "function" ? invoke : null;
}

/** The app's window can zoom: the app says its level in `__ENSEMBLE_DESKTOP__.zoom` (desktop 0.9.19 and later). */
export function appZoomSupported(): boolean {
  if (typeof window === "undefined" || !invoker() || (!inAccountApp() && !inLocalApp())) return false;
  return typeof (window as ZoomWindow).__ENSEMBLE_DESKTOP__?.zoom === "number";
}

/** A level the app reported, as a whole percent within the bounds, or null. */
export function zoomLevel(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= ZOOM_MIN && value <= ZOOM_MAX ? value : null;
}

let current: number | null = null;
const listeners = new Set<() => void>();

/** The level as the app last reported it (its own shortcut, the View menu, a page's control). */
export function publishZoom(value: unknown): number | null {
  const level = zoomLevel(value);
  if (level === null || level === current) return level;
  current = level;
  for (const listener of listeners) listener();
  return level;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAppZoom(): number | null {
  return useSyncExternalStore(subscribe, () => current, () => null);
}

/** One step in or out, or 100% again; `current` only reads the level. Returns the level, or null outside the app. */
export async function changeAppZoom(change: ZoomChange | "current"): Promise<number | null> {
  const invoke = invoker();
  if (!invoke || !appZoomSupported()) return null;
  try {
    return publishZoom(await invoke<number>("zoom", { change }));
  } catch {
    return null;
  }
}

/** The zoom shortcut as this computer writes it: ⌘ on a Mac, Ctrl elsewhere. */
export function zoomModifier(platform: string | null): string {
  return platform === "macos" ? "⌘" : "Ctrl";
}
