/**
 * Test helper: a crew lead hands work over with one node_plan call (node/plan-tools.ts); node_delegate is
 * for nodes outside a crew. Steps read as node_delegate's did: `after` and `verifies` name a handle (that
 * node's latest step so far), and a check with no `verifies` checks the latest build (or writing, for a
 * review) it comes after.
 */
export type PlannedStep = { to: string; brief: string; kind?: string; after?: string[]; verifies?: string; run?: Record<string, string> };

export function crewPlan(steps: PlannedStep[], extra: Record<string, unknown> = {}): { name: "node_plan"; arguments: Record<string, unknown> } {
  const made: Array<{ id: string; to: string; kind: string }> = [];
  const latest = (ref: string) => [...made].reverse().find((row) => row.to === ref.replace(/^@/, ""))?.id ?? ref;
  const planned = steps.map((step, index) => {
    const id = `s${index + 1}`;
    const kind = step.kind ?? "other";
    const after = (step.after ?? []).map(latest);
    const checked = (row: { kind: string } | undefined) => Boolean(row && (row.kind === "build" || (kind === "review" && row.kind === "write")));
    const verifies = step.verifies ? latest(step.verifies) : kind === "verify" || kind === "review" ? after.map((ref) => made.find((row) => row.id === ref)).filter(checked).at(-1)?.id : undefined;
    made.push({ id, to: step.to.replace(/^@/, ""), kind });
    return { id, to: step.to, kind, brief: step.brief, after, ...(verifies ? { verifies } : {}), ...(step.run ? { run: step.run } : {}) };
  });
  return { name: "node_plan", arguments: { goal: steps[0]?.brief.slice(0, 200) ?? "Plan", steps: planned, ...extra } };
}

/** One member, one deliverable (node_assign). */
export function crewAssign(to: string, deliverable: string, extra: Record<string, unknown> = {}): { name: "node_assign"; arguments: Record<string, unknown> } {
  return { name: "node_assign", arguments: { to, deliverable, ...extra } };
}
