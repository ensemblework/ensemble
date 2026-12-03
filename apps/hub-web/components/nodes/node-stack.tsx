"use client";

/**
 * The Nodes shelf item's mark: the account's top three node faces, overlapped like the Agents tab's provider
 * marks, with Node's own three starter faces when it has none. An amber dot says something waits for you.
 * Styles in `nodes.css`.
 */
import { NodeFace } from "@/components/task/node-face";
import type { NodeLook, NodeShelf } from "@/lib/api";

/** Ensemble Node's starter faces: its assistant's, then two of its landing page's cast. */
export const STARTER_FACES: Array<{ id: string; avatar: NodeLook; paused: boolean }> = [
  { id: "assistant", avatar: { shape: "orb", color: "#D7B56F", eyes: "dot" }, paused: false },
  { id: "builder", avatar: { shape: "square", color: "#7FB3D5", eyes: "wide" }, paused: false },
  { id: "tester", avatar: { shape: "hex", color: "#E07A5F", eyes: "dot" }, paused: false },
];

export function NodeStack({ shelf }: { shelf?: Pick<NodeShelf, "nodes" | "needsYou"> | null }) {
  const faces = shelf?.nodes.length ? shelf.nodes.slice(0, 3) : STARTER_FACES;
  return (
    <span className="node-stack" aria-hidden>
      {faces.map((face) => (
        <span key={face.id} className="node-stack-face">
          <NodeFace look={face.avatar} paused={face.paused} size={16} />
        </span>
      ))}
      {shelf?.needsYou ? <span className="node-stack-dot" /> : null}
    </span>
  );
}

/** What the shelf item says beyond its label, for screen readers and its tooltip. */
export function nodeStackHint(shelf?: Pick<NodeShelf, "needsYou" | "working"> | null): string | undefined {
  if (!shelf) return undefined;
  const parts = [shelf.needsYou ? `${shelf.needsYou} waiting for you` : "", shelf.working ? `${shelf.working} working` : ""].filter(Boolean);
  return parts.length ? parts.join(", ") : undefined;
}
