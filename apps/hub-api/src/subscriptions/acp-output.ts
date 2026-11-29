/**
 * The reply of an ACP agent's turn (Cursor's agent and the other ACP agents, subscriptions/agents.ts): its
 * `agent_message_chunk` updates carry no message boundaries, so a tool call between chunks starts a new
 * message. The reply is the last message with words; what the agent wrote before a tool call ("Reading the
 * files…") is commentary, streamed live for the working row and never part of the reply.
 */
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
    /** A tool call of the turn, or an update of one. */
    tool(): void {
      if (current) called = true;
    },
    text(): string {
      return (current.trim() ? current : last).trim();
    },
  };
}
