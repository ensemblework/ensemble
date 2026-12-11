import { requireBrowserOrPhone } from "../bridge/auth.js";
import { accountIdOf, type AuthVia, type TokenScope } from "../lib/auth.js";
import { isInjected } from "../lib/injected.js";

/**
 * Who made a block diagram's content (`block_diagrams.made_by`, and for a person `made_by_account`), so learning how
 * the person draws diagrams reads only what they made themselves (docs/stylus-drawing-build.md D6). A write is a
 * person's from their signed-in page, the desktop app or their phone (on a no-login local install, every local
 * caller); an agent's from the assistant (its route-backed calls carry the person's cookie, marked injected) or any
 * other key. Another person writing it, or an agent, makes it "both". A diagram made before this was recorded is
 * unknown (null) and stays unknown, since its revisions do not say who wrote them.
 */
export type MadeBy = "person" | "agent" | "both";
export type Writer = "person" | "agent";
/** Who writes: a person and their account, or an agent. */
export type Author = { writer: "person"; account: string } | { writer: "agent" };
export const AGENT: Author = { writer: "agent" };

type Request = { authVia?: AuthVia; tokenScope?: TokenScope; headers: Record<string, string | string[] | undefined> };

export function writerOf(request: Request): Writer {
  if (isInjected(request.headers)) return "agent";
  try {
    requireBrowserOrPhone(request);
    return "person";
  } catch {
    return "agent";
  }
}

export function authorOf(request: Request & Parameters<typeof accountIdOf>[0]): Author {
  return writerOf(request) === "person" ? { writer: "person", account: accountIdOf(request) } : AGENT;
}

export type Made = { madeBy: MadeBy | null; madeByAccount: string | null };

/**
 * Who made it after `author` writes its content: a new diagram is its author's; unknown stays unknown; the same
 * person keeps it theirs; anyone else (another person, or an agent on a person's) makes it both.
 */
export function madeAfter(current: { madeBy?: string | null; madeByAccount?: string | null } | null, author: Author, creating = false): Made {
  if (creating) return author.writer === "person" ? { madeBy: "person", madeByAccount: author.account } : { madeBy: "agent", madeByAccount: null };
  const madeBy = current?.madeBy;
  if (madeBy !== "person" && madeBy !== "agent" && madeBy !== "both") return { madeBy: null, madeByAccount: null };
  if (madeBy === "person" && author.writer === "person" && author.account === current?.madeByAccount) return { madeBy: "person", madeByAccount: author.account };
  if (madeBy === "agent" && author.writer === "agent") return { madeBy: "agent", madeByAccount: null };
  return { madeBy: "both", madeByAccount: null };
}
