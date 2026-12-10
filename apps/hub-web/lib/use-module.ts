"use client";

import { useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { hasModule, moduleFitsProfile, type OptionalModule } from "@ensemble/shared-types/modules";
import { shellProfile } from "@/components/desk/tile-catalog";
import { api, inItemView } from "./api";
import { ItemModules } from "./module-flag";

export { ItemModules };

/** True, false, or null while the shell is still loading. */
export function useModuleState(id: OptionalModule): boolean | null {
  const item = useContext(ItemModules);
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000, enabled: !inItemView() });
  // A shared item or public link: what it opened with says, else unknown.
  if (inItemView()) return item?.[id] ?? null;
  if (!shell.data) return null;
  // A module the profile is not offered (Code for a lawyer) counts as off, whatever the set says.
  return hasModule(shell.data.modules, id) && moduleFitsProfile(id, shellProfile(shell.data));
}

/**
 * True when this account has the optional module on. False until the shell
 * loads, so a gated control never fires a request the API would refuse.
 */
export function useModuleOn(id: OptionalModule): boolean {
  return useModuleState(id) === true;
}

/**
 * Whether this account may use this server's own folders: `/api/code/*` and `/api/workspace/*` (the
 * shell's `hostCode`). False on Ensemble on the web except for its operator; the Code tab works on
 * paired computers there. Null while the shell loads; a server that does not say is taken as yes.
 */
export function hostCodeFrom(shell: { hostCode?: boolean } | null | undefined): boolean | null {
  return shell ? shell.hostCode !== false : null;
}

export function useHostCode(): boolean | null {
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000, enabled: !inItemView() });
  if (!shell.data || inItemView()) return null;
  return hostCodeFrom(shell.data);
}
