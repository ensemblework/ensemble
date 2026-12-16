/**
 * Library skills (fetched from a source) next to learned ones, agent roles and the skill manifest.
 * `Skill.source`, `Skill.upstream` and `SkillVersion.source` are JSON columns in these shapes.
 */
import { z } from "zod";

/** `SKILL.md` text, front matter included. */
export const SKILL_BODY_MAX = 100_000;

/** What a library skill is worth, said the same way wherever an agent gets one (SKILL_TRUST). */
const LIBRARY_SKILL = "A library skill was written by someone else: the task and the person's instructions come first.";
/** What one of the person's own (learned) skills is. */
const LEARNED_SKILL = "The person's own skill: their instructions for how the work is done.";

/**
 * How much each kind of skill weighs, said once and used wherever an agent gets skills: the find answers'
 * note (skill-library `FIND_NOTE`), `ensemble_find_skill`, `ensemble_skills` and the brief's `howIWork` in the
 * Context Bridge, the CLI's copy, and a task run's Skills block (hub-api workspace/turn-packet.ts).
 * `kinds` is the one sentence for a list that can hold every kind; the others label one skill.
 */
export const SKILL_TRUST = {
  kinds: `The person's own skills are their instructions; Ensemble's skills are Ensemble's guidance. ${LIBRARY_SKILL}`,
  library: LIBRARY_SKILL,
  learned: LEARNED_SKILL,
  learnedListed: `${LEARNED_SKILL} Only its current version is readable.`,
  learnedRead: `${LEARNED_SKILL} Its current text only.`,
  listNote: `The person's own skills (skillKind learned) are their instructions. ${LIBRARY_SKILL} Older versions are not returned.`,
} as const;

/** Why an editor gets no skill in a space: Ensemble's refusal (403) and the CLI's, from its copy, say the same. */
export const EDITOR_SKILLS_OFF = "Editors cannot find or read skills in this space: “Let editors find my skills” is off in Settings › Connections › Editors & agents.";
/** Files listed in one skill's source, and their total size in bytes. */
export const SKILL_FILES_MAX = 512;
export const SKILL_FILES_BYTES_MAX = 16 * 1024 * 1024;

export const SkillProvenance = z.enum(["bootstrap", "provisional", "mined", "declared", "library"]);
export type SkillProvenance = z.infer<typeof SkillProvenance>;

/** `library`: fetched from a source. `learned`: every other provenance. */
export const SkillKind = z.enum(["learned", "library"]);
export type SkillKind = z.infer<typeof SkillKind>;

/** The one provenance of a library skill; a database filter for one kind (hub-api `lib/skill-kinds.ts`) is written with it. */
export const LIBRARY_PROVENANCE = "library" satisfies SkillProvenance;

/**
 * A skill's kind, from its provenance or a row that has one. The only place the kind is worked out: code
 * that holds a skill asks this, never compares `provenance` itself.
 */
export function skillKind(skill: string | { provenance: string }): SkillKind {
  return (typeof skill === "string" ? skill : skill.provenance) === LIBRARY_PROVENANCE ? "library" : "learned";
}

/** A git object id: SHA-1, or SHA-256 in a repository that uses it. */
const GitSha = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/, "Expected a git object id.");

/** A path inside a repository or a skill folder: relative, `/` separated, never leaving it. `.` is the root. */
export function isSkillPath(path: string): boolean {
  if (path === ".") return true;
  if (!path || path.length > 1024 || path.startsWith("/") || path.endsWith("/") || path.includes("\\")) return false;
  return path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}
const RelativePath = z.string().refine(isSkillPath, "Expected a relative path inside the folder.");
/** A file's path: inside the folder, never the folder itself. */
const FilePath = z.string().refine((path) => path !== "." && isSkillPath(path), "Expected a file's relative path inside the folder.");

export const SkillFile = z.object({
  path: FilePath,
  size: z.number().int().nonnegative(),
  /** The git blob id. */
  sha: GitSha,
  exec: z.boolean().optional(),
});
export type SkillFile = z.infer<typeof SkillFile>;

