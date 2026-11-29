/**
 * Forgiving tool input (docs/11 §4): what a model sends a tool is read the way it plainly meant
 * before the tool's schema judges it, and each change is said back to the model in `notes`.
 *
 * - Keys: a misspelt or differently cased key (`max_chars`, `MaxChars`), a common synonym (`q`, `link`,
 *   `count`) or a time in other units (`seconds: 10` for `timeoutMs`) becomes the tool's own key.
 * - Values: a number in a string, "yes"/"no", one item for a list, a comma list, a date in any common or
 *   natural form ("2026-11-15T00:00:00+05:30", "2026-11-15", "yesterday", "7 days ago") for a datetime or a
 *   YYYY-MM-DD field (read in the person's zone), an enum value in other case or by its unique start
 *   (`copilot` → `copilot-cli`), a link without its scheme, an id inside a handle or link.
 * - Limits: a number past its bounds is clamped. A string or list past its bound is cut only when the tool
 *   writes nothing (`cutLong`); a write is refused with how long it is and what fits.
 * - A key the tool does not take is left out and named.
 * - A tool that writes or acts (`write`) gets only exact key aliases (no unit conversion) and dates: any other
 *   repair would guess at what it should do, so the call is refused with what the tool accepts (the values,
 *   the limits, the closest option), and a key it does not take is refused, never dropped.
 *
 * Nothing here can widen what a tool may do: every value still passes the same schema, and the tool's own
 * checks, approvals and permissions run as before.
 */
import { z } from "zod";
import { zoneOffsetMinutes } from "../lib/clock.js";

export type Leniency = {
  /** The person's zone, for dates given without one. Default UTC. */
  timeZone?: string;
  now?: Date;
  /** Cut strings and lists past their bound (tools that only read); otherwise they are refused. */
  cutLong?: boolean;
  /** The tool writes or acts: only key aliases and dates are read differently; everything else is refused. */
  write?: boolean;
};

export type Lenient<T> = { ok: true; data: T; notes: string[] } | { ok: false; error: z.ZodError; message: string; notes: string[] };

type Path = Array<string | number>;

// ── the schema at a path ────────────────────────────────────────────────────

type Leaf = { schema: z.ZodTypeAny; optional: boolean };

/** The schema under its wrappers (optional, nullable, default, effects, branded, catch, pipeline, lazy). */
function unwrap(schema: z.ZodTypeAny): Leaf {
  let current: z.ZodTypeAny = schema;
  let optional = false;
  for (let depth = 0; depth < 12; depth += 1) {
    const def = current._def as { typeName?: string; innerType?: z.ZodTypeAny; schema?: z.ZodTypeAny; type?: z.ZodTypeAny; in?: z.ZodTypeAny; getter?: () => z.ZodTypeAny };
    switch (def.typeName) {
      case "ZodOptional":
      case "ZodDefault":
        optional = true;
        current = def.innerType!;
        continue;
      case "ZodNullable":
      case "ZodCatch":
        current = def.innerType!;
        continue;
      case "ZodEffects":
        current = def.schema!;
        continue;
      case "ZodBranded":
        current = def.type!;
        continue;
      case "ZodPipeline":
        current = def.in!;
        continue;
      case "ZodLazy":
        current = def.getter!();
        continue;
      default:
        return { schema: current, optional };
    }
  }
  return { schema: current, optional };
}

/** The schema at `path`, or null where a union or something unknown hides it. */
function leafAt(schema: z.ZodTypeAny, path: Path): Leaf | null {
  let leaf = unwrap(schema);
  for (const key of path) {
    const node = leaf.schema;
    if (node instanceof z.ZodObject) {
      const child = (node.shape as Record<string, z.ZodTypeAny>)[String(key)];
      if (!child) return null;
      leaf = unwrap(child);
    } else if (node instanceof z.ZodArray) {
      leaf = unwrap(node.element as z.ZodTypeAny);
    } else if (node instanceof z.ZodRecord) {
      leaf = unwrap(node.valueSchema as z.ZodTypeAny);
    } else if (node instanceof z.ZodTuple) {
      const item = (node.items as z.ZodTypeAny[])[Number(key)];
      if (!item) return null;
      leaf = unwrap(item);
    } else {
      return null;
    }
  }
  return leaf;
}

// ── reading and writing a value at a path ───────────────────────────────────

