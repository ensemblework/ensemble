"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppDoodle, type AppearanceSettings, type MotionTheme } from "@ensemble/shared-types";
import { colorTheme, colorThemeSurfaces } from "./color-themes";
import { accentChoice, resolveAccent } from "@/lib/accent";

const EVENT = "ensemble:pref";

function read<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

/**
 * UI state that survives reloads and stays in sync across tabs — sidebar
 * collapsed, peek width, graph layout. Server settings are for things that
 * matter to the agent; this is for things that only matter to this browser.
 */
export function usePersistentState<T>(key: string, fallback: T): [T, (value: T | ((prev: T) => T)) => void, boolean] {
  const [value, setValue] = useState<T>(fallback);
  const latest = useRef(value);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const load = () => {
      latest.current = storedPref(key, fallback, read(key, fallback));
      setValue(latest.current);
    };
    load();
    setReady(true);
    const onStorage = (event: StorageEvent) => {
      if (event.key === key) load();
    };
    const onLocal = (event: Event) => {
      if ((event as CustomEvent<string>).detail === key) load();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(EVENT, onLocal);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(EVENT, onLocal);
    };
    // fallback is intentionally not a dependency: callers pass literals
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const update = useCallback(
    (next: T | ((prev: T) => T)) => {
      // Other mounted controls subscribe synchronously; never notify them inside a render-phase state updater.
      const resolved = typeof next === "function" ? (next as (prev: T) => T)(latest.current) : next;
      latest.current = resolved;
      setValue(resolved);
      try {
        window.localStorage.setItem(key, JSON.stringify(resolved));
        window.dispatchEvent(new window.CustomEvent(EVENT, { detail: key }));
      } catch {
        // storage full or disabled
      }
    },
    [key],
  );

  return [value, update, ready];
}

/** Choices set in this tab when storage refuses them (private windows, full storage). */
const unsaved = new Map<string, unknown>();

/**
 * A stored choice that decides what is drawn first, such as a list's sort order. Unlike
 * `usePersistentState`, the first render after an in-app navigation already has the stored value, so
 * nothing is drawn in the default order and then moved. A page rendered on the server starts from
 * `fallback`, which React replaces right after hydration. `allowed` keeps an unexpected stored value out.
 */
export function useStoredChoice<T extends string | number | boolean>(key: string, fallback: T, allowed?: readonly T[]): [T, (value: T) => void] {
  const subscribe = useCallback((changed: () => void) => {
    const onStorage = (event: StorageEvent) => { if (event.key === key) changed(); };
    const onLocal = (event: Event) => { if ((event as CustomEvent<string>).detail === key) changed(); };
    window.addEventListener("storage", onStorage);
    window.addEventListener(EVENT, onLocal);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(EVENT, onLocal);
    };
  }, [key]);
  const snapshot = () => {
    const value = unsaved.has(key) ? unsaved.get(key) : read<unknown>(key, fallback);
    return typeof value === typeof fallback && (!allowed || allowed.includes(value as T)) ? (value as T) : fallback;
  };
  const value = useSyncExternalStore(subscribe, snapshot, () => fallback);
  const update = useCallback((next: T) => {
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
      unsaved.delete(key);
    } catch {
      unsaved.set(key, next);
    }
    window.dispatchEvent(new CustomEvent(EVENT, { detail: key }));
  }, [key]);
  return [value, update];
}

/** Shared appearance store for the Hub, native shell and fallback pages. */
export const APPEARANCE_KEY = "ensemble.appearance";

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: "dark",
  colorTheme: "ensemble",
  doodle: "theme",
  textScale: 100,
  font: "system",
  motion: "expressive",
  reduceMotion: false,
  sidebarAutoCollapse: false,
  pagesPanel: "right",
  contextMenu: true,
  accent: "gold",
  accentCustom: null,
};

export function resolveMotionTheme(_appearance: AppearanceSettings, _osReduce: boolean): MotionTheme {
  return "expressive";
}

/** Skip a server echo that would clobber an accent the user just picked. */
let accentWriteAt = 0;
export function markAccentWrite(): void {
  accentWriteAt = Date.now();
}
export function accentWriteIsFresh(): boolean {
  return Date.now() - accentWriteAt < 2500;
}

