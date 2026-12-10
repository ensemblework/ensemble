import type { ReactNode } from "react";
import "@/components/whiteboard/whiteboard.css";

/** The list and the editor share the whiteboard chrome styles. Excalidraw's own styles load with the canvas only. */
export default function WhiteboardLayout({ children }: { children: ReactNode }) {
  return children;
}
