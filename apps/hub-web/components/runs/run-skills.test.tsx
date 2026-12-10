import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { RunDetail, SkillSummary } from "@/lib/api";
import { SKILL_LIST_KEY } from "@/components/skills/skill-data";
import { RunPreview } from "./run-preview.js";

(globalThis as { React?: typeof React }).React = React;
// next/link schedules its prefetch with self.requestIdleCallback.
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const run: RunDetail = {
  id: "run-1", taskId: "task-1", worker: "workspace", outcome: "success", result: "Done.", error: null,
  startedAt: "2026-10-14T10:00:00Z", endedAt: "2026-10-14T10:05:00Z", plannerModel: null, requestedModel: "gemini-2.5-pro",
  task: { id: "task-1", title: "Write the partner note" }, steps: [], skillIds: ["s1", "gone"],
};

test("the run sheet names the skills the run was given, each opening on the Skills page", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  client.setQueryData(["run", "run-1"], { run, job: null });
  client.setQueryData(["shell"], { user: { id: "u1" }, modules: "runs,workspace,skills", activeTemplateId: "mkt.branch-desk", space: null });
  // The list without texts: names are all the sheet shows.
  client.setQueryData(SKILL_LIST_KEY, { skills: [{ id: "s1", name: "Partner status update" } as SkillSummary] });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><RunPreview runId="run-1" onClose={() => {}} /></QueryClientProvider>));
    const line = document.querySelector('[data-testid="run-skills"]') as HTMLElement;
    assert.ok(line, "the sheet lists the skills");
    assert.equal(line.querySelector("a")?.getAttribute("href"), "/skills?skill=s1");
    assert.match(line.textContent ?? "", /Skills givenPartner status update1 other skill/, "a skill deleted since is counted, not named");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});
