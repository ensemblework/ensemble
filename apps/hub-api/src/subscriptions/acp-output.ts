/**
 * The reply of an ACP agent's turn (Cursor's agent and the other ACP agents, subscriptions/agents.ts): its
 * `agent_message_chunk` updates carry no message boundaries, so a tool call between chunks starts a new
 * message (a call that starts, not a late update of a finished one). The reply is the last message with words
 * (`finalReply`: a bare closing line keeps the substantive message before it); what the agent wrote before a tool
 * call ("Reading the files…") is commentary, streamed live for the working row and never part of the reply.
 */
import { isNarration } from "../node/reply.js";

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/**
 * The turn's reply from its last message and the one before: the last alone, unless it is a bare closing line
 * ("Done.", under 5 words) after a substantive message (over 25 words, not progress narration), which it keeps.
 */
export function finalReply(previous: string, last: string): string {
  const before = previous.trim();
  const end = last.trim();
  if (end && before && words(end) < 5 && words(before) > 25 && !before.split(/\n\s*\n/).every((paragraph) => isNarration(paragraph))) return `${before}\n\n${end}`;
  return end || before;
}

export function acpReply() {
  let current = "";
  let last = "";
  /** A tool call came after the current message's words: the next words start a new message. */
  let called = false;
  return {
    /** Words of the agent's message, as they stream; true when they start a new message after earlier words. */
    chunk(text: string): boolean {
      let started = false;
      if (called) {
        if (current.trim()) last = current;
        current = "";
        called = false;
        started = Boolean(last.trim());
      }
      current += text;
      return started;
    },
    /**
     * A tool call of the turn, or an update of one. Only a call that starts (a `tool_call`, or an update to pending or
     * in progress) ends the message: a late update of a finished call arriving between chunks of the answer does not.
     */
    tool(update: { sessionUpdate?: string; status?: unknown } = { sessionUpdate: "tool_call" }): void {
      const starts = update.sessionUpdate === "tool_call" || (update.sessionUpdate === "tool_call_update" && (update.status === "pending" || update.status === "in_progress"));
      if (current && starts) called = true;
    },
    text(): string {
      return current.trim() ? finalReply(last, current) : last.trim();
    },
  };
}
