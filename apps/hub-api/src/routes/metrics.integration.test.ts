import assert from "node:assert/strict";
import test, { after } from "node:test";
import { DEFAULT_SETTINGS, OPTIONAL_MODULES, serializeModules } from "@ensemble/shared-types";
import type { PrismaClient } from "@prisma/client";
import { createHttpHarness } from "../test/http.js";
import type { ToolContext } from "../assistant/types.js";

const h = await createHttpHarness();
after(() => h.close());
const { getTool } = await import("../assistant/registry.js");
const assistantCtx = (user: { id: string; cookie: string }): ToolContext => ({ app: h.app, prisma: h.prisma as PrismaClient, userId: user.id, actor: "agent", settings: { ...DEFAULT_SETTINGS }, modules: serializeModules(OPTIONAL_MODULES), requestHeaders: { cookie: user.cookie } });
const dayIn = (zone: string, at = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(at);

test("provider and date filters apply to calls, models, daily totals and purposes, including unreported tokens", async () => {
  const user = await h.asUser();
  const other = await h.asUser();
  const ts = new Date();
  for (const [provider, model, input, output] of [["openai", "gpt-4.1-mini", 100, 20], ["codex", "gpt-4.1-mini", null, null], ["ollama", "llama3.2", 300, 50]] as const) {
    await h.prisma.metricEvent.create({ data: { userId: user.id, kind: "model.call", ts, payload: { provider, model, tokensIn: input, tokensOut: output, purpose: "Hub chat", title: `${provider} call`, estimatedUsd: provider === "codex" ? 0 : null } } });
  }
  await h.prisma.metricEvent.create({ data: { userId: other.id, kind: "model.call", payload: { provider: "google", model: "gemini", tokensIn: 500, title: "Keep private" } } });
  await h.prisma.metricEvent.create({ data: { userId: user.id, kind: "model.call", ts: new Date(Date.now() - 20 * 86_400_000), payload: { provider: "anthropic", model: "claude-old", tokensIn: 200, title: "Older call" } } });
  const all = (await user.inject({ method: "GET", url: "/api/metrics/summary" })).json();
  assert.equal(all.byModel.length, 3, "same model on two providers remains separate");
  assert.equal(all.recent.length, 3, "a plan call without counts is still a call");
  assert.equal(all.recent.find((call: { provider: string }) => call.provider === "codex").estimatedUsd, null);
  assert.equal(all.recent.find((call: { provider: string }) => call.provider === "ollama").estimatedUsd, null);
  assert.deepEqual(all.reporting, { calls: 3, withInput: 2, withOutput: 2 });
  assert.equal(JSON.stringify(all).includes("Keep private"), false);
  const local = (await user.inject({ method: "GET", url: "/api/metrics/summary?provider=ollama&days=30" })).json();
  assert.equal(local.days.length, 30);
  assert.equal(local.byModel.length, 1);
  assert.equal(local.byModel[0].provider, "ollama");
  assert.equal(local.byPurpose[0].calls, 1);
  assert.equal(local.byPurpose[0].tokensIn, 300);
  assert.equal(local.days.reduce((sum: number, day: { calls: number }) => sum + day.calls, 0), 1);
  assert.equal(local.recent.length, 1);
  assert.ok(local.providers.includes("anthropic"), "provider choices cover the entire selected window");
  const wider = (await user.inject({ method: "GET", url: "/api/metrics/summary?days=30" })).json();
  assert.equal(wider.recent.length, 4);
  assert.equal((await user.inject({ method: "GET", url: "/api/metrics/summary?days=9999" })).statusCode, 400);
});

test("an agent run and a meeting pass are counted once, days follow the person's zone, and totals say what they leave out", async () => {
  const user = await h.asUser();
  const task = await h.prisma.task.create({ data: { userId: user.id, title: "Wire the replay button", createdBy: "me" } });
  const run = await h.prisma.run.create({ data: { taskId: task.id, userId: user.id, worker: "agent" } });
  const at = new Date();
  // The agent turn's call, recorded with its run, and the run step that repeats it.
  await h.prisma.metricEvent.create({ data: { userId: user.id, kind: "model.call", ts: at, runId: run.id, payload: { provider: "openai", model: "gpt-4.1-mini", purpose: "Agent coding", tokensIn: 1000, tokensOut: 100, title: task.title } } });
  await h.prisma.runStep.create({ data: { runId: run.id, index: 0, title: "Result", model: "gpt-4.1-mini", tokensIn: 1000, tokensOut: 100, startedAt: at } });
  // A meeting's suggestion pass, and the note it marked extracted a minute later.
  await h.prisma.metricEvent.create({ data: { userId: user.id, kind: "model.call", ts: new Date(at.getTime() - 60_000), payload: { provider: "openai", model: "gpt-4.1-mini", purpose: "Meeting tasks", tokensIn: 400, tokensOut: 40, title: "Weekly sync" } } });
  await h.prisma.meetingNote.create({ data: { userId: user.id, title: "Weekly sync", extractionModel: "gpt-4.1-mini", extractedAt: at, extraction: { tokensIn: 400, tokensOut: 40 } } });
  // A model with no list price.
  await h.prisma.metricEvent.create({ data: { userId: user.id, kind: "model.call", ts: at, payload: { provider: "openai", model: "brand-new-model", purpose: "Hub chat", tokensIn: 10, tokensOut: 1, title: "Unpriced" } } });
  const summary = (await user.inject({ method: "GET", url: "/api/metrics/summary?tz=Asia%2FKolkata" })).json();
  assert.equal(summary.recentTotal, 3, "agent turn, meeting pass and chat: each once");
  assert.deepEqual(summary.byPurpose.map((row: { purpose: string }) => row.purpose).sort(), ["Agent coding", "Hub chat", "Meeting tasks"]);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  assert.equal(summary.days.at(-1).day, today, "the last day is today where the person is");
  assert.equal(summary.days.reduce((sum: number, day: { calls: number }) => sum + day.calls, 0), 3);
  const chat = summary.byPurpose.find((row: { purpose: string }) => row.purpose === "Hub chat");
  assert.equal(chat.unpriced, 1);
  assert.equal(chat.estimatedUsd, null);
  const priced = summary.byPurpose.find((row: { purpose: string }) => row.purpose === "Agent coding");
  assert.equal(priced.unpriced, 0);
  assert.ok(priced.estimatedUsd > 0);
  // A call at 19:30 UTC is the next day in India and the same day in Los Angeles.
  const late = new Date();
  late.setUTCHours(19, 30, 0, 0);
  if (late > new Date()) late.setUTCDate(late.getUTCDate() - 1);
  const other = await h.asUser();
  await h.prisma.metricEvent.create({ data: { userId: other.id, kind: "model.call", ts: late, payload: { provider: "openai", model: "gpt-4.1-mini", purpose: "Hub chat", tokensIn: 1, tokensOut: 1, title: "Late call" } } });
  const dayIn = async (zone: string) => (await other.inject({ method: "GET", url: `/api/metrics/summary?tz=${encodeURIComponent(zone)}` })).json().days.find((day: { calls: number }) => day.calls === 1)?.day;
  assert.equal(await dayIn("Asia/Kolkata"), new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(late));
  assert.equal(await dayIn("America/Los_Angeles"), new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(late));
  assert.notEqual(await dayIn("Asia/Kolkata"), await dayIn("America/Los_Angeles"));
});

test("without a zone the days are the account's, and the assistant reads the provider and period on screen", async () => {
  const user = await h.asUser();
  // A zone whose date differs from UTC's right now, so a UTC fallback would show.
  const zone = new Date().getUTCHours() >= 10 ? "Pacific/Kiritimati" : "Pacific/Pago_Pago";
  assert.ok((await user.inject({ method: "PATCH", url: "/api/settings", payload: { timezone: zone } })).statusCode < 300);
  assert.notEqual(dayIn(zone), dayIn("UTC"));
  const plain = (await user.inject({ method: "GET", url: "/api/metrics/summary" })).json();
  assert.equal(plain.days.at(-1).day, dayIn(zone), "no tz: the account's zone");
  const sent = (await user.inject({ method: "GET", url: "/api/metrics/summary?tz=UTC" })).json();
  assert.equal(sent.days.at(-1).day, dayIn("UTC"), "the browser's zone wins when it is sent");

  for (const provider of ["openai", "google"]) {
    await h.prisma.metricEvent.create({ data: { userId: user.id, kind: "model.call", ts: new Date(), payload: { provider, model: provider === "openai" ? "gpt-4.1-mini" : "gemini-2.5-flash", purpose: "Hub chat", tokensIn: 10, tokensOut: 1, title: `${provider} call` } } });
  }
  const surface = getTool("hub_read_surface")!;
  const read = async (path: string) => ((await surface.run(assistantCtx(user), surface.input.parse({ path }))).data as { data: { windowDays: number; days: Array<{ day: string }>; recent: Array<{ provider: string }> } }).data;
  const onScreen = await read("/metrics?provider=openai&days=30");
  assert.equal(onScreen.windowDays, 30);
  assert.deepEqual(onScreen.recent.map((call) => call.provider), ["openai"], "the provider picked on screen");
  assert.equal(onScreen.days.at(-1)!.day, dayIn(zone), "the assistant counts days in the account's zone");
  const everything = await read("/metrics");
  assert.equal(everything.windowDays, 14);
  assert.equal(everything.recent.length, 2);
});

test("a meeting synced again after its suggestion pass is counted once, each recorded pass stands for one note, and missing token counts are named", async () => {
  const user = await h.asUser();
  const hour = 3_600_000;
  const pass = new Date(Date.now() - 3 * hour);
  const event = (at: Date, title: string) => h.prisma.metricEvent.create({ data: { userId: user.id, kind: "model.call", ts: at, payload: { provider: "openai", model: "gpt-4.1-mini", purpose: "Meeting tasks", tokensIn: 400, tokensOut: 40, title } } });
  // A sync of the meeting writes extractedAt again without a new model call; the pass keeps its time in extraction.ai.at.
  const meeting = (title: string, at: Date, extra: Record<string, unknown> = {}) => h.prisma.meetingNote.create({ data: { userId: user.id, title, extractionModel: "gpt-4.1-mini", extractedAt: new Date(), extraction: { ai: { at: at.toISOString(), model: "gpt-4.1-mini" }, ...extra } } });
  await event(new Date(pass.getTime() - 30_000), "Design review");
  await meeting("Design review", pass);
  // Two passes a minute apart, only one of them recorded (an older version): the other note still counts.
  const pair = new Date(Date.now() - 2 * hour);
  await event(new Date(pair.getTime() - 20_000), "Standup");
  // Inserted later-first, so the match cannot lean on the order rows come back in.
  await meeting("Retro", new Date(pair.getTime() + 60_000), { tokensIn: 300, tokensOut: 30 });
  await meeting("Standup", pair);
  // A call on a priced model whose provider sent no token counts.
  await h.prisma.metricEvent.create({ data: { userId: user.id, kind: "model.call", ts: new Date(), payload: { provider: "openai", model: "gpt-4.1-mini", purpose: "Hub chat", tokensIn: null, tokensOut: null, title: "No counts" } } });

  const summary = (await user.inject({ method: "GET", url: "/api/metrics/summary?tz=UTC" })).json();
  assert.equal(summary.recentTotal, 4, "two recorded passes, the unrecorded one, and the chat call");
  const purposes = Object.fromEntries(summary.byPurpose.map((row: { purpose: string; calls: number }) => [row.purpose, row.calls]));
  assert.deepEqual(purposes, { "Meeting tasks": 2, "Meeting extraction": 1, "Hub chat": 1 });
  const retro = summary.recent.find((call: { title: string; purpose: string }) => call.title === "Retro");
  assert.equal(retro.at, new Date(pair.getTime() + 60_000).toISOString(), "an unrecorded pass is placed when it ran, not when the meeting synced");
  const chat = summary.byPurpose.find((row: { purpose: string }) => row.purpose === "Hub chat");
  assert.deepEqual([chat.unpriced, chat.unreported, chat.estimatedUsd], [0, 1, null], "a priced model without token counts is not unpriced");
  const noCounts = summary.recent.find((call: { title: string }) => call.title === "No counts");
  assert.deepEqual([noCounts.unpriced, noCounts.unreported], [0, 1]);
  const model = summary.byModel.find((row: { model: string }) => row.model === "gpt-4.1-mini");
  assert.equal(model.unpriced, 0);
  assert.equal(model.unreported, 1);
});

test("context erasure handles linked files and people repeatedly and rejects email confirmation", async () => {
  const user = await h.asUser();
  const person = await h.prisma.person.create({ data: { userId: user.id, name: "Mira Chen" } });
  await h.prisma.personIdentity.create({ data: { userId: user.id, personId: person.id, kind: "email", value: "mira@fieldnote.example" } });
  const project = await h.prisma.project.create({ data: { userId: user.id, name: "Fieldnote" } });
  await h.prisma.projectPerson.create({ data: { projectId: project.id, personId: person.id } });
  const artifact = await h.prisma.artifact.create({ data: { userId: user.id, kind: "file", externalId: "saved", ts: new Date(), actorId: person.id } });
  await h.prisma.document.create({ data: { userId: user.id, filename: "plan.txt", mediaType: "text/plain", byteSize: 4, original: Buffer.from("plan"), format: "text", sha256: "test-hash", artifactId: artifact.id } });
  const wrong = await user.inject({ method: "POST", url: "/api/data/delete", payload: { scope: "context", confirm: user.email } });
  assert.equal(wrong.statusCode, 400);
  for (let i = 0; i < 2; i++) {
    const result = await user.inject({ method: "POST", url: "/api/data/delete", payload: { scope: "context", confirm: "delete people and app information" } });
    assert.equal(result.statusCode, 200, result.body);
  }
  assert.equal(await h.prisma.person.count({ where: { userId: user.id } }), 0);
  assert.equal(await h.prisma.document.count({ where: { userId: user.id } }), 0);
  assert.ok(await h.prisma.project.findUnique({ where: { id: project.id } }));
});

test("reading Metrics repairs history left by older erasure, preserves later work, and recovers charges first", async () => {
  process.env.AZURE_FOUNDRY_RESOURCE = "ensemble-repair-test";
  process.env.AZURE_FOUNDRY_API_KEY = "fake-not-a-real-key";
  const user = await h.asUser();
  const other = await h.asUser();
  const cutoff = new Date(Date.now() - 5000);
  const before = new Date(cutoff.getTime() - 1000);
  const after = new Date(cutoff.getTime() + 1000);
  await h.prisma.auditLedger.create({ data: { userId: user.id, actor: "me", action: "data.delete.everything", ts: cutoff, hash: "test-receipt" } });
  await h.prisma.metricEvent.create({ data: { userId: user.id, kind: "model.call", ts: before, payload: { provider: "ensemble", model: "gpt-6-luna", credits: 2.5, tokensIn: 100, tokensOut: 20, title: "Erased history" } } });
  await h.prisma.metricBaseline.create({ data: { userId: user.id, kind: "old prototype", seconds: 30, createdAt: before } });
  await h.prisma.metricEvent.create({ data: { userId: other.id, kind: "model.call", ts: before, payload: { title: "Other account" } } });
  await h.prisma.includedUsage.create({ data: { id: crypto.randomUUID(), userId: user.id, accountId: user.id, period: after.toISOString().slice(0, 7), model: "gpt-6-luna", status: "settled", reservedUsd: 0.001, usd: 0.001, estimatedInputTokens: 100, maxOutputTokens: 100, createdAt: after } });
  await h.prisma.metricEvent.create({ data: { userId: user.id, kind: "model.call", ts: after, payload: { provider: "ensemble", model: "gpt-6-luna", credits: 1, tokensIn: 100, tokensOut: 10, title: "New work" } } });
  const task = await h.prisma.task.create({ data: { userId: user.id, title: "Keep this new task", createdBy: "me" } });
  for (let i = 0; i < 2; i++) {
    const response = await user.inject({ method: "GET", url: "/api/metrics/summary" });
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json().recent.map((call: { title: string }) => call.title), ["New work"]);
    const credits = (await user.inject({ method: "GET", url: "/api/metrics/credits" })).json();
    assert.equal(credits.used, 3.5, "old and new charges survive repair without duplication");
    assert.equal(credits.erasedCredits, 2.5);
  }
  assert.equal(await h.prisma.metricEvent.count({ where: { userId: user.id } }), 1);
  assert.equal(await h.prisma.metricBaseline.count({ where: { userId: user.id } }), 0);
  assert.equal(await h.prisma.metricEvent.count({ where: { userId: other.id } }), 1);
  assert.ok(await h.prisma.task.findUnique({ where: { id: task.id } }));
});
