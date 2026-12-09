"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/toast";
import { WHITEBOARD_QUERY, whiteboardsApi, type Whiteboard } from "@/lib/api-whiteboards";

export const UNTITLED = "Untitled whiteboard";
export const TITLE_MAX = 200;

/** Saves a new title for a whiteboard and updates the lists; the server tidies spaces. */
export async function renameWhiteboard(client: ReturnType<typeof useQueryClient>, id: string, title: string) {
  const result = await whiteboardsApi.update(id, { title });
  client.setQueryData(WHITEBOARD_QUERY.one(id), result);
  void client.invalidateQueries({ queryKey: ["whiteboards"] });
  return result.whiteboard;
}

/** The board's title in the editor bar: text that becomes a field on focus, saved on Enter or leaving it. */
export function WhiteboardTitle({ board, canEdit }: { board: Whiteboard; canEdit: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const [value, setValue] = useState(board.title);
  const editing = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing.current) setValue(board.title);
  }, [board.title]);

  const commit = async () => {
    editing.current = false;
    const next = value.replace(/\s+/g, " ").trim();
    if (next === board.title) {
      setValue(board.title);
      return;
    }
    try {
      const saved = await renameWhiteboard(client, board.id, next);
      setValue(saved.title);
    } catch (error) {
      setValue(board.title);
      toast(error instanceof Error ? error.message : "Couldn't rename the whiteboard.", { tone: "error" });
    }
  };

  if (!canEdit) return <h1 className="wb-title is-static">{board.title || UNTITLED}</h1>;
  return (
    <input
      ref={input}
      className="wb-title"
      value={value}
      maxLength={TITLE_MAX}
      placeholder={UNTITLED}
      aria-label="Whiteboard title"
      spellCheck={false}
      autoComplete="off"
      onFocus={() => (editing.current = true)}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        if (event.key === "Enter") input.current?.blur();
        if (event.key === "Escape") {
          setValue(board.title);
          editing.current = false;
          requestAnimationFrame(() => input.current?.blur());
        }
      }}
    />
  );
}
