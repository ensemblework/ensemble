"use client";

/**
 * Every owner-only card (`kind: "approval"`) by its type, in its checkpoint frame. The timeline shows it as a
 * message; a crew's plan card shows its own steps' cards inside it, with the same buttons and calls.
 */
import { Check, CircleSlash, Cpu } from "lucide-react";
import { useMemo, useState } from "react";
import { cardWords, runAgent, runCardAgent } from "@node/lib/cards";
import { formatEntityText, messageRefs } from "@node/lib/entity-text";
import { useLocalAnswer, useSettle } from "@node/lib/hooks";
import { cardWaits, usePermissionEpoch, useQuietEpoch } from "./quiet-permission";
import { loginBadge, loginCommand } from "@node/lib/login";
import { TOOL_LABEL } from "@node/lib/text";
import type { HeldCall, Message, NodePublic } from "@node/lib/types";
import { LoginBox } from "../login-box";
import { SecretBox } from "../secret-box";
import { ToolIcon } from "../tool-icon";
import { Button, Textarea } from "../ui";
import { ComputerCard } from "./computer-card";
import { DeviceCodeCard } from "./device-code-card";
import { HeldCapturesCard } from "./held-captures";
import { LiveCard } from "./live-card";
import type { MessageContext } from "./message";
import { AskMeta, CardCheckpoint, OwnerCard } from "./owner-card";
import { PlanDecisionCard } from "./plan-decision-card";
import { CrewAddCard, DisclosureCard, NodeProposalCard, RequestDraftCard, RequestOwnerCard } from "./room-cards";
import { ResultFacts } from "./room-work";
import { RichText } from "./rich-text";
import { RunDecisionCard } from "./run-decision-card";
import { SudoCard } from "./sudo-card";

const STATUS_PILL: Record<string, { label: string; tone: "warn" | "ok" | "muted" | "danger" | "accent" }> = {
  pending: { label: "Waiting for you", tone: "warn" },
  saving: { label: "Saving…", tone: "accent" },
  saved: { label: "Saved", tone: "ok" },
  applying: { label: "Applying…", tone: "accent" },
  applied: { label: "Approved", tone: "ok" },
  partial: { label: "Partly applied", tone: "warn" },
  posted: { label: "Posted", tone: "ok" },
  discarded: { label: "Discarded", tone: "muted" },
  working: { label: "Working…", tone: "accent" },
  needs_code: { label: "Needs a code", tone: "warn" },
  signed_in: { label: "Signed in", tone: "ok" },
  passed: { label: "Passed", tone: "ok" },
  declined: { label: "Not now", tone: "muted" },
  expired: { label: "Expired", tone: "muted" },
  ended: { label: "Ended", tone: "muted" },
};

/** An owner-only card, open while it waits and folded into its checkpoint once settled. */
export function ApprovalCard({ message: original, ctx, node }: { message: Message; ctx: MessageContext; node?: NodePublic }) {
  const local = useLocalAnswer(original.id);
  useQuietEpoch();
  usePermissionEpoch();
  const meta = useMemo(() => ({ node, at: original.createdAt }), [node, original.createdAt]);
  // A mode that already decided this card does not show it. An answer given here still folds into its checkpoint.
  if (!local && !cardWaits(node, original.data)) return null;
  // A run's question names the agent that asks, from the run's own card when Ensemble's card does not.
  const jobId = original.data.type === "run_decision" && typeof original.data.jobId === "string" ? original.data.jobId : null;
  const agent = jobId && !runAgent(original.data) ? runCardAgent(ctx.runCardOf?.(jobId)?.data) : null;
  const message = agent ? { ...original, data: { ...original.data, agent } } : original;
  return (
    <AskMeta.Provider value={meta}>
      <CardCheckpoint message={message} handle={node?.slug ?? "node"} roomTitle={ctx.roomTitle}>
        {(shown) => <ApprovalBody message={shown} ctx={ctx} node={node} />}
      </CardCheckpoint>
    </AskMeta.Provider>
  );
}

function ApprovalBody({ message, ctx, node }: { message: Message; ctx: MessageContext; node?: NodePublic }) {
  if (message.data.type === "computer") return <ComputerCard message={message} ctx={ctx} node={node} />;
  if (message.data.type === "plan_decision") return <PlanDecisionCard message={message} ctx={ctx} node={node} />;
  if (message.data.type === "run_decision") return <RunDecisionCard message={message} ctx={ctx} node={node} />;
  if (message.data.type === "sudo") return <SudoCard message={message} ctx={ctx} node={node} />;
  if (message.data.type === "crew_add") return <CrewAddCard message={message} ctx={ctx} node={node} />;
  if (message.data.type === "peer_request") return <RequestOwnerCard message={message} ctx={ctx} node={node} />;
  if (message.data.type === "post" && message.data.request) return <RequestDraftCard message={message} ctx={ctx} node={node} />;
  if (message.data.type === "disclosure") return <DisclosureCard message={message} ctx={ctx} node={node} />;
  if (message.data.type === "node_proposal") return <NodeProposalCard message={message} ctx={ctx} node={node} />;
  if (message.data.type === "media_preview") return <HeldCapturesCard message={message} ctx={ctx} node={node} />;
  if (message.data.type === "device_code") return <DeviceCodeCard message={message} />;
  if (message.data.type === "live") return <LiveCard message={message} handle={node?.slug ?? "node"} />;
  return <HeldCard message={message} ctx={ctx} node={node} />;
}