const isPlain = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function getAt(root: unknown, path: Path): unknown {
  let current = root;
  for (const key of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string | number, unknown>)[key];
  }
  return current;
}

function setAt(root: unknown, path: Path, value: unknown): void {
  if (!path.length) return;
  const parent = getAt(root, path.slice(0, -1));
  if (parent && typeof parent === "object") (parent as Record<string | number, unknown>)[path.at(-1)!] = value;
}

function deleteAt(root: unknown, path: Path): void {
  const parent = getAt(root, path.slice(0, -1));
  if (Array.isArray(parent)) parent.splice(Number(path.at(-1)), 1);
  else if (parent && typeof parent === "object") delete (parent as Record<string, unknown>)[String(path.at(-1))];
}

const named = (path: Path) => path.join(".") || "input";
const shown = (value: unknown) => {
  const text = typeof value === "string" ? `“${value.length > 60 ? `${value.slice(0, 60)}…` : value}”` : JSON.stringify(value);
  return text && text.length > 80 ? `${text.slice(0, 80)}…` : String(text);
};

// ── keys ────────────────────────────────────────────────────────────────────

const norm = (key: string) => key.toLowerCase().replace(/[\s_\-.]/g, "");

/** Other names models give a key, by the tool's own key (normalised). */
const SYNONYMS: Record<string, readonly string[]> = {
  query: ["q", "search", "searchquery", "keywords", "keyword", "term", "terms", "text", "question", "prompt"],
  url: ["link", "href", "address", "uri", "website", "page", "pageurl", "src"],
  limit: ["count", "max", "maxresults", "maxitems", "n", "num", "number", "top", "size", "pagesize", "results"],
  maxchars: ["maxlength", "chars", "characters", "length", "maxlen"],
  tab: ["tabid", "tabname"],
  item: ["ref", "handle", "record", "itemref", "link"],
  focus: ["section", "part", "lookfor", "about"],
  since: ["from", "after", "start", "startdate", "fromdate", "sincedate"],
  content: ["text", "fact", "memory", "body", "value", "note"],
  key: ["topic", "subject", "title", "name"],
  repourl: ["repo", "repository", "repositoryurl", "giturl"],
  folder: ["folderlabel", "dir", "directory", "path", "cwd"],
  agent: ["engine", "provider", "codingagent"],
  computer: ["device", "machine", "host"],
};

/** Keys that hold a time in milliseconds, and words for a time in seconds. */
const SECOND_WORDS = new Set(["seconds", "secs", "sec", "s", "waitseconds", "timeoutseconds", "timeouts", "durationseconds", "delayseconds"]);
const TIME_WORDS = new Set(["timeout", "wait", "waitms", "duration", "durationms", "delay", "delayms", "ms", "milliseconds", "time", "waitfor", "sleep"]);

type Rename = { to: string; value: unknown; why?: string };

/** What a key the schema does not have stands for, or null. */
function renameFor(given: string, value: unknown, shape: Record<string, z.ZodTypeAny>, present: Set<string>): Rename | null {
  const keys = Object.keys(shape).filter((key) => !present.has(key));
  const g = norm(given);
  const same = keys.find((key) => norm(key) === g);
  if (same) return { to: same, value };
  const plural = keys.find((key) => norm(key) === `${g}s` || `${norm(key)}s` === g);
  if (plural) return { to: plural, value };
  // A record named without "Id" (task for taskId), or a bare id for the only id the tool takes.
  const withId = keys.find((key) => norm(key) === `${g}id`);
  if (withId) return { to: withId, value };
  const ids = keys.filter((key) => /Id$/.test(key));
  if (g === "id" && ids.length === 1) return { to: ids[0]!, value };
  // A time: seconds become milliseconds for the one key that holds them.
  const msKeys = keys.filter((key) => /Ms$/.test(key));
  if (msKeys.length) {
    const base = (key: string) => norm(key.replace(/Ms$/, ""));
    const target = msKeys.find((key) => g === `${base(key)}seconds` || g === `${base(key)}secs` || g === `${base(key)}s` || g === base(key)) ?? (msKeys.length === 1 && (SECOND_WORDS.has(g) || TIME_WORDS.has(g)) ? msKeys[0] : undefined);
    if (target) {
      const number = typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : value;
      if (typeof number !== "number") return { to: target, value: number };
      const inSeconds = SECOND_WORDS.has(g) || g.endsWith("seconds") || g.endsWith("secs") || ((g === base(target) || TIME_WORDS.has(g)) && g !== "ms" && g !== "milliseconds" && !g.endsWith("ms") && number <= 600);
      return inSeconds ? { to: target, value: Math.round(number * 1000), why: `${given}: ${number} read as ${target}: ${Math.round(number * 1000)} (seconds to milliseconds)` } : { to: target, value: number };
    }
  }
  for (const key of keys) {
    if (SYNONYMS[norm(key)]?.includes(g)) return { to: key, value };
  }
  return null;
}

