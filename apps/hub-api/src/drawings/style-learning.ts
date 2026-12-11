import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  GLYPH_KEYS_MAX,
  GLYPH_X_MAX,
  anchorOf,
  defaultStyleProfile,
  normaliseGlyph,
  ownGlyph,
  slantOf,
  validateStyleProfile,
  type DiagramHabit,
  type FreedrawElement,
  type Glyph,
  type StyleProfile,
} from "@ensemble/drawing";
import { hasModule } from "@ensemble/shared-types/modules";
import { byAgent, handwritingStrokes, isHighlighter, strokeGroups, strokesOf, type StrokeGroup } from "./read.js";
import { newReadBudget, readHandwriting } from "./transcribe.js";
import { STYLE_LEARNING_STATE } from "./consent.js";
import { diagramEvidence, learnDiagramHabits } from "./diagram-habits.js";
import { consentOf, pageElements } from "./view.js";

/**
 * Learning the person's handwriting from their notes (docs/stylus-drawing-build.md D6, "The style profile"): a pass
 * at most weekly, once enough new handwriting has gathered, with a day's notice; or at once with Learn now on
 * Settings › Handwriting. Only with the account's consent ("Let Ensemble's AI read and learn my handwriting"), and
 * only from ink the account wrote in its own spaces (a reading uses the space's models), whose last editor allows
 * it too.
 *
 * Habits are arithmetic over the new strokes, with no model: the pen and highlighter colours and widths most used,
 * the palette, the pressure range, and from page writing read as lines (W7's reading, skill learning's model order)
 * the x-height, line spacing and slant. A word read at least twice in the same shape becomes that word's glyph
 * when the person has none of their own. Taught glyphs are never replaced: learning keeps each key it added with the
 * glyph's hash, and a key is its own only while the stored glyph still has that hash. What was read up to (each
 * page's seq), which glyphs were learned, the last pass and the last attempt are kept in a `preference` row, not in
 * the profile. One pass runs at a time in this process (`queueLearning`). The same pass then learns how the person
 * draws diagrams from diagrams they made themselves (`learnDrawingStyle`, `learnDiagramStyle`, diagram-habits.ts).
 */

/** When learning runs and how much it takes. */
export const STYLE_LEARNING = {
  /** New strokes of the person's handwriting since the last pass before another is worth it. */
  minStrokes: 150,
  /** Days between scheduled passes. */
  intervalDays: 7,
  /** Hours between the notice and the pass: the next day's daily pass runs it. */
  noticeHours: 20,
  /** Pages one pass reads (the most recently written first); the rest wait for the next. */
  pagesMax: 40,
  /** Strokes one pass measures. */
  strokesMax: 4_000,
  /** Pressure values one pass measures (taken evenly across the strokes). */
  pressuresMax: 20_000,
  /** Word glyphs learning keeps; the newest are kept. */
  wordsMax: 60,
  /** Samples a habit needs before it is learned. */
  minPenStrokes: 20,
  minHighlights: 5,
  minSizes: 3,
  /** Times a word must be read, in shapes that agree, before it becomes a glyph. */
  minSightings: 2,
} as const;

