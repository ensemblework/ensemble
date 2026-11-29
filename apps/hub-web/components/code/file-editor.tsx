"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { oneDark } from "@codemirror/theme-one-dark";
import CodeMirror, { EditorView, Prec, type Extension, type ViewUpdate } from "@uiw/react-codemirror";
import { useMemo } from "react";
import { useAppMode, useIdeTheme } from "@/components/code/ide-theme-context";
import { codeMirrorTheme } from "@/components/code/codemirror-theme";
import { remeasureOnFontLoad } from "@/lib/editor-font";

export function languageExtension(path: string): Extension[] {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (["ts", "tsx", "js", "jsx", "mjs", "cjs"].includes(ext)) return [javascript({ jsx: ext.endsWith("x"), typescript: ext.startsWith("t") })];
  if (ext === "py") return [python()];
  if (ext === "json") return [json()];
  if (["md", "markdown"].includes(ext)) return [markdown()];
  return [];
}

/** A theme with no palette (Neutral, Ensemble app colors) blends the editor into the window. A chosen theme paints its own surface. */
const blendStyle = {
  "&": { backgroundColor: "transparent", fontSize: "12.5px", height: "100%" },
  ".cm-gutters": { backgroundColor: "transparent", borderRight: "1px solid var(--line)" },
  ".cm-scroller, .cm-content, .cm-gutters": { fontFamily: "var(--font-mono)" },
};
export const blend = EditorView.theme(blendStyle);
/** The same on a light page, where One Dark's colours would not read: the editor's own light highlighting. */
const blendLight = EditorView.theme(blendStyle, { dark: false });

/** The editor's look for a theme with no palette of its own, in the app's light or dark mode. The blend outranks One Dark's own surface. */
export function plainEditorTheme(mode: "light" | "dark"): Extension[] {
  return mode === "light" ? [Prec.high(blendLight)] : [Prec.high(blend), oneDark];
}
export const typeface = EditorView.theme({
  "&": { fontSize: "12.5px", height: "100%" },
  ".cm-scroller, .cm-content, .cm-gutters": { fontFamily: "var(--font-mono)" },
});

export function FileEditor({
  path,
  value,
  onChange,
  onCursor,
  onSave,
  readOnly = false,
}: {
  path: string;
  value: string;
  onChange: (value: string) => void;
  onCursor: (line: number, column: number) => void;
  onSave: () => void;
  readOnly?: boolean;
}) {
  const ide = useIdeTheme();
  const mode = useAppMode();
  const custom = useMemo(() => (ide?.editor ? codeMirrorTheme(ide) : null), [ide]);
  const extensions = useMemo(
    () => [
      ...languageExtension(path),
      ...(custom ?? (mode === "light" ? [Prec.high(blendLight)] : [Prec.high(blend)])),
      ...(custom ? [typeface] : []),
      remeasureOnFontLoad,
      EditorView.lineWrapping,
      EditorView.domEventHandlers({
        keydown(event) {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
            event.preventDefault();
            onSave();
            return true;
          }
          return false;
        },
      }),
    ],
    [path, onSave, custom, mode],
  );
  return (
    <CodeMirror
      value={value}
      height="100%"
      theme={custom ? "none" : mode === "light" ? "light" : oneDark}
      extensions={extensions}
      readOnly={readOnly}
      editable={!readOnly}
      onChange={onChange}
      onUpdate={(update: ViewUpdate) => {
        if (!update.selectionSet && !update.docChanged) return;
        const head = update.state.selection.main.head;
        const line = update.state.doc.lineAt(head);
        onCursor(line.number, head - line.from + 1);
      }}
      className="h-full"
    />
  );
}
