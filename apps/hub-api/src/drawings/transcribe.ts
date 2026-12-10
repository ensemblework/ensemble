import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { ASSISTANT_TURN_FILES, isSubscriptionProvider } from "@ensemble/shared-types";
import { candidateUnavailable, learningCandidates, type LearningCandidate } from "../jobs/skill-mining.js";
import { beginActivity, endActivity, isPaused } from "../lib/activity.js";
import { withAiContext } from "../lib/ai-activity.js";
import { recordMetric } from "../lib/metrics.js";
import { askRuntime } from "../lib/model-turn.js";
import { callCost } from "../lib/pricing.js";
import { redis } from "../lib/redis.js";
import { RuntimeError } from "../lib/runtime-error.js";
import { loadSettings } from "../lib/settings.js";
import { modelReadsImages } from "../lib/vision.js";
import { keysFor } from "../sharing/context.js";
import type { TurnFile } from "../subscriptions/turn-files.js";
import { pickComputer, runSubscriptionTurn } from "../subscriptions/turn.js";
import { parseReadings, type StrokeGroup } from "./read.js";
import { handwritingAllowed } from "./consent.js";
import { inkPicture } from "./raster.js";

// Handwriting read by a model (docs/stylus-drawing-build.md, D6 "Reading"): each stroke group is drawn on the
// server (drawings/raster.ts) and read with skill learning's model order: the person's Automations tier, the
// lower tiers, then the model included with Ensemble. Only the strokes of writers who let Ensemble's AI read
// their handwriting are read. Readings are cached per group (`drawing_transcriptions`), keyed by the strokes'
// versions, and shown as uncertain. The AI activity log keeps a picture as a short note, never its strokes.

/** Groups one reading of a drawing reads anew; the rest wait for the next reading. */
export const READ_GROUPS_MAX = 24;
/** Pictures sent in one model call. */
export const PICTURES_PER_CALL = 8;
/** Groups one account may have read per hour, across every drawing. */
export const READS_PER_HOUR = 240;
const HOUR = 60 * 60 * 1000;
const PURPOSE = "Handwriting reading";

export const HANDWRITING_SYSTEM = [
  "You read handwriting. Each picture is ink a person wrote with a pen: dark strokes on white.",
  "Write out the words in each picture as they are written, keeping line breaks. Keep the person's spelling.",
  'For a picture with a drawing, a sketch, or marks and no words, answer "" for it.',
  "Do not describe, explain, summarise or correct anything.",
  'Answer with JSON only: {"readings": ["words in picture 1", "words in picture 2", ...]}, one string per picture, in order.',
].join("\n");

/** Pictures of a drawing one account may ask for per hour (`hub_get_drawing` with `picture`). */
export const PICTURES_PER_HOUR = 60;
/** Drawing time one reading may spend on handwriting pictures, in the worker. */
export const RENDER_MS_PER_VIEW = 8_000;

/**
 * An hourly count per key that can be looked at without spending: the reading checks every limit before it
 * draws anything, and spends only for groups it sends. In process, as the API's other limits are.
 */
class HourlyLimit {
  private readonly slots = new Map<string, { count: number; resetAt: number }>();
  private slot(key: string) {
    const now = Date.now();
    let slot = this.slots.get(key);
    if (!slot || slot.resetAt <= now) {
      slot = { count: 0, resetAt: now + HOUR };
      this.slots.set(key, slot);
      if (this.slots.size > 5_000) for (const [k, v] of this.slots) if (v.resetAt <= now) this.slots.delete(k);
    }
    return slot;
  }
  /** Milliseconds until a key may spend again, or null when it may now. */
  wait(key: string, limit: number): number | null {
    const slot = this.slot(key);
    return slot.count < limit ? null : Math.max(1, slot.resetAt - Date.now());
  }
  spend(key: string): void {
    this.slot(key).count += 1;
  }
  /** Gives back what a reading spent when no model read it. */
  refund(key: string): void {
    const slot = this.slots.get(key);
    if (slot && slot.count > 0) slot.count -= 1;
  }
}
const limits = new HourlyLimit();

