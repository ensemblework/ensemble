"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import type { FileRecord } from "@ensemble/shared-types";
import { useSpaceAccess } from "@/lib/access";
import { api } from "@/lib/api";
import { FILE_QUERY, filesApi } from "@/lib/api-files";
import { emitToast } from "@/lib/toast-bus";
import { Dialog, Spinner } from "../ui";
import { invalidateFileLists } from "./use-file";

/** "Move this file to Trash?" for the Files list and a file's own screen. `file` null keeps it closed. */
export function DeleteFileDialog({ file, onClose, onDeleted }: { file: Pick<FileRecord, "id" | "filename"> | null; onClose: () => void; onDeleted?: () => void }) {
  const client = useQueryClient();
  // Restoring from Trash is the space owner's: an editor's Undo would always be refused.
  const { guest } = useSpaceAccess();
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (!file) return;
    setBusy(true);
    try {
      await filesApi.remove(file.id);
      client.removeQueries({ queryKey: FILE_QUERY.one(file.id) });
      await invalidateFileLists(client);
      onDeleted?.();
      onClose();
      const { id, filename } = file;
      emitToast(`Moved ${filename} to Trash.`, guest ? undefined : {
        action: {
          label: "Undo",
          run: () => {
            void api
              .restoreDeleted({ kind: "document", id })
              .then(() => Promise.all([invalidateFileLists(client), client.invalidateQueries({ queryKey: FILE_QUERY.one(id) })]))
              .catch((error: unknown) => emitToast(error instanceof Error ? error.message : "Could not restore the file.", { tone: "error" }));
          },
        },
      });
    } catch (error) {
      emitToast(error instanceof Error ? error.message : "Could not move the file to Trash.", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={file !== null} onClose={onClose} title="Move this file to Trash?" width={440}>
      <div className="space-y-3 text-[13px] leading-5">
        <p>
          Moves <span className="font-medium">{file?.filename}</span> to Trash. Pages it is attached to show it as removed; pages made from it stay.
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Keep it
          </button>
          <button type="button" className="btn-danger" disabled={busy} onClick={() => void remove()}>
            {busy ? <Spinner size={12} /> : <Trash2 size={13} aria-hidden />} Move to Trash
          </button>
        </div>
      </div>
    </Dialog>
  );
}