function HeldCard({ message, ctx, node }: { message: Message; ctx: MessageContext; node?: NodePublic }) {
  const settle = useSettle();
  const data = message.data;
  const words = cardWords(data, node?.slug ?? "node", ctx.roomTitle);
  const calls: HeldCall[] = Array.isArray(data.calls) ? data.calls : [];
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(calls.map((call) => call.callId)));
  const [body, setBody] = useState(message.body);
  const pending = data.status === "pending";
  // Handing a session to another node: the card has no prompt or title, only who it goes to and a note.
  const handOver = data.type === "session" && data.action === "hand_over";
  const deleteSession = data.type === "session" && data.action === "delete";
  const handedTo = handOver && typeof data.input?.to === "string" ? `@${data.input.to.replace(/^@/, "")}` : "The node";
  const pill = deleteSession && data.status === "applied" ? { label: "Deleted", tone: "ok" as const } : handOver && data.status === "applied" ? { label: "Handed over", tone: "ok" as const } : data.type === "login" ? loginBadge(data) : (STATUS_PILL[data.status] ?? { label: data.status, tone: "muted" as const });
  const error = settle.error?.message ?? (typeof data.error === "string" ? data.error : null);
  // A command's sign-in names its command as code: "az login on Studio needs you to sign in to Microsoft".
  const command = data.type === "login" ? loginCommand(data as { source?: string; command?: string }) : null;
  const title = command && words.title.startsWith(command) ? (
    <>
      <code className="font-mono">{command}</code>
      {words.title.slice(command.length)}
    </>
  ) : (
    words.title
  );
  return (
    <OwnerCard title={title} state={pill}>
      {data.type === "secret" ? (
        <div className="space-y-3">
          <p className="text-sm">{message.body}</p>
          <SecretBox message={message} nodeName={node?.name ?? "The node"} />
        </div>
      ) : data.type === "login" ? (
        <LoginBox message={message} nodeName={node?.name ?? "The node"} handle={node?.slug ?? "node"} />
      ) : data.type === "session" ? (
        <p className="whitespace-pre-wrap rounded-lg bg-ink/[.05] p-2 text-sm">{message.body.replace(/^@\S+ wants to /, "")}</p>
      ) : data.type === "post" && data.status === "posted" ? null : data.type === "post" ? (
        <>
          {pending ? (
            <Textarea aria-label="The words to post" value={body} onChange={(event) => setBody(event.target.value)} rows={Math.min(10, Math.max(3, body.split("\n").length + 1))} />
          ) : (
            <RichText text={message.body} handles={ctx.handles} refs={messageRefs(data)} showIds={data.showIds === true} kindLinks />
          )}
          {/* A result's draft: what goes with it, from the work's own ledger and checked evidence. */}
          {data.result ? <ResultFacts data={{ ...data.result, media: data.media, refs: data.refs }} messageId={null} /> : null}
        </>
      ) : (
        <ul className="space-y-1.5">
          {calls.map((call) => (
            <li key={call.callId}>
              <label className="flex cursor-pointer items-start gap-2 rounded-lg bg-ink/[.05] p-2 text-sm">
                {pending && calls.length > 1 ? (
                  <input
                    type="checkbox"
                    className="mt-1 accent-[rgb(var(--accent))]"
                    checked={chosen.has(call.callId)}
                    onChange={(event) => {
                      const next = new Set(chosen);
                      if (event.target.checked) next.add(call.callId);
                      else next.delete(call.callId);
                      setChosen(next);
                    }}
                  />
                ) : null}
                {call.name === "hub_assign_to_agent" ? (
                  <Cpu size={15} className="mt-0.5 text-muted" />
                ) : (
                  <ToolIcon name={call.name} className="mt-0.5" />
                )}
                <span>
                  <span className="block text-xs font-medium text-muted">{TOOL_LABEL(call.name)}</span>
                  <span className="whitespace-pre-wrap">{formatEntityText(call.summary, [], { plain: true })}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {data.result?.summary ? <p className="mt-2 text-sm text-ok">{handOver ? `${handedTo} manages this session now.` : formatEntityText(data.result.summary, [], { plain: true })}</p> : null}
      {data.result?.failed?.length ? <p className="mt-1 text-sm text-danger">{data.result.failed.map((row: { name: string; error: string }) => `${TOOL_LABEL(row.name)}: ${row.error}`).join(" · ")}</p> : null}
      {error && data.type !== "login" ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
      {pending && data.type !== "secret" && data.type !== "login" ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            busy={settle.isPending && settle.variables?.decision === "approve"}
            disabled={settle.isPending || (data.type === "tools" && !chosen.size) || (data.type === "post" && !body.trim())}
            onClick={() => settle.mutate({ messageId: message.id, decision: "approve", ...(data.type === "post" ? { body } : data.type === "tools" ? { callIds: [...chosen] } : {}) })}
          >
            <Check size={16} /> {data.type !== "post" && data.type !== "session" && chosen.size < calls.length ? `Approve ${chosen.size}` : words.approve}
          </Button>
          <Button tone="ghost" disabled={settle.isPending} busy={settle.isPending && settle.variables?.decision === "discard"} onClick={() => settle.mutate({ messageId: message.id, decision: "discard" })}>
            <CircleSlash size={16} /> {words.discard}
          </Button>
        </div>
      ) : null}
    </OwnerCard>
  );
}
