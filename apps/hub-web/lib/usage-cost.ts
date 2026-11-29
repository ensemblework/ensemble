import { creditAmount } from "./included";
import { creditsFor } from "./usage-credits";

/** AI plans (Claude, ChatGPT, Copilot, Cursor) are paid by the person's own plan: never priced in dollars. */
export const PLAN_PROVIDERS = new Set(["claude-code", "codex", "copilot-cli", "cursor-agent", "copilot", "cursor"]);

/** "$0.42" from a cent up; two significant digits below it ("$0.0033", "$0.0005"). */
export function money(value: number): string {
  if (value === 0) return "$0";
  if (value < 0.0001) return "under $0.0001";
  return value < 0.01 ? `$${Number(value.toPrecision(2))}` : `$${value.toFixed(2)}`;
}

/** `unpriced`: calls whose model has no list price; `unreported`: calls whose provider sent no token counts. */
type Row = { estimatedUsd: number | null; credits?: number | null; unpriced?: number; unreported?: number };

/**
 * What a total of several calls cost: dollars (saying how many calls had no price or no token counts),
 * credits when they are shown, the calls without a dollar figure alone, or "No dollar cost" (AI plans,
 * local and included models).
 */
export function spentText(row: Row, showCredits: boolean): string {
  const unpriced = row.unpriced ?? 0;
  const unreported = row.unreported ?? 0;
  const left = `${unpriced ? ` + ${unpriced} unpriced` : ""}${unreported ? ` + ${unreported} without tokens` : ""}`;
  const usd = row.estimatedUsd == null ? null : `${money(row.estimatedUsd)}${left}`;
  const credits = showCredits && row.credits != null ? creditAmount(row.credits) : null;
  const parts = [usd, credits].filter(Boolean);
  if (parts.length) return parts.join(" · ");
  if (unpriced) return `${unpriced} unpriced ${unpriced === 1 ? "call" : "calls"}${unreported ? ` + ${unreported} without tokens` : ""}`;
  if (unreported) return "Tokens not reported";
  return "No dollar cost";
}

/** What a model's calls, or one call, cost on its provider. */
export function costText(provider: string, row: Row): string {
  if (provider === "ollama") return "Local model";
  const credits = creditsFor(provider, row.credits);
  if (PLAN_PROVIDERS.has(provider)) return credits == null ? "Your AI plan" : creditAmount(credits);
  if (provider === "ensemble") return credits == null ? "Included" : creditAmount(credits);
  // A model with a list price whose calls came without token counts has a price, just nothing to apply it to.
  if (row.estimatedUsd == null) return row.unreported && !row.unpriced ? "Tokens not reported" : "No price for this model";
  return spentText({ estimatedUsd: row.estimatedUsd, unpriced: row.unpriced, unreported: row.unreported }, false);
}
