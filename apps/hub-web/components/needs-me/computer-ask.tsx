"use client";

import { AppWindow, Check, FolderOpen, Globe, Monitor, SquareTerminal, X, type LucideIcon } from "lucide-react";
import { NodeLink } from "@/components/nodes/node-link";
import { InfoTip } from "@/components/ui";
import type { AgentDecisionRecord } from "@/lib/api";
import { relative } from "@/lib/format";
import { choiceHint, computerAnswer, computerAskData, computerAskInfo, computerChoices, computerPlace } from "@/lib/node-asks";
import { useAnswer } from "./use-answer";

const PLACE: Record<NonNullable<ReturnType<typeof computerPlace>>, { icon: LucideIcon; name: string }> = {
  folder: { icon: FolderOpen, name: "Folder" },
  website: { icon: Globe, name: "Website" },
  address: { icon: Globe, name: "Address" },
  program: { icon: SquareTerminal, name: "Program" },
  app: { icon: AppWindow, name: "App" },
};

/**
 * A node's question about its owner's computer (hub-api node/device-tool-decisions.ts), as its card in the Node chat
 * asks it: the node and its chat, what it tried and where, and the same answers in the same order (the lasting one
 * first for a folder or an address), or Don't allow. Here and in the chat it is one decision
 * (`POST /api/decisions/:id/decide`, the option as `reason`): the first answer counts and leaves both places.
 */
export function ComputerAskCard({ decision }: { decision: AgentDecisionRecord }) {
  const data = computerAskData(decision);
  const node = decision.origin?.node ?? null;
  const handle = node?.slug ?? decision.detail.nodeTool?.nodeSlug ?? "node";
  const choices = computerChoices(data);
  const place = computerPlace(data);
  const where = place ? PLACE[place] : null;
  const info = computerAskInfo(data);
  const decide = useAnswer(decision);
  return (
    <div className="review-card items-start" data-testid="computer-ask" data-motion-slot="needs.waiting" data-state="waiting">
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-[12px] uppercase tracking-[0.04em] text-muted">
            {node?.name ?? `@${handle}`}
            {node?.room ? ` · ${node.room}` : ""}
          </span>
          <span className="block text-[15px] font-medium">{decision.title}</span>
          <span className="mt-0.5 block text-[12px] text-muted">{relative(decision.requestedAt)}</span>
        </span>
        <NodeLink className="btn shrink-0" url={node?.url}>
          Open in chat
        </NodeLink>
      </div>
      {decision.detail.header ? <div className="mt-1 text-[12px] text-faint">{decision.detail.header}</div> : null}
      {data.call ? (
        <pre className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line p-2.5 font-mono text-[12.5px]" tabIndex={0} aria-label="What it tried">
          {data.call}
        </pre>
      ) : null}
      {(data.label && where) || data.deviceName ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
          {data.label && where ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <where.icon size={13} className="shrink-0" aria-hidden />
              <span className="sr-only">{where.name}:</span>
              <span className="break-all">{data.label}</span>
            </span>
          ) : null}
          {data.deviceName ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <Monitor size={13} className="shrink-0" aria-hidden />
              <span className="sr-only">Computer:</span>
              <span className="break-words">{data.deviceName}</span>
            </span>
          ) : null}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Your answer">
        {choices.map(({ option, label }, at) => (
          <button key={option} type="button" className={at === 0 ? "btn-primary" : "btn"} title={choiceHint(option, data)} disabled={decide.busy} onClick={() => decide.answer(computerAnswer(option))}>
            {at === 0 ? <Check size={13} aria-hidden /> : null}
            {label}
          </button>
        ))}
        <button type="button" className="btn-ghost" disabled={decide.busy} onClick={() => decide.answer(computerAnswer(null))}>
          <X size={13} aria-hidden /> Don&apos;t allow
        </button>
      </div>
      <p className="mt-2 flex items-center gap-1 text-[12px] text-muted">
        @{handle} waits for your answer, then goes on by itself.
        {info ? <InfoTip text={info} label="About this question" /> : null}
      </p>
    </div>
  );
}
