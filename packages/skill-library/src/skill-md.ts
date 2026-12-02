/**
 * A SKILL.md read leniently, as the Agent Skills client guide asks: a BOM is fine, front matter only
 * when line 1 is `---`, YAML only (never a JS engine), one retry that reads a value with ": " in it as
 * text, the folder's name when `name` is missing, and a skip with a reason only when there is no
 * description or the YAML cannot be read at all.
 */
import { isMap, parseYamlMap, YamlError, yamlText, type YamlMap, type YamlValue } from "./yaml.js";

export type { YamlMap, YamlValue } from "./yaml.js";

/** A name as agents want it: lower-case words joined by hyphens, at most 64 characters. */
export const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME_MAX = 64;
const DESCRIPTION_MAX = 1024;
const LONG_LINES = 500;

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
  const open = /^---[ \t]*(\S*)[ \t]*\n/.exec(source);
  if (!open) return null;
  if (open[1] && !/^ya?ml$/i.test(open[1])) return { error: `The front matter is marked ${open[1]}, not YAML.` };
  const close = /^(?:---|\.\.\.)[ \t]*$/m;
  const rest = source.slice(open[0].length);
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

/** Reads a YAML map strictly, then once more reading a value with ": " in it as text. */
export function readYaml(source: string): { map: YamlMap; warnings: string[] } | { error: string } {
  try {
    return parseYamlMap(source);
  } catch (strict) {
    try {
      const read = parseYamlMap(source, { lenient: true });
      const line = strict instanceof YamlError ? ` (line ${strict.line})` : "";
      return { map: read.map, warnings: [...read.warnings, `Read a front matter value with “: ” in it as text${line}.`] };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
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

/** A file a licence string points to: `LICENSE`, `LICENSE.txt`, "Complete terms in LICENSE.txt". */
export function licenseFileIn(license: string): string | null {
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
  const read = readYaml(split.yaml);
  if ("error" in read) return { ok: false, reason: `Its front matter is not valid YAML: ${read.error}.`, warnings: [] };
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
  let manualOnly = truthy(fields["disable-model-invocation"]);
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
    allowedTools: toolList(fields["allowed-tools"]),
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
 * The SKILL.md to put in a folder named `name`: the skill's own front matter with `name` set to the
 * folder's, the description on one line (at most 1,024 characters, what every agent accepts) and
 * `metadata` extended with `extra`. Null when `source` has no front matter to keep.
 */
export function skillMdForFolder(source: string, name: string, extra: Record<string, string>): string | null {
  const parsed = parseSkillMd(source, name);
  if (!parsed.ok) return null;
  const { name: _name, description: _description, metadata: _metadata, ...rest } = parsed.frontMatter;
  const fields: YamlMap = {
    description: parsed.description.replace(/\s+/g, " ").trim().slice(0, DESCRIPTION_MAX),
    ...rest,
    metadata: { ...parsed.metadata, ...extra },
  };
  // A folder name plain, as agents' own skills write it.
  return ["---", `name: ${SKILL_NAME.test(name) && /[a-z]/.test(name) ? name : JSON.stringify(name)}`, yamlText(fields), "---", "", parsed.body.trim(), ""].join("\n");
}
