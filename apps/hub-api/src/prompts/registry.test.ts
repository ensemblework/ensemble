import "../runtime/test-env.js";
import assert from "node:assert/strict";
import test from "node:test";
import { promptCatalog } from "./registry.js";

const byId = (id: string) => promptCatalog().find((entry) => entry.id === id)!.body;

test("Settings → Prompts lists only prompts Ensemble sends, each built by the code that sends it", () => {
  const ids = promptCatalog().map((entry) => entry.id);
  assert.deepEqual(ids, ["assistant.instructions", "assistant.context", "assistant.subscription", "assistant.subscription.ensemble-tools", "agent.brief", "agent.chat", "agent.code", "agent.mcp", "agent.ensemble", "agent.research", "classifier", "meeting.tasks", "meeting.prep", "skill.miner"]);
  for (const entry of promptCatalog()) assert.ok(entry.body.trim() && entry.when && entry.purpose, entry.id);
});

test("prompts stay small: instructions without records, a message's context without the board, a brief with only the limits that apply", () => {
  const instructions = byId("assistant.instructions");
  // 2,500: the three conduct rules for small models (state.ts) took it from about 2,000 to 2,423 with a persona, a skill and an app.
  assert.ok(instructions.length < 2500, `assistant instructions: ${instructions.length} chars`);
  assert.doesNotMatch(instructions, /Tasks on the board|Projects:|People:|Map of Ensemble|## Playbook|Today is|usually want/);
  const context = byId("assistant.context");
  assert.ok(context.length < 700, `a message's context: ${context.length} chars`);
  const brief = byId("agent.brief");
  assert.ok(brief.length < 1300, `coding-agent notes: ${brief.length} chars`);
  assert.doesNotMatch(brief, /You are working for|Internet: on|Git: No limits|Local/, "nothing the agent can assume, and no placeholder name");
  assert.doesNotMatch(byId("agent.ensemble"), /Network: on|You are Ensemble's/);
});

test("Settings → Prompts shows the own-plan text a chat gets: the agent keeps its own tools; the Ensemble-only text is labelled as the fallback", () => {
  const chat = byId("assistant.subscription");
  assert.match(chat, /with Ensemble's tools .* and all your own tools: your shell, files and web search/);
  assert.match(chat, /Your working folder is this conversation's own scratch folder/);
  assert.doesNotMatch(chat, /with only Ensemble's tools|no shell or files of your own/);
  const fallback = promptCatalog().find((entry) => entry.id === "assistant.subscription.ensemble-tools")!;
  assert.match(fallback.when, /too old/);
  assert.match(fallback.body, /You have no shell or files of your own/);
});

test("Settings → Prompts shows the person's work as one plain line, their fitting skills with the message, and the own plan's facts from its own web search", () => {
  const instructions = byId("assistant.instructions");
  assert.match(instructions, /\nThe person works as an engineer\.\n/);
  assert.doesNotMatch(instructions, /Mira works|Standing preferences|hub_read_skill/, "no name, no tone, no skill list in the instructions");
  assert.match(instructions, /\n- The person's own skills say how they want work done: hub_list_skills finds them, and those that fit a message come with it\.\n/, "one stable line says where their skills are");
  const context = byId("assistant.context");
  assert.match(context, /<\/context>\n\nThe person's own skills that fit this message[^\n]*hub_read_skill and its id:\n- Release notes \(skill\): How I like release notes written\nhub_list_skills finds more\./);
  for (const id of ["assistant.subscription", "assistant.subscription.ensemble-tools"]) {
    const plan = byId(id);
    assert.match(plan, /come from your own web search and the page itself/, id);
    assert.doesNotMatch(plan, /come from hub_web_search/, `${id}: one web rule`);
  }
  assert.match(promptCatalog().find((entry) => entry.id === "assistant.subscription")!.when, /keep their own system prompt and get this added to it/);
});
