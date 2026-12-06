"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BUILTINS,
  cycleFavourite,
  loadBuiltinTheme,
  parseOpenVsxThemeId,
  sanitizeIdeTheme,
  ensembleDefaultTheme,
  ENSEMBLE_DEFAULT_ID,
  type IdeTheme,
  type ThemeFavourite,
} from "@ensemble/ide-theme";
import { isCycleFavouriteThemesShortcut, type AppearanceSettings } from "@ensemble/shared-types";
import { Check, Palette, Type } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { accentChoice, resolveAccent } from "@/lib/accent";
import { DEFAULT_MONO_FONT, DEFAULT_UI_FONT, MONO_FONTS, UI_FONTS, monoFont, uiFont, type CodeFont } from "@/lib/code-fonts";
import { api as hub } from "@/lib/api";
import { useToast } from "../toast";
import { CodeLayer, Popover, Segmented, cx } from "../ui";
import { IdeThemeContext, useAppMode } from "./ide-theme-context";
import { ThemePicker } from "./theme-picker";

const STORE_KEY = "ensemble.ideTheme";

/** What a theme colours: a popover, menu or dialog opened in Code's window takes these from it (`data-code-layer`). */
const LAYER_VARS = [
  "bg", "bg-rgb", "sidebar", "sidebar-rgb", "panel", "panel-rgb", "raised", "raised-rgb", "tile", "hover", "line", "line-strong", "edge",
  "ink", "ink-2", "ink-rgb", "muted", "muted-rgb", "faint", "faint-rgb", "ok", "ok-rgb", "warn", "warn-rgb", "danger", "danger-rgb",
  "accent", "accent-rgb", "accent-fg", "accent-hover", "accent-soft", "wash", "scrollbar", "tag-gray-bg", "tag-gray-fg", "font-app", "font-mono",
];
const LAYER_STYLE_ID = "code-layer-theme";

/** The rule that gives `[data-code-layer]` the window's colours, read from the window as it is drawn now. */
export function layerRule(read: (name: string) => string, scheme: string): string {
  const vars = LAYER_VARS.map((name) => [name, read(`--${name}`).trim()] as const).filter(([, value]) => value && !/[;{}<>]/.test(value));
  return `[data-code-layer]{color-scheme:${scheme === "light" ? "light" : "dark"};${vars.map(([name, value]) => `--${name}:${value};`).join("")}color:var(--ink);font-family:var(--font-app);}`;
}
/** The fonts picked on this device, shown before the account's settings load. */
const FONTS_KEY = "ensemble.code.fonts";

export type CodeFonts = { ui: string; mono: string };

type Store = {
  activeId: string;
  favourites: ThemeFavourite[];
  themes: Record<string, IdeTheme>;
  order: string[];
};

type IdeApi = {
  shown: IdeTheme;
  committed: IdeTheme;
  favourites: ThemeFavourite[];
  imported: IdeTheme[];
  remember: (themes: IdeTheme[]) => void;
  setPreview: (theme: IdeTheme | null) => void;
  commit: (theme: IdeTheme) => void;
  setFavourites: (next: ThemeFavourite[]) => void;
  applyId: (id: string) => Promise<void>;
  /** Code's window only: its interface and code fonts. */
  fonts: CodeFonts | null;
  setFont: (kind: keyof CodeFonts, id: string) => void;
  /** The theme window, under (or over) the button that opened it; one per space. */
  picking: boolean;
  openPicker: (anchor: DOMRect | null) => void;
  closePicker: () => void;
};

const ApiContext = createContext<IdeApi | null>(null);

function emptyStore(): Store {
  return { activeId: ENSEMBLE_DEFAULT_ID, favourites: [], themes: {}, order: [] };
}

