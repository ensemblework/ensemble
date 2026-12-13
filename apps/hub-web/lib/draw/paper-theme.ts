"use client";

import { useEffect, useState } from "react";
import type { PaperTheme } from "./paper";

/** The Hub's theme as drawn now (`data-theme` on the root), for patterns drawn in explicit colours. */
export function usePaperTheme(): PaperTheme {
  const [theme, setTheme] = useState<PaperTheme>("light");
  useEffect(() => {
    const read = () => setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return theme;
}
