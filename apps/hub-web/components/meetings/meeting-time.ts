import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { displayZone } from "@/lib/calendar";
import { safeDate } from "@/lib/safe-date";

type Options = { now?: Date; zone?: string; locale?: string };

const formats = new Map<string, Intl.DateTimeFormat>();
/** The person's own locale (`locale` undefined) in the zone Settings names, cached per shape. */
function format(locale: string | undefined, zone: string | undefined, shape: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale ?? ""}|${zone ?? ""}|${JSON.stringify(shape)}`;
  let found = formats.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat(locale, { ...shape, ...(zone ? { timeZone: zone } : {}) });
    formats.set(key, found);
  }
  return found;
}

/** The calendar day of an instant in a zone, as a day number that subtracts. */
function dayNumber(date: Date, zone: string | undefined): number {
  const parts = format("en-US", zone, { year: "numeric", month: "numeric", day: "numeric" }).formatToParts(date);
  const part = (type: string) => Number(parts.find((row) => row.type === type)?.value ?? 0);
  return Date.UTC(part("year"), part("month") - 1, part("day")) / 86_400_000;
}

/**
 * When a meeting started, with its time, in the zone Settings names and the person's own locale:
 * "Today, 2:30 PM", "Yesterday, 9:05 AM", "Mon, Oct 12, 4:00 PM", "Sep 3, 2025, 11:00 AM".
 */
export function meetingWhen(value: string | Date | null | undefined, options: Options | Date = {}): string {
  const { now = new Date(), zone, locale } = options instanceof Date ? { now: options } : options;
  const date = safeDate(value);
  if (!date) return "No date";
  const time = format(locale, zone, { hour: "numeric", minute: "2-digit" }).format(date);
  const days = dayNumber(now, zone) - dayNumber(date, zone);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  if (days === -1) return `Tomorrow, ${time}`;
  if (days > 1 && days < 7) return `${format(locale, zone, { weekday: "short", day: "numeric", month: "short" }).format(date)}, ${time}`;
  const sameYear = format("en-US", zone, { year: "numeric" }).format(date) === format("en-US", zone, { year: "numeric" }).format(now);
  return `${format(locale, zone, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(date)}, ${time}`;
}

/** A due day ("2026-12-04", saved date-only) as the person reads it: "Dec 4", the same day in every zone. */
export function dueDayLabel(value: string | null | undefined, locale?: string): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? "");
  if (!day) return value ?? "";
  return format(locale, "UTC", { day: "numeric", month: "short" }).format(new Date(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]))));
}

/** The zone meeting times are shown in: the one in Settings, else the browser's. */
export function useMeetingZone(): string {
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings, staleTime: 300_000 });
  return displayZone(settings.data?.settings.timezone);
}

/** New notes are told apart by when they started: "Meeting notes · Oct 16, 2:30 PM". */
export function newMeetingTitle(at = new Date(), zone?: string, locale?: string): string {
  return `Meeting notes · ${format(locale, zone, { day: "numeric", month: "short" }).format(at)}, ${format(locale, zone, { hour: "numeric", minute: "2-digit" }).format(at)}`;
}

/** Newest first, by when each meeting started. */
export function newestFirst<T extends { startedAt: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (safeDate(b.startedAt)?.getTime() ?? 0) - (safeDate(a.startedAt)?.getTime() ?? 0));
}
