"use client";
/** @jsxRuntime automatic */

import { ChevronRight, CircleAlert, Download, FileText, FolderOpen, Globe, Image as ImageIcon, ListChecks, Pencil, Search, SquareTerminal, Wrench } from "lucide-react";
import { useState } from "react";
import { connectorLogo, toolConnectorId } from "@node/lib/connector-logos";
import { formatEntityText } from "@node/lib/entity-text";
import { stepKind, stepsLabel, stepWords, type StepKind } from "@node/lib/steps";
import type { EntityRef } from "@node/lib/entity-text";
import { ConnectorLogo } from "../connector-logo";
import { External } from "../ui";
import { StillMark } from "../motion/agent-activity-mark";

export type Step = { id?: string; name: string; state?: string; summary?: string | null; href?: string | null; refs?: EntityRef[] };

const KIND_ICON: Record<Exclude<StepKind, "agent">, typeof Wrench> = {
  read: FileText,
  list: FolderOpen,
  search: Search,
  web: Globe,
  fetch: Globe,
  edit: Pencil,
  command: SquareTerminal,
  plan: ListChecks,
  image: ImageIcon,
  save: Download,
  other: Wrench,
};

/** A step's icon: the connector's logo, Ensemble's knot for a helper, else its kind's (spec §3.2). */
export function StepIcon({ name, size = 14 }: { name: string; size?: number }) {
  const connector = toolConnectorId(name);
  if (connector && connectorLogo(connector)) return <ConnectorLogo id={connector} size={size} />;
  const kind = stepKind(name);
  if (kind === "agent") return <span className="shrink-0 text-muted"><StillMark /></span>;
  const Icon = KIND_ICON[kind];
  return <Icon size={size} className="shrink-0 text-muted" aria-hidden />;
}

const appLink = (href: string | null | undefined, app: string) => (href ? (href.startsWith("http") ? href : `${app}${href}`) : null);

/**
 * A reply's steps, folded to one line above it (spec §4.4): "Read 5 files and ran 2 commands ›", "6 steps ›"
 * while it works (`count`: every call so far, when only the last few are known). Open, each step is a row
 * with its icon, a plain verb and its target; a failed one is marked.
 */
export function StepsRow({ steps, count, durationMs, appOrigin = "" }: { steps: readonly Step[]; count?: number; durationMs?: number | null; appOrigin?: string }) {
  const [open, setOpen] = useState(false);
  if (!steps.length && !count) return null;
  const label = count && count > steps.length ? { text: `${count} steps`, failed: steps.filter((step) => step.state === "failed").length } : stepsLabel(steps, durationMs);
  return (
    <div className="flex flex-col items-start" data-steps-row>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-md px-1.5 text-[13px] text-muted transition-colors duration-150 hover:bg-raised hover:text-ink"
      >
        <span className="min-w-0 truncate">{label.text}</span>
        {label.failed ? <span className="shrink-0 text-danger">· {label.failed} failed</span> : null}
        <ChevronRight size={14} className={`shrink-0 transition-transform duration-150 ${open ? "rotate-90" : ""}`} aria-hidden />
      </button>
      {open ? (
        <ul className="scroll-thin ml-2 mt-1 max-h-[280px] w-full max-w-full overflow-y-auto border-l border-line pl-3" aria-label="Steps">
          {steps.map((step, at) => {
            const words = stepWords(step);
            const target = words.target ? formatEntityText(words.target, step.refs, { plain: true }) : null;
            const link = appLink(step.href, appOrigin);
            const body = (
              <>
                <StepIcon name={step.name} />
                <span className="shrink-0">{words.verb}</span>
                {target ? <span className="min-w-0 truncate font-mono text-[12px] text-ink/80">{target}</span> : null}
                {step.state === "failed" ? <CircleAlert size={14} className="shrink-0 text-danger" aria-label="Failed" role="img" /> : null}
              </>
            );
            return (
              <li key={step.id ?? at} className="flex min-h-7 max-w-full items-center">
                {link ? (
                  <External href={link} className="flex min-w-0 max-w-full items-center gap-2 text-[13px] text-muted hover:text-ink" title={target ?? undefined}>
                    {body}
                  </External>
                ) : (
                  <span className="flex min-w-0 max-w-full items-center gap-2 text-[13px] text-muted" title={target ?? undefined}>
                    {body}
                  </span>
                )}
              </li>
            );
          })}
          {count && count > steps.length ? <li className="flex min-h-7 items-center text-[12px] text-faint">and {count - steps.length} earlier</li> : null}
        </ul>
      ) : null}
    </div>
  );
}
