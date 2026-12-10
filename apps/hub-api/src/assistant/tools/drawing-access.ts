import { currentScope } from "../../sharing/context.js";
import type { RouteKind, Target } from "../../drawings/store.js";
import type { ToolContext } from "../types.js";

// Who may reach a drawing target through the assistant's drawing tools (drawings.ts, write-like-me.ts).

const SHARED_ROUTES: Readonly<Record<string, readonly RouteKind[]>> = { page: ["page"], task: ["task"], diagram: ["diagram"], meeting: ["meeting"] };

/**
 * Whether this call may open `route`/`id`: anyone in the space (the owner or a member), or a single-item share
 * for that very item. A public link, or a share of anything else, reaches no ink through these tools.
 */
export function mayOpen(route: RouteKind, id: string, target?: Target | null): boolean {
  const access = currentScope()?.access;
  if (!access || access.kind === "owner" || access.kind === "member") return true;
  if (access.kind !== "share") return false;
  if (!(SHARED_ROUTES[access.resource] ?? []).includes(route)) {
    // A task share reaches its task's page, asked for as a page.
    return access.resource === "task" && route === "page" && Boolean(target?.taskId) && target!.taskId === access.resourceId;
  }
  return access.resourceId === id;
}

/** The person acting: the signed-in account (their consent and handwriting are theirs), or the space when alone. */
export function accountOf(ctx: ToolContext): string {
  return currentScope()?.accountId ?? ctx.userId;
}
