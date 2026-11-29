"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { IdeTheme } from "@ensemble/ide-theme";

export const IdeThemeContext = createContext<IdeTheme | null>(null);

export function useIdeTheme(): IdeTheme | null {
  return useContext(IdeThemeContext);
}

/** The app's light or dark mode (`data-theme` on the page): themes with no palette of their own follow it. */
export function useAppMode(): "light" | "dark" {
  const [mode, setMode] = useState<"light" | "dark">("dark");
  useEffect(() => {
    const read = () => setMode(document.documentElement.dataset.theme === "light" ? "light" : "dark");
    read();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return mode;
}
