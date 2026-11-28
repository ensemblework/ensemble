"use client";

import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { resolveExtras } from "@/lib/desk-extras";
import { writePreference, type Preferences } from "@/lib/preference-write";
import type { DeskId } from "./desks";
import { arrange, layoutKey, readLayout, showTile } from "./layout";
import { boardSpecs, extraGates, removedTiles, specPool } from "./live-board";

/** Puts a tile from the pool on a desk's Today, as Add a tile does: at the end, in its own size. */
export async function placeDeskTile(client: QueryClient, deskId: DeskId, key: string): Promise<void> {
  const spec = specPool().get(key);
  if (!spec) return;
  const prefs = client.getQueryData<Preferences>(["preferences"]) ?? (await api.preferences());
  if (!client.getQueryData(["preferences"])) client.setQueryData(["preferences"], prefs);
  const extras = resolveExtras(deskId, prefs.preferences.find((row) => row.key === "desk.extras")?.value);
  const defaults = boardSpecs(deskId, extras);
  const layout = readLayout(prefs.preferences.find((row) => row.key === layoutKey(deskId))?.value);
  const shown = arrange(defaults, specPool(), layout, extraGates(deskId, extras));
  if (shown.some((item) => item.key === key)) return;
  await writePreference(client, layoutKey(deskId), showTile({ shown, hidden: removedTiles(layout, defaults, shown) }, spec));
}
