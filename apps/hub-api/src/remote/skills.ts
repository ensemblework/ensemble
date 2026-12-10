/**
 * This computer's copy of its owner's skills (docs/26 §3.1), kept with the device token: synced when the
 * event stream opens, on `skills.changed`, and at most every six hours besides. The CLI's `ensemble mcp`
 * reads the same folder and syncs it with its own key; one sync runs at a time either way.
 */
import { skillsRoot, SYNC_PATHS, syncSkills, type SyncResult } from "@ensemble/skill-library/local";
import { stateDir } from "./store.js";

const FALLBACK_MS = 6 * 60 * 60_000;

let running: Promise<SyncResult> | null = null;
let again = false;
let lastAt = 0;
/** The newest server, token and log: a sync queued behind a running one uses these, not the ones it was asked with. */
let latest: { base: string; token: string; log: (message: string, error?: unknown) => void } | null = null;

export const deviceSkillsRoot = () => skillsRoot(stateDir());

/** Brings the copy up to date; a call while one runs makes one more after it, with the latest credentials. */
export function syncDeviceSkills(base: string, token: string, log: (message: string, error?: unknown) => void): void {
  latest = { base, token, log };
  if (running) {
    again = true;
    return;
  }
  lastAt = Date.now();
  running = syncSkills({ root: deviceSkillsRoot(), apiBase: base, via: "device", headers: { authorization: `Bearer ${token}` } });
  void running
    .then((result) => {
      if (result.status === "failed" || result.error) log(`skills copy: ${result.error ?? result.status}`);
    })
    .catch((error: unknown) => log("skills copy failed", error))
    .finally(() => {
      running = null;
      if (!again || !latest) return;
      again = false;
      syncDeviceSkills(latest.base, latest.token, latest.log);
    });
}

/**
 * Brings the copy up to date and waits for it: a run needs a skill the copy does not hold yet, or holds in an
 * older version. A sync already running is waited for instead. False when this computer has not synced since
 * it started (not paired, or its event stream not open yet).
 */
export async function syncDeviceSkillsNow(): Promise<boolean> {
  if (!latest) return false;
  if (!running) syncDeviceSkills(latest.base, latest.token, latest.log);
  await running?.catch(() => undefined);
  return true;
}

/** One skill's text by its id, as the copy fetches it (the device's body route); null when it cannot be had. */
export async function deviceSkillBody(id: string, fetcher: typeof fetch = fetch): Promise<string | null> {
  if (!latest) return null;
  const answer = await fetcher(`${latest.base}${SYNC_PATHS.device.body(id)}`, { headers: { authorization: `Bearer ${latest.token}` }, signal: AbortSignal.timeout(15_000), redirect: "error" }).catch(() => null);
  return answer?.ok ? await answer.text().catch(() => null) : null;
}

/** The fallback when no event came: on a heartbeat, once the last sync is six hours old. */
export function syncDeviceSkillsIfStale(base: string, token: string, log: (message: string, error?: unknown) => void): void {
  if (Date.now() - lastAt >= FALLBACK_MS) syncDeviceSkills(base, token, log);
}