export { STYLE_LEARNING_STATE };

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** Page ink is stored in its writing space's units, `customData.ensemble.w` wide; habits are kept as on a 640-wide column. */
const COLUMN = 640;
/** How far letters reach in x-heights, as the Teach page's guide lines draw them; an i or j dot about 1.4. */
const ASCENT_EM = 1.75;
const DOT_EM = 1.4;
const DESCENT_EM = 0.7;
const ASCENDERS = /[bdfhklt0-9A-Z'"!?]/;
const DOTTED = /[ij]/;
const DESCENDERS = /[gjpqy]/;
/** How wide a word glyph may be per letter, in x-heights, to be a plausible reading of that word. */
const ADVANCE_PER_LETTER = { min: 0.35, max: 1.6 } as const;
/** Targets whose ink is page writing in writing spaces: the units size, spacing and glyphs are learned from. */
const PAGE_KINDS = new Set(["page", "task", "project", "meeting"]);

/** Common enough in notes that a sample is worth keeping (lower case, as written mid-sentence). */
export const COMMON_WORDS: ReadonlySet<string> = new Set(
  (
    "the and for you with that this is to of in it on be as at by or an are was not but have from they we he she his her " +
    "will can all if so do my me no up out one about what when which who how get go new now our more some time just " +
    "like into over then them than also only very after next call send meet check need done todo note idea plan team " +
    "week today notes review draft final ok yes"
  ).split(" "),
);

const Summary = z.object({
  at: z.string().datetime(),
  strokes: z.number().int().min(0),
  read: z.number().int().min(0),
  words: z.array(z.string()),
  habits: z.array(z.string()),
});
export type LearningSummary = z.infer<typeof Summary>;

const Attempt = z.object({ at: z.string().datetime(), status: z.enum(["learned", "nothing", "retry"]), why: z.string().optional() });
export type LearningAttempt = z.infer<typeof Attempt>;

const Diagrams = z.object({ at: z.string().datetime(), read: z.number().int().min(0), changed: z.array(z.string()) });
export type DiagramLearning = z.infer<typeof Diagrams>;

const State = z.object({
  /** Each page's seq learning has read up to. */
  pages: z.record(z.string(), z.number().int()).catch({}).default({}),
  /** Set by the notice: the pass runs at or after it. */
  after: z.string().datetime().optional().catch(undefined),
  /** Glyph keys learning added, newest first, with the hash of the glyph it saved. A list: JSONB reorders an object's keys. */
  learned: z.array(z.object({ key: z.string(), hash: z.string() })).catch([]).default([]),
  /** The last pass that saved what it learned. */
  last: Summary.optional().catch(undefined),
  /** The last pass, whatever it came to. */
  attempt: Attempt.optional().catch(undefined),
  /** The last pass over the person's diagrams: when, how many it read, and the habits it changed. */
  diagrams: Diagrams.optional().catch(undefined),
});
type State = z.infer<typeof State>;

/** What a pass came to. */
export type LearningResult =
  | { status: "off" }
  | { status: "nothing"; strokes: number }
  | { status: "noticed"; after: string; strokes: number }
  | { status: "waiting"; after: string }
  | { status: "stale" }
  | { status: "retry"; why: string }
  | { status: "learned"; summary: LearningSummary };

/** What a pass over the person's diagrams came to. */
export type DiagramLearningResult = { status: "off" } | { status: "nothing" } | { status: "stale" } | { status: "learned"; changed: DiagramHabit[] };

/** What Settings › Handwriting shows about learning. */
export type LearningView = {
  last: LearningSummary | null;
  after: string | null;
  learned: string[];
  attempt: LearningAttempt | null;
  running: boolean;
  diagrams: DiagramLearning | null;
};

// ---------------------------------------------------------------- one pass at a time

let tail: Promise<unknown> = Promise.resolve();
const busy = new Set<string>();

/** Whether a pass for `account` is running or waiting its turn in this process. */
export function isLearning(account: string): boolean {
  return busy.has(account);
}

/**
 * Runs `pass` after every pass already queued in this process, so the daily passes and Learn now never read in
 * parallel (each sends pictures to the raster worker and the reader). Callers check `isLearning` first.
 */
export function queueLearning<T>(account: string, pass: () => Promise<T>): Promise<T> {
  busy.add(account);
  const next = tail.then(pass, pass).finally(() => busy.delete(account));
  tail = next.catch(() => undefined);
  return next;
}

// ---------------------------------------------------------------- state

/** A glyph's hash, the same however its JSON was stored (JSONB reorders keys). */
export function glyphHash(glyph: Glyph): string {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === "object"
        ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]))
        : value;
  return createHash("sha256").update(JSON.stringify(canonical(glyph))).digest("hex");
}

/** Keys learning added whose glyph is still the one it saved: the person has not taught them since. */
function ownKeys(glyphs: Readonly<Record<string, Glyph>> | null, learned: State["learned"]): string[] {
  if (!glyphs) return [];
  return learned
    .filter(({ key, hash }) => {
      const glyph = ownGlyph(glyphs, key);
      return glyph !== undefined && glyphHash(glyph) === hash;
    })
    .map(({ key }) => key);
}

async function loadState(db: PrismaClient | Prisma.TransactionClient, account: string): Promise<State> {
  const row = await db.preference.findUnique({ where: { userId_key: { userId: account, key: STYLE_LEARNING_STATE } }, select: { value: true, deletedAt: true } });
  const parsed = State.safeParse(row && !row.deletedAt ? row.value : {});
  return parsed.success ? parsed.data : State.parse({});
}

function saveState(db: PrismaClient | Prisma.TransactionClient, account: string, state: State) {
  const value = JSON.parse(JSON.stringify(state)) as Prisma.InputJsonValue;
  return db.preference.upsert({
    where: { userId_key: { userId: account, key: STYLE_LEARNING_STATE } },
    create: { userId: account, key: STYLE_LEARNING_STATE, value, source: "system" },
    update: { value, deletedAt: null },
  });
}

async function storedProfile(db: PrismaClient, account: string): Promise<{ version: number; profile: StyleProfile } | null> {
  const row = await db.drawingStyleProfile.findUnique({ where: { userId: account }, select: { version: true, profile: true } });
  if (!row) return null;
  const checked = validateStyleProfile(row.profile);
  return checked.ok ? { version: row.version, profile: checked.profile } : null;
}