/** Renames keys the schema does not have to the keys they stand for, throughout; `unknown` collects the rest. */
function renameKeys(schema: z.ZodTypeAny, value: unknown, path: Path, notes: string[], write = false, unknown: string[] = []): void {
  const { schema: node } = unwrap(schema);
  if (node instanceof z.ZodObject && isPlain(value)) {
    const shape = node.shape as Record<string, z.ZodTypeAny>;
    const present = new Set(Object.keys(value).filter((key) => key in shape));
    for (const given of Object.keys(value)) {
      if (given in shape) continue;
      const rename = renameFor(given, value[given], shape, present);
      // A conversion (seconds to milliseconds) is a guess at what was meant: an action takes only plain aliases.
      if (!rename || (write && (rename.why || rename.value !== value[given]))) continue;
      value[rename.to] = rename.value;
      delete value[given];
      present.add(rename.to);
      notes.push(rename.why ?? `${named([...path, given])} read as ${named([...path, rename.to])}`);
    }
    // A strict object refuses the rest (and the repair below leaves it out); any other drops it unsaid.
    const rest = Object.keys(value).filter((key) => !(key in shape));
    const policy = (node._def as { unknownKeys?: string }).unknownKeys;
    if (rest.length && policy !== "passthrough") {
      if (write) unknown.push(`${rest.map((key) => named([...path, key])).join(", ")}: not an input of this tool (it takes ${Object.keys(shape).join(", ")}). Call again without it.`);
      else if (policy === "strip") notes.push(`Left out ${rest.map((key) => named([...path, key])).join(", ")}: not an input of this tool (it takes ${Object.keys(shape).join(", ")}).`);
    }
    for (const [key, child] of Object.entries(shape)) if (key in value) renameKeys(child, value[key], [...path, key], notes, write, unknown);
  } else if (node instanceof z.ZodArray && Array.isArray(value)) {
    value.forEach((item, index) => renameKeys(node.element as z.ZodTypeAny, item, [...path, index], notes, write, unknown));
  } else if ((node instanceof z.ZodUnion || node instanceof z.ZodDiscriminatedUnion) && isPlain(value)) {
    // One of several objects: the one the value is meant as, read like any object (an action refuses a key it does not take).
    const option = unionOption(node, value);
    if (option) renameKeys(option, value, path, notes, write, unknown);
  }
}

/** The object of a union that `value` is meant as: the discriminator's match, else the one sharing the most keys whose fixed values agree. */
function unionOption(node: z.ZodUnion<z.ZodUnionOptions> | z.ZodDiscriminatedUnion<string, z.ZodDiscriminatedUnionOption<string>[]>, value: Record<string, unknown>): z.ZodTypeAny | null {
  const options = [...((node._def as unknown as { options?: readonly z.ZodTypeAny[] }).options ?? [])].map((option) => unwrap(option).schema).filter((option): option is z.AnyZodObject => option instanceof z.ZodObject);
  let best: { option: z.AnyZodObject; score: number } | null = null;
  for (const option of options) {
    const shape = option.shape as Record<string, z.ZodTypeAny>;
    let score = 0;
    for (const [key, child] of Object.entries(shape)) {
      const inner = unwrap(child).schema;
      if (inner instanceof z.ZodLiteral && key in value && value[key] !== inner.value) score = -Infinity;
      else if (key in value) score += inner instanceof z.ZodLiteral ? 10 : 1;
    }
    if (score > -Infinity && (!best || score > best.score)) best = { option, score };
  }
  return best?.option ?? null;
}

