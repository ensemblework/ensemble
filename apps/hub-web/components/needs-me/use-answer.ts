"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { useToast } from "@/components/toast";
import { api, ApiError, type AgentDecisionRecord } from "@/lib/api";

export type Answer = { decision: "allow" | "deny"; scope?: "once" | "session" | "always"; reason?: string; confirmed?: boolean };
type DecisionList = { decisions: AgentDecisionRecord[] };

/**
 * Sends one answer. The card leaves at once and any further press is ignored; a request answered or
 * closed elsewhere meanwhile (409) stays gone with the server's one line, and any other failure brings
 * the card back with its error.
 */
export function useAnswer(decision: AgentDecisionRecord, after?: (input: Answer) => void) {
  const client = useQueryClient();
  const toast = useToast();
  const sent = useRef(false);
  const mutation = useMutation({
    mutationFn: (input: Answer) => api.decideAgent(decision.id, { decision: input.decision, scope: input.scope ?? "once", reason: input.reason, confirmed: input.confirmed }),
    onMutate: async () => {
      await client.cancelQueries({ queryKey: ["decisions"] });
      const previous = client.getQueryData<DecisionList>(["decisions"]);
      const pending = client.getQueryData<DecisionList>(["decisions", "pending"]);
      const strip = (list: DecisionList | undefined) => (list ? { ...list, decisions: list.decisions.filter((row) => row.id !== decision.id) } : list);
      if (previous) client.setQueryData(["decisions"], strip(previous));
      if (pending) client.setQueryData(["decisions", "pending"], strip(pending));
      return { previous, pending };
    },
    onSuccess: (_result, input) => after?.(input),
    onError: (error, _input, context) => {
      if (error instanceof ApiError && error.status === 409) return toast(error.message);
      sent.current = false;
      if (context?.previous) client.setQueryData(["decisions"], context.previous);
      if (context?.pending) client.setQueryData(["decisions", "pending"], context.pending);
      toast((error as Error).message, { tone: "error" });
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["decisions"] });
      void client.invalidateQueries({ queryKey: ["shell"] });
    },
  });
  const answer = (input: Answer) => {
    if (sent.current) return;
    sent.current = true;
    mutation.mutate(input);
  };
  return { answer, busy: mutation.isPending };
}
