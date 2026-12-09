/**
 * Operator-only: turns a preview module (`PREVIEW_MODULES` in @ensemble/shared-types) on or off for one
 * space, which owners cannot do themselves before launch. Takes the space's id or its owner's email
 * (that account's personal space). Live sessions follow at once.
 *
 *   pnpm --filter @ensemble/hub-api module:preview drawings on mira@fieldnote.example
 */
import "../src/config.js";
import { PREVIEW_MODULES, isPreviewModule, parseModules, serializeModules } from "@ensemble/shared-types";
import { prisma } from "../src/lib/prisma.js";

const [module, state, who] = process.argv.slice(2);
try {
  if (!module || !isPreviewModule(module) || (state !== "on" && state !== "off") || !who) {
    throw new Error(`Usage: module:preview <${PREVIEW_MODULES.join("|")}> <on|off> <space id or account email>`);
  }
  const user = await prisma.user.findFirst({
    where: who.includes("@") ? { email: who.trim().toLowerCase() } : { id: who.trim() },
    select: { id: true, moduleSet: true },
  });
  if (!user) throw new Error("No space or account matches that.");
  const next = parseModules(user.moduleSet);
  if (state === "on") next.add(module);
  else next.delete(module);
  const modules = serializeModules(next);
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { moduleSet: modules } }),
    prisma.session.updateMany({ where: { userId: user.id }, data: { modules } }),
  ]);
  process.stdout.write(`${module} is ${state} for ${user.id}. Modules: ${modules || "none"}.\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
