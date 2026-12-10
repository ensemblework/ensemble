"use client";

import type { UpstreamCheck } from "@ensemble/skill-library/import";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SkillSource } from "@ensemble/shared-types";
import { api, type SkillSummary } from "@/lib/api";
import { busyNote, githubFetch } from "./library";
import { applySkill } from "./skill-data";

/**
 * The browser checks its Library skills' sources for new versions (DESIGN §2): when the Library opens, at
 * most once a day per skill, grouped by repository (one commit lookup each, the tree only when it moved),
 * and when the person asks, at most once a minute per repository. A skill added from the catalog is checked
 * against the commit Ensemble reviewed for it, not the head of its branch (`reviewedCommit`). A newer commit
 * is saved on the skill (`upstream`); nothing is applied. Each repository's result is kept as it comes in: leaving the Library
 * stops the check on its way and keeps what it found, and a repository whose check ended (found, gone or
 * failed) is left for an hour by the check on opening, so switching tabs does not ask GitHub again.
 */
const KEY = "ensemble.skills.checked";
const REPOS_KEY = "ensemble.skills.checked-repos";
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
/** "Check for updates" asks GitHub at most this often; GitHub allows 60 requests an hour without a key. */
export const MANUAL_EVERY_MS = 60 * 1000;
/** The check on opening leaves a repository whose check ended this recently. */
export const RECHECK_MS = 60 * 60 * 1000;
/** Checks older than this are forgotten. */
const KEEP_MS = 14 * 24 * 60 * 60 * 1000;

/** When each skill was last checked, and whether its source could not be reached. */
export type CheckedSkills = Record<string, { at: number; unreachable?: true }>;
/** When the check of each repository (`repoKey`) last ended, whatever it found. */
export type CheckedRepos = Record<string, number>;

function readStored<T extends object>(key: string): T {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? "{}") as unknown;
    return (value && typeof value === "object" ? value : {}) as T;
  } catch {
    return {} as T;
  }
}

function store(key: string, value: object): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or off: the next visit checks again.
  }
}

export const readChecked = () => readStored<CheckedSkills>(KEY);
export const readCheckedRepos = () => readStored<CheckedRepos>(REPOS_KEY);

function writeChecked(checked: CheckedSkills, now: number): void {
  store(KEY, Object.fromEntries(Object.entries(checked).filter(([, row]) => now - row.at < KEEP_MS)));
}

function writeCheckedRepo(repo: string, now: number): void {
  store(REPOS_KEY, Object.fromEntries([...Object.entries(readCheckedRepos()).filter(([, at]) => now - at < RECHECK_MS), [repo, now]]));
}

type Checkable = Pick<SkillSummary, "id" | "source" | "upstream">;
type GithubSource = Extract<SkillSource, { kind: "github" }>;

/** The repository (and branch) a skill's source is checked with: `checkUpstream` asks once per repository. */
export const repoKey = (source: GithubSource) => `${source.repo.toLowerCase()}#${source.ref}`;

const githubSource = (skill: Checkable): GithubSource | null => (skill.source?.kind === "github" ? skill.source : null);

/** GitHub skills not checked in the last day, in repositories whose check did not end in the last hour. */
export function dueSkills<T extends Checkable>(skills: T[], checked: CheckedSkills, now: number, repos: CheckedRepos = {}): T[] {
  return skills.filter((skill) => {
    const source = githubSource(skill);
    return source !== null && !(now - (checked[skill.id]?.at ?? 0) < CHECK_EVERY_MS) && !(now - (repos[repoKey(source)] ?? 0) < RECHECK_MS);
  });
}

/**
 * What "Check for updates" asks now: the GitHub skills in repositories not checked in the last minute, or,
 * when every one was, how long until the first may be asked again.
 */
export function manualCheck<T extends Checkable>(skills: T[], repos: CheckedRepos, now: number): { due: T[]; waitMs: number } {
  const github = skills.filter((skill) => githubSource(skill));
  const since = (skill: T) => now - (repos[repoKey(githubSource(skill)!)] ?? 0);
  const due = github.filter((skill) => !(since(skill) < MANUAL_EVERY_MS));
  return { due, waitMs: due.length || !github.length ? 0 : MANUAL_EVERY_MS - Math.max(...github.map(since)) };
}

/** "Check for updates" within a minute of the last check of every repository: short, it shares the count line. */
export const waitNote = (waitMs: number) => `Try again in ${Math.max(1, Math.ceil(waitMs / 1000))} s`;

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
  /** "Up to date" after a check the person asked for found nothing, why it failed, or when it may run again. */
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
  const noteTimer = useRef<number | undefined>(undefined);

  const run = useCallback(async (list: Checkable[], manual: boolean) => {
    if (running.current || !list.length) return;
    const controller = new AbortController();
    running.current = controller;
    setChecking(true);
    if (manual) setNote(null);
    let changed = 0;
    let failure: string | null = null;
    try {
      const { checkUpstream } = await import("@ensemble/skill-library/import");
      const repos = new Map<string, Checkable[]>();
      for (const skill of list) {
        const key = repoKey(githubSource(skill)!);
        repos.set(key, [...(repos.get(key) ?? []), skill]);
      }
      for (const [repo, rows] of repos) {
        if (controller.signal.aborted) return;
        const results = await checkUpstream(rows.map((skill) => ({ id: skill.id, source: skill.source, upstream: skill.upstream })), { fetch: githubFetch, signal: controller.signal });
        // Cut short by leaving: what it found is kept, and the repository is asked again next time.
        const cut = controller.signal.aborted;
        const now = Date.now();
        const found = readChecks(results, now);
        const saved = await Promise.allSettled(found.record.map((result) => api.recordSkillUpstream(result.id, result.upstream)));
        saved.forEach((outcome, index) => {
          if (outcome.status === "fulfilled") applySkill(client, outcome.value.skill);
          // A skill whose new commit could not be saved is checked again next time.
          else delete found.seen[found.record[index]!.id];
        });
        const next = { ...readChecked(), ...found.seen };
        writeChecked(next, now);
        if (cut) return;
        writeCheckedRepo(repo, now);
        changed += found.changed;
        failure ??= found.failure;
        if (controller.signal.aborted) return;
        setChecked(next);
      }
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
    void run(dueSkills(skills, readChecked(), Date.now(), readCheckedRepos()), false);
  }, [skills, run]);
  useEffect(() => () => {
    running.current?.abort();
    window.clearTimeout(noteTimer.current);
  }, []);

  const times = (skills ?? []).map((skill) => checked[skill.id]?.at ?? 0).filter(Boolean);
  return {
    checking,
    lastAt: times.length ? Math.max(...times) : null,
    note,
    unreachable: (id) => Boolean(checked[id]?.unreachable),
    check: () => {
      window.clearTimeout(noteTimer.current);
      const { due, waitMs } = manualCheck(skills ?? [], readCheckedRepos(), Date.now());
      if (waitMs > 0) {
        setNote(waitNote(waitMs));
        // The note goes once it is true no longer.
        noteTimer.current = window.setTimeout(() => setNote(null), waitMs);
        return;
      }
      void run(due, true);
    },
  };
}
