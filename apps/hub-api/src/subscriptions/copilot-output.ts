import { copilotEventFromSubAgent } from "../workspace/engines/sub-agents.js";
import type { OwnToolLog } from "./own-tools.js";
import { finalReply } from "./acp-output.js";

/**
 * Consume only events emitted by the Copilot process Ensemble started for this turn. The reply is the agent's
 * last message (the last one with words, when the last is empty): what it wrote before a tool call ("Reading
 * the pages…") is commentary, streamed live for the working row and never part of the reply.
 */
export function copilotOutput(model: string | null, onDelta: (text: string) => void, tools?: OwnToolLog) {
  const result = { text: "", model, tokensIn: null as number | null, tokensOut: null as number | null, costUsd: null };
  let streamed = "";
  /** The message before the last one with words: a bare closing line keeps it (`finalReply`). */
  let previous = "";
  /** Whether a message of the turn's own was streamed or ended yet: the next one starts apart from it on the live row. */
  let spoke = false;
  const valid = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  return {
    result,
    line(line: string) {
      let event: { type?: string; data?: Record<string, unknown>; agentId?: unknown };
      try { event = JSON.parse(line); } catch { return; }
      const data = event?.data;
      if (!data) return;
      // A sub-agent's (Copilot's task tool) messages carry its agent id: they are not the reply. Its tool calls
      // and usage still count as the turn's.
      const sub = copilotEventFromSubAgent(event);
      if (event.type === "tool.execution_start" && typeof data.toolCallId === "string") {
        tools?.start(data.toolCallId, String(data.toolName ?? "tool"), data.arguments ?? {});
      } else if (event.type === "tool.execution_complete" && typeof data.toolCallId === "string") {
        const result = (data.result ?? {}) as { content?: unknown };
        tools?.end(data.toolCallId, result.content ?? data.error ?? "", data.success !== false);
      } else if (event.type === "assistant.usage") {
        if (typeof data.model === "string" && data.model) result.model = data.model;
        if (valid(data.inputTokens)) result.tokensIn = (result.tokensIn ?? 0) + data.inputTokens;
        if (valid(data.outputTokens)) result.tokensOut = (result.tokensOut ?? 0) + data.outputTokens;
        // Copilot's cost field is not USD or Ensemble credits. Do not reinterpret it as either.
      } else if (event.type === "assistant.message_delta" && typeof data.deltaContent === "string" && !sub) {
        if (!streamed && spoke) onDelta("\n\n");
        streamed += data.deltaContent;
        spoke = true;
        onDelta(data.deltaContent);
      } else if (event.type === "assistant.message" && typeof data.content === "string" && !sub) {
        const rest = data.content.startsWith(streamed) ? data.content.slice(streamed.length) : streamed ? "" : data.content;
        if (rest) {
          if (!streamed && spoke) onDelta("\n\n");
          onDelta(rest);
          spoke = true;
        }
        const whole = data.content.trim() ? data.content : streamed;
        if (whole.trim()) {
          if (result.text.trim()) previous = result.text;
          result.text = whole;
        }
        streamed = "";
      }
    },
    /**
     * Copilot's own totals for the run (`--usage-output-file`, Copilot 1.0.81 and later), which newer
     * versions write in place of per-call `assistant.usage` events: input counts cache reads and writes.
     */
    usageFile(raw: string | null): { totals: { in: number; out: number }; applied: boolean } | null {
      let file: { modelMetrics?: Record<string, { usage?: { inputTokens?: unknown; outputTokens?: unknown } }> };
      try { file = raw ? JSON.parse(raw) : {}; } catch { return null; }
      const models = Object.entries(file.modelMetrics ?? {});
      if (!models.length) return null;
      let tokensIn = 0;
      let tokensOut = 0;
      for (const [, metric] of models) {
        if (valid(metric.usage?.inputTokens)) tokensIn += metric.usage.inputTokens;
        if (valid(metric.usage?.outputTokens)) tokensOut += metric.usage.outputTokens;
      }
      // Per-call events, when this Copilot sent them, already are the turn's.
      if (result.tokensIn !== null) return { totals: { in: tokensIn, out: tokensOut }, applied: false };
      result.tokensIn = tokensIn;
      result.tokensOut = tokensOut;
      if (!result.model && models.length === 1) result.model = models[0]![0];
      return { totals: { in: tokensIn, out: tokensOut }, applied: true };
    },
    // Words streamed after the last whole message (a turn cut off mid-message) are its last message.
    finish() {
      const cut = Boolean(streamed.trim());
      result.text = finalReply(cut ? result.text : previous, cut ? streamed : result.text);
      return result;
    },
  };
}
