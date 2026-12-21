"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { FileUp, LayoutGrid, Plus, RefreshCw } from "lucide-react";
import { CONNECTOR_QUERY, connectorsApi } from "@/lib/api-connectors";
import type { CatalogEntry } from "@/lib/api-connectors";
import { relative } from "@/lib/format";
import { QueryError, SectionCard, SkeletonRows, Spinner } from "../ui";
import { BrandLogo } from "./brand-logo";
import { entryStatus, featuredEntries, isConnected } from "./catalog-view";
import { StatusBadge } from "./connector-detail";
import { useCatalog } from "./use-connectors";

function lastSync(entry: CatalogEntry): string | null {
  const times = Object.values(entry.state.sources ?? {})
    .map((source) => source.lastSyncAt)
    .filter((value): value is string => Boolean(value))
    .sort();
  return times[times.length - 1] ?? null;
}

/** The sources of a connected app whose last sync failed, with the error each gave. */
function failedSources(entry: CatalogEntry): Array<{ id: string; error: string }> {
  return Object.entries(entry.state.sources ?? {}).flatMap(([id, source]) => (source.enabled && source.lastError ? [{ id, error: source.lastError }] : []));
}

const ACTION: Record<ReturnType<typeof entryStatus>, string> = {
  connected: "Manage",
  attention: "Fix",
  pending: "Continue",
  available: "Connect",
  not_set_up: "Details",
  soon: "Details",
};

/** Settings → Connections: the five apps most people connect, and the way into everything else. */
export function ConnectionsOverview({
  onOpenConnector,
  onBrowse,
  onImport,
  onCustom,
}: {
  onOpenConnector: (id: string) => void;
  onBrowse: (category?: string) => void;
  onImport: () => void;
  onCustom: () => void;
}) {
  const catalog = useCatalog();
  const entries = catalog.data?.entries ?? [];
  const featured = featuredEntries(entries);
  const featuredIds = new Set(featured.map((entry) => entry.id));
  // A connected app that could not finish syncing is listed with the featured ones, so its error and Retry show.
  const failing = entries.filter((entry) => !featuredIds.has(entry.id) && entryStatus(entry) === "attention");
  const listed = [...featured, ...failing];
  const listedIds = new Set(listed.map((entry) => entry.id));
  const others = entries.filter((entry) => !listedIds.has(entry.id) && isConnected(entry));
  const client = useQueryClient();
  // Each app retries on its own: one app's sync running or failing never holds or hides another's.
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(new Set());
  const [retryErrors, setRetryErrors] = useState<Readonly<Record<string, string>>>({});
  const retry = async (entry: CatalogEntry) => {
    setRetrying((current) => new Set(current).add(entry.id));
    setRetryErrors(({ [entry.id]: _old, ...rest }) => rest);
    const problems: string[] = [];
    for (const source of failedSources(entry)) {
      try {
        const result = await connectorsApi.syncSource(source.id);
        if (!result.ok) problems.push(result.message);
      } catch (error) {
        problems.push((error as Error).message || "The sync did not start.");
      }
    }
    if (problems.length) setRetryErrors((current) => ({ ...current, [entry.id]: problems.join(" ") }));
    setRetrying((current) => {
      const next = new Set(current);
      next.delete(entry.id);
      return next;
    });
    void client.invalidateQueries({ queryKey: CONNECTOR_QUERY.catalog });
  };
  return (
    <SectionCard
      title="Connections"
      description="The apps Ensemble reads, and changes after your Apply."
    >
      {catalog.isLoading ? (
        <SkeletonRows count={5} rowClassName="h-12" />
      ) : catalog.error ? (
        <QueryError error={catalog.error as Error} retry={() => void catalog.refetch()} />
      ) : (
        <ul className="-my-1 divide-y divide-[var(--line)]" data-testid="featured-connectors">
          {listed.map((entry) => {
            const status = entryStatus(entry);
            const synced = isConnected(entry) ? lastSync(entry) : null;
            const failed = failedSources(entry);
            const busy = retrying.has(entry.id);
            const retryError = retryErrors[entry.id];
            return (
              <li key={entry.id} className="flex items-center gap-3 py-2.5" data-connector={entry.id}>
                <BrandLogo id={entry.logo} name={entry.name} size={32} decorative />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13.5px] font-medium">{entry.name}</div>
                  <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted">
                    <StatusBadge entry={entry} plain />
                    {synced ? <span className="text-faint">synced {relative(synced)}</span> : null}
                  </div>
                  {retryError || failed.length ? (
                    <div role={retryError ? "alert" : undefined} className="mt-0.5 truncate text-[12px] text-danger" title={retryError ?? failed.map((source) => source.error).join("\n")}>
                      {retryError ?? failed[0]!.error}
                    </div>
                  ) : null}
                </div>
                {failed.length ? (
                  <button type="button" className="btn shrink-0" aria-label={`Retry syncing ${entry.name}`} disabled={busy} onClick={() => void retry(entry)}>
                    {busy ? <Spinner size={12} /> : <RefreshCw size={11} />} Retry
                  </button>
                ) : null}
                <button
                  type="button"
                  className={status === "available" ? "btn shrink-0" : "btn-ghost shrink-0"}
                  aria-label={`${ACTION[status]} ${entry.name}`}
                  aria-haspopup="dialog"
                  onClick={() => onOpenConnector(entry.id)}
                >
                  {ACTION[status]}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {others.length ? (
        <p className="mt-3 text-[12.5px] text-muted">
          Also connected: {others.map((entry) => entry.name).join(", ")}.{" "}
          <button type="button" className="text-accent hover:underline" onClick={() => onBrowse("connected")}>
            See all
          </button>
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
        <button type="button" className="btn-primary" aria-haspopup="dialog" onClick={() => onBrowse()}>
          <LayoutGrid size={12} /> Browse connectors
        </button>
        <button type="button" className="btn" aria-haspopup="dialog" onClick={onImport}>
          <FileUp size={12} /> Import from other apps
        </button>
        <button type="button" className="btn-ghost" aria-haspopup="dialog" onClick={onCustom}>
          <Plus size={12} /> Add custom connector (MCP URL)
        </button>
      </div>
    </SectionCard>
  );
}