/** Whether `key` may spend one more of its `limit` this hour (and spends it), or how long to wait. */
export function takeHourly(key: string, limit: number): number | null {
  const wait = limits.wait(key, limit);
  if (wait === null) limits.spend(key);
  return wait;
}

/** Whether `account` may have one more picture of a drawing this hour (and spends it), or how long to wait. */
export function takePicture(account: string): number | null {
  const wait = limits.wait(`ink-picture:${account}`, PICTURES_PER_HOUR);
  if (wait === null) limits.spend(`ink-picture:${account}`);
  return wait;
}

/** What reading a group came to. */
export type Reading =
  | { status: "read"; text: string }
  /** Its writer has not let Ensemble's AI read their handwriting. */
  | { status: "not_allowed" }
  /** Not read this time: the limit, no model that reads pictures, or a failed call. */
  | { status: "later"; why: string }
  /** Not sent to a model at all: too large to be writing, or too much ink to draw in one picture. */
  | { status: "skipped"; why: string };

type Reader = (pictures: Uint8Array[]) => Promise<string[]>;
let readerForTests: Reader | null = null;

/** Tests read pictures with a stand-in instead of a model. */
export function setHandwritingReaderForTests(reader: Reader | null): void {
  readerForTests = reader;
}

const promptFor = (count: number) => `Read the handwriting in ${count === 1 ? "this picture" : `these ${count} pictures`}.`;

/** A one-off turn on the person's own AI plan, with the pictures in the agent's message. */
async function onPlan(db: PrismaClient, space: string, candidate: LearningCandidate, pictures: Uint8Array[]): Promise<string> {
  const row = candidate.settings.models[candidate.tier];
  if (!isSubscriptionProvider(row.provider)) throw new RuntimeError("Not an AI plan.", 400);
  // A computer too old to take files would get the prompt without the pictures, and its answer would read as "no words".
  const computer = await pickComputer(db, space, row.provider, candidate.settings.models.computer ?? null);
  if (!computer.local && computer.turns < ASSISTANT_TURN_FILES) throw new RuntimeError(`Ensemble on ${computer.name} is too old to send it pictures`, 409);
  const files: TurnFile[] = pictures.map((png, index) => ({ id: `ink-${index + 1}`, name: `handwriting ${index + 1}.png`, mediaType: "image/png", kind: "image", size: png.byteLength }));
  const byId = new Map(files.map((file, index) => [file.id, pictures[index]!]));
  const done = await runSubscriptionTurn({
    prisma: db,
    userId: space,
    settings: candidate.settings,
    agent: row.provider,
    model: row.model,
    effort: row.effort,
    system: `${HANDWRITING_SYSTEM}\n\nYou have no tools in this request: answer from the attached pictures.`,
    prompt: promptFor(pictures.length),
    files: { list: files, read: async (id) => byId.get(id) ?? null, fallback: "" },
    tools: [],
    maxTurns: 2,
    // Someone else's handwriting can steer this turn: none of the person's own MCP servers or tools, and the
    // AI activity log keeps the answer's length, not the readings.
    others: true,
    ownTools: false,
    logOutput: false,
    call: async () => ({ text: "There are no tools in this request.", isError: true }),
  });
  await recordMetric(db, { userId: space, kind: "model.call", meta: { provider: row.provider, model: done.model || row.model, purpose: PURPOSE, tokensIn: done.tokensIn, tokensOut: done.tokensOut, estimatedUsd: 0, computer: done.computer } }).catch(() => undefined);
  return done.text;
}