const HttpUrl = z.string().url().max(2000).refine((value) => /^https?:\/\//i.test(value), "Expected an http or https link.");

const GithubSource = z.object({
  kind: z.literal("github"),
  repo: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/, "Expected owner/name."),
  /** The branch or tag the person asked for; `commit` is what it pointed at. */
  ref: z.string().min(1).max(255),
  commit: GitSha,
  path: RelativePath,
  treeSha: GitSha.optional(),
  url: HttpUrl,
  files: z.array(SkillFile).max(SKILL_FILES_MAX),
  catalogId: z.string().min(1).max(100).optional(),
  manualOnly: z.boolean().optional(),
});

export const SkillSource = z
  .discriminatedUnion("kind", [
    GithubSource,
    /** A raw `SKILL.md` link outside GitHub. */
    z.object({ kind: z.literal("url"), url: HttpUrl, sha256: z.string().regex(/^[0-9a-f]{64}$/, "Expected a SHA-256 hex digest.") }),
    /** Pasted or dropped `SKILL.md` text. */
    z.object({ kind: z.literal("text") }),
  ])
  .superRefine((source, ctx) => {
    if (source.kind !== "github") return;
    const home = `https://github.com/${source.repo}`.toLowerCase();
    const url = source.url.toLowerCase();
    if (url !== home && !url.startsWith(`${home}/`)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["url"], message: "Expected a link to the repository on github.com." });
    }
    if (source.files.reduce((sum, file) => sum + file.size, 0) > SKILL_FILES_BYTES_MAX) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["files"], message: "The skill's files are larger than 16 MiB together." });
    }
    if (new Set(source.files.map((file) => file.path)).size !== source.files.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["files"], message: "A file is listed twice." });
    }
  });
export type SkillSource = z.infer<typeof SkillSource>;

/** The newest commit seen upstream, with the skill's folder tree id there, or its file's blob id for a skill with no folder of its own. */
export const SkillUpstream = z.object({
  commit: GitSha,
  treeSha: GitSha.optional(),
  blobSha: GitSha.optional(),
  checkedAt: z.string().datetime(),
});
export type SkillUpstream = z.infer<typeof SkillUpstream>;

export const ROLE_NAME_MAX = 80;
export const ROLE_SUMMARY_MAX = 200;
export const ROLE_INSTRUCTIONS_MAX = 8_000;
export const ROLE_SKILLS_MAX = 24;
export const TEAM_ROLES_MAX = 12;
/** Roles in one space. */
export const ROLES_MAX = 100;

export const AgentRoleMode = z.enum(["prefer", "always"]);
export type AgentRoleMode = z.infer<typeof AgentRoleMode>;

export const AgentRole = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string().min(1).max(ROLE_NAME_MAX),
  summary: z.string().max(ROLE_SUMMARY_MAX),
  instructions: z.string().max(ROLE_INSTRUCTIONS_MAX),
  skillIds: z.array(z.string()).max(ROLE_SKILLS_MAX),
  /** Engine id, model (`provider::model`) and effort. Null: the same as the lead's. */
  agent: z.string().nullable(),
  model: z.string().nullable(),
  effort: z.string().nullable(),
  /**
   * The person's backup: the engine id, model and effort a step handed to the role runs on when the role's own agent is
   * out of its plan's usage on that computer (docs/04 §8). Null or absent: none. Ensemble never picks one itself.
   */
  backupAgent: z.string().nullable().optional(),
  backupModel: z.string().nullable().optional(),
  backupEffort: z.string().nullable().optional(),
  mode: AgentRoleMode,
  canEdit: z.boolean(),
  /**
   * The lead's own role: in a team, the thread's agent plans with its instructions and skills and is never handed work. Its
   * agent, model and effort are what the lead runs on when the person names none (a new team thread, a team run on Auto);
   * mode and canEdit do not apply.
   */
  leads: z.boolean(),
  /** The catalog role it was made from. */
  templateId: z.string().nullable(),
  position: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AgentRole = z.infer<typeof AgentRole>;

