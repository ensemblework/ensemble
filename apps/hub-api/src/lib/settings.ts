import { DEFAULT_SETTINGS, Settings, type Settings as SettingsType } from "@ensemble/shared-types";
import { parseStoredSettings } from "./settings-parse.js";
import type { Prisma, PrismaClient } from "@prisma/client";
import { env } from "../config.js";
import { isHosted } from "./hosted-access.js";
import { checkConnectorLimit, withHostedUserLock } from "./hosted-limits.js";
import { keysFor } from "../sharing/context.js";
import { withIncludedDefaults } from "../included/defaults.js";
import { guardedSave } from "./save-conflict.js";
import { markSandboxBeta } from "./sandbox-beta.js";
import { lockUserTransaction } from "./user-lock.js";
import { dayZone } from "./clock.js";
import { notifySkillsChanged } from "../skills/notify.js";

/** The preference row a space's settings are kept in. */
export const SETTINGS_KEY = "hub.settings";

type Plain = Record<string, unknown>;

const isPlain = (value: unknown): value is Plain =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Arrays replace; objects merge. A settings patch never has to resend a whole section. */
export function deepMerge(base: Plain, patch: Plain): Plain {
  const out: Plain = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    out[key] = isPlain(value) && isPlain(base[key]) ? deepMerge(base[key] as Plain, value) : value;
  }
  return out;
}

/** The schema's stand-in address, shown and used only until the person picks one. */
const PLACEHOLDER_EMAIL = DEFAULT_SETTINGS.email;

/** The address the person signs in with: a space's own row carries a stand-in, so its account's. */
async function signInEmail(prisma: PrismaClient | Prisma.TransactionClient, userId: string): Promise<string | null> {
  const row = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, ownerId: true } });
  if (!row?.ownerId) return row?.email ?? null;
  return (await prisma.user.findUnique({ where: { id: row.ownerId }, select: { email: true } }))?.email ?? null;
}

/** Confirmations go to the sign-in address until the person picks another: filled in when read, never stored. */
async function withSignInEmail(prisma: PrismaClient | Prisma.TransactionClient, userId: string, settings: SettingsType): Promise<SettingsType> {
  return settings.email === PLACEHOLDER_EMAIL ? { ...settings, email: (await signInEmail(prisma, userId)) ?? settings.email } : settings;
}

/** The settings as stored, with defaults for what is missing. */
async function storedSettings(prisma: PrismaClient | Prisma.TransactionClient, userId: string): Promise<SettingsType> {
  const row = await prisma.preference.findFirst({ where: { userId, key: SETTINGS_KEY, deletedAt: null } });
  const base = await withIncludedDefaults(prisma, userId, parseStoredSettings(row?.value ?? {}));
  if (!row) return { ...base, autonomy: env.ENSEMBLE_AUTONOMY_LEVEL, timezone: env.ENSEMBLE_TIMEZONE };
  const raw = row.value as Record<string, unknown> | null;
  return raw?.timezone && raw.timezoneMode === undefined ? { ...base, timezoneMode: "auto" } : base;
}

/**
 * Settings are never shared: in a space shared with you, the space's settings are your own
 * account's (keysFor), for both reads and writes.
 */
export async function loadSettings(prisma: PrismaClient | Prisma.TransactionClient, spaceOrUser: string): Promise<SettingsType> {
  const userId = keysFor(spaceOrUser);
  return withSignInEmail(prisma, userId, await storedSettings(prisma, userId));
}

/**
 * The zone a person's days are counted in, for text an agent or a node reads: the browser's zone during
 * a request, else the saved one (`dayZone`, lib/clock.ts). With `dueDay` a date-only due keeps its date.
 */
export async function dayZoneOf(prisma: PrismaClient | Prisma.TransactionClient, spaceOrUser: string): Promise<string> {
  const settings = await loadSettings(prisma, spaceOrUser).catch(() => null);
  return dayZone(settings?.timezone ?? env.ENSEMBLE_TIMEZONE);
}

export async function saveSettings(prisma: PrismaClient | Prisma.TransactionClient, spaceOrUser: string, patch: unknown, base?: Plain): Promise<SettingsType> {
  const userId = keysFor(spaceOrUser);
  let switched = false;
  const write = async (db: PrismaClient | Prisma.TransactionClient) => {
    // The save builds on what is stored; conflicts are judged against what the screen was shown,
    // which has the sign-in address in place of an email never chosen.
    const stored = await storedSettings(db, userId);
    const changed = guardedSave(await withSignInEmail(db, userId, stored), isPlain(patch) ? patch : {}, base);
    const next = Settings.parse(deepMerge(stored, changed));
    checkConnectorLimit(next.connections);
    await db.preference.upsert({
      where: { userId_key: { userId, key: SETTINGS_KEY } },
      create: { userId, key: SETTINGS_KEY, value: next, source: "me" },
      update: { value: next, source: "me", deletedAt: null },
    });
    // Saved with the sandbox beta's defaults (or a choice made since): never switched off at startup.
    await markSandboxBeta(db, userId);
    switched = stored.skills.findInEditors !== next.skills.findInEditors;
    return withSignInEmail(db, userId, next);
  };
  // The computers' copies of the skills carry find-skill's switch (skills/manifest.ts): told once it is
  // saved. Given a transaction, nothing is sent: the caller tells them after its commit.
  const committed = "$transaction" in prisma;
  const told = (saved: SettingsType) => {
    if (switched && committed) notifySkillsChanged(userId);
    return saved;
  };
  if (isHosted()) return told(await withHostedUserLock(prisma, userId, write, isPlain(patch) && "connections" in patch));
  if ("$transaction" in prisma) return told(await prisma.$transaction(async (tx) => {
    await lockUserTransaction(tx, userId);
    return write(tx);
  }));
  await lockUserTransaction(prisma, userId);
  return told(await write(prisma));
}

/**
 * A change worked out from the stored settings, read and saved under the lock `saveSettings` takes, so two
 * changes at once both land. Needed where a list is replaced whole (`code.projects`): read outside the
 * lock, the later save would put back the list the earlier one changed.
 */
export async function changeSettings(prisma: PrismaClient, spaceOrUser: string, change: (settings: SettingsType) => unknown): Promise<SettingsType> {
  const userId = keysFor(spaceOrUser);
  let switched = false;
  const run = async (tx: Prisma.TransactionClient) => {
    const before = await loadSettings(tx, spaceOrUser);
    const saved = await saveSettings(tx, spaceOrUser, change(before));
    switched = before.skills.findInEditors !== saved.skills.findInEditors;
    return saved;
  };
  const saved = isHosted()
    ? await withHostedUserLock(prisma, userId, run, false)
    : await prisma.$transaction(async (tx) => {
        await lockUserTransaction(tx, userId);
        return run(tx);
      });
  // As `saveSettings` does, once the change is committed.
  if (switched) notifySkillsChanged(userId);
  return saved;
}
