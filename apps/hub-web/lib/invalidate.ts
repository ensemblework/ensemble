"use client";

import type { QueryClient } from "@tanstack/react-query";

const pending = new Map<string, number>();

/**
 * Coalesce the mutation's invalidate with the SSE event for the same key.
 * The API publishes the event before the HTTP response returns, so both
 * land inside this window and become one refetch.
 */
/** Like invalidateSoon, for queries a key prefix cannot name; `id` groups a burst of events. */
export function invalidateWhereSoon(client: QueryClient, id: string, match: (queryKey: readonly unknown[]) => boolean, wait = 60): void {
  const key = `where:${id}`;
  const existing = pending.get(key);
  if (existing) window.clearTimeout(existing);
  pending.set(
    key,
    window.setTimeout(() => {
      pending.delete(key);
      void client.invalidateQueries({ predicate: (query) => match(query.queryKey) });
    }, wait),
  );
}

export function invalidateSoon(client: QueryClient, queryKey: readonly unknown[], wait = 60): void {
  const id = JSON.stringify(queryKey);
  const existing = pending.get(id);
  if (existing) window.clearTimeout(existing);
  pending.set(
    id,
    window.setTimeout(() => {
      pending.delete(id);
      void client.invalidateQueries({ queryKey: [...queryKey] });
    }, wait),
  );
}
