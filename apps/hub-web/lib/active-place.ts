export const PLACE_HEADER = "x-ensemble-place";
export const PLACE_ACCOUNT_HEADER = "x-ensemble-place-account";
export const PLACE_BLOCKED_EVENT = "ensemble:place-blocked";
const KEY = "ensemble.active-place";
let current: { id: string; seq: number; accountId?: string } | null = null;

export function placeHeaders(): Record<string, string> {
  return current ? { [PLACE_HEADER]: current.id, ...(current.accountId ? { [PLACE_ACCOUNT_HEADER]: current.accountId } : {}) } : {};
}

export function nextPlaceInput(surface: "hub" | "desktop") {
  if (!current) throw new Error("This window has not joined Ensemble.");
  current.seq += 1;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // The in-memory id still distinguishes this tab when storage is unavailable.
  }
  return { ...current, surface };
}

const remember = (value: { id: string; seq: number; accountId?: string }) => {
  current = value;
  try { sessionStorage.setItem(KEY, JSON.stringify(value)); } catch { /* The in-memory id still distinguishes this tab. */ }
};

/**
 * One id per tab, kept in sessionStorage so a reload is the same place.
 * Web Locks give a duplicated tab (whose storage starts as a copy) its own id.
 * Without locks the saved id is reused: two copies can share a slot, which is
 * safer than every load counting as a new place.
 */
export async function acquirePlace(accountId?: string): Promise<() => void> {
  let saved: { id?: unknown; seq?: unknown } = {};
  try { saved = JSON.parse(sessionStorage.getItem(KEY) ?? "{}"); } catch { /* Storage is optional. */ }
  const id = typeof saved?.id === "string" && /^[a-f0-9-]{36}$/.test(saved.id) ? saved.id : crypto.randomUUID();
  const seq = typeof saved?.seq === "number" && Number.isSafeInteger(saved.seq) && saved.seq >= 0 ? saved.seq : 0;
  if (!navigator.locks?.request) {
    const mine = { id, seq, accountId };
    remember(mine);
    return () => { if (current === mine) current = null; };
  }
  return new Promise((resolve, reject) => {
    const lock = (wanted: string, serial: number, attempt: number) => {
      void navigator.locks.request(`ensemble.place:${wanted}`, { ifAvailable: true }, async (held) => {
        // A reload can ask before the previous document drops the lock. One short retry keeps that id;
        // a lock that stays taken is another tab, which needs its own.
        if (!held && attempt < 1) {
          await new Promise((retry) => setTimeout(retry, 50));
          lock(wanted, serial, attempt + 1);
          return;
        }
        if (!held) { lock(crypto.randomUUID(), 0, 0); return; }
        const mine = { id: wanted, seq: serial, accountId };
        remember(mine);
        await new Promise<void>((release) => {
          resolve(() => { if (current === mine) current = null; release(); });
        });
      }).catch(reject);
    };
    lock(id, seq, 0);
  });
}

export type OpenPlace = { windowId: string; surface: "hub" | "node" | "desktop"; label: string; lastSeen: string };
export type PlaceAnswer = { allowed: boolean; code?: string; places: OpenPlace[] };

/** The chooser is for a further place past the cap, or a place another window took. A lapsed lease is not one of these. */
export function placeNeedsChoice(code: string | undefined): boolean {
  return code === "PLACE_LIMIT" || code === "PLACE_REPLACED" || code === "PLACE_WRONG_SURFACE";
}
