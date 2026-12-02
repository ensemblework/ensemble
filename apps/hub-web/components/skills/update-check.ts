"use client";

import { checkUpstream, type UpstreamCheck } from "@ensemble/skill-library";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type SkillRecord } from "@/lib/api";
import { githubFetch } from "./library";

/**
 * The browser checks its Library skills' sources for new versions (DESIGN §2): when the Library opens, at
 * most once a day per skill, grouped by repository (one commit lookup each, the tree only when it moved),
 * and when the person asks. A newer version is saved on the skill (`upstream`); nothing is applied.
 */
const KEY = "ensemble.skills.checked";
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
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

/** GitHub skills not checked in the last day. */
export function dueSkills(skills: SkillRecord[], checked: CheckedSkills, now: number): SkillRecord[] {
  return skills.filter((skill) => skill.source?.kind === "github" && !(now - (checked[skill.id]?.at ?? 0) < CHECK_EVERY_MS));
}

/** The source is gone (deleted, renamed or made private, or the skill's folder left it), not just busy. */
const GONE = new Set(["not_found", "private_or_missing"]);

/** What a check found: the changed skills to save, and what to remember per skill. */
export function readChecks(results: UpstreamCheck[], now: number): { changed: Array<Extract<UpstreamCheck, { changed: boolean }>>; seen: CheckedSkills; failure: string | null } {
  const changed: Array<Extract<UpstreamCheck, { changed: boolean }>> = [];
  const seen: CheckedSkills = {};
  let failure: string | null = null;
  for (const result of results) {
    if ("error" in result) {
      if (GONE.has(result.error)) seen[result.id] = { at: now, unreachable: true };
      else failure ??= result.message;
      continue;
    }
    if (result.missing) seen[result.id] = { at: now, unreachable: true };
    else {
      seen[result.id] = { at: now };
      if (result.changed) changed.push(result);
    }
  }
  return { changed, seen, failure };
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

export function useUpdateCheck(skills: SkillRecord[] | undefined): UpdateCheck {
  const client = useQueryClient();
  const [checked, setChecked] = useState<CheckedSkills>({});
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const running = useRef(false);
  const auto = useRef(false);

  const run = useCallback(async (list: SkillRecord[], manual: boolean) => {
    if (running.current || !list.length) return;
    running.current = true;
    setChecking(true);
    if (manual) setNote(null);
    try {
      const results = await checkUpstream(list.map((skill) => ({ id: skill.id, source: skill.source })), { fetch: githubFetch });
      const now = Date.now();
      const { changed, seen, failure } = readChecks(results, now);
      const fresh = changed.filter((result) => list.find((skill) => skill.id === result.id)?.upstream?.commit !== result.upstream.commit);
      const saved = await Promise.allSettled(fresh.map((result) => api.recordSkillUpstream(result.id, result.upstream)));
      // A skill whose new version could not be saved is checked again next time.
      saved.forEach((outcome, index) => { if (outcome.status === "rejected") delete seen[fresh[index]!.id]; });
      const next = { ...readChecked(), ...seen };
      writeChecked(next, now);
      setChecked(next);
      if (fresh.length) void client.invalidateQueries({ queryKey: ["skills"] });
      if (manual) setNote(failure ?? (changed.length ? null : "Up to date"));
    } catch {
      if (manual) setNote("Could not reach GitHub. Try again.");
    } finally {
      running.current = false;
      setChecking(false);
    }
  }, [client]);

  useEffect(() => setChecked(readChecked()), []);
  useEffect(() => {
    if (!skills || auto.current) return;
    auto.current = true;
    void run(dueSkills(skills, readChecked(), Date.now()), false);
  }, [skills, run]);

  const times = (skills ?? []).map((skill) => checked[skill.id]?.at ?? 0).filter(Boolean);
  return {
    checking,
    lastAt: times.length ? Math.max(...times) : null,
    note,
    unreachable: (id) => Boolean(checked[id]?.unreachable),
    check: () => void run((skills ?? []).filter((skill) => skill.source?.kind === "github"), true),
  };
}
