import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

type ShellCache = { user?: Record<string, unknown> };
type MeCache = Awaited<ReturnType<typeof api.me>>;

/** The two caches that hold the account's switch: the shell (sidebar, layout) and /api/auth/me (settings). */
const HOLDERS = [["shell"], ["me"]] as const;

/**
 * Turns the account's "Let Ensemble's AI read and learn my handwriting" on or off, as `setFeature` (lib/features.ts)
 * does the modules. A read of either cache already on its way is cancelled before the write, and one that started
 * while the write was on its way is cancelled after it, so an answer from before the write never flips the switch
 * back; both caches then take the write's answer, and both are read again whether the write worked or not (a
 * cancelled first read has nothing to show until then).
 */
export async function setHandwritingAi(client: QueryClient, on: boolean): Promise<Awaited<ReturnType<typeof api.updateMe>>> {
  const cancel = () => Promise.all(HOLDERS.map((queryKey) => client.cancelQueries({ queryKey })));
  await cancel();
  try {
    const result = await api.updateMe({ handwritingAi: on });
    await cancel();
    client.setQueryData<ShellCache>(["shell"], (current) => (current?.user ? { ...current, user: { ...current.user, handwritingAi: result.user.handwritingAi } } : current));
    client.setQueryData<MeCache>(["me"], (old) => (old ? { ...old, user: { ...old.user, ...result.user } } : old));
    return result;
  } finally {
    for (const queryKey of HOLDERS) void client.invalidateQueries({ queryKey });
  }
}
