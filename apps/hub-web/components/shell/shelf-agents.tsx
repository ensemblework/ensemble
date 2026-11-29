"use client";

import { useQuery } from "@tanstack/react-query";
import { Route } from "lucide-react";
import { SUBSCRIPTION_INFO, type SubscriptionProvider } from "@ensemble/shared-types";
import { api } from "@/lib/api";
import { EnsembleMark } from "../brand/Logo";

const MARKS: Record<SubscriptionProvider, string> = {
  "claude-code": "claude", codex: "openai", "cursor-agent": "cursor", "copilot-cli": "copilot", "grok-cli": "grok",
  opencode: "opencode", "gemini-cli": "gemini", antigravity: "antigravity", "mistral-vibe": "mistral", "qwen-code": "qwen", "kimi-code": "kimi",
};

export function ShelfAgents({ spaceId }: { spaceId: string }) {
  const { data } = useQuery({ queryKey: ["shelf-agents", spaceId], queryFn: api.shelfAgents, staleTime: 60_000 });
  const [first, second] = data?.providers ?? [];
  if (!first) return <Route size={17} className="text-muted" aria-hidden />;
  const marks = second ? [first, "ensemble", second] as const : ["ensemble", first] as const;
  return <span className="shelf-marks" aria-hidden title={data!.providers.map(id => SUBSCRIPTION_INFO[id].label).join(", ")}>
    {marks.map(id => id === "ensemble" ? <EnsembleMark key={id} size={19} /> : id === "antigravity"
      ? <img key={id} src="/providers/antigravity.svg" width="16" height="16" alt="" />
      : <span key={id} data-provider={id} style={{ maskImage: `url(/providers/${MARKS[id]}.svg)` }} />)}
  </span>;
}
