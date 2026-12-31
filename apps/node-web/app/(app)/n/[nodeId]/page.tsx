"use client";

import { Link } from "@node/lib/nav";
import { useParams, useRouter } from "@node/lib/nav";
import { useEffect } from "react";
import { useBootstrap } from "@node/lib/hooks";
import { dmRoomOf } from "@node/components/shell";
import { ContentSkeleton } from "@node/components/motion/skeletons";

/** A node's settings live with its direct chat: this address opens them there. */
export default function NodePage() {
  const { nodeId } = useParams<{ nodeId: string }>();
  const router = useRouter();
  const boot = useBootstrap();
  const dm = dmRoomOf(boot.data, nodeId);
  useEffect(() => {
    if (dm) router.replace(`/r/${dm.id}?settings=1`);
  }, [dm, router]);
  if (boot.data && !dm) return <div className="p-8 text-sm text-muted">That node is not available. <Link href="/chat" className="link-quiet">Back</Link></div>;
  return <ContentSkeleton />;
}
