"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { AppearanceSettings } from "@ensemble/shared-types";
import { MotionContextProvider } from "@/components/motion/motion-context";
import { ToastProvider } from "@/components/toast";
import { JoinInvitation } from "@/components/sharing/join-invitation";
import { AskHost } from "@/components/ask-dialog";
import { SaveConflictHost } from "@/components/save-conflict-host";
import { ApiError, api, isUnreachable, SAVE_CHOSEN_EVENT } from "@/lib/api";
import { isRequestCancelled } from "@/lib/fetch-cancel";
import { FetchGuards } from "@/lib/use-fetch-guards";
import { APPEARANCE_KEY, DEFAULT_APPEARANCE, applyAppearance, resolveMotionTheme, usePersistentState } from "@/lib/prefs";

function Appearance({ children }: { children: React.ReactNode }) {
  const [appearance, , ready] = usePersistentState<AppearanceSettings>(APPEARANCE_KEY, DEFAULT_APPEARANCE);
  const [osReduce, setOsReduce] = useState(false);
  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setOsReduce(motion.matches);
    sync();
    motion.addEventListener("change", sync);
    return () => motion.removeEventListener("change", sync);
  }, []);
  useEffect(() => {
    if (!ready) return;
    // A new browser has no local copy. The boot script already painted the
    // accent cookie; applying the default here would flash indigo over it.
    if (window.localStorage.getItem(APPEARANCE_KEY) === null && /(?:^|; )ensemble_accent=/.test(document.cookie)) return;
    applyAppearance(appearance);
    if (appearance.theme !== "system") return;
    const color = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => applyAppearance(appearance);
    color.addEventListener("change", onChange);
    return () => color.removeEventListener("change", onChange);
  }, [appearance, ready, osReduce]);
  const theme = resolveMotionTheme(appearance, osReduce);
  const reduce = appearance.reduceMotion || osReduce;
  return <MotionContextProvider value={{ theme, reduce }}>{children}</MotionContextProvider>;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => {
    const next = new QueryClient({
      defaultOptions: {
        queries: {
          staleTime: 20_000,
          refetchOnWindowFocus: false,
          retry: (failureCount, error) => {
            if (isRequestCancelled(error)) return false;
            if (error instanceof ApiError && error.code === "SERVICE_UNAVAILABLE") return false;
            if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
            // A server error rarely clears in seconds: show the screen's error and Retry soon.
            if (error instanceof ApiError && error.status >= 500 && !isUnreachable(error)) return failureCount < 2;
            return failureCount < 6;
          },
          retryDelay: (attempt) => Math.min(800 * 2 ** attempt, 8000),
        },
      },
    });
    const slow = { staleTime: 60_000 };
    for (const key of [["people"], ["projects"], ["repos"], ["skills"], ["preferences"], ["entities"], ["settings"], ["me"]]) {
      next.setQueryDefaults(key, key[0] === "me" ? { staleTime: 5 * 60_000 } : slow);
    }
    next.setQueryDefaults(["graph"], { staleTime: 30_000 });
    next.setQueryDefaults(["shell"], { staleTime: 30_000 });
    return next;
  });
  useEffect(() => {
    const refresh = (event: Event) => {
      const path = (event as CustomEvent<{ path: string }>).detail.path;
      const group = path.split("/")[2];
      const key = group === "meetings" ? "meeting-session" : group;
      if (!key) return;
      void client.invalidateQueries({ queryKey: [key] });
      const details: Record<string, string[]> = { tasks: ["task"], projects: ["project"], plots: ["plot", "plot-workspace"], comments: ["page-comments"], skills: ["skill"] };
      for (const detail of details[group] ?? []) void client.invalidateQueries({ queryKey: [detail] });
    };
    window.addEventListener(SAVE_CHOSEN_EVENT, refresh);
    return () => window.removeEventListener(SAVE_CHOSEN_EVENT, refresh);
  }, [client]);
  return (
    <QueryClientProvider client={client}>
      <FetchGuards />
      <ToastProvider>
        <JoinInvitation />
        <Appearance>{children}</Appearance>
        <AskHost />
        <SaveConflictHost />
      </ToastProvider>
    </QueryClientProvider>
  );
}
