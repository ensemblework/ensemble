/**
 * The YAML a SKILL.md's front matter uses, read without a YAML library or a JS engine: block maps and
 * lists, quoted, plain and block scalars (`|`, `>`), flow lists and maps. Anchors, aliases and tags are
 * read as text. Strict first; `lenient` also reads a plain value with ": " in it as text (the Agent
 * Skills client guide's retry, "quote values that contain a colon").
 */

export type YamlValue = string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue };
export type YamlMap = { [key: string]: YamlValue };

export class YamlError extends Error {
  constructor(
    message: string,
    /** 1-based line in the text parsed. */
    readonly line: number,
  ) {
    super(`${message} (line ${line})`);
  }
}

type Line = { no: number; indent: number; text: string; blank: boolean };

const KEY = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|([^\s#"'\-?:,[\]{}&*!|>%@`][^:#]*?|-[^\s:][^:#]*?|[?:][^\s][^:#]*?))\s*:(?:[ \t]+(.*)|[ \t]*)$/;

/** Parses `text` as a YAML map. Throws `YamlError`. */
export function parseYamlMap(text: string, options: { lenient?: boolean } = {}): { map: YamlMap; warnings: string[] } {
  const lines: Line[] = text.split("\n").map((raw, index) => {
    const body = raw.replace(/\s+$/, "");
    const indent = /^ */.exec(body)![0].length;
    const rest = body.slice(indent);
    return { no: index + 1, indent, text: rest, blank: !rest.trim() || rest.trimStart().startsWith("#") };
  });
  const parser = new Parser(lines, Boolean(options.lenient));
  const first = parser.peek();
  if (!first) return { map: {}, warnings: [] };
  const value = parser.block(first.indent);
  const rest = parser.peek();
  if (rest) throw new YamlError("Unexpected text", rest.no);
  if (!isMap(value)) throw new YamlError("The front matter is not a map of keys", first.no);
  return { map: value, warnings: parser.warnings };
}

export const isMap = (value: unknown): value is YamlMap => Boolean(value) && typeof value === "object" && !Array.isArray(value);

class Parser {
  at = 0;
  warnings: string[] = [];
  constructor(
    readonly lines: Line[],
    readonly lenient: boolean,
  ) {}

  /** The next line with content, skipping blank and comment lines. */
  peek(): Line | undefined {
    while (this.at < this.lines.length && this.lines[this.at]!.blank) this.at += 1;
    return this.lines[this.at];
  }

  /** A map or a list starting at the next line, which is at `indent`. */
  block(indent: number): YamlValue {
    const line = this.peek()!;
    return isItem(line.text) ? this.list(indent) : this.map(indent);
  }

  map(indent: number): YamlMap {
    const out: YamlMap = {};
    for (let line = this.peek(); line && line.indent === indent && !isItem(line.text); line = this.peek()) {
      if (line.text.startsWith("\t")) throw new YamlError("A tab is used for indentation", line.no);
      const match = KEY.exec(line.text);
      if (!match) throw new YamlError(`“${line.text.slice(0, 60)}” is not a key: value line`, line.no);
      const key = match[1] !== undefined ? unescapeDouble(match[1], line.no) : match[2] !== undefined ? match[2].replace(/''/g, "'") : match[3]!.trim();
      if (Object.hasOwn(out, key)) this.warnings.push(`The front matter sets “${key}” twice; the last one is used.`);
      this.at += 1;
      const value = this.value(match[4] ?? "", indent, line.no);
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      out[key] = value;
    }
    const next = this.peek();
    if (next && next.indent > indent) throw new YamlError("Unexpected indentation", next.no);
    return out;
  }

  list(indent: number): YamlValue[] {
    const out: YamlValue[] = [];
    for (let line = this.peek(); line && line.indent === indent && isItem(line.text); line = this.peek()) {
      const rest = line.text.slice(1).replace(/^[ \t]+/, "");
      if (rest && KEY.test(rest) && !/^["'[{]/.test(rest)) {
        // `- key: value`: a map whose first key sits on the dash's line.
        this.lines[this.at] = { ...line, indent: indent + (line.text.length - rest.length), text: rest };
        out.push(this.map(indent + (line.text.length - rest.length)));
        continue;
      }
      this.at += 1;
      out.push(this.value(rest, indent, line.no));
    }
    return out;
  }

  /** The value after `key:` or `- `, with the lines that belong to it. `indent` is the key's or dash's. */
  value(rest: string, indent: number, no: number): YamlValue {
    let text = rest.replace(/^(?:![^\s]*|&[^\s]+)(?:[ \t]+|$)/, "").replace(/^(?:![^\s]*|&[^\s]+)(?:[ \t]+|$)/, "");
    if (!text || text.startsWith("#")) {
      const next = this.peek();
      if (next && next.indent === indent && isItem(next.text) && !this.inList(indent)) return this.list(indent);
      if (!next || next.indent <= indent) return null;
      if (isItem(next.text) || KEY.test(next.text)) return this.block(next.indent);
      // A scalar that starts on the next line.
      this.at += 1;
      return this.value(next.text, indent, next.no);
    }
    if (/^[|>]/.test(text)) return this.blockScalar(text, indent, no);
    if (text.startsWith('"') || text.startsWith("'")) return this.quoted(text, indent, no);
    if (text.startsWith("[") || text.startsWith("{")) {
      while (!flowClosed(text)) {
        const next = this.lines[this.at];
        if (!next || (!next.blank && next.indent <= indent)) throw new YamlError("A [ or { is never closed", no);
        text += ` ${next.text}`;
        this.at += 1;
      }
      const flow = new Flow(text, no);
      const value = flow.value();
      flow.end();
      return value;
    }
    return this.plain(text, indent, no);
  }

  /** True while reading a list's items at `indent` (a nested list there would be the parent's next item). */
  private inList(indent: number): boolean {
    const line = this.lines[this.at - 1];
    return Boolean(line && line.indent === indent && isItem(line.text));
  }

  plain(first: string, indent: number, no: number): YamlValue {
    const parts = [stripComment(first)];
    // A plain value may go on over more indented lines; a blank line among them is a line break.
    let breaks = 0;
    while (this.at < this.lines.length) {
      const line = this.lines[this.at]!;
      if (!line.text) {
        breaks += 1;
        this.at += 1;
        continue;
      }
      if (line.indent <= indent || line.text.startsWith("#")) break;
      parts.push(`${breaks ? "\n".repeat(breaks) : " "}${stripComment(line.text)}`);
      breaks = 0;
      this.at += 1;
    }
    // Give back blank lines read past the value.
    while (breaks > 0) {
      this.at -= 1;
      breaks -= 1;
    }
    const text = parts.join("").trim();
    if (!this.lenient) {
      if (/:(?:\s|$)/.test(text)) throw new YamlError("A value has “: ” in it without quotes", no);
      if (/^[@`%]/.test(text)) throw new YamlError("A value starts with a reserved character", no);
    }
    if (parts.length === 1) return scalar(text);
    return text;
  }

  quoted(first: string, indent: number, no: number): string {
    const quote = first[0]!;
    let text = first;
    for (;;) {
      const end = closingQuote(text, quote);
      if (end > 0) {
        const after = text.slice(end + 1).trim();
        if (after && !after.startsWith("#")) throw new YamlError("Text after a closing quote", no);
        const inner = text.slice(1, end);
        return quote === '"' ? unescapeDouble(foldQuoted(inner), no) : foldQuoted(inner).replace(/''/g, "'");
      }
      const next = this.lines[this.at];
      if (!next || (next.text && next.indent <= indent && !this.lenient)) throw new YamlError("A quote is never closed", no);
      text += next.text ? `\n${next.text}` : "\n";
      this.at += 1;
    }
  }

  blockScalar(header: string, indent: number, no: number): string {
    const match = /^([|>])([1-9])?([+-])?([1-9])?\s*(?:#.*)?$/.exec(header);
    if (!match) throw new YamlError("A block scalar header is not | or >", no);
    const literal = match[1] === "|";
    const chomp = match[3] ?? "";
    const explicit = Number(match[2] ?? match[4] ?? 0);
    const raw: string[] = [];
    let contentIndent = explicit ? indent + explicit : -1;
    while (this.at < this.lines.length) {
      const line = this.lines[this.at]!;
      const original = line.text ? " ".repeat(line.indent) + line.text : "";
      if (original.trim()) {
        if (contentIndent < 0) contentIndent = line.indent;
        if (line.indent < contentIndent || line.indent <= indent) break;
      }
      raw.push(original);
      this.at += 1;
    }
    // Trailing blank lines belong to the value only for chomping; the parser moves past them anyway.
    let trailing = 0;
    while (raw.length && !raw.at(-1)!.trim()) {
      raw.pop();
      trailing += 1;
    }
    const lines = raw.map((line) => line.slice(Math.max(contentIndent, 0)));
    const text = literal ? lines.join("\n") : foldBlank(lines);
    if (chomp === "-" || !lines.length) return text;
    if (chomp === "+") return `${text}\n${"\n".repeat(trailing)}`;
    return `${text}\n`;
  }
}

const isItem = (text: string) => text === "-" || /^-[ \t]/.test(text);

/** Folded block lines: single breaks become spaces, blank lines stay breaks, more indented lines keep theirs. */
function foldBlank(lines: string[]): string {
  let out = "";
  let pendingBlank = 0;
  let previous: string | null = null;
  for (const line of lines) {
    if (!line) {
      pendingBlank += 1;
      continue;
    }
    if (previous === null) out += "\n".repeat(pendingBlank) + line;
    else if (/^\s/.test(line) || /^\s/.test(previous)) out += "\n" + "\n".repeat(pendingBlank) + line;
    else out += pendingBlank ? "\n".repeat(pendingBlank) + line : ` ${line}`;
    pendingBlank = 0;
    previous = line;
  }
  return out;
}

/** Line breaks inside a quoted scalar: a single one is a space, each blank line a break. */
function foldQuoted(inner: string): string {
  if (!inner.includes("\n")) return inner;
  return inner
    .split("\n")
    .map((line, index, all) => (index === 0 ? line.replace(/[ \t]+$/, "") : index === all.length - 1 ? line.replace(/^[ \t]+/, "") : line.trim()))
    .reduce((text, line, index) => (index === 0 ? line : line ? (text.endsWith("\n") || !text ? `${text}${line}` : `${text} ${line}`) : `${text}\n`), "");
}

function closingQuote(text: string, quote: string): number {
  for (let i = 1; i < text.length; i += 1) {
    const char = text[i];
    if (quote === '"' && char === "\\") {
      i += 1;
      continue;
    }
    if (char !== quote) continue;
    if (quote === "'" && text[i + 1] === "'") {
      i += 1;
      continue;
    }
    return i;
  }
  return -1;
}

const ESCAPES: Record<string, string> = { "0": "\0", a: "\x07", b: "\b", t: "\t", "\t": "\t", n: "\n", v: "\v", f: "\f", r: "\r", e: "\x1b", " ": " ", '"': '"', "/": "/", "\\": "\\", N: "\u0085", _: "\u00a0", L: "\u2028", P: "\u2029" };

function unescapeDouble(text: string, no: number): string {
  return text.replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|.|\n)/g, (whole, code: string) => {
    if (code === "\n") return "";
    if (/^[xuU]/.test(code) && code.length > 1) return String.fromCodePoint(Number.parseInt(code.slice(1), 16));
    const known = ESCAPES[code];
    if (known === undefined) throw new YamlError(`Unknown escape ${whole}`, no);
    return known;
  });
}

function stripComment(text: string): string {
  const at = text.search(/[ \t]#/);
  return (at >= 0 ? text.slice(0, at) : text).trim();
}

/** A plain scalar typed: booleans, null and integers; every other value (1.10, 2024-01-01) stays its text. */
export function scalar(text: string): YamlValue {
  if (/^(?:true|True|TRUE)$/.test(text)) return true;
  if (/^(?:false|False|FALSE)$/.test(text)) return false;
  if (/^(?:null|Null|NULL|~)?$/.test(text)) return null;
  if (/^[-+]?(?:0|[1-9]\d*)$/.test(text) && Number.isSafeInteger(Number(text))) return Number(text);
  return text;
}

function flowClosed(text: string): boolean {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quote) {
      if (quote === '"' && char === "\\") i += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === "[" || char === "{") depth += 1;
    else if (char === "]" || char === "}") depth -= 1;
    else if (char === "#" && /\s/.test(text[i - 1] ?? "") && depth === 0) break;
  }
  return depth <= 0 && !quote;
}

/** A flow collection: `[a, "b", {c: d}]`. */
class Flow {
  at = 0;
  constructor(
    readonly text: string,
    readonly no: number,
  ) {}

  private space() {
    while (this.at < this.text.length && /\s/.test(this.text[this.at]!)) this.at += 1;
  }

  end() {
    this.space();
    const rest = this.text.slice(this.at);
    if (rest && !rest.startsWith("#")) throw new YamlError("Text after a closing ] or }", this.no);
  }

  value(): YamlValue {
    this.space();
    const char = this.text[this.at];
    if (char === "[") {
      this.at += 1;
      const out: YamlValue[] = [];
      for (;;) {
        this.space();
        if (this.text[this.at] === "]") {
          this.at += 1;
          return out;
        }
        out.push(this.value());
        this.space();
        if (this.text[this.at] === ",") this.at += 1;
        else if (this.text[this.at] !== "]") throw new YamlError("Expected , or ] in a list", this.no);
      }
    }
    if (char === "{") {
      this.at += 1;
      const out: YamlMap = {};
      for (;;) {
        this.space();
        if (this.text[this.at] === "}") {
          this.at += 1;
          return out;
        }
        const key = this.scalar(true);
        this.space();
        let value: YamlValue = null;
        if (this.text[this.at] === ":") {
          this.at += 1;
          value = this.value();
        }
        const name = String(key ?? "");
        if (name !== "__proto__" && name !== "constructor" && name !== "prototype") out[name] = value;
        this.space();
        if (this.text[this.at] === ",") this.at += 1;
        else if (this.text[this.at] !== "}") throw new YamlError("Expected , or } in a map", this.no);
      }
    }
    return this.scalar(false);
  }

  private scalar(key: boolean): YamlValue {
    this.space();
    const char = this.text[this.at];
    if (char === '"' || char === "'") {
      const end = closingQuote(this.text.slice(this.at), char);
      if (end < 0) throw new YamlError("A quote is never closed", this.no);
      const inner = this.text.slice(this.at + 1, this.at + end);
      this.at += end + 1;
      return char === '"' ? unescapeDouble(inner, this.no) : inner.replace(/''/g, "'");
    }
    const start = this.at;
    while (this.at < this.text.length) {
      const next = this.text[this.at]!;
      if (next === "," || next === "]" || next === "}" || (key && next === ":" && /[\s,\]}]/.test(this.text[this.at + 1] ?? " "))) break;
      if (!key && next === ":" && /\s/.test(this.text[this.at + 1] ?? "")) break;
      this.at += 1;
    }
    return scalar(this.text.slice(start, this.at).trim());
  }
}

/** YAML text for a value at `indent` spaces, as a block map or list; text is double-quoted (JSON's escapes are YAML's). */
export function yamlText(map: YamlMap, indent = 0): string {
  const pad = " ".repeat(indent);
  const lines: string[] = [];
  for (const [key, value] of Object.entries(map)) {
    const name = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(key) ? key : JSON.stringify(key);
    if (isMap(value) && Object.keys(value).length) lines.push(`${pad}${name}:`, yamlText(value, indent + 2));
    else if (Array.isArray(value) && value.length && value.every((item) => !isMap(item) && !Array.isArray(item))) lines.push(`${pad}${name}:`, ...value.map((item) => `${pad}  - ${inline(item)}`));
    else lines.push(`${pad}${name}: ${inline(value)}`);
  }
  return lines.join("\n");
}

/** One value on one line: scalars as YAML scalars, collections as JSON (valid YAML flow). */
function inline(value: YamlValue): string {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}
