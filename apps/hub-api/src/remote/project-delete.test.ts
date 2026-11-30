/**
 * A deleted Ensemble project on a computer (remote/project-delete.ts): the Codex projects carrying its id
 * leave the ChatGPT app's sidebar and Codex; the person's own project for the same folder, and another
 * project's, stay. The web's request is answered with what happened.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { CodexProjectRow } from "../workspace/engines/app-sessions.js";
import { answerProjectDelete, removeProjectHere } from "./project-delete.js";

const PROJECT = "6f1c2b8e-5d4a-4e3b-9c2d-1a0b9c8d7e6f";
const OURS = "01a1d4f6-4d1b-7e23-a424-e19b82364611";
const OTHER = "01a1d4f6-4d1b-7e23-a424-e19b82364612";
const THEIRS = "01a1cafe-17e6-79d1-896b-d54f71063efb";

test("only the Codex projects carrying the deleted project's id go, from the sidebar and from Codex", async () => {
  const home = mkdtempSync(join(tmpdir(), "project-delete-"));
  try {
    const file = join(home, ".codex", ".codex-global-state.json");
    mkdirSync(join(home, ".codex"), { recursive: true });
    const shown = (id: string, name: string) => ({ id, name, rootPaths: ["/w/projects/launch"], createdAt: 1, updatedAt: 1 });
    writeFileSync(file, JSON.stringify({
      "local-projects": { [OURS]: shown(OURS, "Launch"), [OTHER]: shown(OTHER, "Another project"), "their-local": shown("their-local", "Mine") },
      "project-order": ["their-local", OURS, OTHER],
      "thread-project-assignments": { "t-1": { projectKind: "local", projectId: OURS }, "t-2": { projectKind: "local", projectId: OTHER } },
    }));
    const deleted: string[] = [];
    const projects = async (): Promise<CodexProjectRow[]> => [
      { id: OURS, name: "Launch", roots: [{ path: "/w/projects/launch" }], metadata: { ensembleProjectId: PROJECT } },
      { id: THEIRS, name: "Mine", roots: [{ path: "/w/projects/launch" }], metadata: {} },
      { id: OTHER, name: "Another project", roots: [{ path: "/w/projects/another" }], metadata: { ensembleProjectId: "8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d" } },
    ];
    const options = { home, platform: "darwin" as const, env: {}, state: join(home, "state", "codex-app-projects.json"), appOpen: async () => false, retryMs: null, projects, deleteProjects: async (ids: string[]) => void deleted.push(...ids) };
    assert.deepEqual(await removeProjectHere(PROJECT, options), { found: 1, owed: false });
    assert.deepEqual(deleted, [OURS]);
    const state = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    assert.deepEqual(Object.keys(state["local-projects"] as object).sort(), [OTHER, "their-local"]);
    assert.deepEqual(state["project-order"], ["their-local", OTHER]);
    assert.deepEqual(state["thread-project-assignments"], { "t-2": { projectKind: "local", projectId: OTHER } });
    assert.deepEqual(state["projectless-thread-ids"], ["t-1"]);
    // Recorded as Ensemble's own deletion for this project, so the project gets a new Codex project if it comes back from Trash.
    assert.equal((JSON.parse(readFileSync(options.state, "utf8")) as Record<string, { deletedFor?: string }>)[OURS]?.deletedFor, PROJECT);

    // A computer where Ensemble never made one for it: nothing to do.
    assert.deepEqual(await removeProjectHere("1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", options), { found: 0, owed: false });
    assert.deepEqual(deleted, [OURS]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the web's request is answered with what happened, and a bad one is refused", async () => {
  const answers: Array<{ id: string; answer: unknown }> = [];
  const client = { answerCode: async (id: string, answer: unknown) => void answers.push({ id, answer }) };
  await answerProjectDelete(client as never, { id: "req-1", projectId: PROJECT }, async (projectId) => ({ found: projectId === PROJECT ? 1 : 0, owed: true }));
  await answerProjectDelete(client as never, { id: "req-2", projectId: "../../etc" });
  await answerProjectDelete(client as never, { id: "req-3", projectId: PROJECT }, async () => Promise.reject(new Error("The agent did not confirm deletion in time.")));
  await answerProjectDelete(client as never, { projectId: PROJECT });
  assert.deepEqual(answers, [
    { id: "req-1", answer: { status: 200, body: { deleted: true, found: 1, owed: true } } },
    { id: "req-2", answer: { status: 409, body: { error: "Invalid project deletion request." } } },
    { id: "req-3", answer: { status: 409, body: { error: "The agent did not confirm deletion in time." } } },
  ]);
});

test("finding 19: a deleted node's project folder goes with its index entry, only while it holds nothing but Ensemble's own files", async () => {
  const { projectFolder, removeProjectFolder, syncProjectFiles } = await import("../workspace/agent-projects.js");
  const workspace = mkdtempSync(join(tmpdir(), "node-folder-delete-"));
  // As nodeProjectBrief makes it: the hash is the brief's own.
  const node = (id: string, name: string) => ({ id, name: `${name} (Ensemble Node)`, brief: `# ${name}`, hash: createHash("sha256").update(`# ${name}`).digest("hex").slice(0, 16) });
  const index = () => JSON.parse(readFileSync(join(workspace, "projects", ".ensemble-projects.json"), "utf8")) as Record<string, { folder: string }>;
  try {
    const empty = node("1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", "ev2-tester");
    const briefed = node("2b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", "ev2-coder");
    const worked = node("3b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", "ev2-reviewer");
    const edited = node("4b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", "ev2-lead");
    const folders = await Promise.all([empty, briefed, worked, edited].map((row) => projectFolder(workspace, row)));
    for (const [row, folder] of [[briefed, folders[1]!], [worked, folders[2]!], [edited, folders[3]!]] as const) await syncProjectFiles(workspace, folder, row);
    writeFileSync(join(folders[2]!, "notes.md"), "the owner's notes");
    writeFileSync(join(folders[3]!, "AGENTS.md"), `${readFileSync(join(folders[3]!, "AGENTS.md"), "utf8")}\nMy own rules for this agent.\n`);
    // An empty folder, and one with only Ensemble's brief and pointers, go with their entries.
    assert.equal((await removeProjectFolder(workspace, empty.id)).result, "removed");
    assert.equal((await removeProjectFolder(workspace, briefed.id)).result, "removed");
    assert.equal(existsSync(folders[0]!), false);
    assert.equal(existsSync(folders[1]!), false);
    // Files that are not Ensemble's keep the folder and its entry, and say why.
    const kept = await removeProjectFolder(workspace, worked.id);
    assert.equal(kept.result, "kept");
    assert.match(kept.why ?? "", /holds files that are not Ensemble's \(notes\.md\)/);
    assert.equal((await removeProjectFolder(workspace, edited.id)).result, "kept", "an AGENTS.md the owner added to is theirs");
    assert.deepEqual(Object.keys(index()).sort(), [worked.id, edited.id].sort());
    // A project the index does not know, or a folder that is a link: nothing is touched.
    assert.deepEqual(await removeProjectFolder(workspace, "5b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e"), { folder: null, result: "none" });
    const outside = mkdtempSync(join(tmpdir(), "node-folder-outside-"));
    try {
      writeFileSync(join(outside, "AGENTS.md"), "@AGENTS.md\n");
      const linked = node("6b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", "ev2-linked");
      const folder = await projectFolder(workspace, linked);
      rmSync(folder, { recursive: true });
      symlinkSync(outside, folder);
      assert.equal((await removeProjectFolder(workspace, linked.id)).result, "kept");
      assert.equal(existsSync(join(outside, "AGENTS.md")), true, "what the link leads to is untouched");
      assert.equal(lstatSync(folder).isSymbolicLink(), true, "the link is back where it was");
      assert.equal(existsSync(join(workspace, "projects", `.removing-${linked.id}`)), false);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
    // An Ensemble block the owner edited is theirs: the folder stays.
    const tuned = node("7b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", "ev2-tuned");
    const tunedFolder = await projectFolder(workspace, tuned);
    await syncProjectFiles(workspace, tunedFolder, tuned);
    writeFileSync(join(tunedFolder, "AGENTS.md"), readFileSync(join(tunedFolder, "AGENTS.md"), "utf8").replace("# ev2-tuned", "# ev2-tuned\nAlways answer in French."));
    const tunedKept = await removeProjectFolder(workspace, tuned.id);
    assert.equal(tunedKept.result, "kept");
    assert.match(tunedKept.why ?? "", /AGENTS\.md/);
    assert.match(readFileSync(join(tunedFolder, "AGENTS.md"), "utf8"), /Always answer in French/);
    assert.ok(index()[tuned.id]);
    // A folder that cannot be looked at (not missing) keeps its entry.
    const unreadable = node("8b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", "ev2-unreadable");
    await projectFolder(workspace, unreadable);
    const denied = await removeProjectFolder(workspace, unreadable.id, { lstat: async () => Promise.reject(Object.assign(new Error("permission denied"), { code: "EACCES" })) });
    assert.equal(denied.result, "kept");
    assert.ok(index()[unreadable.id], "its entry stays");
    // A folder already gone loses its entry.
    rmSync(folders[2]!, { recursive: true });
    assert.equal((await removeProjectFolder(workspace, worked.id)).result, "removed");
    assert.equal(index()[worked.id], undefined);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test("a node's deletion asks for its folder too, and the answer says what happened to it", async () => {
  const answers: Array<{ id: string; answer: unknown }> = [];
  const client = { answerCode: async (id: string, answer: unknown) => void answers.push({ id, answer }) };
  const folders: string[] = [];
  const removeFolder = async (projectId: string) => (folders.push(projectId), projectId === PROJECT ? { folder: "/w/projects/ev2-tester-ensemble-node", result: "removed" as const } : { folder: "/w/projects/x", result: "kept" as const, why: "/w/projects/x holds files that are not Ensemble's (notes.md)." });
  const none = async () => ({ found: 0, owed: false });
  await answerProjectDelete(client as never, { id: "req-1", projectId: PROJECT, folder: true }, none, removeFolder);
  await answerProjectDelete(client as never, { id: "req-2", projectId: OTHER.replace(/^01a1d4f6/, "11a1d4f6"), folder: true }, none, removeFolder);
  await answerProjectDelete(client as never, { id: "req-3", projectId: PROJECT }, none, removeFolder);
  assert.deepEqual(answers, [
    { id: "req-1", answer: { status: 200, body: { deleted: true, found: 0, owed: false, folder: "removed" } } },
    { id: "req-2", answer: { status: 200, body: { deleted: true, found: 0, owed: false, folder: "kept", kept: "/w/projects/x holds files that are not Ensemble's (notes.md)." } } },
    { id: "req-3", answer: { status: 200, body: { deleted: true, found: 0, owed: false } } },
  ]);
  assert.equal(folders.length, 2, "a project's own deletion leaves its folder");

  // The folder goes first, in a moment, and Codex failing (it can take a minute) never keeps it.
  const order: string[] = [];
  const slowCodex = async () => (order.push("codex"), Promise.reject(new Error("The agent did not confirm deletion in time.")));
  await answerProjectDelete(client as never, { id: "req-4", projectId: PROJECT, folder: true }, slowCodex, async (projectId) => (order.push("folder"), removeFolder(projectId)));
  assert.deepEqual(order, ["folder", "codex"]);
  assert.deepEqual(answers.at(-1), { id: "req-4", answer: { status: 409, body: { error: "The agent did not confirm deletion in time.", folder: "removed" } } });
});
