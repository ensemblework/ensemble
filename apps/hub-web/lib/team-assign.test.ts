import "../components/ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { RunProfile } from "@ensemble/shared-types";
import { quickAssignInput } from "./quick-assign.js";
import { nestRuns } from "./run-status.js";
import { assignTeamBlock, computerRunsTeams, folderPath, teamFolderFor } from "./team-assign.js";

const TEAM_CAPS = { codeAgent: 2, team: 1 };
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
  assert.equal(line({ computer: { name: "Studio", capabilities: { codeAgent: 2 } } }), "Ensemble on Studio is too old for teams.");
  assert.equal(line({ place: "continue" }), "A team starts a thread of its own.");
  assert.equal(line({ pullRequest: true }), "Ensemble opens no pull request for a team.");
  assert.equal(line({ folder: null }), "Teams work in a folder.");
  for (const block of [assignTeamBlock({ ...base, folder: null }), assignTeamBlock({ ...base, cloud: true })]) {
    assert.ok(block!.tip.length > 10 && !/[—]|--/.test(block!.line + block!.tip), "a reason has a fix in its ⓘ, with no dashes");
  }
  assert.equal(computerRunsTeams({ team: 1 }), false, "a team works in a folder of its own: codeAgent too");
  assert.equal(computerRunsTeams(TEAM_CAPS), true);
});

test("the team's folder: the chosen folder by its path, else the task's project folder on that computer", () => {
  const projects = [{ id: "p", folder: "/work/p", deviceId: "d" }];
  assert.equal(teamFolderFor({ place: "folder", folder: "/work/x", projectId: "p", deviceId: "d", projects }), "/work/x");
  assert.equal(teamFolderFor({ place: "folder", folder: "", projectId: "p", deviceId: "d", projects }), null, "a shared folder picked by its name alone has no path");
  assert.equal(teamFolderFor({ place: "fresh", folder: "", projectId: "p", deviceId: "d", projects }), "/work/p");
  assert.equal(teamFolderFor({ place: "fresh", folder: "", projectId: "p", deviceId: "other", projects }), null, "the project's folder is on another computer");
  assert.equal(teamFolderFor({ place: "fresh", folder: "", projectId: null, deviceId: "d", projects }), null);
  assert.equal(teamFolderFor({ place: "continue", folder: "/work/x", projectId: "p", deviceId: "d", projects }), null);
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
});

test("Runs nests a team's steps under the lead's turn that handed them out, in the order they started", () => {
  const run = (id: string, startedAt: string, parentRunId: string | null = null) => ({ id, startedAt, parentRunId });
  const rows = [run("review", "2026-12-03T10:05:00Z", "lead"), run("build", "2026-12-03T10:01:00Z", "lead"), run("lead", "2026-12-03T10:00:00Z"), run("orphan", "2026-12-03T09:00:00Z", "gone"), run("other", "2026-12-03T08:00:00Z")];
  assert.deepEqual(
    nestRuns(rows).map(({ run: row, steps }) => [row.id, steps.map((step) => step.id)]),
    [["lead", ["build", "review"]], ["orphan", []], ["other", []]],
  );
});
