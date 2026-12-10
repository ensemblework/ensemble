"use client";

import { useQuery } from "@tanstack/react-query";
import { BUILDER_MODULES, hasModule, type OptionalModule } from "@ensemble/shared-types/modules";
import { api, inItemView } from "./api";

/**
 * Whether a module every profile is offered (drawings, diagrams, plots) is on: true, false, or null while the
 * shell loads. Unlike `useModuleState` (`use-module.ts`) it needs no desk catalogue to work out the profile,
 * so a page header that only asks about drawings stays small. A module that depends on the profile (Code and
 * the like, `BUILDER_MODULES`) asks `useModuleState`.
 */
export function useOpenModuleState(id: OptionalModule): boolean | null {
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000, enabled: !inItemView() });
  if (BUILDER_MODULES.includes(id)) throw new Error(`${id} depends on the profile: ask useModuleState`);
  if (!shell.data || inItemView()) return null;
  return hasModule(shell.data.modules, id);
}
