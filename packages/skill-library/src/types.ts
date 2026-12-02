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
  /** `path` is the skill's folder in `repo`; `.` is the repository root. `commit` is the reviewed one `ref` pointed at. */
  source: { repo: string; path: string; ref: string; commit?: string };
  /** SPDX expression; null when the source states none. */
  license: string | null;
  popularity?: { stars: number; installs: number };
  hasScripts: boolean;
  /** Files in the skill's folder (a root skill: its own files only), at `source.commit`. */
  fileCount?: number;
};

/** A template role: what it does and the catalog skills it starts with. */
export type CatalogRole = { id: string; name: string; summary: string; skills: string[] };

export type Catalog = {
  version: number;
  generatedAt: string;
  categories: CatalogCategory[];
  skills: CatalogSkill[];
  roles: CatalogRole[];
};
