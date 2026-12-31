"use client";
/** @jsxRuntime automatic */

/**
 * Code blocks in replies (language label, copy, horizontal scroll) and a small copy button.
 * Adapted from T3 Code's MarkdownCodeBlock and MessageCopyButton (MIT License, Copyright (c) 2026 T3 Tools Inc.).
 */
import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toastError } from "@node/lib/toast";

/** Copies `text`; the icon turns into a check for a moment. `words`: says "Copy", then "Copied" (spec §6.1). */
export function CopyButton({ text, label = "Copy", className = "", words = false }: { text: string; label?: string; className?: string; words?: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const copy = () => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(text).then(() => {
      if (timer.current) clearTimeout(timer.current);
      setCopied(true);
      timer.current = setTimeout(() => setCopied(false), 1500);
    }, toastError);
  };
  if (words) {
    return (
      <button type="button" onClick={copy} aria-label={copied ? "Copied" : label} className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted transition-colors duration-100 hover:bg-ink/10 hover:text-ink ${className}`}>
        {copied ? <Check size={14} className="text-ok" aria-hidden /> : <Copy size={14} aria-hidden />}
        <span aria-hidden>{copied ? "Copied" : "Copy"}</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : label}
      className={`relative inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors duration-100 hover:bg-ink/10 hover:text-ink ${className}`}
    >
      {/* Both icons stay mounted and cross-fade, so the tick never jumps in. */}
      <Copy size={13} className={`copy-icon absolute ${copied ? "copy-icon-out" : ""}`} aria-hidden />
      <Check size={13} className={`copy-icon absolute text-ok ${copied ? "" : "copy-icon-out"}`} aria-hidden />
    </button>
  );
}

const DIFF_CLASS = { add: "bg-ok/[.12] text-ok", remove: "bg-danger/[.12] text-danger", hunk: "text-faint", same: "" } as const;

/** A diff's lines by what they do: added, removed, a hunk header, or unchanged. */
function diffLines(code: string) {
  return code.split("\n").map((line): { line: string; kind: keyof typeof DIFF_CLASS } => ({ line, kind: line.startsWith("@@") ? "hunk" : line.startsWith("+") && !line.startsWith("+++") ? "add" : line.startsWith("-") && !line.startsWith("---") ? "remove" : "same" }));
}

/**
 * A fenced code block (spec §6.1): the language ("Code" when none) and Copy above, the code scrolling sideways
 * on a phone and down past 420 px. Copy hides while the reply is still being written. Diffs wash added and
 * removed lines.
 */
export function CodeBlock({ code, lang, streaming = false }: { code: string; lang: string | null; streaming?: boolean }) {
  const diff = lang === "diff" || lang === "patch";
  return (
    <div className="code-block my-2 min-w-0 overflow-hidden rounded-xl bg-bg shadow-[inset_0_0_0_1px_rgb(var(--line))]" data-language={lang ?? undefined}>
      <div className="flex h-8 items-center justify-between gap-2 pl-3 pr-1">
        <span className="truncate font-mono text-[11px] text-faint">{lang ?? "Code"}</span>
        {streaming ? null : <CopyButton text={code} label="Copy code" words />}
      </div>
      <pre className="scroll-thin max-h-[420px] overflow-auto px-3 pb-2.5 pt-0.5 font-mono text-[12.5px] leading-[1.6]" tabIndex={0} aria-label={lang ? `${lang} code` : "Code"}>
        {diff ? (
          <code className="block min-w-max whitespace-pre">
            {diffLines(code).map((row, at) => <span key={at} className={`-mx-3 block px-3 ${DIFF_CLASS[row.kind]}`}>{row.line || " "}</span>)}
          </code>
        ) : <code className="whitespace-pre">{code}</code>}
      </pre>
    </div>
  );
}
