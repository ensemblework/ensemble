"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { isWorkspace } from "@ensemble/shared-types";
import { api } from "@/lib/api";
import { readAdded } from "@/lib/desk-added";
import type { Preferences } from "@/lib/preference-write";
import { useModuleOn } from "@/lib/use-module";

const SAMPLE = [
  { id: "sample-0", title: "Training runs", datasetName: "runs", config: { kind: "workspace" } },
  { id: "sample-1", title: "Ablations", datasetName: "ablation", config: { kind: "workspace" } },
  { id: "sample-2", title: "Loss by step", datasetName: "train", config: {} },
];

/** Where a row of the plots list opens: a plot space on its canvas, a saved single plot in its editor. */
export function plotHref(row: { id: string; config: unknown }): string {
  return isWorkspace(row.config) ? `/plots?space=${row.id}` : `/plots/${row.id}`;
}

/** The newest plot spaces and saved plots. The preview draws sample rows and fetches nothing. */
export function PlotsStrip({ preview = false }: { preview?: boolean }) {
  const on = useModuleOn("plots");
  const plots = useQuery({ queryKey: ["plots"], queryFn: api.plots, enabled: on && !preview, staleTime: 30_000 });
  const rows = preview ? SAMPLE : (plots.data?.plots ?? []);
  if (!preview && plots.isSuccess && !rows.length) {
    return <div className="col gap8" style={{ fontSize: 13, color: "var(--muted)" }}>No plots yet. <Link href="/plots" className="qadd">Open Plots →</Link></div>;
  }
  return (
    <div data-plots-live className="col gap8">
      {rows.slice(0, 4).map((row) => {
        const body = (
          <>
            <span className="trunc" style={{ fontSize: 13, fontWeight: 600 }}>{row.title || "Untitled plot"}</span>
            {row.datasetName ? <span className="faint trunc" style={{ fontSize: 12, maxWidth: "46%" }}>{row.datasetName}</span> : null}
          </>
        );
        return preview ? (
          <span key={row.id} className="row sb" style={{ gap: 8, minWidth: 0 }}>{body}</span>
        ) : (
          <Link key={row.id} href={plotHref(row)} className="row sb" style={{ gap: 8, minWidth: 0 }}>{body}</Link>
        );
      })}
    </div>
  );
}

/** Plots put on Today before it was a tile of the layout: the old starter card, or the `desk.plots` flag. */
export function plotsPlacedBefore(preferences: Preferences["preferences"] | undefined): boolean {
  return readAdded(preferences).includes("saved-plots") || preferences?.find((row) => row.key === "desk.plots")?.value === true;
}
