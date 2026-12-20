"use client";

/**
 * Keep awake while Ensemble works (docs/DESKTOP.md §12), from the desktop app's window: the app passes each call to
 * this computer's runtime (`awake` command). Only an app that reaches a local runtime offers it
 * (`__ENSEMBLE_DESKTOP__.awake`); the web and older apps do not.
 */
import type { AwakeSettingsPatch, AwakeStatus } from "@ensemble/shared-types/awake";

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
type AwakeWindow = Window & { __ENSEMBLE_DESKTOP__?: { awake?: boolean }; __TAURI__?: { core?: { invoke?: Invoke } } };

function invoker(): Invoke | null {
  if (typeof window === "undefined") return null;
  const view = window as AwakeWindow;
  return view.__ENSEMBLE_DESKTOP__?.awake === true ? view.__TAURI__?.core?.invoke ?? null : null;
}

export function appAwakeSupported(): boolean {
  return invoker() !== null;
}

async function call<T>(request: Record<string, unknown>): Promise<T> {
  const invoke = invoker();
  if (!invoke) throw new Error("Keep awake is set in the Ensemble app.");
  try {
    return await invoke<T>("awake", { request });
  } catch (error) {
    throw new Error(typeof error === "string" ? error : error instanceof Error ? error.message : "The app could not reach Ensemble's runtime.");
  }
}

export const appAwake = {
  status: () => call<AwakeStatus>({ action: "get" }),
  save: (patch: AwakeSettingsPatch) => call<AwakeStatus>({ action: "set", patch }),
  sleep: () => call<{ ok: boolean }>({ action: "sleep" }),
  setup: () => call<AwakeStatus>({ action: "setup" }),
};
