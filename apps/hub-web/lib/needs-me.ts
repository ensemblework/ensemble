/**
 * Needs me in words: the one count every surface shows, a request's tool as a plain verb, and
 * a request's details as labelled lines instead of developer data.
 */
import type { AgentDecisionRecord } from "./api";
import { untilLabel } from "./format";

type ShellCounts = { needsMe?: number; approvals?: number; decisions?: number; nodeApprovals?: number } | null | undefined;

/**
 * What Needs me holds, as `GET /api/shell` counts it (hub-api node/needs-me.ts `needsMeCounts`): the
 * sidebar badge, Today's "need you", the Needs me glance and the bell's Needs me tab all read this.
 * An older API sends the parts only.
 */
export function needsMeCount(shell: ShellCounts): number {
  if (!shell) return 0;
  return shell.needsMe ?? (shell.approvals ?? 0) + (shell.decisions ?? 0) + (shell.nodeApprovals ?? 0);
}

/** Where this browser keeps when the person last opened Decided for you in a space. */
export const decidedSeenKey = (spaceId: string) => `ensemble.needs-me.decided-seen.${spaceId}`;

/**
 * The sidebar's unread dot for Decided for you: a question was answered for the person after they last
 * opened the section (`newest` is the shell's `decidedForYouAt`, `seen` what `decidedSeenKey` holds).
 */
export function decidedUnread(newest: string | null | undefined, seen: string | null | undefined): boolean {
  if (!newest) return false;
  const at = Date.parse(newest);
  if (!Number.isFinite(at)) return false;
  const last = seen ? Date.parse(seen) : Number.NaN;
  return !Number.isFinite(last) || at > last;
}

/** Tools by their own names, as "wants to …" ends. */
const VERBS: Record<string, string> = {
  outside: "work in a folder outside its own",
  "outside-read": "read a folder outside its own",
  "git push": "push its changes",
  "git commit": "commit its changes",
  git: "run git",
  gh: "use GitHub",
  bash: "run a command",
  shell: "run a command",
  "bash (outside the sandbox)": "run a command outside the sandbox",
  run_in_terminal: "run a command",
  runinterminal: "run a command",
  "merge pull request": "merge a pull request",
  desktop_app: "use an app on your computer",
  edit: "edit a file",
  multiedit: "edit a file",
  write: "write a file",
  read: "read a file",
  notebookedit: "edit a notebook",
  webfetch: "open a web page",
  websearch: "search the web",
  glob: "look for files",
  grep: "search files",
  ls: "list a folder",
  task: "start a helper agent",
  apply_patch: "change files",
  todowrite: "update its to-do list",
};

const words = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase())
    .join(" ");

/** The server's name for a tool an MCP server offers: `mcp__github__create_pull_request`, `MCP: create_issue`. */
function mcpTool(name: string): { server: string | null; tool: string } | null {
  const pair = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/i.exec(name);
  if (pair) return { server: pair[1]!, tool: pair[2]! };
  const named = /^MCP:\s*(.+)$/i.exec(name);
  return named ? { server: null, tool: named[1]! } : null;
}

const SERVERS: Record<string, string> = { github: "GitHub", gitlab: "GitLab", linear: "Linear", notion: "Notion", slack: "Slack", jira: "Jira", figma: "Figma", gmail: "Gmail" };

/** What a request asks to do, for "wants to …": `git push` reads "push its changes", `mcp__github__create_pull_request` "create pull request in GitHub". */
export function toolVerb(toolName: string | null | undefined): string {
  const name = (toolName ?? "").trim();
  if (!name) return "use a tool";
  const known = VERBS[name.toLowerCase()];
  if (known) return known;
  const program = /^program:(.+)$/.exec(name);
  if (program) return `run ${program[1]!.trim()}`;
  const mcp = mcpTool(name);
  if (mcp) {
    const server = mcp.server ? (SERVERS[mcp.server.toLowerCase()] ?? words(mcp.server)) : null;
    return `${words(mcp.tool)}${server ? ` in ${server}` : ""}`;
  }
  return `use ${words(name)}`;
}

