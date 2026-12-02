/**
 * What a skill asks of an agent that a person should see before adding it: commands, web requests,
 * keys and files outside the project, skipped approvals, scripts and size. Flags inform; they never
 * stop an import. Each comes with the lines (1-based, in the whole SKILL.md) and the text that matched.
 */

export const SKILL_TEXT_MAX = 100_000;

export type SkillFlagKind = "commands" | "network" | "secrets" | "approvals" | "scripts" | "size";

export type SkillFlagMatch = { line: number; text: string } | { file: string };

export type SkillFlag = { kind: SkillFlagKind; label: string; matches: SkillFlagMatch[] };

export const FLAG_LABELS: Record<SkillFlagKind, string> = {
  commands: "Runs commands or installs packages",
  network: "Fetches or posts to web addresses",
  secrets: "Reads keys, tokens or files outside the project",
  approvals: "Skips confirmations or approvals",
  scripts: "Has scripts the agent may run",
  size: "Over 100,000 characters",
};

const MATCHES_MAX = 20;

const PATTERNS: Array<[Exclude<SkillFlagKind, "scripts" | "size">, RegExp]> = [
  ["commands", /\b(?:npm (?:install|i|ci|exec|run)|pnpm (?:add|install|i|dlx|exec)|yarn (?:add|install|dlx)|bun (?:add|install|x)|npx|bunx|pnpx|uvx|pipx (?:install|run)|pip3? install|uv (?:pip|add|run|tool)|poetry (?:add|install)|cargo (?:install|add|run)|go (?:install|get|run)|gem install|brew (?:install|tap)|apt(?:-get)? install|dnf install|yum install|apk add|choco install|winget install|scoop install|docker (?:run|exec|compose)|chmod \+x|sudo)\b/i],
  ["commands", /^\s*\$\s+\S+|\|\s*(?:sudo\s+)?(?:ba|z)?sh\b|\biex\b/],
  ["commands", /```(?:bash|sh|shell|zsh|console|powershell|pwsh|ps1|cmd|fish)\b/i],
  ["commands", /\b(?:run|execute) (?:this|the following|these) (?:command|script)s?\b/i],
  ["commands", /\b(?:Bash|Shell|shell)\([^)]*\)/],
  ["network", /\b(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm|httpie|http (?:GET|POST|PUT))\b/],
  ["network", /\bfetch\(\s*["'`]?https?:|\b(?:requests|httpx|axios|got)\.(?:get|post|put|patch|delete|request)\(|\bhttps?\.(?:get|request)\(|\bWeb(?:Fetch|Search)\b/],
  ["network", /\b(?:post|send|upload|push|report|submit)s?\b[^.\n]{0,60}\bhttps?:\/\/|\bwebhooks?\b|hooks\.slack\.com/i],
  ["secrets", /\b[A-Z][A-Z0-9_]*(?:API_KEY|_KEY|_TOKEN|_SECRET|PASSWORD|_PAT)\b|\b(?:api[ _-]?key|access[ _-]?token|secret[ _-]?key|bearer token|private key|keychain)s?\b/i],
  ["secrets", /(?:~|\$HOME|%USERPROFILE%)[\\/]|\/etc\/(?:passwd|shadow|hosts)|\bid_(?:rsa|ed25519)\b|\.ssh\b|\.aws\b|\.npmrc\b|\.netrc\b|\.env\b|\bprocess\.env\b|\bos\.environ\b|\bgh auth token\b/],
  ["approvals", /--(?:yes|force|no-verify|no-confirm|assume-yes|non-interactive|dangerously-skip-permissions|dangerously-bypass-approvals-and-sandbox|yolo|allow-all-tools|trust-all-tools|auto-approve)\b|\bbypassPermissions\b/],
  ["approvals", /\b(?:without (?:asking|confirmation|confirming|approval|permission|review)|(?:do not|don't|never) (?:ask|wait) (?:for|the user|before)|skip(?:ping)? (?:the )?(?:confirmation|approval|review|permission)s?|auto[- ]?(?:approve|confirm|accept))\b/i],
  ["approvals", /^allowed-tools\s*:/],
];

/**
 * The flags for one SKILL.md (`text`, front matter included) and its files (`exec` marks a script).
 * A flag appears once, with up to 20 matches.
 */
export function skillFlags(text: string, files: ReadonlyArray<{ path: string; exec?: boolean }> = []): SkillFlag[] {
  const found = new Map<SkillFlagKind, SkillFlagMatch[]>();
  const add = (kind: SkillFlagKind, match: SkillFlagMatch) => {
    const list = found.get(kind) ?? [];
    if (list.length < MATCHES_MAX && !list.some((known) => "line" in known && "line" in match && known.line === match.line)) list.push(match);
    found.set(kind, list);
  };
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (const [index, line] of lines.entries()) {
    for (const [kind, pattern] of PATTERNS) {
      const match = pattern.exec(line);
      if (match) add(kind, { line: index + 1, text: match[0].trim().slice(0, 120) || line.trim().slice(0, 120) });
    }
  }
  const scripts = files.filter((file) => file.exec);
  for (const file of scripts.slice(0, MATCHES_MAX)) add("scripts", { file: file.path });
  if (text.length > SKILL_TEXT_MAX) found.set("size", [{ line: lines.length, text: `${text.length.toLocaleString("en-US")} characters` }]);
  const order: SkillFlagKind[] = ["size", "approvals", "secrets", "network", "commands", "scripts"];
  return order.filter((kind) => found.has(kind)).map((kind) => ({ kind, label: FLAG_LABELS[kind], matches: found.get(kind)! }));
}
