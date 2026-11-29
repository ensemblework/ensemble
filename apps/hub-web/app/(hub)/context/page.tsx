import { redirect } from "next/navigation";
import { Suspense } from "react";
import { SuspenseSkeleton } from "@/components/motion/skeletons";
import { cleanContextHref } from "@/lib/context-href";
import { desktopExport } from "@/lib/desktop-export";
import { ContextScreen } from "./screen";

export default async function ContextPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // The packaged UI is a static export. Awaiting searchParams opts the route
  // into dynamic rendering, which that export rejects; ContextScreen redirects there.
  if (desktopExport()) return <ContextFrame />;
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (typeof value === "string") query.set(key, value);
  const clean = cleanContextHref(query);
  if (clean) redirect(clean);
  return <ContextFrame />;
}

function ContextFrame() {
  return (
    <Suspense
      fallback={
        <div data-context-suspense="">
          <SuspenseSkeleton className="mx-auto mt-8 h-[420px] max-w-[1180px] rounded-xl" />
        </div>
      }
    >
      <ContextScreen />
    </Suspense>
  );
}
