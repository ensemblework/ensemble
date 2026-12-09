"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { hasModule, isPreviewModule, moduleFitsProfile, moduleForPath, type OptionalModule } from "@ensemble/shared-types/modules";
import { shellProfile } from "@/components/desk/tile-catalog";
import { SkeletonRows } from "@/components/ui";
import { api } from "@/lib/api";
import { readModuleCache, syncModuleCache } from "@/lib/tab-session";
import { runsModule } from "@/lib/run-modules";
import { featureCopy } from "@/lib/features";
import { FeatureLanding } from "./landing";

function Closed({ title, detail, onRetry }: { title: string; detail: string; onRetry?: () => void }) {
  return (
    <div className="mx-auto max-w-md px-6 pt-16">
      <h1 className="text-[18px] font-semibold">{title}</h1>
      <p className="mt-2 text-[14px] text-muted">{detail}</p>
      {onRetry ? (
        <button type="button" className="btn mt-4" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

/** A module that is off stays on its own URL and shows an enable landing. The real page does not mount. */
export function FeatureGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000 });
  // Per space: two spaces of one account can have different modules.
  const userId = shell.data?.space?.id ?? shell.data?.user.id ?? null;
  const cached = useSyncExternalStore(
    () => () => {},
    () => (typeof window === "undefined" ? null : readModuleCache(window.sessionStorage, userId)),
    () => null,
  );
  useEffect(() => {
    const owner = shell.data?.space?.id ?? shell.data?.user.id;
    if (!owner) return;
    syncModuleCache(window.sessionStorage, owner, shell.data?.modules ?? "");
  }, [shell.data]);
  let gate: OptionalModule | null = null;
  try {
    gate = moduleForPath(pathname);
  } catch {
    return <Closed title="That address isn't valid." detail="Check the link and try again." />;
  }
  if (!gate || /^\/workspace\/?$/.test(pathname)) return children;
  const modules = shell.data ? (shell.data.modules ?? "") : cached;
  if (gate === "runs") gate = runsModule(modules);
  if (modules == null) {
    if (shell.isError) {
      return (
        <Closed
          title="Couldn't check features"
          detail="Ensemble didn't answer, so this page stays closed."
          onRetry={() => void shell.refetch()}
        />
      );
    }
    return (
      <div className="mx-auto max-w-[760px] px-8 pt-8">
        <SkeletonRows count={5} />
      </div>
    );
  }
  // A module before launch has nothing to turn on here: without it the page is simply not there.
  if (isPreviewModule(gate)) {
    return hasModule(modules, gate) ? children : <Closed title="This page isn't here." detail="Check the link and try again." />;
  }
  // Code, agent execution, Runs and Skills are for people who build software: a lawyer's or teacher's
  // profile is not offered them, so there is nothing to turn on here.
  if (shell.data && !moduleFitsProfile(gate, shellProfile(shell.data))) {
    return <Closed title={`${featureCopy(gate).label} isn't part of your profile`} detail={`${featureCopy(gate).label} is for people who build software. The rest of Ensemble works the same without it.`} />;
  }
  if (!hasModule(modules, gate)) return <FeatureLanding id={gate} />;
  return children;
}
