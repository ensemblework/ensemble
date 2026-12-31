/**
 * A node's tool calls in a few plain words, the same words as the phone app (ensemble-app
 * `src/components/trace-model.ts`, ported): the activity line while it works ("Reading auth.ts…"), and
 * the folded steps row on a reply ("Read 5 files and ran 2 commands", "6 steps"). Node's calls carry a
 * name, a state and the engine's own summary line, never their raw input, so targets come from the summary.
 */

export type StepKind = "read" | "list" | "search" | "web" | "fetch" | "edit" | "command" | "plan" | "agent" | "image" | "save" | "other";

/** The tool's name without its server (`mcp__github__list_issues` → `list_issues`) and Node's prefixes. */
function bareName(name: string): string {
  return name
    .trim()
    .replace(/^sub-agent:\s*/i, "")
    .replace(/^mcp__[^_]+(?:_[^_]+)*?__/, "")
    .replace(/^(hub|node|apps)_/, "");
}

/** Words a person wrote as the tool's name ("Deep research"), not an identifier. */
const isWords = (name: string): boolean => /\s/.test(name.trim()) && !/_/.test(name);

/** `browser_open` → "Browser open"; `listIssues` → "List issues". */
export function humanName(name: string): string {
  const words = bareName(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Tool";
}

/** What kind of work a tool call is, whichever agent made it. */
export function stepKind(name: string): StepKind {
  const n = bareName(name).toLowerCase().replace(/\s+/g, "_");
  if (/screenshot|capture/.test(n)) return "image";
  if (/^(save_file|save|upload_file|save_to_files|save_attachment)$/.test(n)) return "save";
  if (/web_?search|search_web|google_search|^search_the_web$/.test(n)) return "web";
  if (/web_?fetch|^fetch|fetch_url|read_url|read_page|browse|browser|open_url|open_tab|^navigate|web_task/.test(n)) return "fetch";
  if (/^(todo_?write|update_?plan|plan|update_todos?)$/.test(n)) return "plan";
  if (/^(task|agent|sub_?agent|spawn_agent|start_helper|helper|delegate)$/.test(n) || /^sub-agent:/i.test(name.trim())) return "agent";
  if (/^(bash|shell|execute|exec|exec_command|command|command_?execution|run_?command|run_shell_command|run_in_terminal|terminal|powershell|local_shell|computer_run)$/.test(n)) return "command";
  if (/^(ls|list_?dir|list_directory|listdir|list_files)$/.test(n)) return "list";
  if (/edit|write|file_?change|apply_?patch|patch|str_replace|create_file|^create$|multi_?edit|notebook_?edit|delete_file|move_file|rename_file|replace/.test(n)) return "edit";
  if (/^(read|view|cat|open_file|read_file|readfile|get_file|read_many_files|read_notebook|computer_read)$/.test(n)) return "read";
  if (/(^|_)(grep|glob|search|find|rg|ripgrep|codebase_search)(_|$)/.test(n)) return "search";
  return "other";
}

/** A file's name from a summary that names a path ("apps/web/auth.ts" → "auth.ts"); null when it names none. */
function fileIn(summary: string | null | undefined): string | null {
  const match = summary ? /(?:^|[\s`“"'(])((?:[\w.@~-]+\/)*[\w@~-][\w.@~-]*\.[a-z0-9]{1,8})(?=$|[\s`”"'),:;])/i.exec(summary) : null;
  if (!match) return null;
  const parts = match[1]!.split("/");
  return parts[parts.length - 1] || null;
}

/** A site's address from a summary ("https://www.example.com/a?b" → "example.com"). */
function siteIn(summary: string | null | undefined): string | null {
  const match = summary ? /https?:\/\/(?:www\.)?([^/\s?#]+)/i.exec(summary) : null;
  return match ? match[1]! : null;
}

/**
 * What a node is doing now, for its activity line: "Reading auth.ts…", "Running a command…", "Using Gmail…".
 * A call with no kind of its own says its name. `connector`: the app's name when the tool is a connector's.
 */
export function activityText(call: { name: string; summary?: string | null } | null | undefined, connector?: string | null): string {
  if (!call) return "Thinking…";
  if (connector) return `Using ${connector}…`;
  const kind = stepKind(call.name);
  const file = fileIn(call.summary);
  switch (kind) {
    case "read":
      return file ? `Reading ${file}…` : "Reading a file…";
    case "list":
      return "Looking through files…";
    case "edit":
      return file ? `Editing ${file}…` : "Editing a file…";
    case "command":
      return "Running a command…";
    case "search":
      return "Searching files…";
    case "web":
      return "Searching the web…";
    case "fetch": {
      const site = siteIn(call.summary);
      return site ? `Reading ${site}…` : "Reading a web page…";
    }
    case "plan":
      return "Updating the plan…";
    case "agent":
      return "Starting a helper…";
    case "image":
      return "Taking a screenshot…";
    case "save":
      return "Saving a file…";
    case "other":
      return isWords(call.name) ? `${call.name.trim()}…` : `${humanName(call.name)}…`;
  }
}

function plural(count: number, one: string, many: string) {
  return count === 1 ? one : `${count} ${many}`;
}

const PAST: Record<string, string> = {
  search: "Searched", read: "Read", save: "Saved", open: "Opened", list: "Listed", get: "Got", find: "Found", fetch: "Fetched",
  write: "Wrote", create: "Created", update: "Updated", send: "Sent", start: "Started", run: "Ran", check: "Checked", make: "Made",
  add: "Added", browse: "Browsed", take: "Took", look: "Looked", review: "Reviewed", delete: "Deleted", post: "Posted", plan: "Planned",
};

/** A tool's own name as something done: "Search papers" → "Searched papers"; "Deep research" → "Used Deep research". */
function pastPhrase(name: string, count: number): string {
  const [verb, ...rest] = name.trim().split(/\s+/);
  const past = verb ? PAST[verb.toLowerCase()] : undefined;
  const phrase = past ? [past, ...rest].join(" ") : `Used ${name.trim()}`;
  return count > 1 ? `${phrase} ${count} times` : phrase;
}

/** "Read 5 files", "Searched the web": what calls of one kind did, in a phrase. */
function kindPhrase(kind: StepKind, count: number, names: readonly string[]): string {
  if (kind === "search" && names.length === 1 && !/^(Grep|Glob|Rg|Search|Find)$/i.test(names[0]!)) return pastPhrase(names[0]!, count);
  switch (kind) {
    case "read":
      return `Read ${plural(count, "a file", "files")}`;
    case "list":
      return `Listed ${plural(count, "a folder", "folders")}`;
    case "search":
      return "Searched the code";
    case "web":
      return "Searched the web";
    case "fetch":
      return `Read ${plural(count, "a web page", "web pages")}`;
    case "edit":
      return `Edited ${plural(count, "a file", "files")}`;
    case "command":
      return `Ran ${plural(count, "a command", "commands")}`;
    case "plan":
      return "Updated the plan";
    case "agent":
      return `Ran ${plural(count, "a helper", "helpers")}`;
    case "image":
      return `Took ${plural(count, "a screenshot", "screenshots")}`;
    case "save":
      return `Saved ${plural(count, "a file", "files")}`;
    case "other":
      return names.length === 1 ? pastPhrase(names[0]!, count) : `Used ${plural(count, "a tool", "tools")}`;
  }
}

const lowerFirst = (text: string) => (/^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);

/** "12s", "3m 5s", "1h 4m". */
export function durationWords(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 ? `${minutes}m ${seconds % 60}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
}

/** About what one folded row shows before it is cut short. */
const LABEL_MAX = 40;

/**
 * The folded steps row's words: how long the turn worked when known ("Worked for 2m 38s · 6 steps"), else
 * what its calls did ("Read 5 files and ran 2 commands"), else how many ("6 steps"). `failed`: calls that failed.
 */
export function stepsLabel(steps: ReadonlyArray<{ name: string; state?: string }>, durationMs?: number | null): { text: string; failed: number } {
  const failed = steps.filter((step) => step.state === "failed").length;
  const count = `${steps.length} ${steps.length === 1 ? "step" : "steps"}`;
  if (durationMs && durationMs > 0) return { text: `Worked for ${durationWords(durationMs)} · ${count}`, failed };
  const kinds = new Map<StepKind, { count: number; names: string[] }>();
  for (const step of steps) {
    const kind = stepKind(step.name);
    const entry = kinds.get(kind) ?? { count: 0, names: [] };
    entry.count += 1;
    const name = isWords(step.name) ? step.name.trim() : humanName(step.name);
    if (!entry.names.includes(name)) entry.names.push(name);
    kinds.set(kind, entry);
  }
  const ranked = [...kinds.entries()].sort((a, b) => b[1].count - a[1].count);
  if (!ranked.length) return { text: count, failed };
  const phrases = ranked.map(([kind, entry]) => kindPhrase(kind, entry.count, entry.names));
  if (phrases.length === 1) return { text: phrases[0]!, failed };
  const text = ranked.length > 2 ? count : `${phrases[0]} and ${lowerFirst(phrases[1]!)}`;
  return { text: text.length <= LABEL_MAX ? text : count, failed };
}

/** One step as a row in the opened list: a verb and its target ("Read" · "apps/web/auth.ts"). */
export function stepWords(step: { name: string; summary?: string | null }): { verb: string; target: string | null } {
  const kind = stepKind(step.name);
  const summary = step.summary?.trim() || null;
  const verb: Record<StepKind, string> = {
    read: "Read", list: "Listed", search: "Searched", web: "Searched the web", fetch: "Read a page", edit: "Edited", command: "Ran",
    plan: "Updated the plan", agent: "Ran a helper", image: "Took a screenshot", save: "Saved", other: isWords(step.name) ? step.name.trim() : humanName(step.name),
  };
  return { verb: verb[kind], target: summary };
}
