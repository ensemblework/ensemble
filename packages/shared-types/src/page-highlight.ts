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

/** The Markdown for highlighted text (already written as Markdown inside). */
export function highlightMarkdown(text: string, color: unknown): string {
  const name = highlightColor(color);
  // `==` cannot hold an equals sign or start or end with a space; `<mark>` can.
  return name === DEFAULT_HIGHLIGHT && /^[^=\s](?:[^=\n]*[^=\s])?$/.test(text) ? `==${text}==` : `<mark data-color="${name}">${text}</mark>`;
}
