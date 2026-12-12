"use client";

import { useSyncExternalStore } from "react";
import { useOpenModuleState } from "./module-flag";

/**
 * Pen and drawing tools on this device (docs/stylus-drawing-build.md, "Drawing tools on this device"). One account
 * draws on a tablet and only reads elsewhere, so the switch is the device's, kept in `localStorage`: `off` hides
 * every way to start ink here (Draw buttons, a pen drawing by itself, writing spaces, Annotate, diagram ink, Teach
 * my handwriting). Ink made elsewhere still shows and its pages still work; the assistant's "like me" picks stay.
 */
export const DRAWING_TOOLS_KEY = "ensemble.drawing-tools";
const CHANGED = "ensemble:drawing-tools";

/** Kept here when storage cannot be written, so the switch still works in this tab. */
let memory: boolean | null = null;

/** Whether this device shows pen and drawing tools. On unless turned off here. */
export function deviceDrawingTools(): boolean {
  try {
    return window.localStorage.getItem(DRAWING_TOOLS_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setDeviceDrawingTools(on: boolean): void {
  try {
    if (on) window.localStorage.removeItem(DRAWING_TOOLS_KEY);
    else window.localStorage.setItem(DRAWING_TOOLS_KEY, "off");
    memory = null;
  } catch {
    // Storage refused (private mode): the switch still holds for this tab.
    memory = on;
  }
  window.dispatchEvent(new Event(CHANGED));
}

function read(): boolean {
  return memory ?? deviceDrawingTools();
}

function subscribe(changed: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === DRAWING_TOOLS_KEY) changed();
  };
  window.addEventListener(CHANGED, changed);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGED, changed);
    window.removeEventListener("storage", onStorage);
  };
}

/** This device's switch alone, the same in every tab; on during server rendering. */
export function useDeviceDrawingTools(): boolean {
  return useSyncExternalStore(subscribe, read, () => true);
}

/**
 * Whether drawing can start on this device: the space has the drawings module and this device's switch is on.
 * Null while the shell loads. Showing ink follows the module alone (`useOpenModuleState("drawings")`).
 */
export function useDrawingTools(): boolean | null {
  const drawings = useOpenModuleState("drawings");
  const device = useDeviceDrawingTools();
  if (drawings === null) return device ? null : false;
  return drawings && device;
}