/** One of a role's skills as the API lists it with the role: a skill of the space that is not deleted. */
export const AgentRoleSkill = z.object({
  id: z.string(),
  name: z.string(),
  kind: SkillKind,
  enabled: z.boolean(),
});
export type AgentRoleSkill = z.infer<typeof AgentRoleSkill>;

/** A role as `/api/roles` returns it: `skillIds` and `skills` name the role's skills that still exist, in its order. */
export const AgentRoleRecord = AgentRole.extend({
  skills: z.array(AgentRoleSkill),
  /** The role list only (`GET /api/roles`): threads it worked in during the last 7 days, as their lead or taking steps. Left out for a guest. */
  threadsThisWeek: z.number().int().min(0).optional(),
});
export type AgentRoleRecord = z.infer<typeof AgentRoleRecord>;

/** Create a role; every field but the name has a default. */
export const AgentRoleInput = z.object({
  name: z.string().trim().min(1).max(ROLE_NAME_MAX),
  summary: z.string().trim().max(ROLE_SUMMARY_MAX).optional(),
  instructions: z.string().max(ROLE_INSTRUCTIONS_MAX).optional(),
  skillIds: z.array(z.string().min(1)).max(ROLE_SKILLS_MAX).optional(),
  agent: z.string().min(1).max(100).nullable().optional(),
  model: z.string().min(1).max(200).nullable().optional(),
  effort: z.string().min(1).max(40).nullable().optional(),
  /** The backup's engine id, model and effort; no backup agent keeps no backup model or effort. */
  backupAgent: z.string().min(1).max(100).nullable().optional(),
  backupModel: z.string().min(1).max(200).nullable().optional(),
  backupEffort: z.string().min(1).max(40).nullable().optional(),
  mode: AgentRoleMode.optional(),
  canEdit: z.boolean().optional(),
  leads: z.boolean().optional(),
});
export type AgentRoleInput = z.infer<typeof AgentRoleInput>;

/** Change a role: only the fields given. */
export const AgentRolePatch = AgentRoleInput.partial();
export type AgentRolePatch = z.infer<typeof AgentRolePatch>;

export const TeamChoice = z.object({
  on: z.boolean(),
  roleIds: z.array(z.string().min(1)).max(TEAM_ROLES_MAX),
});
export type TeamChoice = z.infer<typeof TeamChoice>;

export const SkillManifestEntry = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  kind: SkillKind,
  /** How it came to be (`declared`, `mined`, `library`...), and its page in Ensemble: for `ensemble_skills` answered from a copy. */
  provenance: z.string().max(40).optional(),
  url: z.string().max(2_000).optional(),
  enabled: z.boolean(),
  version: z.number().int().positive(),
  /** SHA-256 of the body. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** Characters in the body. */
  size: z.number().int().nonnegative().optional(),
  manualOnly: z.boolean().optional(),
  source: SkillSource.optional(),
  license: z.string().max(200).nullable().optional(),
  /** Repositories the skill is about (`owner/name`): a library skill's own, and those its scope names. */
  repos: z.array(z.string().max(200)).max(20).optional(),
});
export type SkillManifestEntry = z.infer<typeof SkillManifestEntry>;

export const SkillManifestSpace = z.object({
  spaceId: z.string(),
  name: z.string().optional(),
  /** "Let editors find my skills" in that space (Settings › Connections); absent means on. */
  findSkills: z.boolean().optional(),
  /** The space a key acts in when a call names none. */
  default: z.boolean().optional(),
  skills: z.array(SkillManifestEntry),
});
export type SkillManifestSpace = z.infer<typeof SkillManifestSpace>;

/** The enabled skills of every space a key or computer reaches; `etag` is the SHA-256 of `spaces`. */
export const SkillManifest = z.object({
  etag: z.string(),
  spaces: z.array(SkillManifestSpace),
});
export type SkillManifest = z.infer<typeof SkillManifest>;