/** Asked every few seconds while a pass runs: the stored glyphs are hashed as they are, not checked again. */
export async function learningView(db: PrismaClient, account: string): Promise<LearningView> {
  // Read before the state: a pass that commits and ends while the state is read must not be reported as finished
  // with the state from before it. A poll that began during a pass says it is running; the next one is fresh.
  const running = isLearning(account);
  const [state, row] = await Promise.all([loadState(db, account), db.drawingStyleProfile.findUnique({ where: { userId: account }, select: { profile: true } })]);
  const raw = (row?.profile as { glyphs?: unknown } | null)?.glyphs;
  const glyphs = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, Glyph>) : null;
  return {
    last: state.last ?? null,
    after: state.after ?? null,
    learned: ownKeys(glyphs, state.learned),
    attempt: state.attempt ?? null,
    running,
    diagrams: state.diagrams ?? null,
  };
}

/**
 * Whether the daily pass should queue a pass for `account`: the switch and drawing on, and a notice due or one to
 * act on. Cheap, so accounts with nothing to do never wait in the queue; the pass decides the rest.
 */
export async function learningDue(db: PrismaClient, account: string, at = new Date()): Promise<boolean> {
  const user = await db.user.findUnique({ where: { id: account }, select: { handwritingAiAt: true, ownerId: true, moduleSet: true } });
  if (!user || user.ownerId || !user.handwritingAiAt || !hasModule(user.moduleSet, "drawings")) return false;
  const state = await loadState(db, account);
  if (state.after) return true;
  // An account that has never learned is queued every day; its pass is a cheap scan of pages whose seq moved.
  if (!state.last || at.getTime() - Date.parse(state.last.at) >= STYLE_LEARNING.intervalDays * DAY) return true;
  return diagramsDue(db, account, state, at);
}

/**
 * A week since the last pass over the person's diagrams (or none yet), a diagram they made changed since, and a
 * handwriting profile to keep the habits on (without one a pass would learn nothing, every day).
 */
async function diagramsDue(db: PrismaClient, account: string, state: State, at: Date): Promise<boolean> {
  const since = state.diagrams ? new Date(state.diagrams.at) : null;
  if (since && at.getTime() - since.getTime() < STYLE_LEARNING.intervalDays * DAY) return false;
  const [profile, changed] = await Promise.all([
    db.drawingStyleProfile.findUnique({ where: { userId: account }, select: { userId: true } }),
    db.blockDiagram.findFirst({
      where: { madeBy: "person", madeByAccount: account, deletedAt: null, user: { OR: [{ id: account }, { ownerId: account }] }, ...(since ? { updatedAt: { gt: since } } : {}) },
      select: { id: true },
    }),
  ]);
  return profile !== null && changed !== null;
}

/**
 * After the profile is deleted (in the same transaction): learning starts again from new notes only, with no glyph of
 * its own. Written only while the switch is on, with the account row held, as every state write is: a Delete that
 * races turning the switch off never writes the state back after it was deleted.
 */
export async function resetLearning(tx: Prisma.TransactionClient, account: string): Promise<void> {
  if (!(await allowed(tx, account))) return;
  const row = await tx.preference.findUnique({ where: { userId_key: { userId: account, key: STYLE_LEARNING_STATE } }, select: { value: true } });
  const parsed = State.safeParse(row?.value ?? {});
  if (!row || !parsed.success) return;
  await saveState(tx, account, { pages: parsed.data.pages, learned: [] });
}

// ---------------------------------------------------------------- what is new

type NewPage = { pageId: string; documentId: string; space: string; targetKind: string; seq: number; strokes: number };

/**
 * Pages in the account's own spaces whose seq moved since learning last read them: those where it wrote first (most
 * recently written first), then those where only others wrote (`strokes` 0), whose seq is recorded unread so they are
 * not looked at again. Pages whose seq has not moved are left out before any element is looked at; the rest are read
 * on `(page_id, seq)`. `seq` is the page's own, what learning has then read up to.
 */