const LABELS: Record<string, string> = {
  repo: "Repository",
  repository: "Repository",
  to: "To",
  cc: "Cc",
  bcc: "Bcc",
  subject: "Subject",
  title: "Title",
  channel: "Channel",
  team: "Team",
  url: "Link",
  file_path: "File",
  filePath: "File",
  path: "File",
  target_file: "File",
  command: "Command",
  cmd: "Command",
  description: "Description",
  pattern: "Pattern",
  query: "Search",
  old_string: "Replace",
  new_string: "With",
  content: "Content",
};

/** A key as a label: `file_path` reads "File", `maxResults` "Max results". */
export function fieldLabel(key: string): string {
  if (LABELS[key]) return LABELS[key]!;
  const text = words(key);
  return text ? text[0]!.toUpperCase() + text.slice(1) : key;
}

const flat = (value: unknown) => value === null || ["string", "number", "boolean", "undefined"].includes(typeof value);

/**
 * A value on one line. A list of plain values is joined and an object of plain values reads "Key: value";
 * anything nested deeper shows as compact JSON, so the person sees everything they are asked to allow.
 */
function fieldValue(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "string") return raw;
  if (typeof raw === "number" || typeof raw === "boolean") return raw === true ? "Yes" : raw === false ? "No" : String(raw);
  if (Array.isArray(raw)) {
    if (!raw.length) return null;
    if (!raw.every(flat)) return JSON.stringify(raw);
    const items = raw.map(fieldValue).filter((item): item is string => Boolean(item));
    return items.length ? items.join(", ") : null;
  }
  if (typeof raw === "object") {
    const entries = Object.entries(raw as Record<string, unknown>);
    if (!entries.length) return null;
    if (!entries.every(([, value]) => flat(value))) return JSON.stringify(raw);
    const shown = entries.map(([key, value]) => {
      const text = fieldValue(value);
      return text ? `${fieldLabel(key)}: ${text}` : null;
    }).filter(Boolean);
    return shown.length ? shown.join(" · ") : null;
  }
  return String(raw);
}

export type Field = { label: string; value: string };

/** A tool's input as labelled lines, in the tool's order, without empty values. */
export function inputFields(input: Record<string, unknown> | null | undefined, skip: readonly string[] = []): Field[] {
  if (!input || typeof input !== "object") return [];
  return Object.entries(input)
    .filter(([key]) => !skip.includes(key))
    .map(([key, raw]) => ({ label: fieldLabel(key), value: fieldValue(raw) }))
    .filter((field): field is Field => field.value !== null);
}

/** Time left before an editor asks in its own window instead: "23 h left". */
export function leftLabel(seconds: number): string {
  const left = Math.max(0, Math.round(seconds));
  if (left >= 36 * 3600) return `${Math.round(left / 86400)} d left`;
  if (left >= 90 * 60) return `${Math.round(left / 3600)} h left`;
  if (left >= 60) return `${Math.round(left / 60)} min left`;
  return "Less than a minute left";
}

type Timed = Pick<AgentDecisionRecord, "status" | "holdUntil" | "surfacedAt" | "decideAt" | "recommendedByAgent"> & { detail: Pick<AgentDecisionRecord["detail"], "recommended" | "form"> };

/**
 * When a run's ask moves on by itself, in words (hub-api workspace/ask-timers.ts): to Needs me once its
 * wait in the thread ends, or Ensemble's answer to a question at its deadline. Null: it waits for you.
 */
export function askTimerNote(decision: Timed, now = Date.now()): string | null {
  if (decision.status !== "pending") return null;
  const held = decision.holdUntil && !decision.surfacedAt ? Date.parse(decision.holdUntil) : Number.NaN;
  if (held > now) return `Goes to Needs me in ${untilLabel((held - now) / 1000)} if you don't answer here`;
  const decideAt = decision.decideAt ? Date.parse(decision.decideAt) : Number.NaN;
  if (!(decideAt > now)) return null;
  const left = untilLabel((decideAt - now) / 1000);
  if (decision.detail.form) return `Ensemble cancels the form in ${left} if nobody answers`;
  return decision.recommendedByAgent && decision.detail.recommended ? `Ensemble picks the recommended option in ${left} if nobody answers` : `Ensemble leaves it to the agent in ${left} if nobody answers`;
}
