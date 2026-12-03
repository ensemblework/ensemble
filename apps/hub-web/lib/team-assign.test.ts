import "../components/ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { RunProfile } from "@ensemble/shared-types";
import { quickAssignInput } from "./quick-assign.js";
import { nestRuns } from "./run-status.js";
import { assignTeamBlock, computerRunsTeams, folderPath, profileLeadsTeam, profileTeamBlock, projectFolderFor, teamFolderFor } from "./team-assign.js";

const TEAM_CAPS = { codeAgent: 2, team: 1, engines: ["copilot-cli", "codex", "claude-code"] };
type BlockInput = Parameters<typeof assignTeamBlock>[0];
const base: BlockInput = { engine: "copilot-cli", cloud: false, app: null, computer: { name: "Studio", capabilities: TEAM_CAPS }, local: false, place: "folder", pullRequest: false, folder: "/work/app" };

test("the Team row applies to a coding agent on a computer that runs teams, in a folder; otherwise it says why in one line", () => {
  assert.equal(assignTeamBlock(base), null);
  assert.equal(assignTeamBlock({ ...base, computer: null, local: true }), null, "the desktop app runs a team on this computer");
  const line = (over: Partial<BlockInput>) => assignTeamBlock({ ...base, ...over })?.line;
  assert.equal(line({ engine: null }), "Ensemble's agent works alone.");
  assert.equal(line({ engine: "ensemble" }), "Ensemble's agent works alone.");
  assert.equal(line({ cloud: true }), "Teams work on your computer, not in Copilot cloud agent.");
  assert.equal(line({ app: "Claude" }), "Teams work through Ensemble, not in Claude.");
  assert.equal(line({ computer: null }), "Teams work on one of your computers.");
  assert.equal(line({ computer: { name: "Studio", capabilities: { codeAgent: 2, engines: ["copilot-cli"] } } }), "Ensemble on Studio is too old for teams.");
  // The server's own check (devices/labels.ts deviceEngines): the computer does not list the agent.
  assert.deepEqual(assignTeamBlock({ ...base, engine: "codex", computer: { name: "Studio", capabilities: { ...TEAM_CAPS, engines: ["copilot-cli"] } } }), { line: "Ensemble on Studio is too old to run Codex there.", tip: "Update it on that computer, then assign again." });
  assert.equal(line({ engine: "copilot-cli", computer: { name: "Studio", capabilities: { codeAgent: 2, team: 1 } } }), "Ensemble on Studio is too old to run GitHub Copilot there.", "an older computer lists no engines: never Copilot");
  assert.deepEqual(assignTeamBlock({ ...base, place: "continue" }), { line: "A team starts a thread of its own.", tip: "It does not continue an earlier task. Pick “A folder on Studio” under Where it works." });
  assert.equal(line({ pullRequest: true }), "Ensemble opens no pull request for a team.");
  // Its own checkout: a folder the person chooses, never the project's own folder unasked.
  assert.deepEqual(assignTeamBlock({ ...base, place: "fresh", folder: null }), { line: "Teams work in a folder you choose.", tip: "Pick “A folder on Studio” under Where it works." });
  assert.equal(assignTeamBlock({ ...base, place: "fresh", folder: null, computer: null, local: true })!.tip, "Pick “A folder on your computer” under Where it works.");
  assert.deepEqual(assignTeamBlock({ ...base, folder: null }), { line: "Teams work in a folder you choose.", tip: "Pick it with Choose… under Where it works, so the team has its path." }, "a shared folder picked by its name");
  for (const block of [assignTeamBlock({ ...base, folder: null }), assignTeamBlock({ ...base, place: "fresh" }), assignTeamBlock({ ...base, cloud: true })]) {
    assert.ok(block!.tip.length > 10 && !/[—]|--/.test(block!.line + block!.tip), "a reason has a fix in its ⓘ, with no dashes");
  }
  assert.equal(computerRunsTeams({ team: 1 }), false, "a team works in a folder of its own: codeAgent too");
  assert.equal(computerRunsTeams(TEAM_CAPS), true);
});

test("the team's folder: only the one chosen under Where it works, by its path; the project's folder is offered there", () => {
  assert.equal(teamFolderFor({ place: "folder", folder: "/work/x" }), "/work/x");
  assert.equal(teamFolderFor({ place: "folder", folder: "" }), null, "a shared folder picked by its name alone has no path");
  assert.equal(teamFolderFor({ place: "fresh", folder: "/work/x" }), null, "its own checkout: never a folder, the project's included");
  assert.equal(teamFolderFor({ place: "continue", folder: "/work/x" }), null);
  const projects = [{ id: "p", folder: "/work/p", deviceId: "d" }, { id: "q", folder: "/home/me/q", deviceId: null }];
  assert.equal(projectFolderFor({ projectId: "p", deviceId: "d", projects }), "/work/p");
  assert.equal(projectFolderFor({ projectId: "p", deviceId: "other", projects }), null, "the project's folder is on another computer");
  assert.equal(projectFolderFor({ projectId: "q", deviceId: null, projects }), "/home/me/q", "this computer's");
  assert.equal(projectFolderFor({ projectId: null, deviceId: "d", projects }), null);
  assert.equal(folderPath("~/code/app"), "~/code/app");
  assert.equal(folderPath("C:\\code\\app"), "C:\\code\\app");
  assert.equal(folderPath("/work/../etc"), null);
  assert.equal(folderPath("app"), null);
});

