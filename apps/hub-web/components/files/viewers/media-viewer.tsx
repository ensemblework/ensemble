"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { FileAudio } from "lucide-react";
import { useState } from "react";
import type { FileFormat, FileRecord } from "@ensemble/shared-types";
import { filesApi } from "@/lib/api-files";
import { useBlobUrl } from "../use-file";
import { ViewerNote, type ViewerProps } from "./shared";

/** Audio and video in the browser's own players, from bytes already loaded. */
export default function MediaViewer({ file, format, bytes, compact }: ViewerProps) {
  const url = useBlobUrl(bytes, format.mime);
  return <Player file={file} format={format} bytes={bytes} url={url} compact={compact} />;
}

/**
 * Audio and video streamed from the file's own address: the player asks for byte ranges as it plays,
 * so a long video starts at once instead of downloading whole first. `onFailed` falls back to the bytes.
 */
export function StreamedMedia({ file, format, compact, onFailed }: { file: FileRecord; format: FileFormat; compact?: boolean; onFailed: () => void }) {
  return <Player file={file} format={format} url={filesApi.downloadUrl(file.id)} compact={compact} onFailed={onFailed} />;
}

function Player({ file, format, bytes, url, compact, onFailed }: { file: FileRecord; format: FileFormat; bytes?: ArrayBuffer; url: string | null; compact?: boolean; onFailed?: () => void }) {
  const [failed, setFailed] = useState(false);
  const fail = () => (onFailed ? onFailed() : setFailed(true));
  if (failed) {
    return (
      <ViewerNote title="This browser cannot play it" file={file} bytes={bytes} compact={compact}>
        {format.label} files do not play in every browser. Download it to play it on your computer.
      </ViewerNote>
    );
  }
  if (!url) return null;
  if (format.kind === "audio") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-4 py-4">
        {compact ? null : <FileAudio size={40} strokeWidth={1.4} className="text-faint" aria-hidden />}
        <audio controls preload="metadata" src={url} className="w-full max-w-xl" onError={fail} />
      </div>
    );
  }
  return (
    <div className="flex h-full items-center justify-center bg-black">
      <video controls playsInline preload="metadata" src={url} className="max-h-full max-w-full" onError={fail} />
    </div>
  );
}
