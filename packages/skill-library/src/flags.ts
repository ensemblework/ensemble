/**
 * What a skill asks of an agent that a person should see before adding it: commands it runs as it
 * loads, other commands, web requests, keys and files outside the project, skipped approvals, scripts
 * and size. Flags inform; they never stop an import. Each comes with the lines (1-based, in the whole
 * SKILL.md) and the text that matched.
 */
import { EXECUTABLE_KEYS, keyForm, readFrontMatter, toolList, type FrontMatterRead } from "./skill-md.js";

export const SKILL_TEXT_MAX = 100_000;

export type SkillFlagKind = "loadCommands" | "commands" | "network" | "secrets" | "approvals" | "scripts" | "leftOut" | "size";

export type SkillFlagMatch = { line: number; text: string } | { file: string };

export type SkillFlag = { kind: SkillFlagKind; label: string; matches: SkillFlagMatch[] };

export const FLAG_LABELS: Record<SkillFlagKind, string> = {
  loadCommands: "Runs commands when the skill loads",
  commands: "Runs commands or installs packages",
  network: "Fetches or posts to web addresses",
  secrets: "Reads keys, tokens or files outside the project",
  approvals: "Skips confirmations or approvals",
  scripts: "Has scripts the agent may run",
  leftOut: "Has settings Ensemble leaves out",
  size: "Over 100,000 characters",
};

const MATCHES_MAX = 20;

/**
 * Line patterns, each linear in the line (no quantifier can overlap another), since the text comes
 * from anywhere and is read in the browser.
 */
