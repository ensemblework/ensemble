"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { ContextRouteSkeleton } from "@/components/motion/skeletons";
import { ContextLens } from "@/components/desk/context-lens";
import { deskIdFromTemplate } from "@/components/desk/desks";
import { api } from "@/lib/api";
import { cleanContextHref } from "@/lib/context-href";

const noSubscribe = () => () => undefined;
const PERSON_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** False on the server and while hydrating, true after. */
function useHydrated(): boolean {
  return useSyncExternalStore(noSubscribe, () => true, () => false);
}

export function ContextScreen() {
  const params = useSearchParams();
  // A link to a repository (`?repo=<id>`, from search, relations and the Context Bridge) opens Repos with it marked.
  const requested = params.get("tab") ?? (params.get("repo") ? "repos" : null);
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000 });
  const prefs = useQuery({ queryKey: ["preferences"], queryFn: api.preferences, staleTime: 15_000 });
  const router = useRouter();
  const hydrated = useHydrated();
  // An old link to a removed view or tab lands on Context itself (the server does it on the web).
  const moved = cleanContextHref(new URLSearchParams(params.toString()));
  useEffect(() => {
    if (moved) router.replace(moved, { scroll: false });
  }, [moved, router]);
  // A link to someone (`?tab=people&person=<id>`, the context graph's path for a person) opens them in the side peek.
  const person = params.get("person");
  useEffect(() => {
    if (!person || !PERSON_ID.test(person)) return;
    const next = new URLSearchParams(params.toString());
    next.delete("person");
    next.set("peek", person);
    next.set("kind", "person");
    router.replace(`/context?${next.toString()}`, { scroll: false });
  }, [person, params, router]);
  if (moved) return null;
  // The template picks the lens or the desk, and a preference picks the lens's sample state.
  // Before they load, any choice is a guess that flashes the wrong layout on a cold load.
  // The server always renders the skeleton here. This boundary can hydrate after the shell
  // query has answered (the page streams in behind the layout), so hydrate the skeleton too.
  if (!hydrated || shell.isPending) return <ContextRouteSkeleton />;
  const deskId = deskIdFromTemplate(shell.data?.activeTemplateId) ?? "default";
  if (prefs.isPending) return <ContextRouteSkeleton />;
  const sample = prefs.data?.preferences.some((row) => row.key === "desk.sample" && row.value === true) === true;
  return <ContextLens deskId={deskId} state={sample ? "populated" : "empty"} initialTab={requested} search={params.get("search") ?? ""} who={params.get("who") ?? ""} ids={params.get("ids") ?? ""} repo={params.get("repo") ?? ""} />;
}
