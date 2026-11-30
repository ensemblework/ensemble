/**
 * Where a coding agent keeps the state of the session a run works in (docs/24 §3): GitHub Copilot's session-state folder
 * for the session, Claude Code's transcript, folder and todo list for the session, Codex's rollout of the thread,
 * Cursor's chat and OpenCode's stored session. A run's own agent reads all of it without a card, as it reads its
 * temporary folder; it writes without a card only in its scratch folders (`writable`: Copilot's `files/`, since Ensemble
 * starts it with `--disallow-temp-dir`, and Claude Code's folder for the session), never in what the owner reads or a
 * resume loads (transcripts, rollouts, chats, stored messages). Only for the session the agent reported
 * (`JobContext.agentSession`): never another session's state (the person's own included), another agent's folders, an
 * agent's config, sign-in or plugins, or a key or credential file (`credentialPathReason`); the hard floor is checked
 * first (judge.ts).
 */
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { credentialPathReason } from "../../evidence/limits.js";
import { expandHome, within } from "../guard.js";

const dir = (value: string | undefined, fallback: string) => (value?.trim() ? resolve(expandHome(value.trim())) : fallback);
/** A session id as a folder or file name: never a path of its own. */
const SESSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
/** Claude Code's name for a working folder's project (subscriptions/session-touch.ts `claudeProjectName`). */
const claudeProject = (folder: string) => folder.replace(/[^a-zA-Z0-9]/g, "-");

/**
 * Where an agent keeps a session's state: folders wholly the session's, folders holding a file or folder named for it,
 * and of those the folders it may write in (its scratch).
 */
export type AgentState = { folders: string[]; named: Array<{ under: string; match: (path: string) => boolean }>; writable: string[] };

/**
 * The state of one agent's session in a run: `engine` is the run's agent, `root` its folder, `session` the agent's own id
 * for the session (none until the agent started it, and then nothing is its state).
 */
export function agentState(engine: string | null | undefined, input: { root: string; session?: string | null }, home = homedir(), env: NodeJS.ProcessEnv = process.env): AgentState {
  const none: AgentState = { folders: [], named: [], writable: [] };
  const session = input.session && SESSION.test(input.session) ? input.session : null;
  if (!session) return none;
  // A path under `under` whose own path there names the session as a whole segment (a chat's folder, a stored session).
  const segment = (under: string) => ({ under, match: (path: string) => relative(under, path).split(/[\\/]/).some((part) => part === session || part === `${session}.json`) });
  switch (engine) {
    case "copilot-cli": {
      const state = join(dir(env.COPILOT_HOME, join(home, ".copilot")), "session-state", session);
      return { folders: [state], named: [], writable: [join(state, "files")] };
    }
    case "claude-code": {
      const claude = dir(env.CLAUDE_CONFIG_DIR, join(home, ".claude"));
      const project = join(claude, "projects", claudeProject(input.root));
      const todos = join(claude, "todos");
      return {
        folders: [join(project, session)],
        writable: [join(project, session)],
        named: [
          { under: project, match: (path) => path === join(project, `${session}.jsonl`) },
          { under: todos, match: (path) => dirname(path) === todos && basename(path).startsWith(`${session}-`) },
        ],
      };
    }
    case "codex": {
      // A thread's rollout: sessions/<year>/<month>/<day>/rollout-<time>-<thread id>.jsonl.
      const sessions = join(dir(env.CODEX_HOME, join(home, ".codex")), "sessions");
      return { folders: [], named: [{ under: sessions, match: (path) => basename(path).endsWith(`-${session}.jsonl`) }], writable: [] };
    }
    case "cursor-agent":
      return { folders: [], named: [segment(join(home, ".cursor", "chats"))], writable: [] };
    case "opencode":
      return { folders: [], named: [segment(join(dir(env.XDG_DATA_HOME, join(home, ".local", "share")), "opencode", "storage"))], writable: [] };
    default:
      return none;
  }
}

function real(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/**
 * A path (already followed through links) in the run's own agent's state for its session, and not a key or credential
 * file: anywhere in it for a read, only in its scratch folders (`writable`) for a write.
 */
export function inAgentState(ctx: { root: string; job: { provider?: string | null }; agentSession?: string | null }, realPath: string, write: boolean, home = homedir(), env: NodeJS.ProcessEnv = process.env): boolean {
  const state = agentState(ctx.job.provider, { root: ctx.root, session: ctx.agentSession }, home, env);
  if (credentialPathReason(realPath)) return false;
  // Each place as configured and, where it is a link, where it leads.
  const places = (path: string) => [path, ...[real(path)].filter((found): found is string => Boolean(found) && found !== path)];
  const inside = (folders: readonly string[]) => folders.some((folder) => places(folder).some((place) => within(place, realPath, false)));
  if (write) return inside(state.writable);
  if (inside(state.folders)) return true;
  return state.named.some(({ under, match }) => places(under).some((place) => within(place, realPath, false) && match(join(under, relative(place, realPath)))));
}
