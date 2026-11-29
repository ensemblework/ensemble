export const DEFAULT_PINS = ["/today", "/needs-me", "/files"];

/** A missing preference takes the defaults; an intentionally empty shelf stays empty. */
export function shelfPins(stored: unknown, known: readonly string[]): string[] {
  return Array.isArray(stored) ? [...new Set(stored.filter((value): value is string => typeof value === "string" && known.includes(value)))] : [...DEFAULT_PINS];
}
