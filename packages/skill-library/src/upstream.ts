/**
 * Whether a library skill has a newer version upstream, from what is stored on it. Kept apart from
 * `import.ts` (and its readers) so a list of skills can tell without loading them.
 */
import type { SkillFile, SkillSource, SkillUpstream } from "@ensemble/shared-types";
import { reviewedCommit } from "./catalog.js";

type GithubSource = Extract<SkillSource, { kind: "github" }>;

/** A skill read from one file that is not a SKILL.md (a single-file import): that file's name. */
export function singleFileOf(source: GithubSource): string | undefined {
  return source.files.length === 1 && source.files[0]!.path.toLowerCase() !== "skill.md" ? source.files[0]!.path : undefined;
}

/** The file a GitHub skill's text is: its SKILL.md, or the one file it was read from. */
export function skillFileOf(source: GithubSource): SkillFile | undefined {
  return source.files.find((file) => file.path.toLowerCase() === "skill.md") ?? (singleFileOf(source) ? source.files[0] : undefined);
}

/**
 * True when a library skill's source has a newer version upstream than the one it holds: its folder's
 * tree id differs, or (a skill with no folder of its own) its file's blob id. A newer commit that names
 * neither (the skill is gone there) counts as newer: the review then says it moved. A skill added from the
 * catalog counts only the commit Ensemble reviewed for it (`reviewedCommit`).
 */
export function updateAvailable(source: SkillSource | null | undefined, upstream: SkillUpstream | null | undefined): boolean {
  if (source?.kind !== "github" || !upstream || upstream.commit === source.commit) return false;
  const reviewed = reviewedCommit(source);
  if (reviewed !== undefined && upstream.commit !== reviewed) return false;
  if (source.treeSha && upstream.treeSha) return source.treeSha !== upstream.treeSha;
  const own = skillFileOf(source);
  if (!source.treeSha && own && upstream.blobSha) return own.sha !== upstream.blobSha;
  return true;
}
