/**
 * Sends this computer's skill counts (`usage.json`, written by `recordUse`) to Ensemble after a sync, so the
 * Skills page can show how often find-skill and runs used each skill here (docs/04 §2.4). One request with
 * every count, sent only when they changed since this credential last sent them; the counts are absolute, so a
 * report sent twice counts nothing twice. Ensemble's own skills (`ensemble:` ids) are never counted.
 */
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { credentialKey, readJson, USAGE_FILE, USAGE_REPORT_FILE, writeJsonInStore, type LocalUsage, type SyncVia } from "./store.js";

export const USAGE_PATHS: Record<SyncVia, string> = {
  bridge: "/api/bridge/skills/usage",
  device: "/api/devices/self/skills/usage",
};

/** At most this many skills in one report (Ensemble's `USES_REPORT_MAX`): the most recently used. */
export const USAGE_REPORT_MAX = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ReportState = { computer: string; sent: Record<string, string> };

export type UsageReportOptions = {
  root: string;
  apiBase: string;
  via: SyncVia;
  headers: Record<string, string>;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

/** `sent`: Ensemble has them; `unchanged`: this credential sent these counts already; `none`: nothing used here yet. */
export type UsageReportStatus = "sent" | "unchanged" | "none" | "failed";

/** The counts to send, most recently used first: skills of the owner's (ids are their uuids) with a use. */
export function usageRows(usage: LocalUsage): Array<{ id: string; count: number; lastAt: string }> {
  return Object.entries(usage)
    .filter(([id, row]) => UUID.test(id) && Number.isSafeInteger(row?.count) && row.count > 0 && typeof row.lastAt === "string" && Number.isFinite(Date.parse(row.lastAt)))
    .map(([id, row]) => ({ id: id.toLowerCase(), count: row.count, lastAt: new Date(Date.parse(row.lastAt)).toISOString() }))
    .sort((a, b) => b.lastAt.localeCompare(a.lastAt) || a.id.localeCompare(b.id))
    .slice(0, USAGE_REPORT_MAX);
}

async function readState(root: string): Promise<Partial<ReportState>> {
  const held = await readJson<Partial<ReportState>>(join(root, USAGE_REPORT_FILE));
  const computer = typeof held?.computer === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(held.computer) ? held.computer : undefined;
  const sent = held?.sent && typeof held.sent === "object" && !Array.isArray(held.sent) ? Object.fromEntries(Object.entries(held.sent).filter(([, value]) => typeof value === "string")) : {};
  return { computer, sent };
}

/** The copy's id, made and kept the first time (before anything is sent, so the runtime and `ensemble mcp` share it). */
async function reportState(root: string): Promise<ReportState> {
  const held = await readState(root);
  if (held.computer) return { computer: held.computer, sent: held.sent ?? {} };
  await writeJsonInStore(root, [USAGE_REPORT_FILE], { computer: randomUUID(), sent: {} });
  const made = await readState(root);
  if (!made.computer) throw new Error("The skills copy cannot be written.");
  return { computer: made.computer, sent: made.sent ?? {} };
}

/** Sends the counts when they changed since this credential last did; a failure is tried again after the next sync. */
export async function reportUsage(options: UsageReportOptions): Promise<UsageReportStatus> {
  const uses = usageRows((await readJson<LocalUsage>(join(options.root, USAGE_FILE))) ?? {});
  if (!uses.length) return "none";
  const state = await reportState(options.root).catch(() => null);
  if (!state) return "failed";
  const key = credentialKey(options.via, options.headers.authorization);
  const digest = createHash("sha256").update(JSON.stringify([state.computer, uses]), "utf8").digest("hex");
  if (state.sent[key] === digest) return "unchanged";
  const answer = await (options.fetch ?? fetch)(`${options.apiBase}${USAGE_PATHS[options.via]}`, {
    method: "POST",
    headers: { ...options.headers, "content-type": "application/json" },
    body: JSON.stringify({ computer: state.computer, uses }),
    signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    redirect: "error",
  }).catch(() => null);
  if (!answer?.ok) return "failed";
  // Read again: another process on this computer may have sent for its own credential meanwhile.
  const latest = await readState(options.root);
  await writeJsonInStore(options.root, [USAGE_REPORT_FILE], { computer: latest.computer ?? state.computer, sent: { ...latest.sent, [key]: digest } }).catch(() => undefined);
  return "sent";
}