test("quick assign carries the default profile's team, never in a space shared with you", () => {
  const profile = RunProfile.parse({ id: "p1", name: "Team", engine: "copilot-cli", model: "gpt-6.1-terra", deviceId: "device-1", place: { kind: "folder", label: "app", path: "/work/app" }, team: { on: true, roleIds: ["lead", "b"] } });
  const input = quickAssignInput("task-1", profile);
  assert.deepEqual(input.team, { on: true, roleIds: ["lead", "b"] });
  assert.deepEqual(input.place, { kind: "folder", label: "app", path: "/work/app" }, "the profile's folder goes with its path");
  assert.equal(quickAssignInput("task-1", profile, { guest: true }).team, undefined);
  assert.equal(quickAssignInput("task-1", { ...profile, team: { on: false, roleIds: ["b"] } }).team, undefined);
  // A profile that can never lead one sends none, rather than a team the server always refuses.
  assert.equal(quickAssignInput("task-1", { ...profile, engine: "ensemble", model: "openai::gpt-6" }).team, undefined, "Ensemble's agent");
  assert.equal(quickAssignInput("task-1", { ...profile, engine: "codex", target: "cloud" }).team, undefined, "the agent's cloud");
  assert.deepEqual(quickAssignInput("task-1", { ...profile, engine: "ensemble", model: "" }).team, { on: true, roleIds: ["lead", "b"] }, "Auto: the task's tier may be a coding agent");
  assert.equal(profileLeadsTeam(profile), true);
});

test("Settings shows a profile's Team off, with the reason, where the profile as saved cannot lead one", () => {
  const studio = { name: "Studio", capabilities: TEAM_CAPS };
  const profile = RunProfile.parse({ id: "p1", name: "Team", engine: "copilot-cli", deviceId: "device-1", place: { kind: "folder", label: "app", path: "/work/app" } });
  type Where = Parameters<typeof profileTeamBlock>[1];
  const reason = (over: Partial<RunProfile>, where: Where = { computer: studio, local: false }) => profileTeamBlock({ ...profile, ...over }, where)?.line ?? null;
  assert.equal(reason({}), null);
  assert.equal(reason({ engine: "ensemble", model: "openai::gpt-6" }), "Ensemble's agent works alone.");
  assert.equal(reason({ deviceId: null, place: { kind: "folder", label: "app", path: "/srv/app" } }, { computer: null, local: false }), "Teams work on one of your computers.", "This server on the web");
  assert.equal(reason({ deviceId: null, place: { kind: "folder", label: "app", path: "/Users/me/app" } }, { computer: null, local: true }), null, "the desktop app's own computer");
  assert.equal(reason({ place: { kind: "checkout" } }), "Teams work in a folder you choose.");
  assert.equal(reason({ place: { kind: "folder", label: "app" } }), "Teams work in a folder you choose.", "a shared folder's name alone");
  assert.equal(reason({}, { computer: { name: "Studio", capabilities: { codeAgent: 2, engines: ["copilot-cli"] } }, local: false }), "Ensemble on Studio is too old for teams.");
  assert.equal(reason({ engine: "ensemble", model: "" }), null, "Auto: the task's tier picks the agent");
  assert.equal(reason({ engine: "ensemble", model: "", deviceId: null }, { computer: null, local: false }), "Teams work on one of your computers.");
});

test("Runs nests a team's steps under the lead's turn that handed them out, in the order they started", () => {
  const run = (id: string, startedAt: string, parentRunId: string | null = null) => ({ id, startedAt, parentRunId });
  const rows = [run("review", "2026-12-03T10:05:00Z", "lead"), run("build", "2026-12-03T10:01:00Z", "lead"), run("lead", "2026-12-03T10:00:00Z"), run("orphan", "2026-12-03T09:00:00Z", "gone"), run("other", "2026-12-03T08:00:00Z")];
  assert.deepEqual(
    nestRuns(rows).map(({ run: row, steps }) => [row.id, steps.map((step) => step.id)]),
    [["lead", ["build", "review"]], ["orphan", []], ["other", []]],
  );
});
