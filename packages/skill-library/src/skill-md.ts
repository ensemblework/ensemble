/**
 * A SKILL.md read leniently, as the Agent Skills client guide asks: a BOM is fine, front matter only
 * when line 1 is `---`, YAML only (never a JS engine), a value with ": " in it read as text, the
 * folder's name when `name` is missing, and a skip with a reason only when there is no description or
 * the YAML cannot be read at all. Front matter over 16,384 characters, or with a line over 4,000, is
 * refused before it is read: what agents read there is short, and the text comes from anywhere.
 */
import { isMap, parseYamlMap, yamlText, type YamlMap, type YamlValue } from "./yaml.js";

export type { YamlMap, YamlValue } from "./yaml.js";

/** A name as agents want it: lower-case words joined by hyphens, at most 64 characters. */
export const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME_MAX = 64;
const DESCRIPTION_MAX = 1024;
const LONG_LINES = 500;
export const FRONT_MATTER_MAX = 16_384;
export const FRONT_MATTER_LINE_MAX = 4_000;

/**
 * The front matter keys an agent's skill folder gets (`skillMdForFolder`): what the skill is, its
 * licence and how it may be invoked. Every other key is left out; `allowed-tools` too, since a skill
 * written elsewhere never pre-approves tools.
 */
export const AGENT_KEYS: readonly string[] = ["name", "description", "license", "compatibility", "metadata", "disable-model-invocation", "user-invocable", "argument-hint", "when_to_use"];

/**
 * Keys (in `keyForm`) that make an agent run something, run differently or skip a question (Claude
 * Code runs a skill's `hooks` and applies its `allowed-tools`). Never written into an agent's folder;
 * flagged in the preview, `allowed-tools` with the tools it names (flags.ts).
 */
export const EXECUTABLE_KEYS: Readonly<Record<string, string>> = {
  allowedtools: "Pre-approves tools",
  hooks: "Asks to run commands as the agent works",
  shell: "Asks for the shell its commands run in",
  context: "Asks to run in a context of its own",
  agent: "Asks for another agent to run it",
  model: "Asks for a model of its own",
  effort: "Asks for a thinking effort of its own",
  paths: "Asks to load itself for some files",
  arguments: "Names the arguments its text takes",
  disallowedtools: "Asks to turn off tools while it runs",
  background: "Asks to run in the background",
};

/** A key compared whatever its case, hyphens or underscores (`allowed-tools`, `allowedTools`, `Allowed_Tools`). */
export const keyForm = (key: string) => key.toLowerCase().replace(/[-_\s]/g, "");

/** The value of `key` in any of its forms. */
function field(map: YamlMap, key: string): YamlValue | undefined {
  if (Object.hasOwn(map, key)) return map[key];
  const want = keyForm(key);
  const found = Object.keys(map).find((name) => keyForm(name) === want);
  return found === undefined ? undefined : map[found];
}

export type ParsedSkillMd = {
  ok: true;
  /** The name to show: the front matter's, else the folder's. */
  name: string;
  /** `name` as agents want it (`SKILL_NAME`). */
  slug: string;
  description: string;
  /** The front matter's licence as written (an SPDX id, or words that point to a file). */
  license: string | null;
  /** The file `license` points to (`LICENSE.txt`), relative to the skill's folder. */
  licenseFile: string | null;
  allowedTools: string[];
  /** Front matter keys that make an agent run something, run differently or skip a question (`EXECUTABLE_KEYS`): never written for an agent. */
  leftOut: string[];
  compatibility: string | null;
  metadata: YamlMap;
  /** The agent never loads it by itself (`disable-model-invocation: true`, Codex's `allow_implicit_invocation: false`). */
  manualOnly: boolean;
  /** `metadata.internal`: its authors hide it from listings. */
  internal: boolean;
  /** Codex's display name and short description (`agents/openai.yaml`), when given. */
  display: { name: string | null; description: string | null };
  /** Every front matter key, as read. */
  frontMatter: YamlMap;
  /** The text after the front matter. */
  body: string;
  warnings: string[];
};

export type SkippedSkillMd = { ok: false; reason: string; warnings: string[] };

const text = (value: YamlValue | undefined): string | null => {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
};

/** `name` made into `SKILL_NAME`, or "" when nothing of it is left. */
export function skillSlug(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, NAME_MAX)
    .replace(/-+$/, "");
}

type FrontMatter = { yaml: string; body: string; line: number } | { error: string } | null;

/** The front matter block and the text after it; null when line 1 is not `---`. */
function splitFrontMatter(source: string): FrontMatter {
  const firstEnd = source.indexOf("\n");
  if (firstEnd < 0 || !source.startsWith("---")) return null;
  const marker = source.slice(3, firstEnd).trim();
  if (/\s/.test(marker)) return null;
  if (marker && !/^ya?ml$/i.test(marker)) return { error: `The front matter is marked ${marker.slice(0, 20)}, not YAML.` };
  const close = /^(?:---|\.\.\.)[ \t]*$/m;
  const rest = source.slice(firstEnd + 1);
  const end = close.exec(rest);
  if (!end) return { error: "The front matter has no closing --- line." };
  const after = rest.slice(end.index + end[0].length).replace(/^\n/, "");
  return { yaml: rest.slice(0, end.index).replace(/\n$/, ""), body: after, line: 2 };
}