/** A model with a key, or an included model, with the pictures as image parts. */
async function onRuntime(db: PrismaClient, space: string, candidate: LearningCandidate, pictures: Uint8Array[]): Promise<string> {
  const row = candidate.settings.models[candidate.tier];
  const activityId = `model:${randomUUID()}`;
  await beginActivity(redis, space, { id: activityId, kind: "model", label: PURPOSE, model: row.model });
  try {
    const turn = await askRuntime({
      messages: [
        { role: "system", content: HANDWRITING_SYSTEM },
        { role: "user", content: [{ type: "text", text: promptFor(pictures.length) }, ...pictures.map((png) => ({ type: "image_url" as const, image_url: { url: `data:image/png;base64,${Buffer.from(png).toString("base64")}` } }))] },
      ],
      model: row.model,
      provider: row.provider,
      ollamaUrl: candidate.settings.models.ollamaUrl,
      reasoningEffort: row.effort,
      userId: space,
      activityId,
      chatTools: [],
      responsesTools: [],
      purpose: PURPOSE,
      logOutput: false,
    });
    const model = turn.model || row.model;
    await recordMetric(db, { userId: space, kind: "model.call", meta: { provider: row.provider, model, purpose: PURPOSE, tokensIn: turn.tokensIn, tokensOut: turn.tokensOut, ...callCost(row.provider, model, turn.tokensIn, turn.tokensOut, turn.credits) } }).catch(() => undefined);
    return turn.text;
  } finally {
    await endActivity(redis, space, activityId);
  }
}

/**
 * Whether any model in skill learning's order could read pictures now: one that reads pictures and can run
 * (a plan's model needs a computer that is on). Checked before anything is drawn or counted.
 */
export async function readerReady(db: PrismaClient, space: string): Promise<boolean> {
  if (readerForTests) return true;
  if (await isPaused(redis, keysFor(space))) return false;
  const settings = await loadSettings(db, space);
  for (const candidate of await learningCandidates(settings, settings.automations.skillLearning.tier, true)) {
    const row = candidate.settings.models[candidate.tier];
    if (!row.model || !(isSubscriptionProvider(row.provider) || modelReadsImages(row.provider, row.model))) continue;
    if (await candidateUnavailable(db, keysFor(space), candidate)) continue;
    return true;
  }
  return false;
}

/** Reads pictures with skill learning's model order; the first model that answers with readings wins. */
export async function readPictures(db: PrismaClient, space: string, pictures: Uint8Array[]): Promise<{ readings: string[] } | { problem: string }> {
  if (!pictures.length) return { readings: [] };
  if (readerForTests) return { readings: await readerForTests(pictures) };
  if (await isPaused(redis, keysFor(space))) return { problem: "the agent is paused" };
  const settings = await loadSettings(db, space);
  const tried: string[] = [];
  return withAiContext({ purpose: PURPOSE }, async () => {
    for (const candidate of await learningCandidates(settings, settings.automations.skillLearning.tier, true)) {
      const row = candidate.settings.models[candidate.tier];
      if (!row.model) continue;
      const missing = await candidateUnavailable(db, keysFor(space), candidate);
      if (missing) {
        tried.push(`${candidate.label}: ${missing}`);
        continue;
      }
      if (!isSubscriptionProvider(row.provider) && !modelReadsImages(row.provider, row.model)) {
        tried.push(`${candidate.label}: it cannot read pictures`);
        continue;
      }
      try {
        const text = isSubscriptionProvider(row.provider) ? await onPlan(db, space, candidate, pictures) : await onRuntime(db, space, candidate, pictures);
        const readings = parseReadings(text, pictures.length);
        if (readings) return { readings };
        tried.push(`${candidate.label}: its answer was not a reading`);
      } catch (error) {
        tried.push(`${candidate.label}: ${error instanceof Error ? error.message.slice(0, 200) : "it failed"}`);
      }
    }
    return { problem: tried.length ? tried.join("; ") : "no model is set" };
  });
}

/** Units a group's box may span and still be writing: anything bigger is a drawing, never sent to a model. */
export const GROUP_BOX_MAX = 4_000;

/** One reading of a drawing's handwriting across all its pages: how many new groups it may still send. */
/**
 * One reading of a drawing across all its pages: how many new groups it may still send, how much drawing time it
 * has left, and (once asked) whether any model can read pictures.
 */
