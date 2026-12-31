/**
 * The files a turn or a run changed, as the file changes card shows them (spec §6.4), with the same reading of
 * a `files` message as the phone app (ensemble-app `src/components/file-changes-card.tsx` `changedFiles`).
 */

export type FileChange = {
  /** Unique within the card. */
  key: string;
  path: string;
  /** The folder it is in, when the path alone does not say (a node's file on a computer). */
  folder?: string | null;
  status?: "edited" | "created" | "deleted";
  /** Lines added and removed, when known. */
  added?: number;
  removed?: number;
};

const count = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);

/**
 * A `files` message's `data.sources`: path, folder and `deleted`; `created` (or `status` "created" / "added") and
 * line counts when the computer sends them. Rows without a path are left out.
 */
export function changedFilesOf(data: Record<string, unknown> | null | undefined): FileChange[] {
  const raw = data?.sources;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((row: unknown, index) => {
    if (!row || typeof row !== "object") return [];
    const file = row as Record<string, unknown>;
    if (typeof file.path !== "string" || !file.path) return [];
    const status = file.deleted === true ? "deleted" : file.created === true || file.status === "created" || file.status === "added" ? "created" : "edited";
    return [{ key: typeof file.fileId === "string" ? file.fileId : `${index}:${file.path}`, path: file.path, folder: typeof file.folder === "string" ? file.folder : null, status, added: count(file.added), removed: count(file.removed) } as FileChange];
  });
}

export const nameOf = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** The folder a file is in: from its path, else the folder it was given. */
export function folderOf(file: Pick<FileChange, "path" | "folder">): string | null {
  const parts = file.path.split(/[\\/]/).filter(Boolean);
  const folder = parts.length > 1 ? parts.slice(0, -1).join("/") : (file.folder ?? null);
  return folder || null;
}

/** Text cut in the middle to `max` characters, so both its start and its end stay ("apps/…/plans"). */
export function middleTruncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const keep = max - 1;
  const head = Math.ceil(keep / 2);
  return `${text.slice(0, head)}…${text.slice(text.length - (keep - head))}`;
}

/** A row's full description, for its label and its hover: "Open pricing.tsx in apps/web, new, 12 lines added, 4 removed". */
export function fileLabel(file: FileChange): string {
  const folder = folderOf(file);
  const parts = [`Open ${nameOf(file.path)}${folder ? ` in ${folder}` : ""}`];
  if (file.status === "created") parts.push("new");
  if (file.status === "deleted") parts.push("deleted");
  if (file.added !== undefined || file.removed !== undefined) parts.push(`${file.added ?? 0} ${file.added === 1 ? "line" : "lines"} added, ${file.removed ?? 0} removed`);
  return parts.join(", ");
}