function readStore(): Store {
  if (typeof window === "undefined") return emptyStore();
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORE_KEY) ?? "") as Partial<Store>;
    const themes: Record<string, IdeTheme> = {};
    for (const [id, value] of Object.entries(raw.themes ?? {})) {
      const clean = sanitizeIdeTheme(value);
      if (clean && clean.id === id) themes[id] = clean;
    }
    const favourites = Array.isArray(raw.favourites) ? raw.favourites.filter(isFavourite).slice(0, 3) : [];
    const activeId = typeof raw.activeId === "string" ? raw.activeId : ENSEMBLE_DEFAULT_ID;
    return { activeId, favourites, themes, order: Array.isArray(raw.order) ? raw.order.filter((id) => typeof id === "string") : [] };
  } catch {
    return emptyStore();
  }
}

function isFavourite(value: unknown): value is ThemeFavourite {
  if (!value || typeof value !== "object") return false;
  const row = value as ThemeFavourite;
  return typeof row.id === "string" && typeof row.label === "string" && (row.kind === "dark" || row.kind === "light" || row.kind === "hc") && (row.source === "builtin" || row.source === "openvsx" || row.source === "import");
}

function writeStore(theme: IdeTheme, favourites: ThemeFavourite[], previous: Store): void {
  const order = [theme.id, ...previous.order.filter((id) => id !== theme.id)].slice(0, 8);
  const keep = new Set([...order, ...favourites.map((item) => item.id)]);
  const themes: Record<string, IdeTheme> = {};
  for (const id of keep) {
    const next = id === theme.id ? theme : previous.themes[id];
    if (next) themes[id] = next;
  }
  const payload: Store = { activeId: theme.id, favourites, themes, order };
  window.localStorage.setItem(STORE_KEY, JSON.stringify(payload));
}

/** An editor theme's own accent (its button colour): Code keeps the person's accent instead. */
const THEME_ACCENT = new Set(["accent", "accent-rgb", "accent-fg", "accent-hover", "accent-soft", "wash"]);

/**
 * An editor theme colours Code's surfaces, text and status colours, never its accent: icons, the
 * active tab and selections stay in the accent the person picked (Settings › Appearance), set again
 * for the theme's light or dark surfaces so it reads on them. Until settings load, the page's accent shows.
 */
function surfaceStyle(theme: IdeTheme, appearance: Pick<AppearanceSettings, "accent" | "accentCustom"> | null): CSSProperties {
  if (!Object.keys(theme.cssVars).length) return {};
  const kind = theme.kind === "light" ? "light" : "dark";
  const style: Record<string, string> = { background: "var(--bg)", color: "var(--ink)", colorScheme: kind };
  for (const [key, value] of Object.entries(theme.cssVars)) if (!THEME_ACCENT.has(key)) style[`--${key}`] = value;
  if (appearance) {
    const surfaces = ["bg", "sidebar", "panel", "raised"].map((key) => theme.cssVars[key]).filter((value): value is string => Boolean(value));
    const accent = resolveAccent(accentChoice(appearance, kind), kind, surfaces);
    style["--accent"] = accent.hex;
    style["--accent-rgb"] = accent.rgb;
    style["--accent-fg"] = accent.fg;
    style["--accent-hover"] = accent.hover;
    style["--accent-soft"] = accent.soft;
    style["--wash"] = accent.wash;
  }
  return style as CSSProperties;
}

