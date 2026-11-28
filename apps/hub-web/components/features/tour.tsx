"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { OPTIONAL_MODULES, hasModule, type OptionalModule } from "@ensemble/shared-types/modules";
import { isWidgetId, WIDGET_REGISTRY, type WidgetId } from "@ensemble/shared-types/widgets";
import { deskIdFromTemplate, type DeskId } from "@/components/desk/desks";
import { placeDeskTile } from "@/components/desk/place-tile";
import { api } from "@/lib/api";
import { appendDeskTile } from "@/lib/desk-added";
import { featureCopy } from "@/lib/features";

/** Starters that are a tile of the Today layout on a desk, not a card in the strip under it. */
const LAYOUT_TILE: Partial<Record<WidgetId, { key: string; name: string }>> = {
  "saved-plots": { key: "plots", name: "a Plots tile" },
};

/** The starters a feature can put on this Today. A layout tile needs a desk. */
export function startersFor(id: OptionalModule, desk: DeskId | null): WidgetId[] {
  return featureCopy(id).starters.filter((item): item is WidgetId => isWidgetId(item) && (!LAYOUT_TILE[item] || desk !== null));
}

/** "Add a Plots tile to Today?", one starter at a time. */
export function starterQuestion(id: WidgetId): string {
  return `Add ${LAYOUT_TILE[id]?.name ?? WIDGET_REGISTRY[id].label} to Today?`;
}

export function FeatureTour() {
  const client = useQueryClient();
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000 });
  const [feature, setFeatureId] = useState<OptionalModule | null>(null);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const desk = deskIdFromTemplate(shell.data?.activeTemplateId ?? null);

  useEffect(() => {
    const open = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (!id || !(OPTIONAL_MODULES as readonly string[]).includes(id)) return;
      setFeatureId(id as OptionalModule);
      setStep(0);
      setError("");
      setBusy(false);
    };
    window.addEventListener("ensemble:feature-tour", open);
    return () => window.removeEventListener("ensemble:feature-tour", open);
  }, []);

  // A feature with nothing this Today can place only needs a word that it is on; Plots without a desk needs none.
  const nothing = Boolean(feature && featureCopy(feature).starters.length && !startersFor(feature, desk).length);
  const shown = Boolean(feature && shell.data && !nothing);

  useEffect(() => {
    if (!feature || !shell.data) return;
    if (!hasModule(shell.data.modules, feature) || nothing) setFeatureId(null);
  }, [feature, shell.data, nothing]);

  const close = () => {
    setFeatureId(null);
    setStep(0);
    setBusy(false);
    setError("");
  };

  // Escape belongs to the dialog only while it is drawn.
  useEffect(() => {
    if (!shown) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [shown]);

  if (!feature || !shown) return null;
  const copy = featureCopy(feature);
  const starters = startersFor(feature, desk);
  const current = starters[step];
  const next = () => {
    setError("");
    setBusy(false);
    if (step >= starters.length - 1) close();
    else setStep(step + 1);
  };

  const add = async (id: WidgetId) => {
    setBusy(true);
    setError("");
    try {
      const tile = LAYOUT_TILE[id];
      if (tile && desk) await placeDeskTile(client, desk, tile.key);
      else await appendDeskTile(client, id);
      next();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="feature-tour-title"
        data-feature-tour={feature}
        data-tour-step={current ?? "note"}
        className="relative w-[min(400px,calc(100%-1rem))] rounded-2xl border border-line-strong bg-panel p-6 shadow-pop"
        style={{ animation: "pop-in var(--m-dur-ui) var(--m-ease-enter) both", boxShadow: "var(--elev-2)" }}
      >
        <button type="button" className="icon-btn absolute right-3 top-3" aria-label="Close" onClick={close}>
          <X size={16} />
        </button>
        {current ? (
          <h2 id="feature-tour-title" className="pr-8 text-[18px] font-semibold leading-snug">{starterQuestion(current)}</h2>
        ) : (
          <>
            <h2 id="feature-tour-title" className="pr-8 text-[18px] font-semibold leading-snug">{copy.label} is on</h2>
            <p className="mt-2 text-[14px] leading-6 text-muted">{copy.line}</p>
          </>
        )}
        {error ? <p className="mt-3 text-[13px] text-danger" role="alert">{error}</p> : null}
        <div className="mt-5 flex flex-wrap gap-2">
          {current ? (
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void add(current)}>
              {busy ? "Adding…" : "Add"}
            </button>
          ) : null}
          <button type="button" className="btn" disabled={busy} onClick={current ? next : close}>
            {current ? "Not now" : "Done"}
          </button>
        </div>
      </div>
    </div>
  );
}
