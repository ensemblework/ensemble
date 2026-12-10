import { requireBrowserOrPhone } from "../bridge/auth.js";
import type { AuthVia, TokenScope } from "../lib/auth.js";

/**
 * Who made a block diagram's content (`block_diagrams.made_by`), so learning how the person draws diagrams reads only
 * what they made themselves (docs/stylus-drawing-build.md D6). A write is the person's from a signed-in page, the
 * desktop app or their phone, and an agent's from the assistant or any other key. A diagram made before this was
 * recorded is unknown (null) and stays unknown, since its revisions do not say who wrote them.
 */
export type MadeBy = "person" | "agent" | "both";
export type Writer = "person" | "agent";

export function writerOf(request: { authVia?: AuthVia; tokenScope?: TokenScope }): Writer {
  try {
    requireBrowserOrPhone(request);
    return "person";
  } catch {
    return "agent";
  }
}

/** Who made it after `writer` writes: a new diagram is the writer's; unknown stays unknown; two writers make both. */
export function madeByAfter(current: string | null | undefined, writer: Writer, creating = false): MadeBy | null {
  if (creating) return writer;
  if (current !== "person" && current !== "agent" && current !== "both") return null;
  return current === writer ? writer : "both";
}
