"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { fileFormat, type FileRecord } from "@ensemble/shared-types";
import type { InkMode } from "@/components/ink";
import { api } from "@/lib/api";
import { AnnotateButton, FileAnnotation, FileInkNotice } from "../annotate";
import { FileIcon } from "../file-icon";
import ImageViewer from "../viewers/image-viewer";
import PdfViewer from "../viewers/pdf-viewer";
import PptxViewer from "../viewers/pptx-viewer";
import { DownloadButton, ToolbarSlot } from "../viewers/shared";
import { type HarnessRequest, memoryDrawApi } from "./memory-draw";
import { samplePdf, samplePng, samplePptx } from "./samples";

/**
 * Development only: a file's screen with annotation, on sample files made in the browser and the drawing
 * routes in memory (`memory-draw.ts`), so it needs no account. `e2e/annotate-pen.mjs` drives it with
 * synthesised pen input. Query: `file=pdf|image|pptx`, `theme=light|dark`, `changed=1` (marks made before
 * the original changed).
 */

type Kind = "pdf" | "image" | "pptx";
const NAMES: Record<Kind, string> = { pdf: "Statement of work.pdf", image: "Site plan.png", pptx: "Quarterly review.pptx" };

type HarnessWindow = Window & {
  __annotate?: { requests: HarnessRequest[]; elements: (page: number) => unknown[]; original: string; current: () => Promise<string>; mode: () => InkMode };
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
  const changed = params.get("changed") === "1";
  const client = useQueryClient();
  const [loaded, setLoaded] = useState<{ bytes: ArrayBuffer; hash: string } | null>(null);
  const [mode, setMode] = useState<InkMode>("pen");
  const [slot, setSlot] = useState<HTMLElement | null>(null);

  // The drawing sync keys its outbox by account and space: a harness stand-in, never sent anywhere.
  useState(() => {
    Object.assign(api, { shell: async () => ({ user: { id: "harness" }, space: { id: "harness" }, modules: "drawings" }) });
    return null;
  });

  useEffect(() => {
    let live = true;
    void (async () => {
      const made = kind === "pdf" ? samplePdf() : kind === "pptx" ? samplePptx() : await samplePng();
      const bytes = made.buffer.slice(made.byteOffset, made.byteOffset + made.byteLength) as ArrayBuffer;
      const hash = await sha256(bytes);
      if (live) setLoaded({ bytes, hash });
    })();
    return () => {
      live = false;
    };
  }, [kind]);

  const memory = useMemo(() => (loaded ? memoryDrawApi({ fileSha256: loaded.hash, recordedSha256: changed ? "0".repeat(64) : undefined }) : null), [loaded, changed]);

  useLayoutEffect(() => {
    if (!loaded || !memory) return;
    (window as HarnessWindow).__annotate = { requests: memory.requests, elements: memory.elements, original: loaded.hash, current: () => sha256(loaded.bytes), mode: () => mode };
  }, [loaded, memory, mode]);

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

  useEffect(() => {
    void client.invalidateQueries({ queryKey: ["drawing"] });
  }, [client, memory]);

  if (!loaded || !memory) return null;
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
          <AnnotateButton active={mode === "draw"} onToggle={() => setMode(mode === "draw" ? "pen" : "draw")} />
          <DownloadButton file={file} bytes={loaded.bytes} iconOnly />
        </div>
      </header>
      <div className="relative min-h-[420px] flex-1">
        <ToolbarSlot.Provider value={slot}>
          <FileAnnotation fileId={file.id} mode={mode} onModeChange={setMode} client={memory.client}>
            <div className="relative h-full min-h-0 w-full overflow-hidden">
              <Viewer file={file} format={format} bytes={loaded.bytes} compact={false} />
            </div>
            <FileInkNotice />
          </FileAnnotation>
        </ToolbarSlot.Provider>
      </div>
    </main>
  );
}