/** Each value under `schema` in `value`, with its leaf schema and path (objects, arrays, records, a union's chosen object). */
function eachLeaf(schema: z.ZodTypeAny, value: unknown, path: Path, visit: (leaf: z.ZodTypeAny, value: unknown, path: Path) => void, depth = 0): void {
  if (depth > 12 || value === undefined || value === null) return;
  const { schema: node } = unwrap(schema);
  if (node instanceof z.ZodObject && isPlain(value)) {
    for (const [key, child] of Object.entries(node.shape as Record<string, z.ZodTypeAny>)) if (key in value) eachLeaf(child, value[key], [...path, key], visit, depth + 1);
  } else if (node instanceof z.ZodArray && Array.isArray(value)) {
    value.forEach((item, index) => eachLeaf(node.element as z.ZodTypeAny, item, [...path, index], visit, depth + 1));
  } else if (node instanceof z.ZodRecord && isPlain(value)) {
    for (const [key, item] of Object.entries(value)) eachLeaf(node.valueSchema as z.ZodTypeAny, item, [...path, key], visit, depth + 1);
  } else if ((node instanceof z.ZodUnion || node instanceof z.ZodDiscriminatedUnion) && isPlain(value)) {
    const option = unionOption(node, value);
    if (option) eachLeaf(option, value, path, visit, depth + 1);
  } else {
    visit(node, value, path);
  }
}

// ── values ──────────────────────────────────────────────────────────────────

const TRUE = new Set(["true", "yes", "y", "1", "on"]);
const FALSE = new Set(["false", "no", "n", "0", "off"]);

