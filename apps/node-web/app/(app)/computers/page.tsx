"use client";

import { useRouter } from "@node/lib/nav";
import { useEffect } from "react";
import { ContentSkeleton } from "@node/components/motion/skeletons";

/** Computers live in Settings. */
export default function ComputersPage() {
  const router = useRouter();
  useEffect(() => router.replace("/settings#computers"), [router]);
  return <ContentSkeleton />;
}
