"use client";


import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { AgentActivityMark } from "../motion/agent-activity-mark";
import { MarkdownText } from "../markdown-text";
import { HeldPicture } from "../assistant/held-picture";
import { likeMeFromPrompt } from "../assistant/like-me";
import { API, api, currentLink, responseErrorMessage, type AssistantToolCallRecord } from "@/lib/api";
import { isSilentCancellation } from "@/lib/fetch-cancel";
import { includedRefusal } from "@/lib/included";
import { readSse } from "@/lib/sse";
import { beginPageEnsemble, publishEnsemble, readEnsemble, subscribeEnsemble, type EnsembleLive } from "./ensemble-bus";
import { formatEntityText, type PageDocument, type PageMention } from "@ensemble/shared-types";
import { callRefs } from "@/lib/assistant-refs";
import { attachEnsembleArtifacts, retargetEnsembleReply } from "./ensemble-artifacts";
import { markdownFragment } from "../editor/clipboard";
import { Selection } from "@tiptap/pm/state";
import { useToast } from "../toast";

/**
 * Puts an answer on the page as real blocks after its reply: Markdown headings, lists,
 * checklists, code, quotes and tables become those blocks instead of `##` and `**` text.
 */
export function insertAnswer(editor: NodeViewProps["editor"], at: number, markdown: string): boolean {
  const blocks = markdown.trim() ? markdownFragment(editor.schema, markdown) : null;
  if (!blocks) return false;
  let tr;
  try {
    tr = editor.state.tr.insert(at, blocks);
  } catch {
    return false;
  }
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(at + blocks.size, tr.doc.content.size)), -1)).scrollIntoView();
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}

