/**
 * The folders where a coding agent keeps the state of its own sessions (docs/24 §3): GitHub Copilot's session-state
 * folder for the run's session (its `files/` scratch, since Ensemble starts it with `--disallow-temp-dir`), Claude Code's
 * project folder for the run's folder with its todos and plans, Codex's sessions, Cursor's chats and OpenCode's storage.
 * A run's own agent reads and writes there for itself without a card, as it does in its temporary folder. Never another
 * agent's folders, never an agent's config, sign-in or plugins, and never a key or credential file inside them
 * (`credentialPathReason`); the hard floor is checked first (judge.ts).
 */
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { credentialPathReason } from "../../evidence/limits.js";
import { expandHome, within } from "../guard.js";

const dir = (value: string | undefined, fallback: string) => (value?.trim() ? resolve(expandHome(value.trim())) : fallback);
/** A session id as a folder name: never a path of its own. */
const SESSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
/** Claude Code's name for a working folder's project (subscriptions/session-touch.ts `claudeProjectName`). */
const claudeProject = (folder: string) => folder.replace(/[^a-zA-Z0-9]/g, "-");

/**
 * The state folders of one agent's session in a run: `engine` is the run's agent, `root` its folder, `session` the agent's
 * own id for the session (empty until the agent started it). Folders whose agent needs the session's id have none without it.
 */
export function agentStateRoots(engine: string | null | undefined, input: { root: string; session?: string | null }, home = homedir(), env: NodeJS.ProcessEnv = process.env): string[] {
  const session = input.session && SESSION.test(input.session) ? input.session : null;
  switch (engine) {
    case "copilot-cli":
      return session ? [join(dir(env.COPILOT_HOME, join(home, ".copilot")), "session-state", session)] : [];
    case "claude-code": {
      const claude = dir(env.CLAUDE_CONFIG_DIR, join(home, ".claude"));
      return [join(claude, "projects", claudeProject(input.root)), join(claude, "todos"), join(claude, "plans")];
    }
    case "codex":
      return [join(dir(env.CODEX_HOME, join(home, ".codex")), "sessions")];
    case "cursor-agent":
      return [join(home, ".cursor", "chats")];
    case "opencode": {
      const data = join(dir(env.XDG_DATA_HOME, join(home, ".local", "share")), "opencode");
      return [join(data, "storage"), join(data, "tool-output")];
    }
    default:
      return [];
  }
}

function real(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/** A path (already followed through links) in the run's own agent's state for its session, and not a key or credential file. */
export function inAgentState(ctx: { root: string; job: { provider?: string | null }; agentSession?: string | null }, realPath: string, home = homedir(), env: NodeJS.ProcessEnv = process.env): boolean {
  const roots = agentStateRoots(ctx.job.provider, { root: ctx.root, session: ctx.agentSession }, home, env);
  if (!roots.length || credentialPathReason(realPath)) return false;
  return [...roots, ...roots.map(real).filter((path): path is string => Boolean(path))].some((root) => within(root, realPath, false));
}
