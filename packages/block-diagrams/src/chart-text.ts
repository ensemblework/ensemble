import type { Diagnostic } from "./model.js";
import { labelMetrics } from "./shapes.js";

/** One word or quoted string on a chart line, with where it sits in the whole text. */
export interface ChartToken {
  value: string;
  quoted: boolean;
  from: number;
  to: number;
}

/** One line of chart text: its number, where it starts, the text with any comment cut, and its words. */
export interface ChartLine {
  line: number;
  start: number;
  text: string;
  tokens: ChartToken[];
  /** A quote with no closing quote. */
  unclosed: boolean;
}

/** Words and quoted strings; `{`, `}`, `:` and `,` stand alone. A backslash escapes inside quotes. */
export function chartTokens(text: string, offset = 0): { tokens: ChartToken[]; unclosed: boolean } {
  const tokens: ChartToken[] = [];
  let unclosed = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    const from = i;
    if (ch === '"' || ch === "'") {
      i += 1;
      let value = "";
      while (i < text.length && text[i] !== ch) {
        if (text[i] === "\\" && i + 1 < text.length) {
          value += text[i + 1];
          i += 2;
          continue;
        }
        value += text[i];
        i += 1;
      }
      if (i >= text.length) unclosed = true;
      else i += 1;
      tokens.push({ value, quoted: true, from: offset + from, to: offset + i });
      continue;
    }
    if ("{}:,".includes(ch)) {
      tokens.push({ value: ch, quoted: false, from: offset + from, to: offset + i + 1 });
      i += 1;
      continue;
    }
    while (i < text.length && !/\s/.test(text[i]!) && !"{}:,\"'".includes(text[i]!)) i += 1;
    tokens.push({ value: text.slice(from, i), quoted: false, from: offset + from, to: offset + i });
  }
  return { tokens, unclosed };
}

/** Every line that says something: blank lines and whole-line `#` or `//` comments are left out. */
export function chartLines(source: string): ChartLine[] {
  const lines: ChartLine[] = [];
  let start = 0;
  const rows = source.split("\n");
  rows.forEach((raw, index) => {
    const row = raw.replace(/\r$/, "");
    const trimmed = row.trim();
    if (trimmed && !trimmed.startsWith("#") && !trimmed.startsWith("//")) {
      const { tokens, unclosed } = chartTokens(row, start);
      lines.push({ line: index + 1, start, text: row, tokens, unclosed });
    }
    start += raw.length + 1;
  });
  return lines;
}

/** Collects diagnostics for a chart, underlining a token or the whole line. */
export class ChartReport {
  readonly diagnostics: Diagnostic[] = [];

  add(severity: Diagnostic["severity"], at: ChartLine, message: string, token?: ChartToken, target?: string): void {
    const from = token?.from ?? at.start + (at.text.length - at.text.trimStart().length);
    const to = token?.to ?? at.start + at.text.trimEnd().length;
    this.diagnostics.push({ line: at.line, severity, message, from, to, ...(target ? { target } : {}) });
  }

  error(at: ChartLine, message: string, token?: ChartToken, target?: string): void {
    this.add("error", at, message, token, target);
  }

  warn(at: ChartLine, message: string, token?: ChartToken, target?: string): void {
    this.add("warning", at, message, token, target);
  }
}

export function quoteText(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function isChartId(value: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(value);
}

/** The words after `title`, as the block language reads them. */
export function titleOf(line: ChartLine): string {
  return line.text.trim().replace(/^title\s*:?\s*/i, "").trim();
}

/** A chart line's first word, lower case. */
export function head(line: ChartLine): string {
  return (line.tokens[0]?.quoted ? "" : line.tokens[0]?.value ?? "").toLowerCase();
}

export function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** "a", "a and b", "a, b and c". */
export function listNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** An id made from any name, unique among those already made. */
export function slugId(raw: string, used: Map<string, string>, fallback = "item"): string {
  const known = used.get(raw);
  if (known) return known;
  let id = raw.trim().replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^[^A-Za-z_]+/, "").replace(/[_-]+$/, "");
  if (!id) id = fallback;
  let unique = id;
  let n = 2;
  const taken = new Set(used.values());
  while (taken.has(unique)) unique = `${id}_${n++}`;
  used.set(raw, unique);
  return unique;
}

/** A plain number for text and labels: no trailing zeros, at most two decimals. */
export function numberText(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** A number token, or null. */
export function readNumber(token: ChartToken | undefined): number | null {
  if (!token || token.quoted) return null;
  const value = Number(token.value);
  return /^-?\d+(?:\.\d+)?$/.test(token.value) && Number.isFinite(value) ? value : null;
}

/** Width of text at a font size, as the block labels measure it. */
export function textWidth(text: string, size: number): number {
  return text.length * labelMetrics({ size }, size).char;
}
