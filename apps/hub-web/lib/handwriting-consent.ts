import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

type ShellCache = { user?: Record<string, unknown> };
type MeCache = Awaited<ReturnType<typeof api.me>>;

/**
 * Turns the account's "Let Ensemble's AI read and learn my handwriting" on or off, as `setFeature` (lib/features.ts)
 * does the modules: a shell answer already in flight is cancelled first, so it cannot flip the switch back after this
 * write, and both caches take the result before the shell is read again.
 */
export async function setHandwritingAi(client: QueryClient, on: boolean): Promise<Awaited<ReturnType<typeof api.updateMe>>> {
  await client.cancelQueries({ queryKey: ["shell"] });
  try {
    const result = await api.updateMe({ handwritingAi: on });
    client.setQueryData<ShellCache>(["shell"], (current) => (current?.user ? { ...current, user: { ...current.user, handwritingAi: result.user.handwritingAi } } : current));
    client.setQueryData<MeCache>(["me"], (old) => (old ? { ...old, user: { ...old.user, ...result.user } } : old));
    return result;
  } finally {
    void client.invalidateQueries({ queryKey: ["shell"] });
  }
}