export function EnsembleView({ node, deleteNode, editor, getPos }: NodeViewProps) {
  const client = useQueryClient();
  const threadId = String(node.attrs.threadId ?? "");
  const pageKind = String(node.attrs.pageKind ?? "task");
  const pageId = String(node.attrs.pageId ?? "");
  const [live, setLive] = useState<EnsembleLive | undefined>(() => (threadId ? readEnsemble(threadId) : undefined));
  const [open, setOpen] = useState(true);
  const [copied, setCopied] = useState(false);
  // A public link cannot read comments, where the reply is kept: it asks nothing and shows no card (below).
  const onLink = Boolean(currentLink());
  const comments = useQuery({
    queryKey: ["comments", pageKind, pageId],
    queryFn: () => api.comments(pageKind, pageId),
    enabled: Boolean(pageId && threadId) && !onLink,
  });
  const saved = comments.data?.comments.find((row) => row.id === threadId);

  useEffect(() => {
    if (!threadId) return;
    return subscribeEnsemble(threadId, () => setLive(readEnsemble(threadId)));
  }, [threadId]);

  const text = live?.text || (typeof saved?.body?.text === "string" ? saved.body.text : "");
  const streaming = live?.status === "streaming" && !live.error;
  const model = live?.model || saved?.model || "";
  const tier = live?.tier || saved?.tier || "";
  const calls = live?.toolCalls ?? saved?.toolCalls ?? [];
  const conversationId = live?.conversationId ?? saved?.conversationId ?? undefined;
  const callKey = JSON.stringify(calls);

  useEffect(() => {
    attachEnsembleArtifacts(editor, threadId, calls);
    // Calls are the stream's snapshot. Selection and document edits must not replay an attachment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, threadId, callKey]);

  const retry = () => {
    const prompt = String(node.attrs.prompt ?? "");
    if (!prompt || !pageId) return;
    void streamEnsemble({
      pageKind, pageId, prompt, threadId, content: editor.getJSON() as PageDocument,
      onServerId: (id) => {
        retargetEnsembleReply(editor, threadId, id);
        void client.invalidateQueries({ queryKey: ["comments", pageKind, pageId] });
      },
    });
  };

  // A public link or a page that cannot be edited shows the reply as it is: no controls (Retry, Insert and Delete
  // would do nothing there).
  const still = onLink || !editor.isEditable;
  const heading = (
    <>
      <AgentActivityMark kind={!streaming ? null : live.text || calls.length ? "weave" : "exchange"} rest />
      <span className="text-[12.5px] font-medium">Ensemble</span>
      {tier ? <span className="rounded-full bg-accent-soft px-1.5 py-0.5 text-[11px] text-ink">{tier}</span> : null}
      {model ? <span className="truncate text-[11px] text-faint">{model}</span> : null}
      <span className="flex-1" />
    </>
  );

  // On a link there is nothing to show: the reply's words are in comments, which a link does not open.
  if (onLink && !text) return <NodeViewWrapper className="ensemble-reply" style={{ display: "none" }} aria-hidden="true" />;
  return (
    <NodeViewWrapper className="ensemble-reply" data-streaming={streaming || undefined} data-still={still ? "" : undefined}>
      <div className="ensemble-reply-rule" contentEditable={false} />
      <div className="min-w-0 flex-1" contentEditable={false}>
        {still ? (
          <div className="flex w-full items-center gap-2">{heading}</div>
        ) : (
          <button type="button" className="flex w-full items-center gap-2 text-left" onClick={() => setOpen((value) => !value)}>
            {heading}
            <span className="text-[11px] text-faint">{open ? "Hide" : "Show"}</span>
          </button>
        )}
        {open || still ? (
          <div className="mt-2 space-y-2">
            {streaming && !text ? (
              <span role="status" className="text-[13px] text-muted">{live?.note && live.note !== "Working…" ? live.note : "Waiting for a reply"}</span>
            ) : (
              <MarkdownText text={formatEntityText(text, callRefs(calls), { streaming }) || "…"} streaming={Boolean(streaming)} />
            )}
            {live?.error || saved?.error ? (
              <div className="text-[12.5px] text-danger" data-motion-slot="state.error" data-state="error">
                {live?.error || saved?.error}
              </div>
            ) : null}
            {still ? null : calls.filter((call) => call.isWrite && !(call.state === "ok" && ["hub_create_plot", "hub_create_diagram"].includes(call.name))).map((call) => (
              <InlineToolCall key={call.id} call={call} conversationId={conversationId} threadId={threadId} />
            ))}
            {still ? null : <div className="flex flex-wrap gap-1">
              {streaming ? (
                <button type="button" className="btn" onClick={() => abortEnsemble(threadId)}>
                  Stop
                </button>
              ) : (
                <button type="button" className="btn" onClick={retry}>
                  <RotateCcw size={12} /> Retry
                </button>
              )}
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void navigator.clipboard.writeText(text);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1200);
                }}
              >
                {copied ? <Check size={12} /> : <Copy size={12} />} Copy
              </button>
              {editor.isEditable ? (
                <>
                  <button
                    type="button"
                    className="btn"
                    disabled={streaming || !text.trim()}
                    onClick={() => {
                      const pos = typeof getPos === "function" ? getPos() : undefined;
                      insertAnswer(editor, typeof pos === "number" ? pos + node.nodeSize : editor.state.selection.to, text);
                    }}
                  >
                    Insert into page
                  </button>
                  <button type="button" className="btn" onClick={() => deleteNode()}>
                    <Trash2 size={12} /> Delete
                  </button>
                </>
              ) : null}
            </div>}
          </div>
        ) : null}
      </div>
    </NodeViewWrapper>
  );
}

