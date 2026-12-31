import { useEffect, useSyncExternalStore } from "react";
import { ENSEMBLE_APP } from "./config";
import { BRIDGE_VERSION, EMBED_THEME_KEY, EMBED_VALUE, HOST_SOURCE, guestMessage, originOf, plainClick, toHubPath, withoutEmbed, type Attention, type GuestMessage, type HostBody, type HostMessage, type SurfaceColors, type ThemeMode } from "./embed";
import { here, standaloneOrigin } from "./native";

/**
 * Node inside Ensemble's Nodes tab, in the browser (rules in lib/embed.ts). `embedded` comes from
 * `<html data-embed>`, which the pre-hydration script sets; `confirmed` once the Hub answered `init`.
 * Until then links into Ensemble open a new tab, as on the standalone site. `desktopHost`: the Hub is in
 * Ensemble's desktop app (`init {host: "desktop"}`), which has one window.
 */
export type EmbedState = { embedded: boolean; confirmed: boolean; sharedSurfaces: boolean; desktopHost: boolean; mode: ThemeMode | null; colors: SurfaceColors | null; signedOut: boolean; hostVisible: boolean };
const SERVER: EmbedState = { embedded: false, confirmed: false, sharedSurfaces: false, desktopHost: false, mode: null, colors: null, signedOut: false, hostVisible: true };
/** The Hub showed the Nodes tab again (`visible {visible:true}`): the gate may rejoin a free place. */
export const HOST_SHOWN_EVENT = "node:host-shown";
function initial(): EmbedState {
  if (typeof document === "undefined" || document.documentElement.dataset.embed !== EMBED_VALUE) return SERVER;
  let mode: string | null = null;
  try { mode = sessionStorage.getItem(EMBED_THEME_KEY); } catch { /* no saved mode: the device's until the Hub says */ }
  return { ...SERVER, embedded: true, mode: mode === "light" || mode === "dark" ? mode : null };
}
let state: EmbedState = initial();
const listeners = new Set<() => void>();
const HUB = originOf(ENSEMBLE_APP);

export function setEmbedState(next: Partial<EmbedState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function useEmbed(): EmbedState {
  return useSyncExternalStore(subscribe, () => state, () => SERVER);
}
export const useEmbedded = () => useSyncExternalStore(subscribe, () => state.embedded, () => false);
export const useSharedSurfaces = () => useSyncExternalStore(subscribe, () => state.sharedSurfaces, () => false);
/** The Hub is in Ensemble's desktop app: there is no other window to open Node in. */
export const useDesktopHost = () => useSyncExternalStore(subscribe, () => state.desktopHost, () => false);
/** Whether the Hub shows the Nodes tab (always true outside the Hub). */
export const useHostVisible = () => useSyncExternalStore(subscribe, () => state.hostVisible, () => true);
/** For effects and handlers: no render subscription. */
export const embeddedNow = () => state.embedded;

/**
 * Whether someone can see this page now. Inside the Hub the frame's document stays "visible" while
 * the Nodes tab is hidden, so the Hub's own `visible` message decides there.
 */
export const pageSeen = () => document.visibilityState === "visible" && (!state.embedded || state.hostVisible);

/** Whether a link opens inside the Hub (so it shows an in-app mark, not a new-tab one). */
export function useOpensInHub(href: string | null | undefined): boolean {
  const confirmed = useSyncExternalStore(subscribe, () => state.confirmed, () => false);
  return confirmed && toHubPath(href, ENSEMBLE_APP) !== null;
}

/**
 * The Hub's native view (lib/native.ts) talks to Node without `postMessage`: it hands Node its messages through
 * `connectNativeHost` and hears Node's through the function it passes, with the same contract as the frame.
 */
let nativeSend: ((message: GuestMessage) => void) | null = null;
const hostListeners = new Set<(message: HostMessage) => void>();

export function connectNativeHost(send: (message: GuestMessage) => void, initial: Partial<EmbedState>): { deliver: (message: HostBody) => void; disconnect: () => void } {
  nativeSend = send;
  setEmbedState({ ...initial, embedded: true, confirmed: true, desktopHost: false, signedOut: false });
  return {
    deliver: (body) => {
      const message = { source: HOST_SOURCE, v: BRIDGE_VERSION, ...body } as HostMessage;
      for (const listener of hostListeners) listener(message);
    },
    disconnect: () => {
      if (nativeSend === send) nativeSend = null;
      setEmbedState(SERVER);
    },
  };
}

/** The Hub's messages in the native view (the frame's come as `message` events instead). */
export function onNativeHost(listener: (message: HostMessage) => void): () => void {
  hostListeners.add(listener);
  return () => { hostListeners.delete(listener); };
}

export function postToHost(message: GuestMessage) {
  if (nativeSend) { nativeSend(message); return; }
  if (!state.embedded || !HUB) return;
  try {
    window.parent.postMessage(message, HUB);
  } catch {
    console.warn("Ensemble Node could not reach Ensemble.");
  }
}

/** Opens a place in Ensemble: inside the Hub once it is confirmed, else in a new tab. */
export function openInEnsemble(path: string) {
  if (state.confirmed) postToHost(guestMessage.open(path));
  else window.open(`${ENSEMBLE_APP}${path}`, "_blank", "noopener,noreferrer");
}

/**
 * The one choke point for links into Ensemble. Inside the Hub, a plain click on a link to the Hub's
 * origin switches the Hub to that place instead of opening a new tab. Third-party links, modifier
 * clicks and other buttons keep the browser's behaviour.
 */
export function routeHubClick(event: Pick<MouseEvent, "defaultPrevented" | "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "preventDefault">, href: string | null | undefined): boolean {
  if (event.defaultPrevented || !state.confirmed || !plainClick(event)) return false;
  const path = toHubPath(href, ENSEMBLE_APP);
  if (!path) return false;
  event.preventDefault();
  postToHost(guestMessage.open(path));
  return true;
}

/** Inside the Hub a sign-in never happens in the frame: Node shows a quiet note and tells the Hub once. */
export function reportSignedOut() {
  if (state.signedOut) return;
  setEmbedState({ signedOut: true });
  postToHost(guestMessage.signedOut());
}

/** The current page as the Hub mirrors it (`/r/abc`), without the embed flag. */
export const currentPath = () => {
  const page = here();
  return `${page.pathname}${withoutEmbed(page.search)}${page.hash}`;
};

/** The same page on the standalone site, for Open in a new window. */
export const standaloneHere = () => `${standaloneOrigin() ?? window.location.origin}${currentPath()}`;

/** The Nodes tab's badge from what the shell already knows, sent when it changes. */
export function useHostAttention({ needsYou, working, unread }: Attention) {
  const confirmed = useSyncExternalStore(subscribe, () => state.confirmed, () => false);
  useEffect(() => {
    if (confirmed) postToHost(guestMessage.attention({ needsYou, working, unread }));
  }, [confirmed, needsYou, working, unread]);
}
