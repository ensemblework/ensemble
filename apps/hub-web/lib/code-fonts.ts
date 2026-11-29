/**
 * The fonts Code's window offers (docs/16 §1, Theme): the interface font, Geist by default as in Orca
 * (MIT), and the code font for the editor, the terminal and code in the thread, the system's monospace
 * by default as in Orca. Web fonts are served by Next from `app/(hub)/code/layout.tsx` (`--code-face-*`)
 * and load only when picked; each stack ends in fonts the computer has, so it reads before one arrives.
 */
export type CodeFont = { id: string; label: string; note?: string; stack: string };

export const UI_FONTS: readonly CodeFont[] = [
  { id: "geist", label: "Geist", note: "Orca", stack: 'var(--code-face-geist, "Geist"), -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  { id: "inter", label: "Inter", stack: 'var(--code-face-inter, "Inter"), -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  { id: "system", label: "System", note: "VS Code", stack: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, Ubuntu, "Helvetica Neue", sans-serif' },
  { id: "plex", label: "IBM Plex Sans", stack: 'var(--code-face-plex, "IBM Plex Sans"), -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  { id: "figtree", label: "Figtree", note: "Ensemble", stack: 'var(--font-sans, "Figtree"), ui-sans-serif, system-ui, sans-serif' },
];

export const MONO_FONTS: readonly CodeFont[] = [
  { id: "system", label: "System mono", note: "Orca", stack: '"SF Mono", SFMono-Regular, ui-monospace, "Cascadia Code", Menlo, Consolas, "Liberation Mono", monospace' },
  { id: "jetbrains", label: "JetBrains Mono", note: "Ensemble", stack: 'var(--font-mono-face, "JetBrains Mono"), ui-monospace, Menlo, Consolas, monospace' },
  { id: "geist-mono", label: "Geist Mono", stack: 'var(--code-face-geist-mono, "Geist Mono"), ui-monospace, Menlo, Consolas, monospace' },
  { id: "fira", label: "Fira Code", stack: 'var(--code-face-fira, "Fira Code"), ui-monospace, Menlo, Consolas, monospace' },
  { id: "cascadia", label: "Cascadia Code", note: "Windows Terminal", stack: 'var(--code-face-cascadia, "Cascadia Code"), ui-monospace, Menlo, Consolas, monospace' },
  { id: "source", label: "Source Code Pro", stack: 'var(--code-face-source, "Source Code Pro"), ui-monospace, Menlo, Consolas, monospace' },
];

export const DEFAULT_UI_FONT = "geist";
export const DEFAULT_MONO_FONT = "system";

/** A saved choice as a font, the default for one that is not offered (any more). */
export function uiFont(id: string | null | undefined): CodeFont {
  return UI_FONTS.find((font) => font.id === id) ?? UI_FONTS[0]!;
}

export function monoFont(id: string | null | undefined): CodeFont {
  return MONO_FONTS.find((font) => font.id === id) ?? MONO_FONTS[0]!;
}
