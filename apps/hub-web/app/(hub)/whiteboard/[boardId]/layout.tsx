import type { ReactNode } from "react";
import { desktopPlaceholder } from "@/lib/desktop-export";

export function generateStaticParams() {
  return desktopPlaceholder({ boardId: "_" });
}

export default function WhiteboardBoardLayout({ children }: { children: ReactNode }) {
  return children;
}
