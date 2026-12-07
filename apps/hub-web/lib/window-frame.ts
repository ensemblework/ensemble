/**
 * The Ensemble desktop app's window without an OS title bar (docs/DESKTOP.md §3.1): the page's own top
 * bar is the title bar. The app says so in `__ENSEMBLE_DESKTOP__.titleBar`: "overlay" on macOS, where
 * the traffic lights sit over the page's top-left corner, and "custom" on Windows and Linux, where the
 * page draws the window's buttons. Browsers, and desktop builds that keep the OS title bar, leave it
 * unset, and then nothing here changes the page.
 */

export type TitleBar = "overlay" | "custom";
export type FrameOs = "macos" | "windows" | "linux";
export type WindowFrame = { titleBar: TitleBar; os: FrameOs };

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
type FrameWindow = Window & {
  __ENSEMBLE_DESKTOP__?: { titleBar?: unknown; platform?: unknown; fullscreen?: unknown; maximized?: unknown };
  __TAURI__?: { core?: { invoke?: Invoke } };
};

/**
 * The frame a desktop window reports, or null when the OS draws the title bar. Self-contained:
 * `TITLE_BAR_BOOT` runs its source before the first paint.
 */
export function frameOf(info: { titleBar?: unknown; platform?: unknown } | null | undefined, canInvoke: boolean): WindowFrame | null {
  if (!info || !canInvoke) return null;
  if (info.titleBar === "overlay" && info.platform === "macos") return { titleBar: "overlay", os: "macos" };
  if (info.titleBar === "custom" && (info.platform === "windows" || info.platform === "linux")) return { titleBar: "custom", os: info.platform };
  return null;
}

function invoker(): Invoke | null {
  if (typeof window === "undefined") return null;
  const invoke = (window as FrameWindow).__TAURI__?.core?.invoke;
  return typeof invoke === "function" ? invoke : null;
}

export function windowFrame(): WindowFrame | null {
  if (typeof window === "undefined") return null;
  return frameOf((window as FrameWindow).__ENSEMBLE_DESKTOP__, Boolean(invoker()));
}

/**
 * Marks `<html>` with `data-title-bar` and `data-title-bar-os` before the first paint, so the room
 * for the traffic lights and the window buttons (window-frame.css) is there from the start.
 */
export const TITLE_BAR_BOOT = `try{(function(){var w=window,t=w.__TAURI__,f=(${frameOf.toString()})(w.__ENSEMBLE_DESKTOP__,Boolean(t&&t.core&&typeof t.core.invoke==="function"));if(!f)return;var r=document.documentElement;r.setAttribute("data-title-bar",f.titleBar);r.setAttribute("data-title-bar-os",f.os);})()}catch(e){}`;

/** The event the desktop app's page script fires when it hears the window's state (`window-state.js` in src-tauri). */
export const WINDOW_STATE_EVENT = "ensemble:window";
export type WindowState = { fullscreen: boolean; maximized: boolean };

/**
 * The window's state as the desktop app last told the page (desktop 0.9.19 and later): it tells the page on load and
 * whenever the window goes full screen, is maximised or restored, and marks `<html>` with `data-window-fullscreen`
 * itself. Null in older builds, which leave the page to ask the window.
 */
export function pushedWindowState(): WindowState | null {
  if (typeof window === "undefined") return null;
  const desktop = (window as FrameWindow).__ENSEMBLE_DESKTOP__;
  if (!desktop || typeof desktop.fullscreen !== "boolean") return null;
  return { fullscreen: desktop.fullscreen, maximized: desktop.maximized === true };
}

export type WindowCommand = "minimize" | "toggle_maximize" | "close" | "is_maximized" | "is_fullscreen";

/** One of the window's own actions; the app grants only these (src-tauri/capabilities). */
export async function windowCommand<T = void>(command: WindowCommand): Promise<T | null> {
  const invoke = invoker();
  if (!invoke || !windowFrame()) return null;
  return invoke<T>(`plugin:window|${command}`);
}

/** Windows and Linux: the app's menu (Ensemble, Edit), opened under the given button. */
export async function openAppMenu(anchor: { left: number; bottom: number }): Promise<void> {
  const invoke = invoker();
  if (!invoke || windowFrame()?.titleBar !== "custom") return;
  await invoke("app_menu", { x: Math.round(anchor.left), y: Math.round(anchor.bottom) });
}
