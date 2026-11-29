"use client";

import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { FileRecord } from "@ensemble/shared-types";
import { FILE_QUERY, filesApi } from "@/lib/api-files";
import { saveBlob } from "@/lib/export/formats";

/** The file's record. Shares its cache entry with the page embed, so the data is `{ file }`. */
export function useFileRecord(id: string, enabled = true) {
  return useQuery({ queryKey: FILE_QUERY.one(id), queryFn: () => filesApi.get(id), enabled: enabled && Boolean(id), staleTime: 20_000, retry: false });
}

/** The original bytes, cached by content hash so a saved change loads fresh bytes. Never transfer or detach this buffer. */
export function useFileBytes(file: Pick<FileRecord, "id" | "sha256"> | undefined, enabled = true) {
  return useQuery({
    queryKey: FILE_QUERY.original(file?.id ?? "", file?.sha256 ?? ""),
    queryFn: () => filesApi.original(file!.id),
    enabled: enabled && Boolean(file),
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
  });
}

/** Longest side of a picture in the Files grid, at twice the card's size for sharp screens. */
const THUMB_EDGE = 480;

/** A picture made small for the grid. Formats the browser cannot redraw (or no canvas) keep the original. */
export async function smallPicture(bytes: ArrayBuffer, type: string): Promise<Blob> {
  const original = new Blob([bytes], { type });
  if (typeof createImageBitmap !== "function" || typeof document === "undefined" || type === "image/svg+xml") return original;
  try {
    const bitmap = await createImageBitmap(original);
    const scale = Math.min(1, THUMB_EDGE / Math.max(bitmap.width, bitmap.height, 1));
    if (scale === 1) {
      bitmap.close();
      return original;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const small = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.82));
    return small && small.size < original.size ? small : original;
  } catch {
    return original;
  }
}

/** A grid picture: the original is read once and only the small copy is kept, not the whole file. */
export function useFileThumb(file: Pick<FileRecord, "id" | "sha256">, type: string, enabled: boolean) {
  return useQuery({
    queryKey: FILE_QUERY.thumb(file.id, file.sha256),
    queryFn: async () => smallPicture(await filesApi.original(file.id), type),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
  });
}

/** A blob: URL for bytes, revoked when the bytes change or the component goes away. */
export function useBlobUrl(bytes: ArrayBuffer | Uint8Array | Blob | undefined, type: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!bytes) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [bytes, type]);
  return url;
}

/** Refreshes every list of files without refetching any file's bytes. */
export function invalidateFileLists(client: QueryClient): Promise<void> {
  return client.invalidateQueries({ predicate: (query) => query.queryKey[0] === "files" && query.queryKey.length === 2 && query.queryKey[1] !== "import-sources" });
}

/** After a save or replace: the new record goes in the cache, and lists refresh. */
export function useFileSaved() {
  const client = useQueryClient();
  return (file: FileRecord) => {
    client.setQueryData(FILE_QUERY.one(file.id), { file });
    void invalidateFileLists(client);
  };
}

/** Downloads the original. Fetching the bytes (rather than linking) works in the desktop app too. */
export async function downloadFile(file: Pick<FileRecord, "id" | "filename" | "mediaType">, bytes?: ArrayBuffer): Promise<void> {
  const data = bytes ?? (await filesApi.original(file.id));
  saveBlob(new Blob([data], { type: file.mediaType || "application/octet-stream" }), file.filename);
}