/** A partial `ensemble.appearance` blob must not drop fields the controls require. */
export function completeAppearance(value: Partial<AppearanceSettings> | null | undefined): AppearanceSettings {
  // A stored `pagesPanelSide` says "left" whether or not anyone chose it, so it is not read.
  const { pagesPanelSide: _unchosen, ...raw } = (value && typeof value === "object" ? value : {}) as Partial<AppearanceSettings> & { pagesPanelSide?: unknown };
  const textScale = typeof raw.textScale === "number" && Number.isFinite(raw.textScale) ? raw.textScale : DEFAULT_APPEARANCE.textScale;
  let palette = colorTheme(raw.colorTheme).id;
  if (typeof document !== "undefined") {
    try {
      const cookie = document.cookie.match(/(?:^|; )ensemble_color_theme=([^;]*)/);
      const [id, stamp] = decodeURIComponent(cookie?.[1] || "").split("@");
      const at = (raw as { accentAt?: number }).accentAt ?? 0;
      if (id && colorTheme(id).id === id && (!raw.colorTheme || Number(stamp) > at)) palette = colorTheme(id).id;
    } catch {}
  }
  const doodle = AppDoodle.safeParse(raw.doodle).success ? (raw.doodle as AppDoodle) : DEFAULT_APPEARANCE.doodle;
  return { ...DEFAULT_APPEARANCE, ...raw, colorTheme: palette, doodle, textScale, motion: "expressive" };
}

function storedPref<T>(key: string, _fallback: T, stored: T): T {
  if (key !== APPEARANCE_KEY) return stored;
  return completeAppearance(stored as Partial<AppearanceSettings>) as T;
}

export function readAppearance(): AppearanceSettings {
  if (typeof window === "undefined") return DEFAULT_APPEARANCE;
  return completeAppearance(read(APPEARANCE_KEY, {}));
}

export function publishAppearance(next: AppearanceSettings): void {
  const accentAt = Date.now();
  try {
    window.localStorage.setItem(APPEARANCE_KEY, JSON.stringify({ ...next, accentAt }));
    const custom = next.accentCustom;
    const value = custom && /^#[0-9a-fA-F]{6}$/.test(custom) ? `c:${custom}` : next.accent;
    document.cookie = `ensemble_accent=${encodeURIComponent(`${value}@${accentAt}`)}; Path=/; Max-Age=34560000; SameSite=Lax`;
    document.cookie = `ensemble_color_theme=${encodeURIComponent(`${colorTheme(next.colorTheme).id}@${accentAt}`)}; Path=/; Max-Age=34560000; SameSite=Lax`;
    window.dispatchEvent(new CustomEvent(EVENT, { detail: APPEARANCE_KEY }));
  } catch {
    // storage full or disabled
  }
  applyAppearance(next);
}

export function applyAppearance(appearance: AppearanceSettings): void {
  const root = document.documentElement;
  const theme =
    appearance.theme === "system"
      ? window.matchMedia("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark"
      : appearance.theme;
  root.dataset.theme = theme;
  root.dataset.colorTheme = colorTheme(appearance.colorTheme).id;
  root.dataset.doodle = AppDoodle.safeParse(appearance.doodle).success ? appearance.doodle : "theme";
  root.dataset.font = appearance.font;
  root.dataset.sidebarAuto = String(appearance.sidebarAutoCollapse);
  const osReduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const reduce = appearance.reduceMotion || osReduce;
  root.dataset.reduceMotion = String(reduce);
  root.dataset.motionTheme = resolveMotionTheme(appearance, osReduce);
  const textScale = Number.isFinite(appearance.textScale) ? appearance.textScale : DEFAULT_APPEARANCE.textScale;
  root.style.removeProperty("font-size");
  root.style.setProperty("--text-scale", String(Math.max(80, Math.min(130, textScale)) / 100));
  const resolved = resolveAccent(accentChoice(appearance, theme), theme, colorThemeSurfaces(appearance.colorTheme, theme));
  root.style.setProperty("--accent", resolved.hex);
  root.style.setProperty("--accent-rgb", resolved.rgb);
  root.style.setProperty("--accent-fg", resolved.fg);
  root.style.setProperty("--accent-hover", resolved.hover);
  root.style.setProperty("--accent-soft", resolved.soft);
  root.style.setProperty("--wash", resolved.wash);
  root.style.setProperty("--agent", resolved.hex);
  root.style.setProperty("--agent-soft", resolved.soft);
}
