/**
 * This browser window's own id, made once per page (1 to 64 of A-Z, a-z, 0-9, `_` and `-`, as hub-api's
 * `CLIENT_ID` in lib/code-watch.ts takes it). A Code thread's watch names its window with it, so closing the
 * thread in one window clears only that window's mark and another window on the thread keeps holding its asks.
 * Not kept across reloads or copied into a duplicated tab: each page is its own window.
 */
let id: string | null = null;

export function windowClient(): string {
  // A page served over plain http has no randomUUID.
  id ??= (globalThis.crypto?.randomUUID?.() ?? `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || "window";
  return id;
}
