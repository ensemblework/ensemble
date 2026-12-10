import type { AgentRoleMode } from "@ensemble/shared-types";

export type {
  AgentRole,
  AgentRoleInput,
  AgentRoleMode,
  AgentRolePatch,
  SkillFile,
  SkillKind,
  SkillManifest,
  SkillManifestEntry,
  SkillManifestSpace,
  SkillProvenance,
  SkillSource,
  SkillUpstream,
  TeamChoice,
} from "@ensemble/shared-types";

export type CatalogCategory = { id: string; label: string };

export type CatalogSkill = {
  id: string;
  name: string;
  description: string;
  category: string;
  /**
   * `path` is the skill's folder in `repo`; `.` is the repository root. `commit` is the reviewed one `ref` pointed at;
   * `earlier`, the commits this entry was pinned to before, oldest first (a skill added at one is offered `commit`).
   */
  source: { repo: string; path: string; ref: string; commit?: string; earlier?: string[] };
  /** SPDX expression; null when the source states none. */
  license: string | null;
  popularity?: { stars: number; installs: number };
  hasScripts: boolean;
  /** Files in the skill's folder (a root skill: its own files only), at `source.commit`. */
  fileCount?: number;
};

/** The model a role needs, as a hint for choosing its agent and model: mechanical work, everyday work, or judgement. */
export type RoleTier = "cheap" | "standard" | "strong";

/**
 * A template role: what it does, its instructions, how the lead hands work to it, whether it may change
 * files, whether it is the lead's own role, the catalog skills it starts with and the model tier it needs.
 */
export type CatalogRole = {
  id: string;
  name: string;
  summary: string;
  instructions: string;
  mode: AgentRoleMode;
  canEdit: boolean;
  /** The lead's own role (the Orchestrator): the thread's agent plans with it and is never handed work. */
  leads: boolean;
  tier: RoleTier;
  skills: string[];
};

export type Catalog = {
  version: number;
  generatedAt: string;
  categories: CatalogCategory[];
  skills: CatalogSkill[];
  roles: CatalogRole[];
};