/** A text's front matter block (its YAML) and the text after it; null when it has none it can read. */
export function frontMatterOf(source: string): { yaml: string; body: string } | null {
  const split = splitFrontMatter(source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"));
  return split && !("error" in split) ? split : null;
}

/**
 * Reads front matter YAML once (a value with ": " in it is read as text, with a warning), or says why
 * it cannot: too long, or not YAML. `keyLines` gives each top-level key's line in `source`.
 */
export function readYaml(source: string, firstLine = 1): { map: YamlMap; warnings: string[]; keyLines: Record<string, number> } | { error: string; tooLong?: true } {
  if (source.length > FRONT_MATTER_MAX) return { error: `is over ${FRONT_MATTER_MAX.toLocaleString("en-US")} characters`, tooLong: true };
  let start = 0;
  for (let line = firstLine; start <= source.length; line += 1) {
    const end = source.indexOf("\n", start);
    if ((end < 0 ? source.length : end) - start > FRONT_MATTER_LINE_MAX) return { error: `has a line over ${FRONT_MATTER_LINE_MAX.toLocaleString("en-US")} characters (line ${line})`, tooLong: true };
    if (end < 0) break;
    start = end + 1;
  }
  try {
    return parseYamlMap(source);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

export type FrontMatterRead = { map: YamlMap; warnings: string[]; keyLines: Record<string, number>; bodyLine: number };

/**
 * A SKILL.md's front matter read: its keys, warnings, the line (1-based, in the whole text) of each
 * top-level key and of the first body line. Null when it has none or it cannot be read.
 */
export function readFrontMatter(source: string): FrontMatterRead | null {
  const split = frontMatterOf(source);
  if (!split) return null;
  const read = readYaml(split.yaml);
  if ("error" in read) return null;
  const keyLines = Object.fromEntries(Object.entries(read.keyLines).map(([key, line]) => [key, line + 1]));
  return { ...read, keyLines, bodyLine: (split.yaml ? split.yaml.split("\n").length : 0) + 3 };
}

/** `allowed-tools` as a list: a list, or one string split on spaces and commas outside parentheses. */
export function toolList(value: YamlValue | undefined): string[] {
  if (Array.isArray(value)) return value.map((item) => text(item)?.trim() ?? "").filter(Boolean);
  const raw = text(value);
  if (!raw) return [];
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of raw) {
    if (char === "(") depth += 1;
    if (char === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && (char === "," || /\s/.test(char))) {
      if (current.trim()) out.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

const truthy = (value: YamlValue | undefined) => value === true || value === "true" || value === "1" || value === 1;
const falsy = (value: YamlValue | undefined) => value === false || value === "false" || value === "0" || value === 0;

/** How much of a skill's text `manualOnlyIn` reads: its front matter (at most `FRONT_MATTER_MAX`) ends within it. */
export const MANUAL_ONLY_HEAD = 20_000;

/**
 * Whether a skill's own front matter says an agent never loads it by itself, whatever its source:
 * `disable-model-invocation: true` (in any key form), or Codex's `allow_implicit_invocation: false` (at the
 * top or under `policy`). Read from the first `MANUAL_ONLY_HEAD` characters, so Ensemble decides it from the
 * start of a stored body as the computer does from the whole file. A GitHub source's `agents/openai.yaml`
 * says it in `SkillSource.manualOnly` instead.
 */
export function manualOnlyIn(text: string): boolean {
  const head = text.slice(0, MANUAL_ONLY_HEAD);
  // A longer text: whole lines only, so a line cut short is never taken for the closing ---.
  const split = frontMatterOf(head.length < text.length ? head.slice(0, head.lastIndexOf("\n") + 1) : head);
  const read = split ? readYaml(split.yaml) : null;
  if (!read || "error" in read) return false;
  const policy = field(read.map, "policy");
  return truthy(field(read.map, "disable-model-invocation")) || falsy(field(read.map, "allow_implicit_invocation")) || (isMap(policy) && falsy(field(policy, "allow_implicit_invocation")));
}

/** A file a licence string points to: `LICENSE`, `LICENSE.txt`, "Complete terms in LICENSE.txt". */
export function licenseFileIn(license: string): string | null {
  if (license.length > 300) return null;
  const match = /(?:^|[\s(:"'`])((?:[\w.-]+\/)*(?:LICEN[CS]E|COPYING)(?:[.-][\w.-]*)?)(?=$|[\s).,"'`])/i.exec(license);
  return match ? match[1]!.replace(/\.$/, "").replace(/^\.\//, "") : null;
}

/**
 * One SKILL.md. `folderName` is the folder it is in (its name when the front matter has none);
 * `openaiYaml` is the folder's `agents/openai.yaml` (Codex's display text and manual-only policy).
 */
export function parseSkillMd(source: string, folderName?: string, options: { openaiYaml?: string } = {}): ParsedSkillMd | SkippedSkillMd {
  const normalized = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const split = splitFrontMatter(normalized);
  if (!split) return { ok: false, reason: "It has no front matter: a SKILL.md starts with its name and description between --- lines.", warnings: [] };
  if ("error" in split) return { ok: false, reason: split.error, warnings: [] };
  const read = readYaml(split.yaml, 2);
  if ("error" in read) return { ok: false, reason: "tooLong" in read ? `Its front matter ${read.error}.` : `Its front matter is not valid YAML: ${read.error}.`, warnings: [] };
  const fields = read.map;
  const warnings = [...read.warnings];

  const description = text(fields.description)?.trim() ?? "";
  if (!description) return { ok: false, reason: "It has no description, so agents would not know when to use it.", warnings };
  if (description.length > DESCRIPTION_MAX) warnings.push(`The description has ${description.length} characters; agents read up to ${DESCRIPTION_MAX}.`);

  const given = text(fields.name)?.trim() ?? "";
  const folder = folderName?.trim() ?? "";
  const name = given || folder;
  if (!name) return { ok: false, reason: "It has no name, and no folder to name it after.", warnings };
  if (!given) warnings.push(`It has no name; it is named after its folder, “${folder}”.`);
  const slug = skillSlug(name) || skillSlug(folder) || "skill";
  if (given && (!SKILL_NAME.test(given) || given.length > NAME_MAX)) warnings.push(`Its name “${given}” is not lower-case words joined by hyphens; agents get “${slug}”.`);
  if (given && folder && given !== folder && skillSlug(given) !== skillSlug(folder)) warnings.push(`Its name “${given}” is not its folder's name, “${folder}”.`);

  const license = text(fields.license)?.trim() || null;
  const metadata = isMap(fields.metadata) ? fields.metadata : {};
  if (fields.metadata !== undefined && fields.metadata !== null && !isMap(fields.metadata)) warnings.push("Its metadata is not a map of keys; it is left out.");
  const compatibility = text(fields.compatibility)?.trim() || null;

  const display: ParsedSkillMd["display"] = { name: null, description: null };
  let manualOnly = truthy(field(fields, "disable-model-invocation"));
  if (options.openaiYaml) {
    const codex = readYaml(options.openaiYaml.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"));
    if ("error" in codex) warnings.push(`agents/openai.yaml could not be read: ${codex.error}.`);
    else {
      const ui = isMap(codex.map.interface) ? codex.map.interface : {};
      const policy = isMap(codex.map.policy) ? codex.map.policy : {};
      display.name = text(ui.display_name)?.trim() || null;
      display.description = text(ui.short_description)?.trim() || null;
      if (falsy(policy.allow_implicit_invocation)) manualOnly = true;
    }
  }

  const body = split.body;
  if (!body.trim()) warnings.push("It has no instructions after its front matter.");
  const lines = body.split("\n").length;
  if (lines > LONG_LINES) warnings.push(`It is ${lines} lines long; agents work best with under ${LONG_LINES}.`);

  return {
    ok: true,
    name,
    slug,
    description,
    license,
    licenseFile: license ? licenseFileIn(license) : null,
    allowedTools: toolList(field(fields, "allowed-tools")),
    leftOut: Object.keys(fields).filter((key) => Object.hasOwn(EXECUTABLE_KEYS, keyForm(key))),
    compatibility,
    metadata,
    manualOnly,
    internal: truthy(metadata.internal),
    display,
    frontMatter: fields,
    body,
    warnings,
  };
}

/**
 * The SKILL.md to put in a folder named `name`: the skill's own front matter cut to `AGENT_KEYS` (never
 * `hooks`, `allowed-tools` or another key that runs something), `name` set to the folder's, the
 * description on one line (at most 1,024 characters, what every agent accepts),
 * `disable-model-invocation: true` for a skill run only by hand (in any key form, or `manualOnly`:
 * Codex's `agents/openai.yaml` says so) and `metadata` extended with `extra`. Null when `source` has
 * no front matter to keep.
 */
export function skillMdForFolder(source: string, name: string, extra: Record<string, string>, options: { manualOnly?: boolean } = {}): string | null {
  const parsed = parseSkillMd(source, name);
  if (!parsed.ok) return null;
  const kept = Object.fromEntries(Object.entries(parsed.frontMatter).filter(([key]) => AGENT_KEYS.includes(key) && key !== "name" && key !== "description" && key !== "metadata"));
  const fields: YamlMap = {
    description: parsed.description.replace(/\s+/g, " ").trim().slice(0, DESCRIPTION_MAX),
    ...kept,
    ...(parsed.manualOnly || options.manualOnly ? { "disable-model-invocation": true } : {}),
    metadata: { ...parsed.metadata, ...extra },
  };
  // A folder name plain, as agents' own skills write it.
  return ["---", `name: ${SKILL_NAME.test(name) && /[a-z]/.test(name) ? name : JSON.stringify(name)}`, yamlText(fields), "---", "", parsed.body.trim(), ""].join("\n");
}
