/**
 * The YAML a SKILL.md's front matter uses, read without a YAML library or a JS engine: block maps and
 * lists, quoted, plain and block scalars (`|`, `>`), flow lists and maps. Anchors, aliases and tags are
 * read as text. One pass, in time linear in the text (it is read from links people paste, and on the
 * server): what strict YAML refuses but a reader can take (a plain value with ": " in it, the Agent
 * Skills client guide's "quote values that contain a colon" retry) is read as text, with a warning.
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

/** Keys that would reach an object's prototype: never kept. */
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Characters a plain key never starts with (YAML indicators), unless as `-x`, `?x` or `:x`. */
const KEY_START = /[\s#"',[\]{}&*!|>%@`]/;

/**
 * A `key: value` line's key and the text after its colon; null when the line is not one. One scan: the
 * key ends at the first ":" followed by a space or the end of the line.
 */
function keyLine(text: string, no: number): { key: string; rest: string } | null {
  const first = text[0];
  if (first === undefined) return null;
  let colon: number;
  let key: string;
  if (first === '"' || first === "'") {
    const close = closingQuote(text, first, 1).end;
    if (close < 0) return null;
    const raw = text.slice(1, close);
    key = first === '"' ? unescapeDouble(raw, no) : raw.replace(/''/g, "'");
    colon = close + 1;
    while (text[colon] === " " || text[colon] === "\t") colon += 1;
    if (text[colon] !== ":") return null;
  } else {
    const second = text[1] ?? " ";
    if (KEY_START.test(first) || (first === "-" && /[\s:]/.test(second)) || ((first === "?" || first === ":") && /\s/.test(second))) return null;
    colon = -1;
    for (let at = first === "-" || first === "?" || first === ":" ? 1 : 0; at < text.length; at += 1) {
      const char = text[at];
      if (char === "#") return null;
      if (char !== ":") continue;
      if (at + 1 < text.length && text[at + 1] !== " " && text[at + 1] !== "\t") return null;
      colon = at;
      break;
    }
    if (colon < 0) return null;
    key = text.slice(0, colon).trimEnd();
  }
  const after = text[colon + 1];
  if (after !== undefined && after !== " " && after !== "\t") return null;
  return { key, rest: text.slice(colon + 1).trimStart() };
}

/** Parses `text` as a YAML map. Throws `YamlError` for what cannot be read at all. */
export function parseYamlMap(text: string): { map: YamlMap; warnings: string[]; keyLines: Record<string, number> } {
  const lines: Line[] = text.split("\n").map((raw, index) => {
    const body = raw.trimEnd();
    let indent = 0;
    while (body.charCodeAt(indent) === 32) indent += 1;
    const rest = body.slice(indent);
    return { no: index + 1, indent, text: rest, blank: !rest || rest.trimStart().startsWith("#") };
  });
  const parser = new Parser(lines);
  const first = parser.peek();
  if (!first) return { map: {}, warnings: [], keyLines: {} };
  parser.top = first.indent;
  const value = parser.block(first.indent);
  const rest = parser.peek();
  if (rest) throw new YamlError("Unexpected text", rest.no);
  if (!isMap(value)) throw new YamlError("The front matter is not a map of keys", first.no);
  return { map: value, warnings: parser.warnings, keyLines: parser.keyLines };
}

export const isMap = (value: unknown): value is YamlMap => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Warnings kept for one text; past them, one line counts the rest. */
export const YAML_WARNINGS_MAX = 50;
/** Flow collections (`[`, `{`) nested deeper than this are refused: the reader would run out of stack. */
export const FLOW_DEPTH_MAX = 64;

class Parser {
  at = 0;
  /** The top level's indentation, and the line each of its keys is on. */
  top = 0;
  keyLines: Record<string, number> = {};
  private readonly kept: string[] = [];
  private readonly seen = new Set<string>();
  private more = 0;
  constructor(readonly lines: Line[]) {}

  /** Each warning once, the first `YAML_WARNINGS_MAX` of them, then how many more. */
  get warnings(): string[] {
    return this.more ? [...this.kept, `And ${this.more.toLocaleString("en-US")} more front matter warnings.`] : this.kept;
  }

  private warn(warning: string) {
    if (this.seen.has(warning)) return;
    this.seen.add(warning);
    if (this.kept.length < YAML_WARNINGS_MAX) this.kept.push(warning);
    else this.more += 1;
  }

  /** What strict YAML refuses, read as text: one warning per line. */
  private relaxed(no: number, what: string) {
    this.warn(`Read a front matter value ${what} as text (line ${no}).`);
  }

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
      const match = keyLine(line.text, line.no);
      if (!match) throw new YamlError(`“${line.text.slice(0, 60)}” is not a key: value line`, line.no);
      const { key } = match;
      if (indent === this.top && !UNSAFE_KEYS.has(key) && !Object.hasOwn(this.keyLines, key)) this.keyLines[key] = line.no;
      if (Object.hasOwn(out, key)) this.warn(`The front matter sets “${key.slice(0, 60)}” twice; the last one is used.`);
      this.at += 1;
      const value = this.value(match.rest, indent, line.no);
      if (UNSAFE_KEYS.has(key)) continue;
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
      if (rest && !/^["'[{]/.test(rest) && keyLine(rest, line.no)) {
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
    let text = untagged(rest);
    // A value that starts on a later line (after a tag or anchor alone on its line): a loop, never deeper calls.
    while (!text || text.startsWith("#")) {
      const next = this.peek();
      if (next && next.indent === indent && isItem(next.text) && !this.inList(indent)) return this.list(indent);
      if (!next || next.indent <= indent) return null;
      if (isItem(next.text) || keyLine(next.text, next.no)) return this.block(next.indent);
      this.at += 1;
      text = untagged(next.text);
      no = next.no;
    }
    if (/^[|>]/.test(text)) return this.blockScalar(text, indent, no);
    if (text.startsWith('"') || text.startsWith("'")) return this.quoted(text, indent, no);
    if (text.startsWith("[") || text.startsWith("{")) {
      // Each line added is scanned once: the scan carries the depth and an open quote across lines.
      const scan = new FlowScan();
      const parts = [text];
      scan.feed(text);
      while (!scan.closed) {
        const next = this.lines[this.at];
        if (!next || (!next.blank && next.indent <= indent)) throw new YamlError("A [ or { is never closed", no);
        parts.push(next.text);
        scan.feed(` ${next.text}`);
        this.at += 1;
      }
      const flow = new Flow(parts.join(" "), no);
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
    if (/:(?:\s|$)/.test(text)) this.relaxed(no, "with “: ” in it");
    else if (/^[@`%]/.test(text)) this.relaxed(no, `starting with “${text[0]}”`);
    if (parts.length === 1) return scalar(text);
    return text;
  }

  quoted(first: string, indent: number, no: number): string {
    const quote = first[0]!;
    // Each line is scanned on its own, once: a line break is never part of an escape or of `''`.
    const parts: string[] = [];
    let part = first;
    let from = 1;
    let outdented = false;
    for (;;) {
      const { end } = closingQuote(part, quote, from);
      if (end >= 0) {
        const after = part.slice(end + 1).trim();
        if (after && !after.startsWith("#")) throw new YamlError("Text after a closing quote", no);
        parts.push(part.slice(0, end));
        const inner = parts.join("\n").slice(1);
        return quote === '"' ? unescapeDouble(foldQuoted(inner), no) : foldQuoted(inner).replace(/''/g, "'");
      }
      parts.push(part);
      const next = this.lines[this.at];
      if (!next) throw new YamlError("A quote is never closed", no);
      if (!outdented && next.text && next.indent <= indent) {
        outdented = true;
        this.relaxed(no, "quoted over lines less indented than its key");
      }
      part = next.text;
      from = 0;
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

/** A value without the tag and anchor in front of it (`!!str`, `&name`), which are read as nothing. */
const untagged = (value: string) => value.replace(/^(?:![^\s]*|&[^\s]+)(?:[ \t]+|$)/, "").replace(/^(?:![^\s]*|&[^\s]+)(?:[ \t]+|$)/, "");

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

/** `text` without the spaces and tabs at its end: a loop, since a pattern ending in `[ \t]+$` scans a long run once from each of its starts. */
function trimEndBlanks(text: string): string {
  let end = text.length;
  while (end > 0 && (text[end - 1] === " " || text[end - 1] === "\t")) end -= 1;
  return text.slice(0, end);
}

/** Line breaks inside a quoted scalar: a single one is a space, each blank line a break. Joined once, at the end. */
function foldQuoted(inner: string): string {
  if (!inner.includes("\n")) return inner;
  const lines = inner.split("\n");
  const parts: string[] = [];
  // Whether the text so far is empty, or ends with a break: the next line then needs no space before it.
  let open = true;
  for (const [index, raw] of lines.entries()) {
    const line = index === 0 ? trimEndBlanks(raw) : index === lines.length - 1 ? raw.replace(/^[ \t]+/, "") : raw.trim();
    if (index === 0) {
      parts.push(line);
      open = !line;
    } else if (line) {
      parts.push(open ? line : ` ${line}`);
      open = false;
    } else {
      parts.push("\n");
      open = true;
    }
  }
  return parts.join("");
}

/**
 * Where a quoted value that opened before `from` closes (`end`, -1 when it does not), and where a scan
 * of a longer text should go on (`resume`): before a final `\\`, which escapes the line break after it.
 * A `''` (one quote in a single-quoted value) never spans lines, so a final `'` closes.
 */
function closingQuote(text: string, quote: string, from: number): { end: number; resume: number } {
  for (let i = from; i < text.length; i += 1) {
    const char = text[i];
    if (quote === '"' && char === "\\") {
      if (i + 1 >= text.length) return { end: -1, resume: i };
      i += 1;
      continue;
    }
    if (char !== quote) continue;
    if (quote === "'") {
      if (text[i + 1] === "'") {
        i += 1;
        continue;
      }
    }
    return { end: i, resume: i };
  }
  return { end: -1, resume: text.length };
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

/** Whether a flow collection fed to it in parts has closed: its depth and any open quote carry over between parts. */
class FlowScan {
  closed = false;
  private depth = 0;
  private quote: string | null = null;
  private escaped = false;

  /** The next part (each starts with the space that joins it to the last, so a `''` never spans two). */
  feed(part: string) {
    for (let i = 0; i < part.length && !this.closed; i += 1) {
      const char = part[i]!;
      if (this.quote) {
        if (this.escaped) this.escaped = false;
        else if (this.quote === '"' && char === "\\") this.escaped = true;
        else if (char === this.quote) {
          if (this.quote === "'" && part[i + 1] === "'") i += 1;
          else this.quote = null;
        }
        continue;
      }
      if (char === '"' || char === "'") this.quote = char;
      else if (char === "[" || char === "{") this.depth += 1;
      else if (char === "]" || char === "}") {
        this.depth -= 1;
        if (this.depth <= 0) this.closed = true;
      }
    }
  }
}

/** A flow collection: `[a, "b", {c: d}]`. */
class Flow {
  at = 0;
  private depth = 0;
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
    if (char !== "[" && char !== "{") return this.scalar(false);
    if (this.depth >= FLOW_DEPTH_MAX) throw new YamlError(`Lists and maps in [ ] or { } are nested over ${FLOW_DEPTH_MAX} deep`, this.no);
    this.depth += 1;
    const value = this.collection(char);
    this.depth -= 1;
    return value;
  }

  private collection(char: "[" | "{"): YamlValue {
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
      if (!UNSAFE_KEYS.has(name)) out[name] = value;
      this.space();
      if (this.text[this.at] === ",") this.at += 1;
      else if (this.text[this.at] !== "}") throw new YamlError("Expected , or } in a map", this.no);
    }
  }

  private scalar(key: boolean): YamlValue {
    this.space();
    const char = this.text[this.at];
    if (char === '"' || char === "'") {
      const { end } = closingQuote(this.text, char, this.at + 1);
      if (end < 0) throw new YamlError("A quote is never closed", this.no);
      const inner = this.text.slice(this.at + 1, end);
      this.at = end + 1;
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
