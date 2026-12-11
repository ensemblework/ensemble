/** One section file as the generator stores it (scripts/generate.mjs). */
export type GeneratedSection = {
  /** The folder under sections/: `constitution` (every surface) or the surface that owns it. */
  folder: string;
  /** The text sent to the model: notes for people removed, trimmed. */
  text: string;
  /** The {{variables}} the text uses. */
  vars: readonly string[];
  /** SHA-256 of `text`, hex. */
  sha256: string;
};

/** Who reads one of Ensemble's skills: Ensemble Node, the Hub assistant, the agents Ensemble starts or serves (`metadata.audience`). */
export type SkillAudience = "node" | "assistant" | "agent";

/** One of Ensemble's skills (skills/<name>/SKILL.md at the repository root) as the generator stores it. */
export type BundledSkill = {
  /** The folder's name: lower-case words joined by hyphens. */
  name: string;
  /** When to use it, starting "Use when", at most 500 characters. */
  description: string;
  license: string;
  /** `metadata.priority`: p0 for the process skills (they lead others the request fits as well), else p1 or p2. */
  priority: string;
  /** `metadata.keywords`: words and phrases in a request that call for it. */
  keywords: readonly string[];
  /** `metadata.tools`: it is offered only when a turn has one of these tools; empty when it needs none. */
  tools: readonly string[];
  /** `metadata.audience`: who reads it. A node's pool is the skills whose audience has `node`. */
  audience: readonly SkillAudience[];
  /** Every metadata field as written. */
  metadata: Readonly<Record<string, string>>;
  /** The instructions after the frontmatter, notes for people removed. */
  body: string;
  /**
   * Its references/*.md files (`references/dsl.md`), notes for people removed; the Hub assistant's guides (the
   * `ensemble` skill's references with routing frontmatter) as written, with their routing compiled (`guide`). A
   * node's skills have none.
   */
  references: readonly BundledReference[];
  /** SHA-256 of the frontmatter fields, the body and the references, hex. */
  sha256: string;
};

/** One of a skill's references/*.md files. */
export type BundledReference = {
  path: string;
  text: string;
  /** For one of the Hub assistant's guides (a reference with routing frontmatter): its routing and steps. */
  guide?: GuideRouting;
};

/** A guide's routing frontmatter and its steps (assistant/skills/index.ts turns it into a `Playbook`). */
export type GuideRouting = {
  /** The name hub_how_to takes: its file's name. */
  name: string;
  title: string;
  /** One line for hub_how_to's index: what requests it covers. */
  when: string;
  /** Tools its steps call. */
  tools: readonly string[];
  /** Tools a build must have for it to be offered. */
  requires: readonly string[];
  /** Every connected-app tool while it is in play. */
  appTools: boolean;
  /** The optional module it needs. */
  module?: string;
  /** Words that preload it: a regular expression's source, read case-insensitively. */
  match?: string;
  /** Open pages that preload it. */
  paths: readonly string[];
  /** Mention kinds that preload it. */
  mentions: readonly string[];
  /** Skills of the registry whose instructions follow its steps (`diagrams`), or one of their references (`diagrams/dsl`). */
  include: readonly string[];
  /** Where its steps start in the reference's text, after the frontmatter (they are that rest, trimmed). */
  bodyFrom: number;
};
