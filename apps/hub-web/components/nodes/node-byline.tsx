"use client";

/** A node's face and name as the Agents tab and Runs show them (#493), linking to its chat in the Nodes tab. */
import type { ReactNode } from "react";
import { NodeFace } from "@/components/task/node-face";
import { cx } from "@/components/ui";
import type { RunNode } from "@/lib/api";
import { useNodeDestination, useOpenInOwnSpace } from "./node-link";

/**
 * A node's face and name, linking to its chat in the Nodes tab where that tab can be reached from here.
 * `linkOnly`: nothing at all where the chat cannot be reached from here.
 */
export function NodeByline({ entry, size = 14, className, linkOnly = false, children }: { entry: RunNode; size?: number; className?: string; linkOnly?: boolean; children?: ReactNode }) {
  const destination = useNodeDestination()(entry.href);
  const ownSpace = useOpenInOwnSpace();
  const body = (
    <>
      <NodeFace look={entry.node.avatar} paused={entry.node.paused} size={size} />
      <span className="min-w-0 truncate">{children ?? entry.node.name}</span>
    </>
  );
  if (!destination) return linkOnly ? null : <span className={cx("inline-flex min-w-0 items-center gap-1.5", className)}>{body}</span>;
  return (
    <a
      href={destination.href}
      className={cx("inline-flex min-w-0 items-center gap-1.5 hover:underline", className)}
      title={`Open ${entry.node.name}'s chat`}
      {...(destination.mode === "site" ? { target: "_blank", rel: "noreferrer" } : {})}
      onClick={(event) => {
        event.stopPropagation();
        if (destination.mode === "own-space") ownSpace(destination, event);
      }}
    >
      {body}
    </a>
  );
}
