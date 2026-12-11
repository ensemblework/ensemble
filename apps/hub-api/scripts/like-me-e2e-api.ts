/**
 * The API for apps/hub-web/e2e/write-like-me-asks.mjs: the whole hub-api on in-memory PGlite, one signed-in account
 * with every module, and a scripted model. Each turn's first step makes the call the e2e wrote to
 * `<STACK>/next-call.json` (then deletes it); later steps answer in words. Everything the tools do after that is real.
 * Writes the account's session cookie to `<STACK>/session.txt`.
 *
 * Run from apps/hub-api: STACK=/tmp/like-me PORT=4470 HUB_WEB_ORIGIN=http://127.0.0.1:3526 npx tsx scripts/like-me-e2e-api.ts
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHttpHarness } from "../src/test/http.js";

const stack = process.env.STACK ?? "/tmp/like-me-e2e";
mkdirSync(stack, { recursive: true });
const h = await createHttpHarness();
const { setAskRuntimeStreamForTests } = await import("../src/lib/model-turn.js");
setAskRuntimeStreamForTests(async (args) => {
  const messages = args.messages as Array<{ role?: string }>;
  const asked = messages.map((row) => row.role).lastIndexOf("user");
  const step = messages.slice(asked + 1).filter((row) => row.role === "assistant").length;
  const file = join(stack, "next-call.json");
  const planned = step === 0 && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Array<{ name: string; arguments: unknown }>) : [];
  if (planned.length) rmSync(file);
  return {
    text: planned.length ? "" : "It is ready for you to look at and apply.",
    toolCalls: planned.map((call, index) => ({ id: `call-${Date.now().toString(36)}-${index}`, name: call.name, arguments: JSON.stringify(call.arguments) })),
    model: "test-model",
    credits: 0,
    tokensIn: 10,
    tokensOut: 5,
    reasoning: "",
    raw: {},
    finishReason: "stop",
    cutOff: false,
  } as never;
});
const user = await h.asUser("like-me-e2e@example.test");
await h.prisma.user.update({ where: { id: user.id }, data: { name: "Ink Tester", onboardingRole: "engineer", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
await h.app.listen({ host: "127.0.0.1", port: Number(process.env.PORT ?? 4470) });
writeFileSync(join(stack, "session.txt"), user.cookie.split("=").slice(1).join("="));
console.log("API ready", user.id);
