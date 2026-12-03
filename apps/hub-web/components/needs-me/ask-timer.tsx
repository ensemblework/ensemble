"use client";

import { useEffect, useState } from "react";
import type { AgentDecisionRecord } from "@/lib/api";
import { askTimerNote } from "@/lib/needs-me";

/**
 * When a run's ask moves on by itself (hub-api workspace/ask-timers.ts): to Needs me once its wait in the
 * thread ends, or Ensemble's answer to a question at its deadline. Nothing when it waits for you.
 */
export function AskTimerLine({ decision, className = "mt-1 text-[12px] text-faint" }: { decision: AgentDecisionRecord; className?: string }) {
  const [now, setNow] = useState(() => Date.now());
  const note = askTimerNote(decision, now);
  const ticking = note !== null;
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return note ? <div className={className} data-testid="ask-timer">{note}</div> : null;
}
