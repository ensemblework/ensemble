/** A small Markdown subset for node replies, including GFM tables. */
export type Block =
  | { kind: "heading"; level: number; text: string }
  /** `ordered`: the first item's. Items nest by `depth`; a numbered item keeps the number it was written with. */
  | { kind: "list"; ordered: boolean; items: ListItem[] }
  /** `lang`: the fence's language ("ts" from ```ts), or null. */
  | { kind: "code"; text: string; lang: string | null }
  | { kind: "quote"; text: string }
  | { kind: "table"; header: string[]; align: Array<"left" | "center" | "right" | null>; rows: string[][] }
  | { kind: "paragraph"; text: string };

/** `task`: a checklist item's tick ("- [x] done"), or null. */
export type ListItem = { text: string; depth: number; ordered: boolean; number: number; task: boolean | null };

const HEADING = /^(#{1,4})\s+(.*)$/;
const LIST_ITEM = /^([ \t]*)(?:([-*•◦▪])|(\d{1,9})[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
const width = (indent: string) => indent.replace(/\t/g, "    ").length;

function tableRow(line: string): { cells: string[]; hasPipe: boolean } {
  const text = line.trim();
  const cells: string[] = [];
  let cell = "";
  let slashes = 0;
  let hasPipe = false;
  let trailingPipe = false;
  for (const char of text) {
    trailingPipe = char === "|" && slashes % 2 === 0;
    if (trailingPipe) {
      cells.push(cell.trim());
      cell = "";
      hasPipe = true;
    } else {
      // GFM escapes a pipe even inside inline code; only an odd backslash count escapes it.
      cell = char === "|" ? `${cell.slice(0, -1)}|` : cell + char;
    }
    slashes = char === "\\" ? slashes + 1 : 0;
  }
  cells.push(cell.trim());
  if (text.startsWith("|")) cells.shift();
  if (trailingPipe) cells.pop();
  return { cells, hasPipe };
}

export function blocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const out: Block[] = [];
  let paragraph: string[] = [];
  // The items of the list being read, by indentation, for nesting and for lines that continue an item.
  let levels: Array<{ indent: number; content: number }> = [];
  const flush = () => {
    if (paragraph.length) out.push({ kind: "paragraph", text: paragraph.join("\n") });
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.startsWith("```")) {
      flush();
      const lang = /^```\s*([\w+#.-]+)/.exec(line)?.[1]?.toLowerCase() ?? null;
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.startsWith("```")) code.push(lines[i++]!);
      out.push({ kind: "code", text: code.join("\n"), lang });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      out.push({ kind: "heading", level: heading[1]!.length, text: heading[2]! });
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item) {
      flush();
      const last = out[out.length - 1];
      const indent = width(item[1]!);
      const ordered = Boolean(item[3]);
      if (last?.kind !== "list") levels = [];
      while (levels.length && levels[levels.length - 1]!.indent >= indent) levels.pop();
      const depth = levels.length;
      const entry: ListItem = { text: item[5]!, depth, ordered, number: ordered ? Number(item[3]) : 0, task: item[4] ? item[4].toLowerCase() === "x" : null };
      // A nested item stays in its list whatever its kind; at the top a change of kind starts a new list.
      if (last?.kind === "list" && (depth > 0 || last.ordered === ordered)) last.items.push(entry);
      else out.push({ kind: "list", ordered, items: [entry] });
      levels.push({ indent, content: line.length - item[5]!.length });
      continue;
    }
    const tail = out[out.length - 1];
    if (tail?.kind === "list" && !paragraph.length && line.trim() && levels.length && width(/^[ \t]*/.exec(line)![0]) >= 2) {
      // Indented under an item: more of that item.
      tail.items[tail.items.length - 1]!.text += `\n${line.trim()}`;
      continue;
    }
    if (line.trim()) levels = [];
    if (line.startsWith(">")) {
      flush();
      out.push({ kind: "quote", text: line.replace(/^>\s?/, "") });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const separator = lines[i + 1];
    if (separator && /^[\s|:-]+$/.test(separator)) {
      const header = tableRow(line);
      const divider = tableRow(separator);
      if (
        (header.hasPipe || divider.hasPipe) &&
        header.cells.length > 0 &&
        header.cells.length === divider.cells.length &&
        divider.cells.every((cell) => /^:?-+:?$/.test(cell))
      ) {
        flush();
        const align = divider.cells.map((cell) => cell.startsWith(":") ? (cell.endsWith(":") ? "center" : "left") : cell.endsWith(":") ? "right" : null);
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length) {
          const row = lines[i]!;
          if (!row.trim() || row.startsWith("```") || row.startsWith(">") || HEADING.test(row) || LIST_ITEM.test(row)) break;
          const { cells } = tableRow(row);
          rows.push(header.cells.map((_, column) => cells[column] ?? ""));
          i += 1;
        }
        i -= 1;
        out.push({ kind: "table", header: header.cells, align, rows });
        continue;
      }
    }
    paragraph.push(line);
  }
  flush();
  return out;
}

/** Splits **bold** from the rest; the rest still goes through mention/link/code splitting. */
export function boldParts(text: string): Array<{ text: string; bold: boolean }> {
  const out: Array<{ text: string; bold: boolean }> = [];
  let last = 0;
  for (const match of text.matchAll(/\*\*([^*]+)\*\*/g)) {
    const at = match.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at), bold: false });
    out.push({ text: match[1]!, bold: true });
    last = at + match[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), bold: false });
  return out.length ? out : [{ text, bold: false }];
}