function InlineToolCall({ call, conversationId, threadId }: { call: AssistantToolCallRecord; conversationId?: string; threadId: string }) {
  const client = useQueryClient();
  const toast = useToast();
  const apply = useMutation({
    mutationFn: () => api.applyAssistant({ name: call.name, input: call.input, callId: call.id, conversationId }),
    onSuccess: (result) => {
      const current = readEnsemble(threadId);
      if (current) publishEnsemble(threadId, { ...current, toolCalls: current.toolCalls?.map((item) => item.id === call.id ? { ...item, state: "ok", summary: result.summary, href: result.href ?? undefined } : item) });
      void client.invalidateQueries();
      toast(result.summary, { tone: "ok" });
    },
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  const text = formatEntityText(call.error || call.summary || call.name, call.refs ?? [], { plain: true });
  return (
    <div className="rounded-md border border-line px-2 py-1 text-[12px]">
      <div className="flex items-center gap-2">
        <span className={call.state === "failed" ? "text-danger" : "text-muted"}>{text}</span>
        {call.state === "awaiting_approval" ? <button type="button" className="btn ml-auto" disabled={apply.isPending} onClick={() => apply.mutate()}>Apply</button> : call.state === "ok" ? <span className="ml-auto text-muted">Done</span> : null}
      </div>
      {call.state === "awaiting_approval" && call.picture ? <HeldPicture svg={call.picture} alt={text} /> : null}
    </div>
  );
}

const controllers = new Map<string, AbortController>();

export function abortEnsemble(id: string): void {
  controllers.get(id)?.abort();
}

export async function streamEnsemble(input: {
  pageKind: string;
  pageId: string;
  prompt: string;
  threadId: string;
  parentId?: string;
  quote?: string;
  content?: PageDocument;
  mentions?: PageMention[];
  onServerId?: (id: string) => void;
}): Promise<void> {
  const controller = new AbortController();
  const releasePage = beginPageEnsemble(input.pageKind, input.pageId);
  let serverId = input.threadId;
  controllers.set(input.threadId, controller);
  publishEnsemble(input.threadId, { text: "", status: "streaming" });
  try {
    const response = await fetch(`${API}/api/pages/${input.pageKind}/${input.pageId}/ensemble`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      // "@ensemble Write this like me: …" (the `@` menu's choice) asks for it explicitly, as the chat's picker does.
      body: JSON.stringify({ prompt: input.prompt, parentId: input.parentId, quote: input.quote, content: input.content, mentions: input.mentions, asks: likeMeFromPrompt(input.prompt) }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const raw = await response.text();
      let body: unknown = null;
      try {
        body = JSON.parse(raw);
      } catch {
        // not json
      }
      throw new Error(includedRefusal(body) ?? responseErrorMessage(raw, response.status, "Ensemble could not answer."));
    }
    let text = "";
    let model = "";
    let tier = "";
    let conversationId: string | undefined;
    let error: string | undefined;
    let note: string | undefined;
    let calls: AssistantToolCallRecord[] = [];
    let complete = false;
    const publish = (status: EnsembleLive["status"]) => {
      const next = { text, status, note, error, model, tier, toolCalls: calls, conversationId };
      publishEnsemble(input.threadId, next);
      if (serverId !== input.threadId) publishEnsemble(serverId, next);
    };
    const acceptId = (id?: string) => {
      if (!id || id === serverId) return;
      serverId = id;
      controllers.set(serverId, controller);
      publish("streaming");
      input.onServerId?.(serverId);
    };
    await readSse(response, (event, data) => {
      const frame = data as { text?: string; message?: string; model?: string; tier?: string; content?: string; id?: string; call?: AssistantToolCallRecord; toolCalls?: AssistantToolCallRecord[]; conversationId?: string };
      if (frame.conversationId) conversationId = frame.conversationId;
      if (event === "status" && frame.text) {
        note = frame.text;
        acceptId(frame.id);
        publish("streaming");
      }
      if (event === "delta" && frame.text) {
        text += frame.text;
        publish("streaming");
      }
      if ((event === "tool" || event === "pending") && frame.call) {
        calls = [...calls.filter((call) => call.id !== frame.call!.id), frame.call];
        publish("streaming");
      }
      if (event === "error") {
        error = frame.message || "Ensemble could not answer.";
        publish("error");
      }
      if (event === "done") {
        complete = true;
        text = frame.content || text;
        model = frame.model || model;
        tier = frame.tier || tier;
        calls = frame.toolCalls ?? calls;
        acceptId(frame.id);
      }
    });
    if (!complete) throw new Error("Ensemble's response ended before it finished. Retry to continue.");
    publish(error ? "error" : "open");
  } catch (error) {
    const current = readEnsemble(input.threadId);
    const stopped = isSilentCancellation(error, controller.signal);
    const next: EnsembleLive = {
      ...current,
      text: current?.text ?? "",
      status: stopped ? "open" : "error",
      error: stopped ? "Stopped." : current?.error || (error instanceof Error ? error.message : "Ensemble could not answer."),
    };
    publishEnsemble(input.threadId, next);
    if (serverId !== input.threadId) publishEnsemble(serverId, next);
  } finally {
    releasePage();
    for (const id of [input.threadId, serverId]) {
      if (controllers.get(id) === controller) controllers.delete(id);
    }
  }
}
