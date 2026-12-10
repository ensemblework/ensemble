"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { Component, Suspense, lazy, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { fileFormat, type FileFormat, type FileRecord } from "@ensemble/shared-types";
import { ApiError, inItemView } from "@/lib/api";
import { viewerFor, type ViewerKind } from "@/lib/files/formats";
import { Spinner, cx } from "../ui";
import { useFileInk } from "./file-ink-context";
import { useFileBytes, useFileRecord } from "./use-file";
import { DetailsCard } from "./viewers/details-card";
import { ViewerNote, type ViewerProps } from "./viewers/shared";

/**
 * Shows one file the way its format allows (components/files/viewers/*).
 * `compact` is the small card used inside pages; the full view is /files/[id].
 */
export type FilePreviewProps = {
  fileId: string;
  /** Inside a page: a short preview with an Open button. */
  compact?: boolean;
  /** Pixel height for compact previews (pages remember it per embed). */
  height?: number;
  className?: string;
};

// Each viewer, and the library it needs, loads only when a file of its kind is opened.
const VIEWERS: Record<Exclude<ViewerKind, "details">, ComponentType<ViewerProps>> = {
  pdf: lazy(() => import("./viewers/pdf-viewer")),
  docx: lazy(() => import("./viewers/docx-viewer")),
  pptx: lazy(() => import("./viewers/pptx-viewer")),
  sheet: lazy(() => import("./viewers/sheet-viewer")),
  image: lazy(() => import("./viewers/image-viewer")),
  audio: lazy(() => import("./viewers/media-viewer")),
  video: lazy(() => import("./viewers/media-viewer")),
  text: lazy(() => import("./viewers/text-viewer")),
};

// Audio and video in Ensemble itself play from the file's address; a shared page or public link loads the bytes.
const Streamed = lazy(() => import("./viewers/media-viewer").then((module) => ({ default: module.StreamedMedia })));

export const COMPACT_HEIGHT = 320;

function Loading() {
  return (
    <div className="flex h-full min-h-[96px] items-center justify-center" role="status" aria-label="Loading preview">
      <Spinner />
    </div>
  );
}

/** A preview that stopped working takes no ink: the file bar's Annotate goes (annotate.tsx). */
function NoInk() {
  const setPages = useFileInk()?.setPages;
  useEffect(() => {
    if (!setPages) return;
    setPages(false);
    return () => setPages(null);
  }, [setPages]);
  return null;
}

class ViewerBoundary extends Component<{ children: ReactNode; file: FileRecord; compact: boolean }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <ViewerNote title="This preview stopped working" file={this.props.file} compact={this.props.compact}>
          Reload the page to try again, or download the file to open it on your computer.
          {this.props.compact ? null : <NoInk />}
        </ViewerNote>
      );
    }
    return this.props.children;
  }
}

function Loaded({ file, format, kind, compact }: { file: FileRecord; format: FileFormat; kind: Exclude<ViewerKind, "details">; compact: boolean }) {
  const bytes = useFileBytes(file);
  // The version on screen, with the record it belongs to. A saved or changed file keeps showing it
  // until the new bytes are in, and the viewer stays mounted: its sheet, selection and scroll stay.
  const [shown, setShown] = useState<{ file: FileRecord; bytes: ArrayBuffer } | null>(null);
  if (bytes.data && (shown?.bytes !== bytes.data || (shown.file !== file && shown.file.sha256 === file.sha256))) setShown({ file, bytes: bytes.data });
  if (bytes.error && !shown) {
    const missing = bytes.error instanceof ApiError && (bytes.error.status === 404 || bytes.error.status === 410);
    return <ViewerNote title={missing ? "This file was removed." : bytes.error.message || "The file could not be loaded."} compact={compact} />;
  }
  const current = shown ?? (bytes.data ? { file, bytes: bytes.data } : null);
  if (!current) return <Loading />;
  const Viewer = VIEWERS[kind];
  return (
    <ViewerBoundary key={file.id} file={current.file} compact={compact}>
      <Suspense fallback={<Loading />}>
        <Viewer file={current.file} format={format} bytes={current.bytes} compact={compact} />
      </Suspense>
    </ViewerBoundary>
  );
}

/** Streams audio and video; if the player cannot, the bytes are loaded the usual way. */
function Media({ file, format, kind, compact }: { file: FileRecord; format: FileFormat; kind: "audio" | "video"; compact: boolean }) {
  const [stream, setStream] = useState(() => !inItemView());
  if (!stream) return <Loaded file={file} format={format} kind={kind} compact={compact} />;
  return (
    <Suspense fallback={<Loading />}>
      <Streamed key={file.sha256} file={file} format={format} compact={compact} onFailed={() => setStream(false)} />
    </Suspense>
  );
}

export function FilePreview({ fileId, compact = false, height, className }: FilePreviewProps) {
  const record = useFileRecord(fileId);
  const file = record.data?.file;
  const style = compact ? { height: height ?? COMPACT_HEIGHT } : undefined;
  let body: ReactNode;
  if (record.error) {
    const missing = record.error instanceof ApiError && (record.error.status === 404 || record.error.status === 410);
    body = <ViewerNote title={missing ? "This file was removed." : record.error.message || "The file could not be loaded."} compact={compact} />;
  } else if (!file) {
    body = <Loading />;
  } else {
    const format = fileFormat(file.filename);
    const kind = viewerFor(format);
    body =
      kind === "details" ? (
        <DetailsCard file={file} format={format} compact={compact} />
      ) : kind === "audio" || kind === "video" ? (
        <Media file={file} format={format} kind={kind} compact={compact} />
      ) : (
        <Loaded file={file} format={format} kind={kind} compact={compact} />
      );
  }
  return (
    <div
      data-file-preview={fileId}
      data-compact={compact ? "true" : "false"}
      className={cx("relative min-h-0 overflow-hidden", compact ? "w-full" : "h-full w-full", className)}
      style={style}
    >
      {body}
    </div>
  );
}
