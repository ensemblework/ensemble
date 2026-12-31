"use client";

/**
 * Sends the answer a node's permission mode already decided, without showing a card.
 * Review only allows a tool call. Run unattended also picks the recommended decision.
 * A refusal from Ensemble (the card needs the owner after all) puts the card back.
 */
import { useEffect, useSyncExternalStore } from "react";
import { browserModeMemory, nodePermissionMode, permissionModeEpoch, quietAnswer, subscribePermissionMode, type NodeModeSource } from "@node/lib/agent-permission";
import { cardOpen, computerAnswered, runDecisionAnswered } from "@node/lib/checkpoints";
import { answerLocally, useDecide } from "@node/lib/hooks";
import type { DecisionBody, Message, NodePublic } from "@node/lib/types";

const claimed = new Set<string>();
const refused = new Set<string>();
let epoch = 0;
const listeners = new Set<() => void>();

function bump() {
  epoch += 1;
  for (const listener of listeners) listener();
}

/** Re-renders when this node's permission mode is saved. */
export function usePermissionEpoch(): number {
  return useSyncExternalStore(subscribePermissionMode, permissionModeEpoch, () => 0);
}

/** Re-renders when a quiet answer is refused, so the card can show. */
export function useQuietEpoch(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => epoch,
    () => 0,
  );
}

export function quietRefused(decisionId: string): boolean {
  return refused.has(decisionId);
}

/** Whether this card still waits for the owner. A mode that already decided it does not. */
export function cardWaits(node: NodeModeSource, data: Record<string, unknown>): boolean {
  const decisionId = typeof data.decisionId === "string" ? data.decisionId : "";
  if (decisionId && refused.has(decisionId)) return true;
  return quietAnswer(nodePermissionMode(node, browserModeMemory()), data) === null;
}

function QuietPermission({ decisionId, messageId, body, option, kind }: { decisionId: string; messageId: string; body: DecisionBody; option: string | null; kind: "computer" | "run" }) {
  const decide = useDecide();
  useEffect(() => {
    if (claimed.has(decisionId) || refused.has(decisionId)) return;
    claimed.add(decisionId);
    decide.mutate(
      { id: decisionId, body, cardId: messageId },
      {
        onSuccess: () => answerLocally(messageId, kind === "computer" ? computerAnswered(option) : runDecisionAnswered(body)),
        onError: () => {
          claimed.delete(decisionId);
          refused.add(decisionId);
          bump();
        },
      },
    );
  }, [decide, decisionId, messageId, body, option, kind]);
  return null;
}

/** One sender for every loaded card the mode answers on its own, including one scrolled out of view. */
export function QuietAsks({ messages, nodes }: { messages: readonly Message[]; nodes: Map<string, NodePublic> }) {
  useQuietEpoch();
  usePermissionEpoch();
  const memory = browserModeMemory();
  return (
    <>
      {messages.map((message) => {
        if (message.kind !== "approval" || !cardOpen(message.data)) return null;
        const decisionId = typeof message.data.decisionId === "string" ? message.data.decisionId : "";
        if (!decisionId || refused.has(decisionId)) return null;
        const node = message.authorNodeId ? nodes.get(message.authorNodeId) : undefined;
        const quiet = quietAnswer(nodePermissionMode(node, memory), message.data);
        if (!quiet) return null;
        return <QuietPermission key={message.id} decisionId={decisionId} messageId={message.id} body={quiet.body} option={quiet.option} kind={message.data.type === "computer" ? "computer" : "run"} />;
      })}
    </>
  );
}
