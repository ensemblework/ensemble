"use client";

import { ListSearch, SplitView } from "../skills-page";

/**
 * The Roles tab of the Skills page (SPEC §6). The page mounts these three in its shell:
 * - `useRolesTab()`: whether the tab shows, and its count for the tab bar;
 * - `RolesAction`: the header button ("New role");
 * - `RolesTab`: the list and the editor, in `SplitView`, with `useSkillsPage()` for the search, the open
 *   role (`?role=`) and `select`.
 * The tab stays hidden until roles are built.
 */
export function useRolesTab(): { shown: boolean; count: number | undefined } {
  return { shown: false, count: undefined };
}

export function RolesAction() {
  return null;
}

export function RolesTab() {
  return <SplitView list={<ListSearch placeholder="Search roles" />} detail={null} backLabel="All roles" />;
}
