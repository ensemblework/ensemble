/**
 * A crew member's turn on a plan step that works in files through a coding session (node/packet.ts `dispatchable`: a
 * build, writing, a check of them or tests from the spec, where the plan or the member's run profile names the folder):
 * the turn after the step's run ended without its result, a nudge, or a hand-over that failed. Its work goes on in
 * that session (node_session_send), or it reports the step done or blocked with why, for its lead's unblock turn. It
 * never runs commands, changes files, drives the computer, calls with a secret or starts other work (a helper, a
 * delegation, another agent run) with its own hands, which ask its owner each time; reads
 * stay (the computer's files where its owner shares them, its sessions, Ensemble). A node's own plan in its DM and
 * any other turn keep their hands. Pure: node/brain.ts and node/instructions.ts decide with it.
 */

export type StepSituation = {
  /** The kind of the room the step's turn runs in: a crew's plan steps run in the crew room. */
  roomKind: string;
  /** A plan step's turn (its own step's work lane). */
  step: boolean;
  /** A helper works in its own thread, by its own grant. */
  helper: boolean;
  /** The step works in files through a coding session (node/packet.ts `dispatchable`). */
  files: boolean;
};

/** Whether this turn's work goes on in the step's coding session, never with the member's own hands. */
export function sessionStep(situation: StepSituation): boolean {
  return situation.step && !situation.helper && situation.roomKind === "crew" && situation.files;
}

/**
 * The node's own hands: commands, git, file changes, terminals, the browser, the screen, captures; calls with a sealed
 * secret; and work started outside the step's session (a helper, a delegated task, another agent run).
 */
const HANDS = /^(computer_|terminal_|desktop|browser_|capture_|live_view$|web_task$|node_save_attachment$|node_helper$|node_delegate$|node_work_start$|secret_http$)/;

/** The tools such a turn keeps: everything but the hands. */
export function sessionStepTools<T extends { name: string }>(tools: readonly T[], on: boolean): T[] {
  return on ? tools.filter((tool) => !HANDS.test(tool.name)) : [...tools];
}