export type ReadBudget = { left: number; renderMs: number; reader?: boolean };
export const newReadBudget = (): ReadBudget => ({ left: READ_GROUPS_MAX, renderMs: RENDER_MS_PER_VIEW });

/**
 * The reading of each group on one drawing page, by group key: cached readings, and new ones for groups
 * `eligible` allows (their writer, and anyone who last edited one of their strokes, let Ensemble's AI read
 * handwriting), up to the view's `budget` and READS_PER_HOUR per space and per account, charged only for groups
 * sent. Rows of groups no longer on the page, or no longer eligible, are dropped; so is a reading that lands
 * after its strokes changed or its writer turned the setting off.
 */
export async function readHandwriting(
  db: PrismaClient,
  input: {
    space: string;
    account: string;
    documentId: string;
    pageId: string;
    groups: readonly StrokeGroup[];
    eligible: (group: StrokeGroup) => boolean;
    readNew: boolean;
    /** Which groups not read yet may be sent now (default all): the others stay "later" and keep their readings. */
    wanted?: (group: StrokeGroup) => boolean;
    budget: ReadBudget;
  },
): Promise<Map<string, Reading>> {
  const keys = input.groups.map((group) => group.key);
  await db.drawingTranscription.deleteMany({ where: { pageId: input.pageId, groupKey: { notIn: keys } } });
  const cached = new Map((await db.drawingTranscription.findMany({ where: { pageId: input.pageId, groupKey: { in: keys } }, select: { groupKey: true, text: true } })).map((row) => [row.groupKey, row]));
  const readings = new Map<string, Reading>();
  const wanted: StrokeGroup[] = [];
  const forbidden: string[] = [];
  for (const group of input.groups) {
    if (!group.author || !input.eligible(group)) {
      readings.set(group.key, { status: "not_allowed" });
      if (cached.has(group.key)) forbidden.push(group.key);
      continue;
    }
    const hit = cached.get(group.key);
    if (hit) readings.set(group.key, { status: "read", text: hit.text });
    else wanted.push(group);
  }
  if (forbidden.length) await db.drawingTranscription.deleteMany({ where: { pageId: input.pageId, groupKey: { in: forbidden } } });

  const now: Array<{ group: StrokeGroup; png: Uint8Array }> = [];
  // The account asks and the space's models and keys pay: both have an hourly limit.
  const accountKey = `ink-read:account:${input.account}`;
  const spaceKey = `ink-read:space:${input.space}`;
  for (const group of wanted) {
    if (!input.readNew) {
      readings.set(group.key, { status: "later", why: "read it with hub_get_drawing" });
      continue;
    }
    if (input.wanted && !input.wanted(group)) {
      readings.set(group.key, { status: "later", why: "not asked for this time" });
      continue;
    }
    const box = groupBox(group);
    if (box.width > GROUP_BOX_MAX || box.height > GROUP_BOX_MAX) {
      readings.set(group.key, { status: "skipped", why: "too large to be writing" });
      continue;
    }
    // Everything that would stop the picture from being sent is checked before it is drawn.
    if (input.budget.left <= 0) {
      readings.set(group.key, { status: "later", why: "more handwriting than one reading takes; ask again to read the rest" });
      continue;
    }
    input.budget.reader ??= await readerReady(db, input.space);
    if (!input.budget.reader) {
      readings.set(group.key, { status: "later", why: "no model that reads pictures is set, or the agent is paused" });
      continue;
    }
    const wait = limits.wait(accountKey, READS_PER_HOUR) ?? limits.wait(spaceKey, READS_PER_HOUR);
    if (wait !== null) {
      readings.set(group.key, { status: "later", why: `the hourly limit for reading handwriting is reached; try again in ${Math.ceil(wait / 60_000)} min` });
      continue;
    }
    if (input.budget.renderMs <= 0) {
      readings.set(group.key, { status: "later", why: "this reading's time for drawing handwriting is used up; ask again to read the rest" });
      continue;
    }
    const started = Date.now();
    const drawn = await inkPicture(group.strokes);
    input.budget.renderMs -= Date.now() - started;
    if (!drawn || "skipped" in drawn) {
      readings.set(group.key, { status: "skipped", why: drawn ? drawn.skipped : "nothing to draw" });
      continue;
    }
    limits.spend(accountKey);
    limits.spend(spaceKey);
    input.budget.left -= 1;
    now.push({ group, png: drawn.png });
  }

  for (let start = 0; start < now.length; start += PICTURES_PER_CALL) {
    const batch = now.slice(start, start + PICTURES_PER_CALL);
    let result: Awaited<ReturnType<typeof readPictures>>;
    try {
      result = await readPictures(db, input.space, batch.map((item) => item.png));
    } catch (error) {
      result = { problem: error instanceof Error ? error.message.slice(0, 200) : "the reading failed" };
    }
    if ("problem" in result) {
      // Nothing was read: what these groups spent of the hourly limits is given back.
      for (const { group } of batch) {
        readings.set(group.key, { status: "later", why: `no model could read it (${result.problem})` });
        limits.refund(accountKey);
        limits.refund(spaceKey);
      }
      continue;
    }
    const rows = batch.map(({ group }, index) => ({
      userId: input.space,
      documentId: input.documentId,
      pageId: input.pageId,
      groupKey: group.key,
      authorId: group.author!,
      elementIds: group.strokes.map((stroke) => stroke.id),
      strokes: group.strokes.length,
      text: result.readings[index] ?? "",
    }));
    await db.drawingTranscription.createMany({ data: rows, skipDuplicates: true });
    const stale = await staleReadings(db, input.pageId, batch.map(({ group }) => group));
    if (stale.size) await db.drawingTranscription.deleteMany({ where: { pageId: input.pageId, groupKey: { in: [...stale] } } });
    for (const row of rows) readings.set(row.groupKey, stale.has(row.groupKey) ? { status: "later", why: "its strokes or their writer's setting changed while it was read" } : { status: "read", text: row.text });
  }
  return readings;
}