async function newPages(db: PrismaClient, account: string, seen: Record<string, number>): Promise<NewPage[]> {
  return db.$queryRaw<NewPage[]>`
    WITH seen AS (SELECT key AS page_id, value::int AS seq FROM jsonb_each_text(${JSON.stringify(seen)}::jsonb)),
    moved AS (
      SELECT p.id, p.document_id, p.user_id, p.seq AS page_seq, d.target_kind, COALESCE(s.seq, -1) AS seen
      FROM drawing_pages p
      JOIN users u ON u.id = p.user_id AND (u.id = ${account} OR u.owner_id = ${account})
      JOIN drawing_documents d ON d.id = p.document_id
      LEFT JOIN seen s ON s.page_id = p.id
      WHERE p.seq > COALESCE(s.seq, -1)
    )
    SELECT m.id AS "pageId", m.document_id AS "documentId", m.user_id AS space, m.target_kind AS "targetKind", m.page_seq::int AS seq, COUNT(e.element_id)::int AS strokes
    FROM moved m
    LEFT JOIN drawing_elements e
      ON e.page_id = m.id AND e.seq > m.seen AND e.created_by = ${account} AND NOT e.is_deleted AND e.data->>'type' = 'freedraw'
        AND e.data->'customData'->'ensemble'->>'by' IS DISTINCT FROM 'agent'
    GROUP BY m.id, m.document_id, m.user_id, m.target_kind, m.page_seq
    ORDER BY COUNT(e.element_id) = 0, MAX(e.updated_at) DESC NULLS LAST`;
}

// ---------------------------------------------------------------- arithmetic

/** A stroke colour the profile can keep (`#rrggbb`, lower case); named and rgb() colours are left out. */
const HEX = /^#[0-9a-f]{6}$/i;
/** Not recoloured or re-widthed by an agent (`customData.ensemble.restyled`, drawings/store.ts). */
const notRestyled = (stroke: FreedrawElement) => stroke.customData?.ensemble?.restyled !== "agent";
const hexOf = (strokes: readonly FreedrawElement[]) => strokes.map((stroke) => stroke.strokeColor).filter((value) => HEX.test(value)).map((value) => value.toLowerCase());

const absolute = (stroke: FreedrawElement) => stroke.points.map(([px, py]) => [stroke.x + px, stroke.y + py] as [number, number]);

/** How much a writing space's units are scaled to a 640-wide column; null for ink that is not page writing. */
function columnScale(stroke: FreedrawElement): number | null {
  if (anchorOf(stroke)?.kind !== "block") return null;
  const w = stroke.customData?.ensemble?.w;
  return typeof w === "number" && w > 0 ? COLUMN / w : 1;
}

function byUse<T>(values: readonly T[]): T[] {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value]) => value);
}

const mostUsed = <T>(values: readonly T[]): T | undefined => byUse(values)[0];
const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const round2 = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** How far a line of text reaches above its baseline and below it, in x-heights. */
const reachUp = (text: string) => (ASCENDERS.test(text) ? ASCENT_EM : DOTTED.test(text) ? DOT_EM : 1);
const reachDown = (text: string) => (DESCENDERS.test(text) ? DESCENT_EM : 0);

type Box = { top: number; bottom: number; left: number; right: number };

function extent(group: StrokeGroup): Box {
  const box: Box = { top: Infinity, bottom: -Infinity, left: Infinity, right: -Infinity };
  for (const stroke of group.strokes) {
    for (const [x, y] of absolute(stroke)) {
      box.top = Math.min(box.top, y);
      box.bottom = Math.max(box.bottom, y);
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x);
    }
  }
  return box;
}

/** A line of writing's guide from its ink and its reading: the ink's height in x-heights gives the x-height. */
function guideOf(box: Box, text: string): { baseline: number; xHeight: number; size: number } | null {
  const down = reachDown(text);
  const size = (box.bottom - box.top) / (reachUp(text) + down);
  if (!Number.isFinite(size) || size <= 0) return null;
  const baseline = box.bottom - down * size;
  return { baseline, xHeight: baseline - size, size };
}

/** One group of page writing as read: its strokes, its reading, and how its units scale to a 640-wide column. */
type ReadGroup = { group: StrokeGroup; text: string; scale: number };

type Learned = { profile: StyleProfile; learned: State["learned"]; summary: LearningSummary };