/** The enum value `given` plainly names: same letters, or the only one it starts or is contained in. */
export function closestOption(options: readonly (string | number)[], given: string): string | number | null {
  const g = norm(given);
  if (!g) return null;
  const texts = options.map((option) => ({ option, n: norm(String(option)) }));
  const exact = texts.filter((item) => item.n === g);
  if (exact.length === 1) return exact[0]!.option;
  const starts = texts.filter((item) => item.n.startsWith(g) || g.startsWith(item.n));
  if (starts.length === 1) return starts[0]!.option;
  const words = texts.filter((item) => item.n.includes(g));
  if (words.length === 1) return words[0]!.option;
  return null;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

// ── dates ───────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (date: Date) => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;

/** Wall-clock parts in `timeZone` as an instant. */
function zoned(year: number, month: number, day: number, hour: number, minute: number, second: number, timeZone: string): Date {
  const guess = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  let instant = new Date(guess.getTime() - zoneOffsetMinutes(timeZone, guess) * 60_000);
  const corrected = zoneOffsetMinutes(timeZone, instant);
  instant = new Date(guess.getTime() - corrected * 60_000);
  return instant;
}

/** Today's date in `timeZone`, as a UTC midnight to count days from. */
function todayIn(timeZone: string, now: Date): Date {
  const local = new Date(now.getTime() + zoneOffsetMinutes(timeZone, now) * 60_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
}

const UNIT_DAYS: Record<string, number> = { day: 1, week: 7, fortnight: 14 };

/** Whether a calendar day exists (no 31 February, no month 13). */
function realDay(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return month >= 1 && month <= 12 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Text written as a date whose day does not exist ("2026-02-31", "Feb 31, 2026"), so it can be named as such. */
export function impossibleDay(text: string): boolean {
  const raw = text.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[t ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/i.exec(raw);
  if (iso) return !realDay(Number(iso[1]), Number(iso[2]), Number(iso[3])) || Number(iso[4] ?? 0) > 23 || Number(iso[5] ?? 0) > 59;
  const written = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.test(raw) && /\b\d{4}\b/.test(raw);
  return written && readWhen(raw) === null && !Number.isNaN(Date.parse(`${raw} 00:00:00Z`));
}
const UNITS = "minute|min|hour|hr|day|week|fortnight|month|year";

/**
 * A date or time in any common or natural form, read in `timeZone`: an ISO date-time with or without its
 * zone, a date, "today", "yesterday", "7 days ago", "last week", "past 30 days", "in 3 days", "this month",
 * "Nov 15, 2026". `day` is the date in the zone, `at` the instant (midnight for a date alone). Null when it
 * names no date.
 */
export function readWhen(text: string, options: { timeZone?: string; now?: Date } = {}): { at: Date; day: string } | null {
  const timeZone = options.timeZone ?? "UTC";
  const now = options.now ?? new Date();
  const raw = text.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase().replace(/\s+/g, " ");
  const dayOf = (at: Date) => ymd(new Date(at.getTime() + zoneOffsetMinutes(timeZone, at) * 60_000));
  const midnight = (day: Date) => {
    const at = zoned(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), 0, 0, 0, timeZone);
    return { at, day: ymd(day) };
  };
  // An ISO date and time: with a zone it is that instant; without one it is the person's wall clock.
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[t ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(z|utc|[+-]\d{2}:?\d{2})?$/i.exec(raw);
  if (iso) {
    const [, y, mo, d, h, mi, s, zone] = iso;
    // A day or time that does not exist (31 February, 25:00) is not rolled into the next one.
    if (!realDay(Number(y), Number(mo), Number(d)) || Number(h ?? 0) > 23 || Number(mi ?? 0) > 59 || Number(s ?? 0) > 59) return null;
    if (zone) {
      const offset = /^(z|utc)$/i.test(zone) ? "Z" : zone.replace(/^([+-]\d{2}):?(\d{2})$/, "$1:$2");
      const at = new Date(Date.parse(`${y}-${pad(Number(mo))}-${pad(Number(d))}T${pad(Number(h ?? 0))}:${mi ?? "00"}:${pad(Number(s ?? 0))}${offset}`));
      return Number.isNaN(at.getTime()) ? null : { at, day: dayOf(at) };
    }
    const at = zoned(Number(y), Number(mo), Number(d), Number(h ?? 0), Number(mi ?? 0), Number(s ?? 0), timeZone);
    if (Number.isNaN(at.getTime()) || Number(mo) > 12 || Number(d) > 31) return null;
    return { at, day: `${y}-${pad(Number(mo))}-${pad(Number(d))}` };
  }
  const today = todayIn(timeZone, now);
  const shift = (days: number) => new Date(today.getTime() + days * 86_400_000);
  if (lower === "now") return { at: now, day: dayOf(now) };
  if (lower === "today" || lower === "this morning") return midnight(today);
  if (lower === "tonight" || lower === "this evening") {
    const at = zoned(today.getUTCFullYear(), today.getUTCMonth() + 1, today.getUTCDate(), 20, 0, 0, timeZone);
    return { at, day: ymd(today) };
  }
  if (lower === "yesterday") return midnight(shift(-1));
  if (lower === "tomorrow") return midnight(shift(1));
  const ago = new RegExp(`^(?:(?:the )?(?:last|past|previous) )?(a|an|one|\\d+(?:\\.\\d+)?) (${UNITS})s? ago$`).exec(lower) ?? new RegExp(`^(?:the )?(?:last|past|previous) (a|an|one|\\d+(?:\\.\\d+)?)? ?(${UNITS})s?$`).exec(lower);
  const ahead = new RegExp(`^(?:in|next) (a|an|one|\\d+(?:\\.\\d+)?)? ?(${UNITS})s?(?: from now)?$`).exec(lower) ?? new RegExp(`^(a|an|one|\\d+(?:\\.\\d+)?) (${UNITS})s? from now$`).exec(lower);
  const counted = ago ?? ahead;
  if (counted) {
    const amount = !counted[1] || ["a", "an", "one"].includes(counted[1]) ? 1 : Number(counted[1]);
    const unit = counted[2]!.replace(/^min$/, "minute").replace(/^hr$/, "hour");
    const sign = ago ? -1 : 1;
    if (unit === "minute" || unit === "hour") {
      const at = new Date(now.getTime() + sign * amount * (unit === "minute" ? 60_000 : 3_600_000));
      return { at, day: dayOf(at) };
    }
    if (unit === "month" || unit === "year") {
      const day = new Date(today);
      if (unit === "month") day.setUTCMonth(day.getUTCMonth() + sign * Math.round(amount));
      else day.setUTCFullYear(day.getUTCFullYear() + sign * Math.round(amount));
      return midnight(day);
    }
    return midnight(shift(sign * Math.round(amount * UNIT_DAYS[unit]!)));
  }
  const start = /^(?:the )?(?:start of |beginning of )?this (week|month|year)$/.exec(lower);
  if (start) {
    const day = new Date(today);
    if (start[1] === "week") day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
    else if (start[1] === "month") day.setUTCDate(1);
    else day.setUTCMonth(0, 1);
    return midnight(day);
  }
  // A written date with its year ("Nov 15, 2026", "15 November 2026", "2026/11/15").
  const written = (/\b\d{4}\b/.test(raw) && /[a-z]/i.test(raw)) || /^\d{4}\/\d{1,2}\/\d{1,2}$/.test(raw);
  if (written) {
    const parsed = new Date(Date.parse(`${raw.replace(/(\d)(st|nd|rd|th)\b/gi, "$1")}${/\d:\d/.test(raw) ? "" : " 00:00:00Z"}`));
    // The parser rolls 31 February into March: the day it read must be one the text names.
    const days = (raw.replace(/\d{1,2}:\d{2}(:\d{2})?/g, " ").replace(/\b\d{4}\b/g, " ").match(/\b\d{1,2}(?=\D|$)/g) ?? []).map(Number);
    if (!Number.isNaN(parsed.getTime()) && days.length && !days.includes(parsed.getUTCDate())) return null;
    if (!Number.isNaN(parsed.getTime())) {
      const hasTime = /\d:\d/.test(raw);
      if (!hasTime) return midnight(new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate())));
      const local = new Date(Date.parse(raw));
      if (Number.isNaN(local.getTime())) return null;
      const at = zoned(local.getFullYear(), local.getMonth() + 1, local.getDate(), local.getHours(), local.getMinutes(), local.getSeconds(), timeZone);
      return { at, day: dayOf(at) };
    }
  }
  return null;
}

// ── one round of repairs ────────────────────────────────────────────────────

type Check = { kind: string; value?: unknown; regex?: RegExp };
const checksOf = (schema: z.ZodTypeAny): Check[] => ((schema._def as { checks?: Check[] }).checks ?? []);

/** Whether a string field takes a date alone (YYYY-MM-DD) by its pattern. */
function datePattern(schema: z.ZodTypeAny): boolean {
  return checksOf(schema).some((check) => check.kind === "regex" && check.regex instanceof RegExp && check.regex.test("2026-01-02") && !check.regex.test("2026-01-02T10:00:00Z") && !check.regex.test("x"));
}

/** Fixes `root` for one issue where it can be read another way; whether it changed. */
function repair(issue: z.ZodIssue, root: unknown, leaf: Leaf | null, options: Leniency, notes: string[]): boolean {
  const path = issue.path;
  // An action is told what it got wrong rather than guessed for; only a date's form is read for it.
  if (options.write && !(issue.code === "invalid_string" && (issue.validation === "datetime" || (issue.validation === "regex" && leaf && datePattern(leaf.schema))))) return false;
  const where = named(path);
  const current = getAt(root, path);
  switch (issue.code) {
    case "unrecognized_keys": {
      const keys = issue.keys.filter((key) => isPlain(current) && key in current);
      if (!keys.length) return false;
      for (const key of keys) deleteAt(root, [...path, key]);
      const accepted = leaf?.schema instanceof z.ZodObject ? Object.keys(leaf.schema.shape as object) : [];
      notes.push(`Left out ${keys.map((key) => named([...path, key])).join(", ")}: not an input of this tool${accepted.length ? ` (it takes ${accepted.join(", ")})` : ""}.`);
      return true;
    }
    case "invalid_type": {
      if ((issue.received === "null" || issue.received === "undefined") && leaf?.optional && current !== undefined) {
        deleteAt(root, path);
        return true;
      }
      if (issue.expected === "number" || issue.expected === "integer") {
        if (typeof current === "string") {
          const number = Number(current.trim().replace(/(\d)[,_](?=\d{3}\b)/g, "$1"));
          if (current.trim() !== "" && Number.isFinite(number)) {
            setAt(root, path, number);
            return true;
          }
        }
        if (issue.expected === "integer" && typeof current === "number" && Number.isFinite(current)) {
          setAt(root, path, Math.round(current));
          notes.push(`${where}: ${current} rounded to ${Math.round(current)}`);
          return true;
        }
        return false;
      }
      if (issue.expected === "boolean") {
        const text = typeof current === "string" ? current.trim().toLowerCase() : typeof current === "number" ? String(current) : null;
        if (text !== null && (TRUE.has(text) || FALSE.has(text))) {
          setAt(root, path, TRUE.has(text));
          return true;
        }
        return false;
      }
      if (issue.expected === "string") {
        if (typeof current === "number" || typeof current === "boolean") {
          setAt(root, path, String(current));
          return true;
        }
        if (Array.isArray(current) && current.length === 1 && ["string", "number"].includes(typeof current[0])) {
          setAt(root, path, String(current[0]));
          return true;
        }
        return false;
      }
      if (issue.expected === "array") {
        if (current === undefined || current === null) return false;
        const element = leaf?.schema instanceof z.ZodArray ? unwrap(leaf.schema.element as z.ZodTypeAny).schema : null;
        const scalar = element instanceof z.ZodString || element instanceof z.ZodEnum || element instanceof z.ZodNativeEnum;
        if (typeof current === "string" && scalar) {
          const parts = current.split(/\s*[,;\n]\s*/).map((part) => part.trim()).filter(Boolean);
          setAt(root, path, parts.length ? parts : [current]);
          return true;
        }
        setAt(root, path, [current]);
        return true;
      }
      if (issue.expected === "object" && typeof current === "string") {
        try {
          const parsed = JSON.parse(current) as unknown;
          if (isPlain(parsed)) {
            setAt(root, path, parsed);
            return true;
          }
        } catch {
          return false;
        }
      }
      return false;
    }
    case "invalid_enum_value": {
      if (typeof current !== "string" && typeof current !== "number") return false;
      const chosen = closestOption(issue.options as (string | number)[], String(current));
      if (chosen === null || chosen === current) return false;
      setAt(root, path, chosen);
      if (norm(String(current)) !== norm(String(chosen))) notes.push(`${where}: ${shown(current)} read as ${shown(chosen)}`);
      return true;
    }
    case "invalid_string": {
      if (typeof current !== "string") return false;
      if (issue.validation === "datetime") {
        const when = readWhen(current, options);
        if (!when) return false;
        const iso = when.at.toISOString();
        if (iso === current) return false;
        setAt(root, path, iso);
        notes.push(`${where}: ${shown(current)} read as ${iso}`);
        return true;
      }
      if (issue.validation === "regex" && leaf && datePattern(leaf.schema)) {
        const when = readWhen(current, options);
        if (!when || when.day === current) return false;
        setAt(root, path, when.day);
        notes.push(`${where}: ${shown(current)} read as ${when.day}`);
        return true;
      }
      if (issue.validation === "url") {
        const trimmed = current.trim();
        if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(trimmed)) {
          setAt(root, path, `https://${trimmed}`);
          return true;
        }
        return false;
      }
      if (issue.validation === "uuid") {
        const ids = [...new Set(current.match(UUID) ?? [])];
        if (ids.length !== 1 || ids[0] === current) return false;
        setAt(root, path, ids[0]!.toLowerCase());
        return true;
      }
      if (issue.validation === "regex" && leaf && checksOf(leaf.schema).some((check) => check.kind === "regex" && check.regex?.test("t1") && !check.regex.test("1"))) {
        // A tab named by its number ("37", "tab 37").
        const digits = /^(?:tab\s*)?#?(\d{1,9})$/i.exec(current.trim())?.[1];
        if (!digits) return false;
        setAt(root, path, `t${digits}`);
        return true;
      }
      return false;
    }
    case "too_big": {
      if (issue.type === "number" && typeof current === "number") {
        const max = Number(issue.maximum);
        const fixed = issue.inclusive ? max : Number.isInteger(current) ? max - 1 : max;
        setAt(root, path, fixed);
        notes.push(`${where}: ${current} is above the most this tool takes, so ${fixed}`);
        return true;
      }
      if (!options.cutLong) return false;
      if (issue.type === "string" && typeof current === "string") {
        const max = Number(issue.maximum);
        setAt(root, path, current.slice(0, max));
        notes.push(`${where}: cut to ${max} of ${current.length} characters`);
        return true;
      }
      if (issue.type === "array" && Array.isArray(current)) {
        const max = Number(issue.maximum);
        setAt(root, path, current.slice(0, max));
        notes.push(`${where}: only the first ${max} of ${current.length} items`);
        return true;
      }
      return false;
    }
    case "too_small": {
      if (issue.type === "number" && typeof current === "number") {
        const min = Number(issue.minimum);
        const fixed = issue.inclusive ? min : Number.isInteger(current) ? min + 1 : min;
        setAt(root, path, fixed);
        notes.push(`${where}: ${current} is below the least this tool takes, so ${fixed}`);
        return true;
      }
      const empty = (typeof current === "string" && !current.trim()) || (Array.isArray(current) && !current.length);
      if (empty && leaf?.optional) {
        deleteAt(root, path);
        return true;
      }
      return false;
    }
    default:
      return false;
  }
}

/** What went wrong, so the next call can get it right: lengths, accepted keys and options included. */
export function explainIssues(issues: readonly z.ZodIssue[], value: unknown): string {
  return issues
    .map((issue) => {
      const where = named(issue.path);
      const current = getAt(value, issue.path);
      if (issue.code === "too_big" && issue.type === "string" && typeof current === "string") {
        return `${where}: ${current.length} characters, and at most ${String(issue.maximum)} fit. Shorten it, or split it over several calls.`;
      }
      if (issue.code === "too_big" && issue.type === "array" && Array.isArray(current)) {
        return `${where}: ${current.length} items, and at most ${String(issue.maximum)} fit. Send the rest in another call.`;
      }
      if (issue.code === "invalid_string" && (issue.validation === "datetime" || issue.validation === "regex") && typeof current === "string" && impossibleDay(current)) {
        return `${where}: ${shown(current)} names a day that does not exist. Check the date and give a real one.`;
      }
      if (issue.code === "invalid_string" && issue.validation === "datetime") {
        return `${where}: ${shown(current)} is not a date this tool can read. Give it as 2026-11-15, 2026-11-15T09:00:00Z or words such as “7 days ago”.`;
      }
      if (issue.code === "invalid_type" && issue.received === "undefined") return `${where}: required (${issue.expected}).`;
      if (issue.code === "invalid_enum_value" && (typeof current === "string" || typeof current === "number")) {
        const closest = closestOption(issue.options as (string | number)[], String(current));
        return `${where}: ${issue.message}.${closest !== null ? ` Did you mean “${closest}”?` : ""}`;
      }
      return `${where}: ${issue.message}`;
    })
    .join("; ");
}

/**
 * A copy of `raw` with the keys the schema does not have renamed to the keys they stand for (each said in
 * `notes`); run before anything reads the input's fields by name (tools/lookup.ts).
 */
export function alignKeys(schema: z.ZodTypeAny, raw: unknown, notes: string[], write = false): unknown {
  const value = raw === undefined || raw === null ? {} : structuredClone(raw);
  renameKeys(schema, value, [], notes, write);
  return value;
}

/**
 * Parses a tool's input the way the model plainly meant it (see the file's comment): the parsed input and
 * what was read differently, or the schema's error with an explanation that says how to fix the call.
 */
export function parseLeniently<S extends z.ZodTypeAny>(schema: S, raw: unknown, options: Leniency = {}): Lenient<z.infer<S>> {
  const notes: string[] = [];
  let value: unknown = raw === undefined || raw === null ? {} : structuredClone(raw);
  // A whole input sent as a JSON string.
  if (typeof value === "string" && unwrap(schema).schema instanceof z.ZodObject) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (isPlain(parsed)) value = parsed;
    } catch {
      // Judged as it is.
    }
  }
  const unknown: string[] = [];
  renameKeys(schema, value, [], notes, Boolean(options.write), unknown);
  let result = schema.safeParse(value);
  for (let round = 0; round < 6 && !result.success; round += 1) {
    let changed = false;
    for (const issue of result.error.issues) {
      if (repair(issue, value, leafAt(schema, issue.path), options, notes)) changed = true;
    }
    if (!changed) break;
    result = schema.safeParse(value);
  }
  // A date-only field's pattern lets through a day that does not exist (2026-02-30): named here, never stored or rolled over.
  if (result.success) {
    eachLeaf(schema, value, [], (leaf, given, at) => {
      if (leaf instanceof z.ZodString && typeof given === "string" && datePattern(leaf) && impossibleDay(given)) unknown.push(`${named(at)}: ${shown(given)} names a day that does not exist. Check the date and give a real one.`);
    });
  }
  if (result.success && !unknown.length) return { ok: true, data: result.data as z.infer<S>, notes };
  // An action is never run with a key left out: the model hears which, and what the tool takes.
  const issues = result.success ? [] : result.error.issues.filter((issue) => !(options.write && issue.code === "unrecognized_keys"));
  const message = [...unknown, ...(issues.length ? [explainIssues(issues, value)] : [])].join("; ");
  return { ok: false, error: result.success ? new z.ZodError([]) : result.error, message, notes };
}
