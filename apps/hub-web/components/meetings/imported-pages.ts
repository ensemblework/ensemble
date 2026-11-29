"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { connectedApi, type ImportedMeetingNote } from "@/lib/api-connected";

/** Imported meetings per page: the API's `IMPORTED_PAGE` (hub-api routes/meeting-notes.ts). */
export const IMPORTED_PAGE = 50;

type Page = { notes: ImportedMeetingNote[]; more?: boolean };

/**
 * Every older page as one value. Module-level so its result is kept between renders and
 * replaced only when a page changes, which is what the list below is rebuilt from.
 */
function olderPages(pages: Array<{ data?: Page; isLoading: boolean }>) {
  return { notes: pages.flatMap((page) => page.data?.notes ?? []), more: pages.at(-1)?.data?.more, loading: pages.some((page) => page.isLoading) };
}

/** The imported meetings on the shelf: the newest page, then older pages as the person asks for them. */
export function useImportedMeetings() {
  const first = useQuery({ queryKey: ["meetings-imported"], queryFn: () => connectedApi.importedMeetings() });
  const [pages, setPages] = useState(0);
  const older = useQueries({
    queries: Array.from({ length: pages }, (_, index) => {
      const skip = (index + 1) * IMPORTED_PAGE;
      return { queryKey: ["meetings-imported", "page", skip], queryFn: () => connectedApi.importedMeetings(skip) };
    }),
    combine: olderPages,
  });
  // A meeting imported since the first page loaded shifts the pages by one; it is shown once.
  const notes = useMemo(
    () => [...(first.data?.notes ?? []), ...older.notes].filter((row, index, all) => all.findIndex((other) => other.id === row.id) === index),
    [first.data, older.notes],
  );
  return {
    query: first,
    notes,
    more: (pages ? older.more : first.data?.more) ?? false,
    loadingOlder: older.loading,
    showOlder: () => setPages((count) => count + 1),
  };
}
