/**
 * Text highlights on pages: the `highlight` mark, `{ type: "highlight", attrs: { color } }`. A page
 * stores the colour's name, never a hex value, so every theme draws its own legible tint
 * (`--highlight-<name>` in hub-web's `globals.css`).
 *
 * In Markdown a yellow highlight is `==words==` and any other colour `<mark data-color="green">words</mark>`;
 * `markdownToNodes` reads both, and a bare `<mark>` as yellow.
 */
export const HIGHLIGHT_COLORS = ["yellow", "green", "blue", "pink"] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];
export const DEFAULT_HIGHLIGHT: HighlightColor = "yellow";

/** A stored or typed colour as one of the four; anything else (an old or foreign value) is yellow. */
export function highlightColor(value: unknown): HighlightColor {
  const name = typeof value === "string" ? value.trim().toLowerCase() : "";
  return (HIGHLIGHT_COLORS as readonly string[]).includes(name) ? (name as HighlightColor) : DEFAULT_HIGHLIGHT;
}

/** A letter, digit or `=` beside `==` keeps the reader from seeing a highlight there (`a==b` is text). */
const JOINS = /[\p{L}\p{N}=]/u;

/**
 * The Markdown for highlighted text (already written as Markdown inside). `before` and `after` are the
 * characters written next to it (empty at a line's edge): `==words==` only reads back as a highlight with a
 * space, punctuation or the line's edge on both sides, so anywhere else (part of a word, right beside another
 * highlight) it is written `<mark data-color="yellow">`.
 */
export function highlightMarkdown(text: string, color: unknown, around: { before?: string; after?: string } = {}): string {
  const name = highlightColor(color);
  const free = !JOINS.test(around.before ?? "") && !JOINS.test(around.after ?? "");
  // `==` cannot hold an equals sign or start or end with a space; `<mark>` can.
  return name === DEFAULT_HIGHLIGHT && free && /^[^=\s](?:[^=\n]*[^=\s])?$/.test(text) ? `==${text}==` : `<mark data-color="${name}">${text}</mark>`;
}

/** One run of a line: its Markdown, the highlight colour on it if any, and spaces kept outside the markers. */
export type MarkdownRun = { text: string; highlight?: unknown; lead?: string; trail?: string };

/** Runs written side by side, each highlight in the form that reads back beside its neighbours. */
export function joinHighlighted(runs: readonly MarkdownRun[]): string {
  const edge = (run: MarkdownRun | undefined, side: "start" | "end"): string => {
    if (!run) return "";
    const outer = side === "start" ? run.lead : run.trail;
    if (outer) return side === "start" ? outer[0]! : outer.slice(-1);
    // Another highlight right beside this one: never `====`.
    if (run.highlight) return "=";
    return side === "start" ? run.text.slice(0, 1) : run.text.slice(-1);
  };
  return runs
    .map((run, index) => {
      const lead = run.lead ?? "";
      const trail = run.trail ?? "";
      if (!run.highlight || !run.text) return `${lead}${run.text}${trail}`;
      const before = lead ? lead.slice(-1) : edge(runs[index - 1], "end");
      const after = trail ? trail[0]! : edge(runs[index + 1], "start");
      return `${lead}${highlightMarkdown(run.text, run.highlight, { before, after })}${trail}`;
    })
    .join("");
}