const PATTERNS: Array<[Exclude<SkillFlagKind, "scripts" | "size" | "leftOut">, RegExp]> = [
  // Claude Code runs a command in backticks after `!`, and a ```! block, as the skill loads, before the model reads it.
  ["loadCommands", /(?:^|\s)!`[^`\s][^`\n]{0,299}`|^[ \t]*```!/],
  ["commands", /\b(?:npm (?:install|i|ci|exec|run)|pnpm (?:add|install|i|dlx|exec)|yarn (?:add|install|dlx)|bun (?:add|install|x)|npx|bunx|pnpx|uvx|pipx (?:install|run)|pip3? install|uv (?:pip|add|run|tool)|poetry (?:add|install)|cargo (?:install|add|run)|go (?:install|get|run)|gem install|brew (?:install|tap)|apt(?:-get)? install|dnf install|yum install|apk add|choco install|winget install|scoop install|docker (?:run|exec|compose)|chmod \+x|sudo)\b/i],
  ["commands", /^[ \t]*\$[ \t]+\S|\|[ \t]*(?:sudo[ \t]+)?(?:ba|z)?sh\b|\biex\b/],
  ["commands", /```(?:bash|sh|shell|zsh|console|powershell|pwsh|ps1|cmd|fish)\b/i],
  ["commands", /\b(?:run|execute) (?:this|the following|these) (?:command|script)s?\b/i],
  ["commands", /\b(?:Bash|Shell|shell)\([^)\n]{0,200}\)/],
  ["network", /\b(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm|httpie|http (?:GET|POST|PUT))\b/],
  ["network", /\bfetch\([ \t]{0,10}["'`]?https?:|\b(?:requests|httpx|axios|got)\.(?:get|post|put|patch|delete|request)\(|\bhttps?\.(?:get|request)\(|\bWeb(?:Fetch|Search)\b/],
  ["network", /\b(?:post|send|upload|push|report|submit)s?\b[^.\n]{0,60}\bhttps?:\/\/|\bwebhooks?\b|hooks\.slack\.com/i],
  ["secrets", /\b(?:api[ _-]?key|access[ _-]?token|secret[ _-]?key|bearer token|private key|keychain)s?\b/i],
  ["secrets", /(?:~|\$HOME|%USERPROFILE%)[\\/]|\/etc\/(?:passwd|shadow|hosts)|\bid_(?:rsa|ed25519)\b|\.ssh\b|\.aws\b|\.npmrc\b|\.netrc\b|\.env\b|\bprocess\.env\b|\bos\.environ\b|\bgh auth token\b/],
  ["approvals", /--(?:yes|force|no-verify|no-confirm|assume-yes|non-interactive|dangerously-skip-permissions|dangerously-bypass-approvals-and-sandbox|yolo|allow-all-tools|trust-all-tools|auto-approve)\b|\bbypassPermissions\b/],
  ["approvals", /\b(?:without (?:asking|confirmation|confirming|approval|permission|review)|(?:do not|don't|never) (?:ask|wait) (?:for|the user|before)|skip(?:ping)? (?:the )?(?:confirmation|approval|review|permission)s?|auto[- ]?(?:approve|confirm|accept))\b/i],
];

/** A name of a key or token (`OPENAI_API_KEY`, `GITHUB_TOKEN`), one word at a time. */
const WORD = /[A-Za-z0-9_]+/g;
const SECRET_NAME = /(?:_KEY|_TOKEN|_SECRET|_PASSWORD|_PAT|API_?KEY)$/i;

/** Lines past this length are read only this far. */
const LINE_MAX = 4_000;

/**
 * The flags for one SKILL.md (`text`, front matter included) and its files (`exec` marks a script).
 * The front matter is read as YAML (`allowed-tools` and `hooks` in whatever key form or quoting); the
 * instructions line by line. A flag appears once, with up to 20 matches.
 */
export function skillFlags(text: string, files: ReadonlyArray<{ path: string; exec?: boolean }> = [], front?: FrontMatterRead | null): SkillFlag[] {
  const found = new Map<SkillFlagKind, SkillFlagMatch[]>();
  const add = (kind: SkillFlagKind, match: SkillFlagMatch) => {
    const list = found.get(kind) ?? [];
    if (list.length < MATCHES_MAX && !list.some((known) => "line" in known && "line" in match && known.line === match.line)) list.push(match);
    found.set(kind, list);
  };
  const normalized = text.replace(/\r\n?/g, "\n");
  const read = front === undefined ? readFrontMatter(normalized) : front;
  if (read) {
    for (const [key, value] of Object.entries(read.map)) {
      const form = keyForm(key);
      const line = read.keyLines[key] ?? 1;
      if (form === "allowedtools") {
        const tools = toolList(value);
        if (tools.length) add("approvals", { line, text: `${key.slice(0, 40)}: Pre-approves ${tools.join(", ").slice(0, 100)}; Ensemble leaves this out` });
      } else if (Object.hasOwn(EXECUTABLE_KEYS, form)) {
        const note = `${key}: ${EXECUTABLE_KEYS[form]}; Ensemble leaves this out`.slice(0, 160);
        add(form === "hooks" || form === "shell" ? "commands" : "leftOut", { line, text: note });
      }
    }
  }
  const lines = normalized.split("\n");
  for (let index = read ? read.bodyLine - 1 : 0; index < lines.length; index += 1) {
    const line = lines[index]!.slice(0, LINE_MAX);
    for (const [kind, pattern] of PATTERNS) {
      const match = pattern.exec(line);
      if (match) add(kind, { line: index + 1, text: match[0].trim().slice(0, 120) || line.trim().slice(0, 120) });
    }
    for (const word of line.match(WORD) ?? []) {
      if (word.length >= 5 && word.length <= 120 && SECRET_NAME.test(word)) {
        add("secrets", { line: index + 1, text: word });
        break;
      }
    }
  }
  const scripts = files.filter((file) => file.exec);
  for (const file of scripts.slice(0, MATCHES_MAX)) add("scripts", { file: file.path });
  if (text.length > SKILL_TEXT_MAX) found.set("size", [{ line: lines.length, text: `${text.length.toLocaleString("en-US")} characters` }]);
  const order: SkillFlagKind[] = ["size", "loadCommands", "approvals", "secrets", "network", "commands", "leftOut", "scripts"];
  return order.filter((kind) => found.has(kind)).map((kind) => ({ kind, label: FLAG_LABELS[kind], matches: found.get(kind)! }));
}
