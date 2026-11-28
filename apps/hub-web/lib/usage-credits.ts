import { countsCredits } from "@ensemble/shared-types";

/**
 * Whether credits belong on the usage screen: a provider shown (the one picked, or any of them for
 * All providers) counts credits, and some were reported. Otherwise no credit measure appears at all.
 */
export function creditsShown(provider: string, providers: string[], days: Array<{ credits: number | null }>): boolean {
  const shown = provider === "all" ? providers : [provider];
  return shown.some(countsCredits) && days.some((day) => day.credits != null);
}

/** A usage row's credits, kept only for a provider that counts them. */
export function creditsFor(provider: string, credits: number | null | undefined): number | null {
  return countsCredits(provider) ? credits ?? null : null;
}
