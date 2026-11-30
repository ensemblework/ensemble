/**
 * The person deleted an Ensemble project (docs/30, In the agents' own apps): the Codex projects Ensemble
 * made for it on this computer, found by Ensemble's id in their metadata, leave the ChatGPT app's sidebar
 * and then Codex (`removeCodexAppProjects`). The project's folder and its agents' sessions stay. For a
 * deleted Ensemble Node (`folder`), its project folder in the workspace goes too, first and whatever Codex answers, with its entry in the
 * index, while it holds nothing but Ensemble's own files (workspace/agent-projects.ts `removeProjectFolder`).
 */
import { z } from "zod";
import type { FolderRemoval } from "../workspace/agent-projects.js";
import { listCodexProjects, removeCodexAppProjects, type CodexProjectRow, type SidebarOptions } from "../workspace/engines/app-sessions.js";
import { noCodexProjects, withCodexServer } from "../workspace/engines/delete-session.js";
import { claimedHere, type HostedClient } from "./client.js";
import type { CodeAnswer } from "./contract.js";

const Request = z.object({ id: z.string().min(1).max(100), projectId: z.string().uuid(), folder: z.literal(true).optional() }).strict();

/** Codex's projects on this computer: none without Codex, or with a Codex older than its projects. */
async function codexProjects(): Promise<CodexProjectRow[]> {
  const found = await withCodexServer(async (server) => {
    try {
      return await listCodexProjects(server);
    } catch (error) {
      if (noCodexProjects(error)) return [];
      throw error;
    }
  });
  return found?.value ?? [];
}

export type RemoveOptions = SidebarOptions & { projects?: () => Promise<CodexProjectRow[]> };

/**
 * Removes the Codex projects Ensemble made here for a deleted Ensemble project: only those carrying its id,
 * never the person's own project for the same folder. `owed`: one waits for the ChatGPT app to close,
 * which this computer keeps and tries again on its own.
 */
export async function removeProjectHere(projectId: string, options: RemoveOptions = {}): Promise<{ found: number; owed: boolean }> {
  const ids = (await (options.projects ?? codexProjects)()).filter((row) => row.metadata?.ensembleProjectId === projectId).map((row) => row.id);
  return { found: ids.length, owed: (await removeCodexAppProjects(ids, options, projectId)) === "owed" };
}

/** A deleted node's project folder on this computer, in its Ensemble workspace. */
export async function removeFolderHere(projectId: string): Promise<FolderRemoval> {
  // Loaded only for a node's deletion: the workspace's guard reads the runtime's settings.
  const [{ removeProjectFolder }, { workspaceRoot }] = await Promise.all([import("../workspace/agent-projects.js"), import("../workspace/guard.js")]);
  return removeProjectFolder(await workspaceRoot(), projectId);
}

/** Answers the web's request; the one runtime of this computer that takes it removes them (`claimedHere`). */
export async function answerProjectDelete(
  client: Pick<HostedClient, "answerCode" | "claimRequest">,
  input: unknown,
  remove: (projectId: string) => Promise<{ found: number; owed: boolean }> = removeProjectHere,
  removeFolder: (projectId: string) => Promise<FolderRemoval> = removeFolderHere,
): Promise<void> {
  const parsed = Request.safeParse(input);
  const id = parsed.success ? parsed.data.id : typeof input === "object" && input && "id" in input && typeof input.id === "string" ? input.id : null;
  if (!id) return;
  if (parsed.success && !(await claimedHere(client, id))) return;
  let answer: CodeAnswer;
  // A deleted node's folder goes first, in a moment: the Codex projects can take a while (Codex starts twice), and
  // their failing never keeps the folder (the web asks again for them; the folder is gone by then, `none`).
  let folder: FolderRemoval | null = null;
  let folderError: string | null = null;
  if (parsed.success && parsed.data.folder) {
    try {
      folder = await removeFolder(parsed.data.projectId);
    } catch (error) {
      folderError = error instanceof Error ? error.message : "The project folder could not be removed.";
    }
  }
  const said = folder ? { folder: folder.result, ...(folder.why ? { kept: folder.why } : {}) } : folderError ? { folder: "failed", kept: folderError } : {};
  try {
    if (!parsed.success) throw new Error("Invalid project deletion request.");
    const removed = await remove(parsed.data.projectId);
    answer = { status: 200, body: { deleted: true, ...removed, ...said } };
  } catch (error) {
    answer = { status: 409, body: { error: error instanceof Error ? error.message : "This computer could not delete the project's Codex projects.", ...said } };
  }
  await client.answerCode(id, answer);
}
