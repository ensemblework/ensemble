"use client";

import { createContext, useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { BUILDER_MODULES, hasModule, type OptionalModule } from "@ensemble/shared-types/modules";
import { api, inItemView } from "./api";

/**
 * The modules a shared item or public link says its owner's space has (`drawings` from GET /api/sharing/open/:id
 * and GET /api/links/open), for the item view, which has no shell to ask.
 */
export const ItemModules = createContext<Partial<Record<OptionalModule, boolean>> | null>(null);

/**
 * Whether a module every profile is offered (drawings, diagrams, plots) is on: true, false, or null while the
 * shell loads. Unlike `useModuleState` (`use-module.ts`) it needs no desk catalogue to work out the profile,
 * so a page header that only asks about drawings stays small. On a shared item or a public link, what it opened
 * with says (`ItemModules`). A module that depends on the profile (Code and the like, `BUILDER_MODULES`) asks
 * `useModuleState`.
 */
export function useOpenModuleState(id: OptionalModule): boolean | null {
  const item = useContext(ItemModules);
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000, enabled: !inItemView() });
  if (BUILDER_MODULES.includes(id)) throw new Error(`${id} depends on the profile: ask useModuleState`);
  if (inItemView()) return item?.[id] ?? null;
  if (!shell.data) return null;
  return hasModule(shell.data.modules, id);
}