/** `root`: Code's window, which its panels measure (`ide-chrome.tsx`). */
/** `layer`: it fills the window (Code in full screen), a `data-window-layer` (components/shell/window-frame.css). */
export function IdeSpace({ className, children, diagram = false, root = false, layer = false }: { className?: string; children: ReactNode; diagram?: boolean; root?: boolean; layer?: boolean }) {
  const toast = useToast();
  const client = useQueryClient();
  const settings = useQuery({ queryKey: ["settings"], queryFn: hub.settings, staleTime: 30_000 });
  const [committed, setCommitted] = useState<IdeTheme>(ensembleDefaultTheme);
  const [favourites, setFavouritesState] = useState<ThemeFavourite[]>([]);
  const [imported, setImported] = useState<IdeTheme[]>([]);
  const [preview, setPreview] = useState<IdeTheme | null>(null);
  const [pickedFonts, setPickedFonts] = useState<CodeFonts | null>(null);
  const [picker, setPicker] = useState<{ anchor: DOMRect | null } | null>(null);
  const openPicker = useCallback((anchor: DOMRect | null) => setPicker({ anchor }), []);
  const closePicker = useCallback(() => {
    setPreview(null);
    setPicker(null);
  }, []);
  const store = useRef<Store>(emptyStore());
  const localChange = useRef(false);
  const committedRef = useRef(committed);
  const favouritesRef = useRef(favourites);
  committedRef.current = committed;
  favouritesRef.current = favourites;
  const shown = preview ?? committed;

  const resolveTheme = useCallback(async (id: string): Promise<IdeTheme> => {
    if (id === ENSEMBLE_DEFAULT_ID) return ensembleDefaultTheme;
    const cached = sanitizeIdeTheme(store.current.themes[id]);
    if (cached) return cached;
    if (id.startsWith("builtin:")) return (await loadBuiltinTheme(id)) ?? ensembleDefaultTheme;
    if (id.startsWith("import:")) {
      const saved = sanitizeIdeTheme((await hub.currentIdeTheme()).theme);
      if (!saved || saved.id !== id) throw new Error("Import that theme again to save its colour data to your account.");
      return saved;
    }
    const parsed = parseOpenVsxThemeId(id);
    if (!parsed) return ensembleDefaultTheme;
    const loaded = await hub.loadOpenVsxTheme(parsed);
    const clean = loaded.theme ? sanitizeIdeTheme(loaded.theme) : null;
    if (!clean) throw new Error(loaded.reason ?? "Couldn't load that theme.");
    return clean;
  }, []);

  const persist = useCallback(
    async (theme: IdeTheme, nextFavourites: ThemeFavourite[]) => {
      writeStore(theme, nextFavourites, store.current);
      store.current = readStore();
      window.dispatchEvent(new CustomEvent("ensemble:ide-theme", { detail: { theme, favourites: nextFavourites } }));
      try {
        await hub.saveIdeTheme(theme);
        const saved = await hub.saveSettings({ ideTheme: { favourites: nextFavourites } });
        client.setQueryData(["settings"], (current: { settings: unknown; connectors?: unknown } | undefined) =>
          current ? { ...current, settings: saved.settings } : current,
        );
      } catch {
        toast("Saved on this device. Ensemble couldn't reach its server, so another browser may not see it yet.");
      }
    },
    [client, toast],
  );

  const commit = useCallback(
    (theme: IdeTheme) => {
      localChange.current = true;
      setPreview(null);
      setCommitted(theme);
      void persist(theme, favouritesRef.current);
    },
    [persist],
  );

  const applyId = useCallback(
    async (id: string) => {
      try {
        commit(await resolveTheme(id));
      } catch (error) {
        toast((error as Error).message, { tone: "error" });
      }
    },
    [commit, resolveTheme, toast],
  );

  const setFavourites = useCallback(
    (next: ThemeFavourite[]) => {
      localChange.current = true;
      setFavouritesState(next);
      void persist(committedRef.current, next);
    },
    [persist],
  );

  const savedIde = settings.data?.settings.ideTheme;
  const fonts: CodeFonts = pickedFonts ?? { ui: savedIde?.font ?? DEFAULT_UI_FONT, mono: savedIde?.codeFont ?? DEFAULT_MONO_FONT };
  const setFont = useCallback(
    (kind: keyof CodeFonts, id: string) => {
      setPickedFonts((current) => {
        const next = { ...(current ?? { ui: savedIde?.font ?? DEFAULT_UI_FONT, mono: savedIde?.codeFont ?? DEFAULT_MONO_FONT }), [kind]: id };
        window.localStorage.setItem(FONTS_KEY, JSON.stringify(next));
        return next;
      });
      void hub
        .saveSettings({ ideTheme: kind === "ui" ? { font: id } : { codeFont: id } })
        .then((saved) => client.setQueryData(["settings"], (current: { settings: unknown } | undefined) => (current ? { ...current, settings: saved.settings } : current)))
        .catch(() => toast("Saved on this device. Ensemble couldn't reach its server, so another browser may not see it yet."));
    },
    [client, savedIde?.codeFont, savedIde?.font, toast],
  );
  useEffect(() => {
    if (!root) return;
    try {
      const raw = JSON.parse(window.localStorage.getItem(FONTS_KEY) ?? "null") as Partial<CodeFonts> | null;
      if (raw && typeof raw.ui === "string" && typeof raw.mono === "string") setPickedFonts({ ui: raw.ui, mono: raw.mono });
    } catch {
      // A damaged entry reads as no choice.
    }
  }, [root]);

  useEffect(() => {
    store.current = readStore();
    setImported(Object.values(store.current.themes).filter((theme) => theme.id.startsWith("import:")));
    setFavouritesState(store.current.favourites);
    const cached = sanitizeIdeTheme(store.current.themes[store.current.activeId]);
    if (cached) setCommitted(cached);
    else if (store.current.activeId.startsWith("builtin:")) {
      void loadBuiltinTheme(store.current.activeId).then((theme) => {
        if (theme && !localChange.current) setCommitted(theme);
      });
    }
  }, []);

  useEffect(() => {
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<{ theme: IdeTheme; favourites: ThemeFavourite[] }>).detail;
      const next = detail ? sanitizeIdeTheme(detail.theme) : null;
      if (!next) return;
      localChange.current = true;
      store.current = readStore();
      setCommitted(next);
      setImported(Object.values(store.current.themes).filter((theme) => theme.id.startsWith("import:")));
      setFavouritesState(detail.favourites.filter(isFavourite).slice(0, 3));
      setPreview(null);
    };
    const external = (event: StorageEvent) => {
      if (event.key !== STORE_KEY) return;
      store.current = readStore();
      void resolveTheme(store.current.activeId).then((theme) => sync(new CustomEvent("ensemble:ide-theme", { detail: { theme, favourites: store.current.favourites } }))).catch(() => undefined);
    };
    window.addEventListener("ensemble:ide-theme", sync);
    window.addEventListener("storage", external);
    return () => { window.removeEventListener("ensemble:ide-theme", sync); window.removeEventListener("storage", external); };
  }, [resolveTheme]);

  useEffect(() => {
    const ide = settings.data?.settings.ideTheme;
    if (!ide || localChange.current) return;
    setFavouritesState(ide.favourites);
    if (ide.activeId === committedRef.current.id) return;
    let cancel = false;
    void resolveTheme(ide.activeId)
      .then((theme) => {
        if (!cancel && !localChange.current) setCommitted(theme);
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, [resolveTheme, settings.data]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isCycleFavouriteThemesShortcut(event)) return;
      if (document.querySelector("[data-ide-theme-picker]")) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable=true]")) return;
      event.preventDefault();
      const next = cycleFavourite(favouritesRef.current, committedRef.current.id);
      if (!next) {
        toast("Star up to 3 themes, then Alt+Shift+T switches between them.");
        return;
      }
      void applyId(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [applyId, toast]);

  const remember = useCallback((themes: IdeTheme[]) => {
    for (const theme of themes) store.current.themes[theme.id] = theme;
    const next = [...themes, ...Object.values(store.current.themes).filter((theme) => theme.id.startsWith("import:") && !themes.some((row) => row.id === theme.id))].slice(0, 8);
    store.current.order = [...next.map((theme) => theme.id), ...store.current.order].filter((id, i, all) => all.indexOf(id) === i).slice(0, 8);
    const keep = new Set([...store.current.order, store.current.activeId, ...store.current.favourites.map((theme) => theme.id)]);
    store.current.themes = Object.fromEntries(Object.entries(store.current.themes).filter(([id]) => keep.has(id)));
    window.localStorage.setItem(STORE_KEY, JSON.stringify(store.current));
    setImported(next);
  }, []);

  // Code's palette opens the theme window whether or not its button is on screen (the sessions may be hidden).
  useEffect(() => {
    if (!root) return;
    const show = () => openPicker(document.querySelector<HTMLElement>("[data-ide-theme-button]")?.getBoundingClientRect() ?? null);
    window.addEventListener(THEME_PICKER_EVENT, show);
    return () => window.removeEventListener(THEME_PICKER_EVENT, show);
  }, [root, openPicker]);

  const controls = useMemo<IdeApi>(
    () => ({ shown, committed, favourites, imported, remember, setPreview, commit, setFavourites, applyId, fonts: root ? fonts : null, setFont, picking: picker !== null, openPicker, closePicker }),
    [shown, committed, favourites, imported, remember, commit, setFavourites, applyId, root, fonts, setFont, picker, openPicker, closePicker],
  );
  const fontStyle = root ? ({ "--code-ui-font": uiFont(fonts.ui).stack, "--code-mono-font": monoFont(fonts.mono).stack } as CSSProperties) : null;

  // Popovers, menus and dialogs opened here are drawn outside the window: they take its colours and fonts.
  const space = useRef<HTMLDivElement>(null);
  const mode = useAppMode();
  const appearance = settings.data?.settings.appearance;
  useLayoutEffect(() => {
    const el = space.current;
    if (!root || !el) return;
    const computed = getComputedStyle(el);
    let tag = document.getElementById(LAYER_STYLE_ID) as HTMLStyleElement | null;
    if (!tag) {
      tag = document.createElement("style");
      tag.id = LAYER_STYLE_ID;
      document.head.appendChild(tag);
    }
    tag.textContent = layerRule((name) => computed.getPropertyValue(name), computed.colorScheme || shown.kind);
  }, [root, shown, mode, appearance, fonts.ui, fonts.mono]);
  useEffect(() => {
    if (!root) return;
    return () => document.getElementById(LAYER_STYLE_ID)?.remove();
  }, [root]);

  return (
    <CodeLayer.Provider value={root}>
    <ApiContext.Provider value={controls}>
      <IdeThemeContext.Provider value={shown}>
        <div ref={space} className={cx("ide-space", className)} style={{ ...surfaceStyle(shown, settings.data?.settings.appearance ?? null), ...fontStyle }} data-ide-theme={shown.id} data-ide-kind={shown.kind} {...(diagram ? { "data-diagram-editor": "" } : {})} {...(root ? { "data-ide-root": "" } : {})} {...(layer ? { "data-window-layer": "" } : {})}>
          {children}
        </div>
        {picker ? (
          <ThemePicker
            anchor={picker.anchor}
            committed={committed}
            favourites={favourites}
            catalog={BUILTINS}
            imported={imported}
            onImport={remember}
            onPreview={setPreview}
            onCommit={(theme) => {
              commit(theme);
              setPicker(null);
            }}
            onFavourites={setFavourites}
            onClose={closePicker}
          />
        ) : null}
      </IdeThemeContext.Provider>
    </ApiContext.Provider>
    </CodeLayer.Provider>
  );
}

function useIdeApi(): IdeApi {
  const controls = useContext(ApiContext);
  if (!controls) throw new Error("Theme controls belong inside the code space.");
  return controls;
}

/** Opens the theme picker of the window's Theme button (Code's command palette, "Color theme"). */
export const THEME_PICKER_EVENT = "ensemble:code-theme-picker";
/** Opens the fonts of Code's window (Code's command palette, "Fonts"); the sessions must be showing. */
export const FONTS_PICKER_EVENT = "ensemble:code-fonts";

/** The theme button and the starred themes beside it; `compact`: the button alone (the foot of Code's sessions). */
export function ThemeControl({ compact = false }: { compact?: boolean }) {
  const controls = useIdeApi();
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      {controls.favourites.length && !compact ? (
        <div role="group" aria-label="Starred themes" className="flex max-w-[18rem] overflow-hidden rounded-md border border-line">
          {controls.favourites.map((fav) => (
            <button
              key={fav.id}
              type="button"
              title={fav.label}
              aria-pressed={fav.id === controls.committed.id}
              className={cx(
                "max-w-[7.5rem] truncate px-2 py-0.5 text-[12px]",
                fav.id === controls.committed.id ? "bg-hover font-medium text-ink" : "text-muted hover:bg-hover hover:text-ink",
              )}
              onClick={() => void controls.applyId(fav.id)}
            >
              {fav.label}
            </button>
          ))}
        </div>
      ) : null}
      <button
        ref={button}
        type="button"
        className={cx("icon-btn h-7 w-7", controls.picking && "bg-hover text-ink")}
        aria-haspopup="dialog"
        aria-expanded={controls.picking}
        aria-label="Color theme"
        title="Color theme. Alt+Shift+T switches starred themes."
        data-ide-theme-button=""
        onClick={() => (controls.picking ? controls.closePicker() : controls.openPicker(button.current?.getBoundingClientRect() ?? null))}
      >
        <Palette size={15} />
      </button>
    </>
  );
}

