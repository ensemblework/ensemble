"use client";

import { memo, useCallback, useEffect, useId, useRef, useState } from "react";
import { svgBody } from "@ensemble/brand";
import { mountAgentPlayer, markSizes, type AgentShape, type MarkSize } from "@ensemble/brand/web-activity";
import { AI_SHOW_DELAY_MS } from "@node/lib/motion-delay";
import { useDelayedFlag } from "@node/lib/use-delayed-flag";
import { useAppearance } from "../appearance-provider";
import { useInActivityView, useMovesHere } from "./activity-view";

type Props = { kind: AgentShape | null; size?: MarkSize; rest?: boolean };

/**
 * Ensemble's agent activity mark (`components/motion/agent-activity-mark.tsx`, `packages/brand/web-activity`):
 * open infinity, loop exchange or open weave while a node works, the Woven Chorus knot otherwise. It waits
 * 350 ms before it moves and folds back into the knot when the work ends. `rest` keeps the knot in its slot
 * while nothing moves (needed inside an ActivityView, where only the leading mark moves). Quiet mode and
 * reduced motion keep it still. Lists use `StillMark`.
 */
export const AgentActivityMark = memo(function AgentActivityMark({ kind, size = "inline", rest = false }: Props) {
  const inView = useInActivityView();
  const [host, setHost] = useState<HTMLSpanElement | null>(null);
  const wanted = useMovesHere(host, kind !== null) ? kind : null;
  const shown = useDelayedFlag(wanted !== null, AI_SHOW_DELAY_MS);
  const [retained, retain] = useState(false);
  const settled = useCallback(() => retain(false), []);
  useEffect(() => { if (shown) retain(true); }, [shown]);
  const mark = shown || retained ? <Player kind={wanted} size={size} settled={settled} /> : rest ? <Still size={size} /> : null;
  // Inside a view the slot stays one element, so the view can follow it while the knot turns into motion and back.
  return inView && mark ? <span ref={setHost} className="agent-activity-slot">{mark}</span> : mark;
});

/** The still knot: a working row's status in a list (Ensemble keeps list cues still). */
export function StillMark({ size = "micro" }: { size?: MarkSize }) {
  return <Still size={size} />;
}

function Knot({ size }: { size: MarkSize }) {
  const id = useId();
  const pixels = markSizes[size][1];
  return <svg data-rest="" width={pixels} height={pixels} viewBox="20 20 280 280" data-brand-tone="auto" color="currentColor" aria-hidden focusable="false" dangerouslySetInnerHTML={{ __html: svgBody({ id, tone: "auto", micro: pixels <= 20 }) }} />;
}
function Still({ size }: { size: MarkSize }) {
  const [width, height] = markSizes[size];
  return <span className="agent-activity-mark" style={{ width, height }} aria-hidden><Knot size={size} /></span>;
}
function Player({ kind, size, settled }: { kind: AgentShape | null; size: MarkSize; settled: () => void }) {
  const reduce = !useAppearance().motion, [width, height] = markSizes[size];
  const el = useRef<HTMLSpanElement>(null), ctl = useRef<ReturnType<typeof mountAgentPlayer> | null>(null);
  useEffect(() => {
    ctl.current = mountAgentPlayer(el.current!, size, settled);
    return () => { ctl.current?.destroy(); ctl.current = null; };
  }, [size, settled]);
  useEffect(() => { ctl.current?.update(kind, reduce); }, [kind, size, reduce]);
  return <span className="agent-activity-mark" ref={el} data-agent-motion={kind ?? "return"} style={{ width, height }} aria-hidden>
    <Knot size={size} />
    <svg data-live="" viewBox={`0 0 ${width} ${height}`} fill="none" strokeLinecap="round" strokeLinejoin="round" focusable="false"><path /><path /></svg>
  </span>;
}