/** The profile with what the new strokes and their readings show; null when they show nothing worth saving. */
function learnFrom(base: StyleProfile, state: State, own: FreedrawElement[], read: ReadGroup[], now: Date): Learned | null {
  const habits: string[] = [];
  const pen = { ...base.pen };
  const highlighter = { ...base.highlighter };
  let palette = base.palette;
  const pens = own.filter((stroke) => !isHighlighter(stroke));
  const highlights = own.filter((stroke) => isHighlighter(stroke));
  // A stroke an agent recoloured or re-widthed (`restyled`) is still the person's hand, but not their pen's colour or width.
  const ownPens = pens.filter(notRestyled);

  if (pens.length >= STYLE_LEARNING.minPenStrokes) {
    pen.color = mostUsed(hexOf(ownPens)) ?? pen.color;
    palette = [...new Set([...byUse(hexOf(ownPens)), ...base.palette])].slice(0, 16);
    habits.push("pen", "colours");
    // Widths as on a 640-wide column, from page writing only (other ink has units of its own).
    const widths = ownPens.flatMap((stroke) => {
      const scale = columnScale(stroke);
      return scale === null ? [] : [round2(stroke.strokeWidth * scale)];
    });
    if (widths.length >= STYLE_LEARNING.minPenStrokes) pen.width = clamp(mostUsed(widths)!, 0.05, 8);
    // Pressures taken evenly across the strokes, at most `pressuresMax` of them.
    const real = pens.filter((stroke) => !stroke.simulatePressure && stroke.pressures.length);
    const total = real.reduce((sum, stroke) => sum + stroke.pressures.length, 0);
    const step = Math.max(1, Math.ceil(total / STYLE_LEARNING.pressuresMax));
    const pressures: number[] = [];
    let index = 0;
    for (const stroke of real) for (const value of stroke.pressures) if (index++ % step === 0) pressures.push(value);
    if (pressures.length >= 50) {
      pressures.sort((a, b) => a - b);
      const at = (q: number) => pressures[Math.min(pressures.length - 1, Math.floor(q * pressures.length))]!;
      pen.pressure = { min: Math.round(at(0.05) * 1000) / 1000, max: Math.round(at(0.95) * 1000) / 1000 };
      habits.push("pressure");
    }
  }
  if (highlights.length >= STYLE_LEARNING.minHighlights) {
    const ownHighlights = highlights.filter(notRestyled);
    highlighter.color = mostUsed(hexOf(ownHighlights)) ?? highlighter.color;
    highlighter.width = clamp(mostUsed(ownHighlights.map((stroke) => round2(stroke.strokeWidth * (columnScale(stroke) ?? 1)))) ?? highlighter.width, 0.05, 12);
    habits.push("highlighter");
  }

  // Lines of page writing give the size, the line spacing and the slant; a word read twice in one shape, a glyph.
  const sizes: number[] = [];
  const shapes: Glyph[] = [];
  const multi: Array<{ height: number; lines: string[] }> = [];
  const sightings = new Map<string, Glyph[]>();
  for (const { group, text, scale } of read) {
    const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length || !/[\p{L}\p{N}]/u.test(text)) continue;
    const box = extent(group);
    if (lines.length > 1) {
      multi.push({ height: (box.bottom - box.top) * scale, lines });
      continue;
    }
    const guide = guideOf(box, lines[0]!);
    if (!guide) continue;
    sizes.push(guide.size * scale);
    // A glyph holds at most GLYPH_X_MAX x-heights: a longer line would be cut short and read as leaning less.
    if ((box.right - box.left) / guide.size > GLYPH_X_MAX) continue;
    const glyph = normaliseGlyph(group.strokes.map((stroke) => ({ points: absolute(stroke), pressures: stroke.simulatePressure ? [] : stroke.pressures })), guide);
    if (!glyph) continue;
    shapes.push(glyph);
    const word = lines[0]!;
    const perLetter = glyph.advance / [...word].length;
    if (!COMMON_WORDS.has(word) || perLetter < ADVANCE_PER_LETTER.min || perLetter > ADVANCE_PER_LETTER.max) continue;
    if (!validateStyleProfile({ ...defaultStyleProfile(), glyphs: { [word]: glyph } }).ok) continue;
    sightings.set(word, [...(sightings.get(word) ?? []), glyph]);
  }
  if (sizes.length >= STYLE_LEARNING.minSizes) {
    const size = median(sizes);
    pen.size = round2(clamp(size, 3, 40));
    habits.push("size");
    // A reading of several lines: its first line's ascent and its last line's descent, the rest line spacing.
    const spacing = multi
      .map(({ height, lines }) => (height / size - reachUp(lines[0]!) - reachDown(lines.at(-1)!)) / (lines.length - 1))
      .filter((value) => Number.isFinite(value) && value > 0);
    if (spacing.length) {
      pen.lineSpacing = round2(clamp(median(spacing), 1, 8));
      habits.push("line spacing");
    }
    // Upright counts: only too few stems leaves the slant as it was.
    const slant = slantOf(shapes);
    if (slant !== null) {
      pen.slant = clamp(slant, -45, 45);
      habits.push("slant");
    }
  }

  // Word samples: sightings whose widths agree within a quarter, the one of middle width kept. Only where the person
  // has no glyph of their own: learning replaces only keys it added whose glyph is still the one it saved.
  const glyphs: Record<string, Glyph> = Object.assign(Object.create(null), base.glyphs);
  const mine = new Set(ownKeys(base.glyphs, state.learned));
  let learned: string[] = state.learned.map(({ key }) => key).filter((key) => mine.has(key));
  const added: string[] = [];
  for (const [word, seen] of sightings) {
    const sorted = [...seen].sort((a, b) => a.advance - b.advance);
    const middle = sorted[Math.floor(sorted.length / 2)]!;
    if (sorted.filter((glyph) => Math.abs(glyph.advance - middle.advance) <= 0.25 * middle.advance).length < STYLE_LEARNING.minSightings) continue;
    if (ownGlyph(base.glyphs, word) && !mine.has(word)) continue;
    if (!mine.has(word) && Object.keys(glyphs).length >= GLYPH_KEYS_MAX) break;
    glyphs[word] = middle;
    learned = [word, ...learned.filter((key) => key !== word)];
    added.push(word);
  }
  // Past the cap, learning's oldest words go; they are all its own (checked above), never a taught one.
  for (const old of learned.slice(STYLE_LEARNING.wordsMax)) delete glyphs[old];
  learned = learned.slice(0, STYLE_LEARNING.wordsMax);

  if (!habits.length && !added.length) return null;
  const checked = validateStyleProfile({ ...base, pen, highlighter, palette, glyphs });
  if (!checked.ok) return null;
  // Hashes of the glyphs as stored (the check rebuilds each one).
  const kept = learned.map((key) => ({ key, hash: glyphHash(ownGlyph(checked.profile.glyphs, key)!) }));
  return { profile: checked.profile, learned: kept, summary: { at: now.toISOString(), strokes: own.length, read: read.length, words: added, habits } };
}

