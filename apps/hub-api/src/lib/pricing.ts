import { countsCredits, isCodeEngine } from "@ensemble/shared-types";

/**
 * Published list prices, USD per 1 million tokens, [input, output].
 * A model that is not in this table has no dollar figure. Token counts still show.
 * These are estimates of the vendor's public price, not an invoice.
 */
const PER_MILLION: Record<string, [number, number]> = {
  "gpt-4.1-nano": [0.1, 0.4],
  "gpt-4.1-mini": [0.4, 1.6],
  "gpt-4.1": [2, 8],
  "gpt-4o-mini": [0.15, 0.6],
  "claude-3-5-haiku-latest": [0.8, 4],
  "claude-3-5-haiku-20241022": [0.8, 4],
  "gemini-3.5-flash-lite": [0.3, 2.5],
  "gemini-3.5-flash": [1.5, 9],
  "gemini-3-flash-preview": [0.5, 3],
  "gemini-3.1-flash-lite": [0.25, 1.5],
  "gemini-3.1-pro-preview": [2, 12],
  "gemini-2.5-flash": [0.15, 0.6],
  "gemini-2.5-pro": [1.25, 10],
  "mistral-small-latest": [0.1, 0.3],
  "moonshot-v1-8k": [0.2, 2],
  "qwen-turbo": [0.05, 0.2],
  "qwen-flash": [0.05, 0.4],
};

/**
 * Who pays for some usage, by the provider or coding agent that ran it:
 * - `plan`: the person's own plan with the agent's vendor (Claude, ChatGPT, Copilot, Cursor, a Google
 *   or Kimi account), counted in the plan's own units, never dollars;
 * - `api`: a model vendor's API key, billed per token;
 * - `ensemble`: Ensemble's included models, counted in credits;
 * - `local`: a model on the person's own computer (Ollama);
 * - `unknown`: a coding agent that signs in with either a plan or an API key and does not say which
 *   (Grok Build, OpenCode, Gemini CLI, Mistral Vibe, Qwen Code).
 */
export type Billing = "plan" | "api" | "ensemble" | "local" | "unknown";

/**
 * Coding agents that run on the person's own plan with the vendor: Claude Code and Codex on their
 * sign-in (Ensemble keeps API keys away from them), Cursor's and Copilot's plans, Antigravity's Google
 * sign-in and Kimi Code's Kimi sign-in. "copilot" and "cursor" are older rows' names.
 */
const PLAN_PROVIDERS: ReadonlySet<string> = new Set(["claude-code", "codex", "copilot-cli", "cursor-agent", "copilot", "cursor", "antigravity", "kimi-code"]);

export function billingOf(provider: string | null | undefined): Billing {
  const id = provider ?? "";
  if (id === "ensemble") return "ensemble";
  if (id === "ollama") return "local";
  if (PLAN_PROVIDERS.has(id)) return "plan";
  if (isCodeEngine(id)) return "unknown";
  return "api";
}

/**
 * The cost Metrics and Runs show for some usage: dollars only for usage billed to an API key (the
 * harness's own figure when it reported one, else an estimate from list prices), the agent's own
 * figure where Ensemble cannot tell how it bills (never a list-price estimate there), and credits only
 * for a provider that counts them (`countsCredits`).
 */
export function shownCost(input: { provider: string; model: string; tokensIn: number | null; tokensOut: number | null; credits?: number | null; reportedUsd?: number | null }): { estimatedUsd: number | null; credits: number | null } {
  const credits = countsCredits(input.provider) ? input.credits ?? null : null;
  const billing = billingOf(input.provider);
  if (billing === "unknown") return { estimatedUsd: input.reportedUsd ?? null, credits };
  if (billing !== "api") return { estimatedUsd: null, credits };
  return { estimatedUsd: input.reportedUsd ?? estimateUsd(input.model, input.tokensIn, input.tokensOut), credits };
}

/**
 * What a model.call metric records about cost. Included calls carry the Ensemble credits they
 * used and no dollar figure: people see credits for them, never dollars.
 */
export function callCost(
  provider: string | null | undefined,
  model: string,
  tokensIn: number | null,
  tokensOut: number | null,
  credits?: number | null,
): { estimatedUsd: number | null; credits?: number | null } {
  if (provider === "ensemble") return { estimatedUsd: null, credits: credits ?? null };
  if (billingOf(provider) !== "api") return { estimatedUsd: null };
  return { estimatedUsd: estimateUsd(model, tokensIn, tokensOut) };
}

/** Vendor id for a model name, when the call did not record one. */
export function providerFor(model: string | null | undefined, given?: string | null): string {
  if (given && given !== "unknown") return given;
  const name = (model ?? "").toLowerCase();
  if (name.startsWith("gemini")) return "google";
  if (name.startsWith("gpt") || /^o[134](?:-|$)/.test(name)) return "openai";
  if (name.startsWith("claude")) return "anthropic";
  if (name.startsWith("mistral")) return "mistral";
  if (name.startsWith("qwen")) return "qwen";
  if (name.startsWith("moonshot")) return "moonshot";
  return "unknown";
}

/** Whether the model has a list price here: without one a call has no dollar figure, whatever its tokens. */
export function hasPrice(model: string): boolean {
  return Object.hasOwn(PER_MILLION, model);
}

export function estimateUsd(model: string, tokensIn: number | null, tokensOut: number | null): number | null {
  const rate = PER_MILLION[model];
  if (!rate || (tokensIn == null && tokensOut == null)) return null;
  return ((tokensIn ?? 0) * rate[0] + (tokensOut ?? 0) * rate[1]) / 1_000_000;
}
