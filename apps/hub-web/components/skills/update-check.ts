"use client";

import type { UpstreamCheck } from "@ensemble/skill-library/import";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type SkillSummary } from "@/lib/api";
import { busyNote, githubFetch } from "./library";
import { applySkill } from "./skill-data";

/**
 * The browser checks its Library skills' sources for new versions (DESIGN §2): when the Library opens, at
 * most once a day per skill, grouped by repository (one commit lookup each, the tree only when it moved),
 * and when the person asks, at most once a minute. A newer commit is saved on the skill (`upstream`);
 * nothing is applied. Leaving the Library stops a check on its way.
 */
const KEY = "ensemble.skills.checked";
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
/** "Check for updates" asks GitHub at most this often; GitHub allows 60 requests an hour without a key. */
export const MANUAL_EVERY_MS = 60 * 1000;
/** Checks older than this are forgotten. */
const KEEP_MS = 14 * 24 * 60 * 60 * 1000;

/** When each skill was last checked, and whether its source could not be reached. */
export type CheckedSkills = Record<string, { at: number; unreachable?: true }>;

export function readChecked(): CheckedSkills {
  try {
    const value = JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as unknown;
    return value && typeof value === "object" ? (value as CheckedSkills) : {};
  } catch {
    return {};
  }
}

function writeChecked(checked: CheckedSkills, now: number): void {
  const kept = Object.fromEntries(Object.entries(checked).filter(([, row]) => now - row.at < KEEP_MS));
  try {
    window.localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Storage full or off: the next visit checks again.
  }
}

type Checkable = Pick<SkillSummary, "id" | "source" | "upstream">;

/** GitHub skills not checked in the last day. */
export function dueSkills<T extends Checkable>(skills: T[], checked: CheckedSkills, now: number): T[] {
  return skills.filter((skill) => skill.source?.kind === "github" && !(now - (checked[skill.id]?.at ?? 0) < CHECK_EVERY_MS));
}

/** The source is gone (deleted, renamed or made private, or the skill's folder left it), not just busy. */
const GONE = new Set(["not_found", "private_or_missing"]);

type Checked = Extract<UpstreamCheck, { record: boolean }>;

/** What a check found: the newer commits to save, how many skills changed, what to remember per skill, and why it failed. */
export function readChecks(results: UpstreamCheck[], now: number): { record: Checked[]; changed: number; seen: CheckedSkills; failure: string | null } {
  const record: Checked[] = [];
  const seen: CheckedSkills = {};
  let changed = 0;
  let failure: string | null = null;
  for (const result of results) {
    if ("error" in result) {
      if (GONE.has(result.error)) seen[result.id] = { at: now, unreachable: true };
      else failure ??= result.error === "rate_limited" ? busyNote(result.resetAt, now) : result.message;
      continue;
    }
    seen[result.id] = result.missing ? { at: now, unreachable: true } : { at: now };
    if (result.record) record.push(result);
    if (result.changed && !result.missing) changed += 1;
  }
  return { record, changed, seen, failure };
}

export type UpdateCheck = {
  checking: boolean;
  /** The newest check of these skills, for "Checked for updates 2 hours ago". */
  lastAt: number | null;
  /** "Up to date" after a check the person asked for found nothing, or why it failed. */
  note: string | null;
  unreachable: (id: string) => boolean;
  check: () => void;
};

export function useUpdateCheck(skills: Checkable[] | undefined): UpdateCheck {
  const client = useQueryClient();
  const [checked, setChecked] = useState<CheckedSkills>({});
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);
  const auto = useRef(false);
  const lastManual = useRef(0);

  const run = useCallback(async (list: Checkable[], manual: boolean) => {
    if (running.current || !list.length) return;
    const controller = new AbortController();
    running.current = controller;
    setChecking(true);
    if (manual) setNote(null);
    try {
      const { checkUpstream } = await import("@ensemble/skill-library/import");
      const results = await checkUpstream(list.map((skill) => ({ id: skill.id, source: skill.source, upstream: skill.upstream })), { fetch: githubFetch, signal: controller.signal });
      if (controller.signal.aborted) return;
      const now = Date.now();
      const { record, changed, seen, failure } = readChecks(results, now);
      const saved = await Promise.allSettled(record.map((result) => api.recordSkillUpstream(result.id, result.upstream)));
      saved.forEach((outcome, index) => {
        if (outcome.status === "fulfilled") applySkill(client, outcome.value.skill);
        // A skill whose new commit could not be saved is checked again next time.
        else delete seen[record[index]!.id];
      });
      const next = { ...readChecked(), ...seen };
      writeChecked(next, now);
      if (controller.signal.aborted) return;
      setChecked(next);
      if (manual) setNote(failure ?? (changed ? null : "Up to date"));
    } catch {
      if (manual && !controller.signal.aborted) setNote("Could not reach GitHub. Try again.");
    } finally {
      if (running.current === controller) running.current = null;
      if (!controller.signal.aborted) setChecking(false);
    }
  }, [client]);

  useEffect(() => setChecked(readChecked()), []);
  useEffect(() => {
    if (!skills || auto.current) return;
    auto.current = true;
    void run(dueSkills(skills, readChecked(), Date.now()), false);
  }, [skills, run]);
  useEffect(() => () => running.current?.abort(), []);

  const times = (skills ?? []).map((skill) => checked[skill.id]?.at ?? 0).filter(Boolean);
  return {
    checking,
    lastAt: times.length ? Math.max(...times) : null,
    note,
    unreachable: (id) => Boolean(checked[id]?.unreachable),
    check: () => {
      const now = Date.now();
      if (now - lastManual.current < MANUAL_EVERY_MS) return;
      lastManual.current = now;
      void run((skills ?? []).filter((skill) => skill.source?.kind === "github"), true);
    },
  };
}
