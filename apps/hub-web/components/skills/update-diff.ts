import { skillFlags, type DiffLine, type SkillFlagKind } from "@ensemble/skill-library";
import type { SkillFile } from "@ensemble/shared-types";
import { plural } from "@/lib/format";
import { isScriptFile } from "./library";

/** Flags a person reviews line by line (scripts and size are facts of the whole skill). */
export type LineFlag = Extract<SkillFlagKind, "loadCommands" | "commands" | "network" | "secrets" | "approvals">;

export const LINE_FLAGS: readonly LineFlag[] = ["loadCommands", "commands", "network", "secrets", "approvals"];

/** The label at the end of a flagged diff row. */
export const ROW_LABEL: Record<LineFlag, string> = {
  loadCommands: "Runs on load",
  commands: "Runs commands",
  network: "Web address",
  secrets: "Keys or tokens",
  approvals: "Skips confirmations",
};

/** The line above the diff for each kind found in added lines: "1 new line asks the agent to run commands." */
export function newLinesNote(kind: LineFlag, count: number): string {
  const one = count === 1;
  const lines = plural(count, "new line");
  if (kind === "loadCommands") return `${lines} ${one ? "runs a command" : "run commands"} when the skill loads.`;
  if (kind === "commands") return `${lines} ${one ? "asks" : "ask"} the agent to run commands.`;
  if (kind === "network") return `${lines} ${one ? "fetches or posts" : "fetch or post"} to web addresses.`;
  if (kind === "secrets") return `${lines} ${one ? "reads" : "read"} keys, tokens or files outside the project.`;
  return `${lines} ${one ? "tells" : "tell"} the agent to skip confirmations.`;
}

/** The kinds flagged on each line of `text` (1-based), in `LINE_FLAGS` order. */
export function flagsByLine(text: string): Map<number, LineFlag[]> {
  const byLine = new Map<number, LineFlag[]>();
  for (const flag of skillFlags(text)) {
    if (!(LINE_FLAGS as readonly string[]).includes(flag.kind)) continue;
    for (const match of flag.matches) {
      if (!("line" in match)) continue;
      byLine.set(match.line, [...(byLine.get(match.line) ?? []), flag.kind as LineFlag]);
    }
  }
  for (const [line, kinds] of byLine) byLine.set(line, LINE_FLAGS.filter((kind) => kinds.includes(kind)));
  return byLine;
}

/** How many added lines carry each flag. */
export function addedFlagCounts(lines: DiffLine[], flags: Map<number, LineFlag[]>): Array<[LineFlag, number]> {
  const counts = new Map<LineFlag, number>();
  for (const line of lines) {
    if (line.kind !== "add" || line.new === undefined) continue;
    for (const kind of flags.get(line.new) ?? []) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return LINE_FLAGS.filter((kind) => counts.has(kind)).map((kind) => [kind, counts.get(kind)!]);
}

export type DiffHunk = { label: string; lines: DiffLine[] };

/**
 * The changed lines with `context` unchanged lines around them, as hunks labelled by their lines in the
 * new text. A removed line counts as the new line now in its place (the last one at the end of the text).
 */
export function diffHunks(lines: DiffLine[], context = 3): DiffHunk[] {
  const newTotal = lines.filter((line) => line.new !== undefined).length;
  const at = new Array<number>(lines.length);
  let previous = 0;
  lines.forEach((line, index) => {
    if (line.new !== undefined) previous = line.new;
    at[index] = line.new ?? Math.max(1, Math.min(previous + 1, newTotal));
  });
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, index) => {
    if (line.kind === "same") return;
    for (let at = Math.max(0, index - context); at <= Math.min(lines.length - 1, index + context); at += 1) keep[at] = true;
  });
  const hunks: Array<DiffHunk & { first: number; last: number }> = [];
  let current: (DiffHunk & { first: number; last: number }) | null = null;
  lines.forEach((line, index) => {
    if (!keep[index]) {
      current = null;
      return;
    }
    if (!current) {
      current = { label: "", lines: [], first: at[index]!, last: at[index]! };
      hunks.push(current);
    }
    current.lines.push(line);
    current.last = at[index]!;
  });
  return hunks.map(({ lines: rows, first, last }) => ({ label: first === last ? `Line ${first}` : `Lines ${first} to ${last}`, lines: rows }));
}

/** Files other than SKILL.md that differ between two versions, and scripts that are new. */
export function fileChanges(before: SkillFile[], after: SkillFile[]): { changed: number; newScripts: string[] } {
  const others = (files: SkillFile[]) => files.filter((file) => file.path.toLowerCase() !== "skill.md");
  const old = new Map(others(before).map((file) => [file.path, file.sha]));
  const next = others(after);
  const changed = next.filter((file) => old.get(file.path) !== file.sha).length + [...old.keys()].filter((path) => !next.some((file) => file.path === path)).length;
  const newScripts = next.filter((file) => isScriptFile(file) && !old.has(file.path)).map((file) => file.path);
  return { changed, newScripts };
}
