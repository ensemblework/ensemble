/** Usage is counted on the person's own calendar days, in the zone their computer is in (docs/07 §5). */

/** "2026-11-28" for an instant, in `zone`; UTC when the zone is missing or unknown. */
export function usageDays(zone: string | null | undefined): (at: Date) => string {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-CA", { timeZone: zone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
  } catch {
    format = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
  }
  return (at) => format.format(at);
}

/** The `count` calendar days that end on `today`, oldest first. Calendar steps, so a clock change never skips a day. */
export function calendarDays(today: string, count: number): string[] {
  const [year, month, day] = today.split("-").map(Number) as [number, number, number];
  return Array.from({ length: count }, (_, index) => new Date(Date.UTC(year, month - 1, day - (count - 1 - index))).toISOString().slice(0, 10));
}