const SAMPLES = { ui: "What should we build next?", mono: "let total = sum(items);" } as const;

/**
 * The fonts of Code's window, beside the theme at the foot of the sessions: the interface font or the code
 * font, each written in itself, the one in use ticked, and a line of text in it underneath.
 */
export function FontsControl() {
  const controls = useIdeApi();
  const [kind, setKind] = useState<"ui" | "mono">("ui");
  const toggleRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const show = () => toggleRef.current?.();
    window.addEventListener(FONTS_PICKER_EVENT, show);
    return () => window.removeEventListener(FONTS_PICKER_EVENT, show);
  }, []);
  const fonts = controls.fonts;
  if (!fonts) return null;
  const list: readonly CodeFont[] = kind === "ui" ? UI_FONTS : MONO_FONTS;
  const current = kind === "ui" ? uiFont(fonts.ui) : monoFont(fonts.mono);
  const fallback = kind === "ui" ? DEFAULT_UI_FONT : DEFAULT_MONO_FONT;
  return (
    <Popover
      width={272}
      maxHeight={420}
      trigger={(open, toggle) => {
        toggleRef.current = toggle;
        return (
          <button type="button" className={cx("icon-btn h-7 w-7", open && "bg-hover text-ink")} aria-haspopup="dialog" aria-expanded={open} aria-label="Fonts" title="Fonts" onClick={toggle} data-testid="code-fonts-button">
            <Type size={15} />
          </button>
        );
      }}
    >
      {() => (
        <div className="code-fonts" data-testid="code-fonts">
          <Segmented<"ui" | "mono">
            value={kind}
            onChange={setKind}
            label="Which font"
            options={[
              { id: "ui", label: "Interface" },
              { id: "mono", label: "Code" },
            ]}
          />
          <div className="code-font-list" role="radiogroup" aria-label={kind === "ui" ? "Interface font" : "Code font"}>
            {list.map((font) => {
              const on = font.id === current.id;
              return (
                <button key={font.id} type="button" role="radio" aria-checked={on} className="code-font-row" onClick={() => controls.setFont(kind, font.id)}>
                  <span className="min-w-0 flex-1 truncate" style={{ fontFamily: font.stack }}>{font.label}</span>
                  {font.id === fallback ? <span className="code-font-default">Default</span> : null}
                  <Check size={13} className={cx("shrink-0 text-accent", !on && "invisible")} aria-hidden />
                </button>
              );
            })}
          </div>
          <div className="code-font-sample" style={{ fontFamily: current.stack }} aria-hidden>{SAMPLES[kind]}</div>
        </div>
      )}
    </Popover>
  );
}
