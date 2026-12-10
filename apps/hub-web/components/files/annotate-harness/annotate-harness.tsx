"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { useEffect, useLayoutEffect, useState } from "react";
import { fileFormat, type FileRecord } from "@ensemble/shared-types";
import type { InkMode } from "@/components/ink";
import { AnnotateButton, FileAnnotation, type InkReadiness } from "../annotate";
import { FileIcon } from "../file-icon";
import ImageViewer from "../viewers/image-viewer";
import PdfViewer from "../viewers/pdf-viewer";
import PptxViewer from "../viewers/pptx-viewer";
import { DownloadButton, ToolbarSlot } from "../viewers/shared";
import { samplePdf, samplePng, samplePptx } from "./samples";

/**
 * Development only: a file's annotation on sample files made in the browser, so it needs no stored file. It
 * uses the real drawing client (`drawApi`): `e2e/annotate-pen.mjs` answers `/api/shell` and `/api/drawings/**`
 * from its own store with `page.route`, and drives the page with synthesised pen input. Query:
 * `file=pdf|image|pptx`, `theme=light|dark`, `view=1` (a viewer who cannot edit), `pages=N` (the PDF's pages),
 * `size=N` (the picture's width in pixels).
 */

type Kind = "pdf" | "image" | "pptx";
const NAMES: Record<Kind, string> = { pdf: "Statement of work.pdf", image: "Site plan.png", pptx: "Quarterly review.pptx" };

type HarnessWindow = Window & {
  __annotate?: { original: string; current: () => Promise<string>; mode: () => InkMode; readiness: () => InkReadiness };
};

async function sha256(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function record(kind: Kind, bytes: ArrayBuffer, hash: string): FileRecord {
  const format = fileFormat(NAMES[kind]);
  const now = new Date().toISOString();
  return {
    id: `harness-${kind}`,
    filename: NAMES[kind],
    mediaType: format.mime,
    byteSize: bytes.byteLength,
    format: format.ext,
    kind: format.kind,
    sha256: hash,
    textStatus: "ready",
    textCharacters: 0,
    pageCount: null,
    warnings: [],
    summary: null,
    source: null,
    hasStyle: false,
    createdAt: now,
    updatedAt: now,
  } as FileRecord;
}

export default function AnnotateHarness() {
  const params = typeof window === "undefined" ? new URLSearchParams() : new URLSearchParams(window.location.search);
  const kind = (["pdf", "image", "pptx"].includes(params.get("file") ?? "") ? params.get("file") : "pdf") as Kind;
  const theme = params.get("theme");
  const canEdit = params.get("view") !== "1";
  const pages = Math.max(1, Math.min(3_000, Number(params.get("pages")) || 3));
  const size = Math.max(200, Math.min(6_000, Number(params.get("size")) || 1200));
  const [loaded, setLoaded] = useState<{ bytes: ArrayBuffer; hash: string } | null>(null);
  const [inkMode, setInkMode] = useState<InkMode>("pen");
  const [readiness, setReadiness] = useState<InkReadiness>("unknown");
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const mode: InkMode = canEdit ? inkMode : "off";

  useEffect(() => {
    let live = true;
    void (async () => {
      const made = kind === "pdf" ? samplePdf(pages) : kind === "pptx" ? samplePptx() : await samplePng(size);
      const bytes = made.buffer.slice(made.byteOffset, made.byteOffset + made.byteLength) as ArrayBuffer;
      const hash = await sha256(bytes);
      if (live) setLoaded({ bytes, hash });
    })();
    return () => {
      live = false;
    };
  }, [kind, pages, size]);

  useLayoutEffect(() => {
    if (!loaded) return;
    (window as HarnessWindow).__annotate = { original: loaded.hash, current: () => sha256(loaded.bytes), mode: () => mode, readiness: () => readiness };
  }, [loaded, mode, readiness]);

  useLayoutEffect(() => {
    if (theme !== "light" && theme !== "dark") return;
    const root = document.documentElement;
    const apply = () => {
      if (root.dataset.theme !== theme) root.dataset.theme = theme;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, [theme]);

  if (!loaded) return null;
  const file = record(kind, loaded.bytes, loaded.hash);
  const format = fileFormat(file.filename);
  const Viewer = kind === "pdf" ? PdfViewer : kind === "pptx" ? PptxViewer : ImageViewer;
  return (
    <main className="flex h-dvh min-h-0 flex-col bg-bg text-ink" data-annotate-harness={kind}>
      <header className="file-bar shrink-0 border-b border-line">
        <div className="file-bar-title">
          <FileIcon kind={file.kind} size={20} />
          <h1 className="min-w-0 truncate text-[14px] font-semibold">{file.filename}</h1>
        </div>
        <div ref={setSlot} className="file-bar-slot" />
        <div className="file-bar-actions">
          {canEdit && readiness !== "none" ? <AnnotateButton active={mode === "draw"} onToggle={() => setInkMode(mode === "draw" ? "pen" : "draw")} /> : null}
          <DownloadButton file={file} bytes={loaded.bytes} iconOnly />
        </div>
      </header>
      <div className="relative min-h-[420px] flex-1">
        <ToolbarSlot.Provider value={slot}>
          <FileAnnotation fileId={file.id} enabled mode={mode} onModeChange={setInkMode} onReadiness={setReadiness} className="h-full">
            <div className="relative min-h-0 w-full flex-1 overflow-hidden">
              <Viewer file={file} format={format} bytes={loaded.bytes} compact={false} />
            </div>
          </FileAnnotation>
        </ToolbarSlot.Provider>
      </div>
    </main>
  );
}