// ---------------------------------------------------------------- the pass

const allowed = (tx: Prisma.TransactionClient, account: string) =>
  tx.$queryRaw<unknown[]>`SELECT 1 FROM users WHERE id = ${account} AND handwriting_ai_at IS NOT NULL FOR SHARE`.then((rows) => rows.length > 0);

/**
 * The state written only while the account still allows it, with its row held: turning the setting off waits for
 * this and then deletes it, or this sees the setting off and writes nothing. False when it is off.
 */
const writeState = (db: PrismaClient, account: string, state: State) =>
  db.$transaction(async (tx) => {
    if (!(await allowed(tx, account))) return false;
    await saveState(tx, account, state);
    return true;
  });

/**
 * One learning pass for `account`. Scheduled (the daily pass): with enough new handwriting and a week since the last
 * pass, it gives a day's notice and learns the next day. `now: true` (Learn now) learns at once from whatever is new.
 * Run it through `queueLearning`.
 */
export async function learnHandwritingStyle(db: PrismaClient, account: string, options: { now?: boolean; at?: Date } = {}): Promise<LearningResult> {
  const at = options.at ?? new Date();
  const user = await db.user.findUnique({ where: { id: account }, select: { handwritingAiAt: true, ownerId: true, moduleSet: true } });
  if (!user || user.ownerId) return { status: "off" };
  if (!user.handwritingAiAt) {
    await db.preference.deleteMany({ where: { userId: account, key: STYLE_LEARNING_STATE } });
    return { status: "off" };
  }
  // The daily pass waits while the account has drawing turned off; Learn now is reached only with it on.
  if (!options.now && !hasModule(user.moduleSet, "drawings")) return { status: "off" };
  const state = await loadState(db, account);
  const moved = await newPages(db, account, state.pages);
  const pages = moved.filter((page) => page.strokes > 0);
  // Pages where only others wrote: read up to their seq, with nothing to read.
  const quiet = Object.fromEntries(moved.filter((page) => !page.strokes).map((page) => [page.pageId, page.seq]));
  const strokes = pages.reduce((sum, page) => sum + page.strokes, 0);
  if (!options.now) {
    // A notice is good for its own pass: one the daily pass missed for days is given again.
    if (state.after && at.getTime() > Date.parse(state.after) + 2 * STYLE_LEARNING.noticeHours * HOUR) state.after = undefined;
    const lastAt = state.last ? Date.parse(state.last.at) : 0;
    if (strokes < STYLE_LEARNING.minStrokes || at.getTime() - lastAt < STYLE_LEARNING.intervalDays * DAY) {
      if ((state.after || Object.keys(quiet).length) && !(await writeState(db, account, { ...state, pages: { ...state.pages, ...quiet }, after: undefined }))) return { status: "off" };
      return { status: "nothing", strokes };
    }
    if (!state.after) {
      const after = new Date(at.getTime() + STYLE_LEARNING.noticeHours * HOUR).toISOString();
      const noticed = await db.$transaction(async (tx) => {
        // With the account row held: turning the setting off waits for this, and then deletes the state it wrote.
        if (!(await allowed(tx, account))) return false;
        await saveState(tx, account, { ...state, after });
        await tx.notification.create({
          data: {
            userId: account,
            kind: "style_learning",
            title: "Learning your handwriting tomorrow",
            body: `Tomorrow Ensemble learns from ${strokes} new strokes of your handwriting in your own spaces. Pictures of some of it go to your skill learning model, so what Ensemble writes for you keeps looking like yours. Turn off "Let Ensemble's AI read and learn my handwriting" to stop it.`,
            url: "/settings?tab=handwriting",
          },
        });
        return true;
      });
      return noticed ? { status: "noticed", after, strokes } : { status: "off" };
    }
    if (Date.parse(state.after) > at.getTime()) return { status: "waiting", after: state.after };
  }
  if (!pages.length) {
    if (!(await writeState(db, account, { ...state, pages: { ...state.pages, ...quiet }, attempt: { at: at.toISOString(), status: "nothing" } }))) return { status: "off" };
    return { status: "nothing", strokes: 0 };
  }

  // The newest pages first, while the reading's budget and the stroke cap last. A page counts as read only when
  // every new group of the account's came back read (or is not writing); the rest wait for the next pass.
  const budget = newReadBudget();
  const own: FreedrawElement[] = [];
  const read: ReadGroup[] = [];
  const done: Record<string, number> = {};
  let why: string | null = null;
  for (const page of pages.slice(0, STYLE_LEARNING.pagesMax)) {
    if (budget.left <= 0 || budget.renderMs <= 0 || budget.reader === false || own.length >= STYLE_LEARNING.strokesMax) break;
    const seen = state.pages[page.pageId] ?? -1;
    const fresh = new Set(
      (await db.drawingElement.findMany({ where: { pageId: page.pageId, createdBy: account, seq: { gt: seen }, isDeleted: false }, select: { elementId: true } })).map((row) => row.elementId),
    );
    const rows = await pageElements(db, page.pageId);
    const consent = await consentOf(db, rows);
    // Habits count every new stroke, marks on typed text included, whose writer and last editor both allow it.
    // Ink an agent wrote in the person's hand is never learned from as theirs.
    const mineNew = strokesOf(rows.map((row) => row.element)).filter((stroke) => fresh.has(stroke.id) && consent.stroke(stroke.id) && !byAgent(stroke));
    const room = STYLE_LEARNING.strokesMax - own.length;
    // A page that would pass the cap waits for the next pass (unless it is the first, which is measured in part).
    if (mineNew.length > room && own.length > 0) break;
    own.push(...mineNew.slice(0, room));
    const handwriting = handwritingStrokes(rows.map((row) => row.element));
    const authorOf = new Map(rows.map((row) => [row.element.id, row.author]));
    const groups = strokeGroups(handwriting, (stroke) => authorOf.get(stroke.id) ?? null);
    const wanted = (group: StrokeGroup) => group.author === account && group.strokes.some((stroke) => fresh.has(stroke.id));
    const readings = await readHandwriting(db, { space: page.space, account, documentId: page.documentId, pageId: page.pageId, groups, eligible: consent.group, readNew: true, wanted, budget });
    let complete = true;
    for (const group of groups) {
      if (!wanted(group)) continue;
      const reading = readings.get(group.key);
      if (reading?.status === "later") {
        complete = false;
        why ??= reading.why;
        continue;
      }
      if (reading?.status !== "read" || !reading.text.trim()) continue;
      // Size, spacing, slant and glyphs come from page writing only: other ink has units of its own.
      const scale = PAGE_KINDS.has(page.targetKind) ? columnScale(group.strokes[0]!) : null;
      if (scale !== null) read.push({ group, text: reading.text.trim(), scale });
    }
    if (complete) done[page.pageId] = page.seq;
  }

  // Nothing could be read (no model that reads pictures, a paused agent, the hourly limit, a failed call): nothing
  // counts as read, and the daily pass tries again tomorrow without a new notice.
  if (!read.length && why) {
    if (!(await writeState(db, account, { ...state, pages: { ...state.pages, ...quiet }, attempt: { at: at.toISOString(), status: "retry", why } }))) return { status: "off" };
    return { status: "retry", why };
  }

  const stored = await storedProfile(db, account);
  const base = stored?.profile ?? defaultStyleProfile();
  const result = learnFrom(base, state, own, read, at);
  const merged = { ...state.pages, ...quiet, ...done };
  // Pages that are gone (deleted, or their target is) are dropped from the state.
  const live = new Set((await db.drawingPage.findMany({ where: { id: { in: Object.keys(merged) } }, select: { id: true } })).map((row) => row.id));
  const pagesRead = Object.fromEntries(Object.entries(merged).filter(([id]) => live.has(id)));
  const summary: LearningSummary = result?.summary ?? { at: at.toISOString(), strokes: own.length, read: read.length, words: [], habits: [] };
  const attempt: LearningAttempt = { at: at.toISOString(), status: result ? "learned" : "nothing" };

  // Saved with the account row held, as a Teach save is (routes/drawing-style.ts): turning the setting off waits
  // for this and then deletes what it wrote. The profile is read again after the reading, and a Teach save since
  // then wins (the version no longer matches): this pass is dropped and the next one tries again.
  const saved = await db.$transaction(async (tx) => {
    if (!(await allowed(tx, account))) return "off" as const;
    if (result) {
      const glyphCount = Object.keys(result.profile.glyphs).length;
      const profile = result.profile as unknown as Prisma.InputJsonValue;
      if (stored) {
        const { count } = await tx.drawingStyleProfile.updateMany({ where: { userId: account, version: stored.version }, data: { profile, glyphCount, version: { increment: 1 } } });
        if (!count) return "stale" as const;
      } else {
        const created = await tx.drawingStyleProfile.createMany({ data: [{ userId: account, profile, glyphCount }], skipDuplicates: true });
        if (!created.count) return "stale" as const;
      }
    }
    await saveState(tx, account, { pages: pagesRead, learned: result?.learned ?? state.learned, last: result ? summary : state.last, attempt, diagrams: state.diagrams });
    return "saved" as const;
  });
  if (saved === "off") return { status: "off" };
  if (saved === "stale") return { status: "stale" };
  // Read but too little to learn from: the notes count as read, and the pass says nothing was learned.
  return result ? { status: "learned", summary } : { status: "nothing", strokes: own.length };
}