export type TableBlock = Extract<Block, { kind: "table" }>;

/** A cell's words without Markdown: links keep their label, code its text, emphasis its words. */
export function plainCell(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?!\s)([^*]+?)\*(?!\w)/g, "$1$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/\\\|/g, "|")
    .trim();
}

/** A cell a spreadsheet would run as a formula (`=`, `+`, `-`, `@`, a tab or a return first), unless it is a plain number. */
const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;

/**
 * A table as CSV (RFC 4180: quoted where needed, CRLF between rows), cells as plain words. A cell a spreadsheet
 * would run as a formula is opened with `'`, so it stays text (CSV injection); a plain number such as -3 stays a number.
 */
export function tableCsv(table: Pick<TableBlock, "header" | "rows">): string {
  const cell = (text: string) => {
    const words = plainCell(text);
    const plain = FORMULA_START.test(words) && !PLAIN_NUMBER.test(words) ? `'${words}` : words;
    return /[",\r\n]/.test(plain) ? `"${plain.replace(/"/g, '""')}"` : plain;
  };
  return [table.header, ...table.rows].map((row) => row.map(cell).join(",")).join("\r\n");
}

/** Every `|` in a cell escaped, unless it already is (an odd run of backslashes before it). */
function escapePipes(cell: string): string {
  let out = "";
  let slashes = 0;
  for (const char of cell) {
    if (char === "|" && slashes % 2 === 0) out += "\\";
    slashes = char === "\\" ? slashes + 1 : 0;
    out += char;
  }
  return out;
}

/** A table as GFM Markdown, as written: its alignment kept and its pipes escaped. */
export function tableMarkdown(table: Pick<TableBlock, "header" | "align" | "rows">): string {
  const line = (cells: readonly string[]) => `| ${cells.map(escapePipes).join(" | ")} |`;
  const divider = table.header.map((_, column) => {
    const align = table.align[column];
    return align === "center" ? ":---:" : align === "right" ? "---:" : align === "left" ? ":---" : "---";
  });
  return [line(table.header), `| ${divider.join(" | ")} |`, ...table.rows.map(line)].join("\n");
}

/** A column of numbers (amounts, counts, percentages, sizes): it reads right-aligned, with even figures. */
export function numericColumn(table: Pick<TableBlock, "rows">, column: number): boolean {
  const cells = table.rows.map((row) => plainCell(row[column] ?? "")).filter(Boolean);
  return cells.length > 0 && cells.every((cell) => /^[~≈<>+−-]?\s?[$€£¥]?\s?\d[\d,.\s]*(?:%|[kKmMbB]|tok\/s|ms|s|x|×|[kKMG]?B)?$/.test(cell));
}
