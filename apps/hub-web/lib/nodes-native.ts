/**
 * The Nodes tab's native view (beta, issue #492): Ensemble Node drawn in the Hub's own page from the same code as
 * Node's site (apps/node-web/native), instead of in a frame. Off by default; the person turns it on in Settings ›
 * Nodes, for this browser only. While it is off the tab is the frame, exactly as before.
 */
import { useSyncExternalStore } from "react";

export const NODES_NATIVE_KEY = "ensemble.nodes.native";
const EVENT = "ensemble:nodes-native";

export function nodesNativeOn(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(NODES_NATIVE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setNodesNative(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(NODES_NATIVE_KEY, "1");
    else window.localStorage.removeItem(NODES_NATIVE_KEY);
  } catch {
    // A browser that keeps nothing keeps the frame.
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(listener: () => void): () => void {
  const storage = (event: StorageEvent) => {
    if (event.key === NODES_NATIVE_KEY) listener();
  };
  window.addEventListener(EVENT, listener);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener("storage", storage);
  };
}

export function useNodesNative(): boolean {
  return useSyncExternalStore(subscribe, nodesNativeOn, () => false);
}