function groupBox(group: StrokeGroup): { width: number; height: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of group.strokes) {
    for (const [x, y] of stroke.points) {
      minX = Math.min(minX, stroke.x + x);
      maxX = Math.max(maxX, stroke.x + x);
      minY = Math.min(minY, stroke.y + y);
      maxY = Math.max(maxY, stroke.y + y);
    }
  }
  return { width: maxX - minX, height: maxY - minY };
}

/**
 * Groups read in this call whose reading must not be kept: a stroke changed, moved or was erased meanwhile, or
 * its writer (or a stroke's last editor) no longer lets Ensemble's AI read their handwriting.
 */
async function staleReadings(db: PrismaClient, pageId: string, groups: readonly StrokeGroup[]): Promise<Set<string>> {
  const ids = groups.flatMap((group) => group.strokes.map((stroke) => stroke.id));
  const rows = await db.drawingElement.findMany({ where: { pageId, elementId: { in: ids } }, select: { elementId: true, version: true, versionNonce: true, isDeleted: true, createdBy: true, updatedBy: true } });
  const byId = new Map(rows.map((row) => [row.elementId, row]));
  const people = new Set<string>();
  for (const row of rows) for (const who of [row.createdBy, row.updatedBy]) if (who) people.add(who);
  const allowed = await handwritingAllowed(db, people);
  const stale = new Set<string>();
  for (const group of groups) {
    for (const stroke of group.strokes) {
      const row = byId.get(stroke.id);
      if (!row || row.isDeleted || row.version !== stroke.version || row.versionNonce !== stroke.versionNonce || !(row.createdBy ?? row.updatedBy) || !allowed.has((row.createdBy ?? row.updatedBy)!) || (row.updatedBy && !allowed.has(row.updatedBy))) {
        stale.add(group.key);
        break;
      }
    }
  }
  return stale;
}