/**
 * One pass over the diagrams the person made themselves (diagram-habits.ts): their layout, edges, labels and shapes,
 * by arithmetic, with nothing sent anywhere. Scheduled, at most weekly and only once a diagram of theirs changed;
 * Learn now runs it at once. The habits are kept on the handwriting profile, so with none saved there is nothing to
 * keep them on yet. A habit the person set stays theirs; colours are not learned.
 */
export async function learnDiagramStyle(db: PrismaClient, account: string, options: { now?: boolean; at?: Date } = {}): Promise<DiagramLearningResult> {
  const at = options.at ?? new Date();
  const user = await db.user.findUnique({ where: { id: account }, select: { handwritingAiAt: true, ownerId: true, moduleSet: true } });
  if (!user || user.ownerId || !user.handwritingAiAt) return { status: "off" };
  if (!options.now && !hasModule(user.moduleSet, "drawings")) return { status: "off" };
  if (!options.now && !(await diagramsDue(db, account, await loadState(db, account), at))) return { status: "nothing" };
  const stored = await storedProfile(db, account);
  if (!stored) return { status: "nothing" };
  const evidence = await diagramEvidence(db, account);
  const { habits, changed } = learnDiagramHabits(stored.profile.diagram, evidence);
  const checked = validateStyleProfile({ ...stored.profile, diagram: habits });
  if (!checked.ok) return { status: "nothing" };
  const moved = JSON.stringify(checked.profile.diagram) !== JSON.stringify(stored.profile.diagram);
  // With the account row held, as every state write is; a Teach save since the profile was read wins (the version
  // no longer matches), and the next pass tries again.
  const saved = await db.$transaction(async (tx) => {
    if (!(await allowed(tx, account))) return "off" as const;
    if (moved) {
      const profile = checked.profile as unknown as Prisma.InputJsonValue;
      const { count } = await tx.drawingStyleProfile.updateMany({ where: { userId: account, version: stored.version }, data: { profile, version: { increment: 1 } } });
      if (!count) return "stale" as const;
    }
    const state = await loadState(tx, account);
    await saveState(tx, account, { ...state, diagrams: { at: at.toISOString(), read: evidence.diagrams.length, changed } });
    return "saved" as const;
  });
  if (saved !== "saved") return { status: saved };
  return changed.length ? { status: "learned", changed } : { status: "nothing" };
}

/** The daily pass and Learn now: the person's handwriting from their notes, then their habits from their diagrams. */
export async function learnDrawingStyle(db: PrismaClient, account: string, options: { now?: boolean; at?: Date } = {}): Promise<{ handwriting: LearningResult; diagrams: DiagramLearningResult }> {
  const handwriting = await learnHandwritingStyle(db, account, options);
  const diagrams = handwriting.status === "off" ? ({ status: "off" } as const) : await learnDiagramStyle(db, account, options);
  return { handwriting, diagrams };
}
