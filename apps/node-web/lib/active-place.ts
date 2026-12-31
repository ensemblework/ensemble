export const PLACE_BLOCKED_EVENT = "node:place-blocked";
/** This window hands Ensemble Node to a new window it is opening (Open in a new window, inside Ensemble). */
export const PLACE_HANDOFF_EVENT = "node:place-handoff";
const KEY = "node.active-place";
type Lease = { id: string; seq: number; accountId: string };
let lease: Lease | null = null;
let allowed = true;

export type OpenPlace = { windowId: string; surface: "node"; label: string; lastSeen: string };
export type PlaceAnswer = { allowed: boolean; code?: string; places: OpenPlace[] };

export function placeHeaders(): Record<string, string> {
  return lease ? { "x-ensemble-place": lease.id, "x-ensemble-place-account": lease.accountId, "x-ensemble-place-surface": "node" } : {};
}

export function placeQuery(): string {
  return lease ? `?${new URLSearchParams({ place: lease.id, placeAccount: lease.accountId })}` : "";
}

export function placeAllowed(): boolean { return allowed; }

/** Gives this window's place to the window it is about to open; components/active-place-gate.tsx releases it. */
export function handOffPlace() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PLACE_HANDOFF_EVENT));
}

/**
 * Where this window stands: `live` holds the place; `waiting` was refused (another window holds it,
 * or took it); `handed-off` gave it to a window it opened; `signed-out` got a 401.
 */
export type PlaceStatus = "joining" | "live" | "waiting" | "handed-off" | "signed-out";
/**
 * What prompts a request: `start` (the window opens), `timer` (the 10 s heartbeat), `seen` (someone
 * looks at this window again: it became visible or focused, or the Hub showed its Nodes tab),
 * `lapsed` (a request found the lease expired) and `use-here` (the button).
 */
export type PlaceTrigger = "start" | "timer" | "seen" | "lapsed" | "use-here";

/**
 * Whether this window asks for the place now, and whether it takes it over. Only the live window
 * heartbeats on its timer. A waiting window never does: it could take the place in the second a live
 * window spends reloading (and then sit in a tab or a hidden frame nobody looks at). It asks again
 * only when someone looks at it, with a plain join that succeeds only if the place is free, or on
 * Use here, which takes it over. A window that handed its place on, or was signed out, asks only on
 * Use here (signed out: never).
 */
export function placeAsk(status: PlaceStatus, trigger: PlaceTrigger): { replace?: "oldest" } | null {
  if (status === "signed-out") return null;
  if (trigger === "use-here") return { replace: "oldest" };
  if (status === "handed-off") return null;
  if (status === "waiting") return trigger === "seen" ? {} : null;
  return {};
}

/**
 * Whether an allowed answer still counts when it arrives. `epoch` counts what happened to this window
 * (it handed the place on, signed out, or another window took the place); a request remembers the epoch
 * it was sent in. A takeover (Use here) counts unless the window signed out meanwhile. A plain join or
 * heartbeat counts only if nothing happened since it was sent: a heartbeat already on its way must not
 * undo a hand-off or a replacement.
 */
export function joinStillCounts(sent: { epoch: number; replace?: string }, now: { epoch: number; status: PlaceStatus }): boolean {
  if (now.status === "signed-out") return false;
  if (sent.replace) return true;
  return sent.epoch === now.epoch && now.status !== "handed-off";
}

/**
 * What a refusal means for this window. Node is live in one place per account: a refusal because
 * another window holds the place (or took it) shows "open in another window"; an expired lease
 * (a computer that slept) only needs a fresh heartbeat; a changed account reloads.
 */
export function placeRefusal(code: string | undefined): "elsewhere" | "rejoin" | "account" {
  if (code === "PLACE_ACCOUNT_CHANGED") return "account";
  if (code === "PLACE_EXPIRED") return "rejoin";
  return "elsewhere";
}
export function setPlaceAllowed(value: boolean) {
  allowed = value;
}

export function nextPlaceInput() {
  if (!lease) throw new Error("This window has not joined Ensemble Node.");
  lease.seq += 1;
  try { window.sessionStorage.setItem(KEY, JSON.stringify(lease)); }
  catch { console.warn("This window could not keep its Node place id across reloads."); }
  return { ...lease, surface: "node" as const };
}

/** A duplicated tab copies sessionStorage; a held Web Lock gives the new tab its own id. */
export async function acquirePlace(accountId: string): Promise<() => void> {
  let saved: Partial<Lease> | null = null;
  try { saved = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null"); }
  catch { console.warn("This window could not restore its Node place id."); }
  const id = typeof saved?.id === "string" && /^[a-f0-9-]{36}$/.test(saved.id) ? saved.id : crypto.randomUUID();
  const seq = typeof saved?.seq === "number" && Number.isSafeInteger(saved.seq) && saved.seq >= 0 ? saved.seq : 0;
  if (!navigator.locks) {
    const mine: Lease = { id: crypto.randomUUID(), seq: 0, accountId };
    lease = mine;
    return () => { if (lease === mine) { lease = null; allowed = true; } };
  }
  return new Promise((resolve, reject) => {
    const lock = (wanted: string, serial: number) => {
      void navigator.locks.request(`node.place:${wanted}`, { ifAvailable: true }, async held => {
        if (!held) { lock(crypto.randomUUID(), 0); return; }
        const mine: Lease = { id: wanted, seq: serial, accountId };
        lease = mine;
        // Clears only its own lease: a gate mounted again meanwhile (React's dev double effects, a route
        // change between layouts) keeps the lease it took, so its heartbeats and release still work.
        await new Promise<void>(release => resolve(() => { if (lease === mine) { lease = null; allowed = true; } release(); }));
      }).catch(reject);
    };
    lock(id, seq);
  });
}
