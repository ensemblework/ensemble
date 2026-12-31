"use client";
/** @jsxRuntime automatic */

import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { api } from "@node/lib/api";
import { browserModeMemory, nodePermissionMode, PERMISSION_MODES, permissionModeEpoch, permissionModePatch, subscribePermissionMode, type PermissionMode } from "@node/lib/agent-permission";
import { keys } from "@node/lib/hooks";
import { filterModels, modelDetail, modelName, modelSections, sameModel, shortModelName } from "@node/lib/models";
import { toast, toastError } from "@node/lib/toast";
import type { NodeFull } from "@node/lib/types";
import { ModelLogo } from "../model-logo";
import { useModelOptions } from "../model-picker";
import { Spinner } from "../ui";

const THINKING = [
  { id: "low", label: "Low", hint: "Fastest" },
  { id: "medium", label: "Medium", hint: "" },
  { id: "high", label: "High", hint: "" },
] as const;
/** A mode named on the chip only when it is not the default (Review only). */
const MODE_SHORT: Record<PermissionMode, string | null> = { ask: "Ask first", review: null, unattended: "Unattended" };

/**
 * One quiet chip left of Send (spec §7): the node's model, thinking and permission mode ("gpt-6.1 · Medium ·
 * Ask first"), opening one popover above the composer with the three choices, the same as Node settings.
 * Each choice saves at once (`PATCH /api/node/nodes/:id`).
 */
export function ModelChip({ node }: { node: NodeFull }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { options, fallback } = useModelOptions(open);
  useSyncExternalStore(subscribePermissionMode, permissionModeEpoch, () => 0);
  const mode = nodePermissionMode(node, browserModeMemory());
  const effort = node.effort ?? "low";
  const current = options.find((row) => sameModel(row, node.provider, node.model));
  const preset = options.find((row) => row.default);
  const model = current ? shortModelName(current.label) : node.model ? modelName(options, node.provider, node.model, fallback) : shortModelName(preset?.label ?? fallback);
  const thinking = THINKING.find((row) => row.id === effort)?.label ?? "Low";
  const words = [model, thinking, MODE_SHORT[mode]].filter(Boolean).join(" · ");
  const sections = useMemo(() => modelSections(filterModels(options, query)), [options, query]);

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const change = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    try {
      await api(`/api/node/nodes/${node.id}`, { method: "PATCH", body });
      await client.invalidateQueries({ queryKey: keys.bootstrap });
      toast(done, "ok");
    } catch (failure) {
      toastError(failure);
    } finally {
      setBusy(false);
    }
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
  };
  const choice = (selected: boolean) => `flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] outline-none hover:bg-raised focus-visible:bg-raised ${selected ? "text-ink" : "text-ink/80"}`;
  const heading = "px-2.5 pb-1 pt-2 text-[12px] font-medium text-muted";

  return (
    <div ref={box} className="relative min-w-0" onKeyDown={onKey}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Model and permissions: ${words}`}
        title={words}
        onClick={() => setOpen(!open)}
        className="inline-flex h-8 max-w-[220px] items-center gap-1.5 rounded-full px-2 text-[12.5px] text-muted transition-colors duration-150 hover:bg-raised hover:text-ink"
        data-model-chip
      >
        <ModelLogo model={node.model ?? preset?.model ?? fallback} provider={node.provider} size={14} decorative />
        <span className="hidden min-w-0 truncate sm:inline">{words}</span>
        {busy ? <Spinner size={12} /> : <ChevronDown size={14} className="shrink-0" aria-hidden />}
      </button>
      {open ? (
        <div role="dialog" aria-label={`${node.name}'s model and permissions`} className="popover-in card-frame scroll-thin absolute bottom-full right-0 z-40 mb-2 max-h-[min(70dvh,560px)] w-[min(360px,calc(100vw-1.5rem))] overflow-y-auto p-1.5 shadow-pop">
          <p className={heading}>Model</p>
          {options.length > 8 ? (
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Find a model"
              aria-label="Find a model"
              className="search-field mx-1 mb-1 w-[calc(100%-0.5rem)] rounded-lg border border-line bg-bg px-2.5 py-1.5 text-[13px] outline-none placeholder:text-muted"
            />
          ) : null}
          <div role="listbox" aria-label="Model">
            {!query ? (
              <button type="button" role="option" aria-selected={!node.model} onClick={() => void change({ provider: null, model: null }, "Model saved.")} className={choice(!node.model)}>
                <ModelLogo model={preset?.model ?? fallback} provider={preset?.provider} size={18} decorative />
                <span className="min-w-0 flex-1 truncate">Default{preset ? ` · ${shortModelName(preset.label)}` : ""}</span>
                {!node.model ? <Check size={14} className="shrink-0" aria-hidden /> : null}
              </button>
            ) : null}
            {sections.flatMap((section) => [
              sections.length > 1 ? <p key={section.id} className="px-2.5 pb-0.5 pt-1.5 text-[11px] text-faint">{section.sub ? `${section.title} · ${section.sub}` : section.title}</p> : null,
              ...section.options.map((option) => {
                const selected = Boolean(node.model) && sameModel(option, node.provider, node.model);
                return (
                  <button key={`${option.provider}:${option.model}`} type="button" role="option" aria-selected={selected} title={modelDetail(option)} onClick={() => void change({ provider: option.provider, model: option.model }, "Model saved.")} className={choice(selected)}>
                    <ModelLogo model={option.model} provider={option.provider} size={18} decorative />
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                    {selected ? <Check size={14} className="shrink-0" aria-hidden /> : null}
                  </button>
                );
              }),
            ])}
          </div>
          <p className={`${heading} mt-1 border-t border-line pt-2.5`}>Thinking</p>
          <div role="radiogroup" aria-label="Thinking" className="flex gap-1 px-1.5 pb-1">
            {THINKING.map((row) => (
              <button
                key={row.id}
                type="button"
                role="radio"
                aria-checked={effort === row.id}
                onClick={() => effort !== row.id && void change({ effort: row.id }, "Thinking saved.")}
                className={`h-8 flex-1 rounded-full text-[13px] transition-colors duration-150 ${effort === row.id ? "bg-raised font-medium text-ink" : "text-muted hover:bg-raised/70 hover:text-ink"}`}
              >
                {row.label}
              </button>
            ))}
          </div>
          <p className={`${heading} mt-1 border-t border-line pt-2.5`}>Permissions</p>
          <div role="radiogroup" aria-label="Agent permissions">
            {PERMISSION_MODES.map((option) => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={mode === option.id}
                onClick={() => {
                  if (mode === option.id) return;
                  const patch = permissionModePatch(node.id, option.id, browserModeMemory());
                  void change({ autonomy: { ...node.autonomy, ...patch.autonomy } }, "Agent permissions saved.");
                }}
                className={`${choice(mode === option.id)} items-start`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block">{option.title}</span>
                  <span className="block text-[12px] leading-4 text-muted">{option.hint}</span>
                </span>
                {mode === option.id ? <Check size={14} className="mt-0.5 shrink-0" aria-hidden /> : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
