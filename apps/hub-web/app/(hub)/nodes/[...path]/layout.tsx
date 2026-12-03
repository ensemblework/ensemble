import type { ReactNode } from "react";
import { desktopPlaceholder } from "@/lib/desktop-export";

export function generateStaticParams() {
  return desktopPlaceholder({ path: ["_"] });
}

export default function NodesPathLayout({ children }: { children: ReactNode }) {
  return children;
}
