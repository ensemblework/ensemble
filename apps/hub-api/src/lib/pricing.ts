import { countsCredits } from "@ensemble/shared-types";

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
 * Providers whose usage has no dollar figure: the person's own plan or computer, and Ensemble's
 * included models (counted in credits). Metrics and Runs both price usage by it (`shownCost`).
 */
export const UNPRICED_PROVIDERS: ReadonlySet<string> = new Set(["claude-code", "codex", "copilot-cli", "cursor-agent", "copilot", "cursor", "ollama", "ensemble"]);

/**
 * The cost Metrics and Runs show for some usage: dollars only for a provider billed per token (the
 * harness's own figure when it reported one, else an estimate from list prices), and credits only
 * for a provider that counts them (`countsCredits`).
 */
export function shownCost(input: { provider: string; model: string; tokensIn: number | null; tokensOut: number | null; credits?: number | null; reportedUsd?: number | null }): { estimatedUsd: number | null; credits: number | null } {
  const credits = countsCredits(input.provider) ? input.credits ?? null : null;
  if (UNPRICED_PROVIDERS.has(input.provider)) return { estimatedUsd: null, credits };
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
  if (UNPRICED_PROVIDERS.has(provider ?? "")) return { estimatedUsd: null };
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
