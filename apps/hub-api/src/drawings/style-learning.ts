import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  GLYPH_KEYS_MAX,
  defaultStyleProfile,
  measureSlant,
  normaliseGlyph,
  ownGlyph,
  validateStyleProfile,
  type FreedrawElement,
  type Glyph,
  type StyleProfile,
} from "@ensemble/drawing";
import { handwritingStrokes, isHighlighter, strokeGroups, strokesOf, type StrokeGroup } from "./read.js";
import { newReadBudget, readHandwriting } from "./transcribe.js";
import { STYLE_LEARNING_STATE } from "./consent.js";
import { consentOf, pageElements } from "./view.js";

/**
 * Learning the person's handwriting from their notes (docs/stylus-drawing-build.md D6, "The style profile"): a pass
 * at most weekly, once enough new handwriting has gathered, with a day's notice; or at once with Learn now on
 * Settings › Handwriting. Only with the account's consent ("Let Ensemble's AI read and learn my handwriting"), and
 * only from ink the account wrote in its own spaces (a reading uses the space's models).
 *
 * Habits are arithmetic over the new strokes, with no model: the pen and highlighter colours and widths most used,
 * the palette, the pressure range, and from groups read as writing (W7's reading, skill learning's model order),
 * the x-height, line spacing and slant. A group read as one common word becomes that word's glyph when the Teach page
 * holds none for it. Taught glyphs are never replaced. What was read up to (each page's seq), which glyphs were
 * learned, and when, are kept in a `preference` row, not in the profile.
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
  /** Word glyphs learning keeps; the newest are kept. */
  wordsMax: 60,
  /** Samples a habit needs before it is learned. */
  minPenStrokes: 20,
  minHighlights: 5,
  minSizes: 3,
} as const;

export { STYLE_LEARNING_STATE };

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** How far letters reach in x-heights, as the Teach page's guide lines draw them. */
const ASCENT_EM = 1.75;
const DESCENT_EM = 0.7;
const ASCENDERS = /[bdfhklt0-9A-Z'"!?]/;
const DESCENDERS = /[gjpqy]/;

/** Words common enough in notes that a sample is worth keeping (lower case, as written mid-sentence). */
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

const State = z.object({
  /** Each page's seq learning has read up to. */
  pages: z.record(z.string(), z.number().int()).default({}),
  /** Set by the notice: the pass runs at or after it. */
  after: z.string().datetime().optional(),
  /** Glyph keys learning added (newest first); every other key is the person's own and never replaced. */
  learned: z.array(z.string()).default([]),
  last: Summary.optional(),
});
type State = z.infer<typeof State>;

/** What a pass came to. */
export type LearningResult =
  | { status: "off" }
  | { status: "nothing"; strokes: number }
  | { status: "noticed"; after: string; strokes: number }
  | { status: "waiting"; after: string }
  | { status: "stale" }
  | { status: "learned"; summary: LearningSummary };

/** What Settings › Handwriting shows about learning. */
export type LearningView = { last: LearningSummary | null; after: string | null; learned: string[] };

async function loadState(db: PrismaClient, account: string): Promise<State> {
  const row = await db.preference.findUnique({ where: { userId_key: { userId: account, key: STYLE_LEARNING_STATE } }, select: { value: true, deletedAt: true } });
  const parsed = State.safeParse(row && !row.deletedAt ? row.value : {});
  return parsed.success ? parsed.data : State.parse({});
}

function saveState(db: PrismaClient | Prisma.TransactionClient, account: string, state: State) {
  const value = state as unknown as Prisma.InputJsonValue;
  return db.preference.upsert({
    where: { userId_key: { userId: account, key: STYLE_LEARNING_STATE } },
    create: { userId: account, key: STYLE_LEARNING_STATE, value, source: "system" },
    update: { value, deletedAt: null },
  });
}

export async function learningView(db: PrismaClient, account: string): Promise<LearningView> {
  const state = await loadState(db, account);
  return { last: state.last ?? null, after: state.after ?? null, learned: state.learned };
}

/** After the profile is deleted: learning starts again from new notes only, with no glyph of its own. */
export async function resetLearning(db: PrismaClient | Prisma.TransactionClient, account: string): Promise<void> {
  const row = await db.preference.findUnique({ where: { userId_key: { userId: account, key: STYLE_LEARNING_STATE } }, select: { value: true } });
  const parsed = State.safeParse(row?.value ?? {});
  if (!row || !parsed.success) return;
  await saveState(db, account, { pages: parsed.data.pages, learned: [] });
}

type NewPage = { pageId: string; documentId: string; space: string; seq: number; strokes: number };

/** Pages in the account's own spaces where it wrote since learning last read them, most recently written first. */
async function newPages(db: PrismaClient, account: string, seen: Record<string, number>): Promise<NewPage[]> {
  return db.$queryRaw<NewPage[]>`
    SELECT e.page_id AS "pageId", p.document_id AS "documentId", e.user_id AS space, MAX(e.seq)::int AS seq, COUNT(*)::int AS strokes
    FROM drawing_elements e
    JOIN drawing_pages p ON p.id = e.page_id
    JOIN users s ON s.id = e.user_id AND (s.id = ${account} OR s.owner_id = ${account})
    LEFT JOIN jsonb_each_text(${JSON.stringify(seen)}::jsonb) r ON r.key = e.page_id
    WHERE e.created_by = ${account} AND NOT e.is_deleted AND e.data->>'type' = 'freedraw' AND e.seq > COALESCE(r.value::int, -1)
    GROUP BY e.page_id, p.document_id, e.user_id
    ORDER BY MAX(e.updated_at) DESC`;
}

/** A stroke colour the profile can keep (`#rrggbb`, lower case); named and rgb() colours are left out. */
const HEX = /^#[0-9a-f]{6}$/i;
const hexOf = (strokes: readonly FreedrawElement[]) => strokes.map((stroke) => stroke.strokeColor).filter((value) => HEX.test(value)).map((value) => value.toLowerCase());

const absolute = (stroke: FreedrawElement) => stroke.points.map(([px, py]) => [stroke.x + px, stroke.y + py] as [number, number]);

function mostUsed<T>(values: readonly T[]): T | undefined {
  const counts = new Map<T, number>();
  let best: T | undefined;
  let most = 0;
  for (const value of values) {
    const next = (counts.get(value) ?? 0) + 1;
    counts.set(value, next);
    if (next > most) {
      most = next;
      best = value;
    }
  }
  return best;
}

function byUse<T>(values: readonly T[]): T[] {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value]) => value);
}

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
};
const round2 = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/**
 * A line of writing's guide from its ink and its reading: letters reach `ASCENT_EM` above the baseline with an
 * ascender (or capital) and `DESCENT_EM` below with a descender, so the ink's height gives the x-height.
 */
function guideOf(group: StrokeGroup, text: string): { baseline: number; xHeight: number; size: number } | null {
  let top = Infinity;
  let bottom = -Infinity;
  for (const stroke of group.strokes) {
    for (const [, y] of absolute(stroke)) {
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  const up = ASCENDERS.test(text) ? ASCENT_EM : 1;
  const down = DESCENDERS.test(text) ? DESCENT_EM : 0;
  const size = (bottom - top) / (up + down);
  if (!Number.isFinite(size) || size <= 0) return null;
  const baseline = bottom - down * size;
  return { baseline, xHeight: baseline - size, size };
}

type Learned = { profile: StyleProfile; learned: string[]; summary: LearningSummary };

/** The profile with what the new strokes and their readings show; null when they show nothing worth saving. */
function learnFrom(base: StyleProfile, state: State, own: FreedrawElement[], read: Array<{ group: StrokeGroup; text: string }>, now: Date): Learned | null {
  const habits: string[] = [];
  const pen = { ...base.pen };
  const highlighter = { ...base.highlighter };
  let palette = base.palette;
  const pens = own.filter((stroke) => !isHighlighter(stroke));
  const highlights = own.filter((stroke) => isHighlighter(stroke));

  if (pens.length >= STYLE_LEARNING.minPenStrokes) {
    pen.color = mostUsed(hexOf(pens)) ?? pen.color;
    pen.width = clamp(mostUsed(pens.map((stroke) => stroke.strokeWidth)) ?? pen.width, 0.05, 8);
    palette = [...new Set([...byUse(hexOf(pens)), ...base.palette])].slice(0, 16);
    habits.push("pen", "colours");
    const pressures = pens.filter((stroke) => !stroke.simulatePressure).flatMap((stroke) => stroke.pressures);
    if (pressures.length >= 50) {
      pressures.sort((a, b) => a - b);
      const at = (q: number) => pressures[Math.min(pressures.length - 1, Math.floor(q * pressures.length))]!;
      pen.pressure = { min: Math.round(at(0.05) * 1000) / 1000, max: Math.round(at(0.95) * 1000) / 1000 };
      habits.push("pressure");
    }
  }
  if (highlights.length >= STYLE_LEARNING.minHighlights) {
    highlighter.color = mostUsed(hexOf(highlights)) ?? highlighter.color;
    highlighter.width = clamp(mostUsed(highlights.map((stroke) => stroke.strokeWidth)) ?? highlighter.width, 0.05, 12);
    habits.push("highlighter");
  }

  // Lines read as writing give the size, the line spacing and the slant; one common word gives a glyph.
  const sizes: number[] = [];
  const shapes: Glyph[] = [];
  const multi: Array<{ height: number; lines: number }> = [];
  const words = new Map<string, Glyph>();
  for (const { group, text } of read) {
    const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length || !/[\p{L}\p{N}]/u.test(text)) continue;
    if (lines.length > 1) {
      const ys = group.strokes.flatMap((stroke) => absolute(stroke).map(([, y]) => y));
      multi.push({ height: Math.max(...ys) - Math.min(...ys), lines: lines.length });
      continue;
    }
    const guide = guideOf(group, lines[0]!);
    if (!guide) continue;
    sizes.push(guide.size);
    const glyph = normaliseGlyph(group.strokes.map((stroke) => ({ points: absolute(stroke), pressures: stroke.simulatePressure ? [] : stroke.pressures })), guide);
    if (!glyph) continue;
    shapes.push(glyph);
    const word = lines[0]!;
    if (COMMON_WORDS.has(word) && !words.has(word) && validateStyleProfile({ ...defaultStyleProfile(), glyphs: { [word]: glyph } }).ok) words.set(word, glyph);
  }
  if (sizes.length >= STYLE_LEARNING.minSizes) {
    const size = median(sizes);
    pen.size = round2(clamp(size, 3, 40));
    habits.push("size");
    const spacing = multi.map(({ height, lines }) => (height / size - ASCENT_EM - DESCENT_EM) / (lines - 1)).filter((value) => Number.isFinite(value) && value > 0);
    if (spacing.length) {
      pen.lineSpacing = round2(clamp(median(spacing), 1, 8));
      habits.push("line spacing");
    }
    const slant = measureSlant(shapes);
    if (slant !== 0) {
      pen.slant = clamp(slant, -45, 45);
      habits.push("slant");
    }
  }

  // Word samples: only where the person has none of their own; learning's own are replaced by newer ones.
  const glyphs: Record<string, Glyph> = Object.assign(Object.create(null), base.glyphs);
  const mine = new Set(state.learned);
  let learned = [...state.learned];
  const added: string[] = [];
  for (const [word, glyph] of words) {
    if (ownGlyph(base.glyphs, word) && !mine.has(word)) continue;
    if (!mine.has(word) && Object.keys(glyphs).length >= GLYPH_KEYS_MAX) break;
    glyphs[word] = glyph;
    learned = [word, ...learned.filter((key) => key !== word)];
    added.push(word);
  }
  for (const old of learned.slice(STYLE_LEARNING.wordsMax)) delete glyphs[old];
  learned = learned.slice(0, STYLE_LEARNING.wordsMax);

  if (!habits.length && !added.length) return null;
  const checked = validateStyleProfile({ ...base, pen, highlighter, palette, glyphs });
  if (!checked.ok) return null;
  return {
    profile: checked.profile,
    learned,
    summary: { at: now.toISOString(), strokes: own.length, read: read.length, words: added, habits },
  };
}

/**
 * One learning pass for `account`. Scheduled (the daily pass): with enough new handwriting and a week since the last
 * pass, it gives a day's notice and learns the next day. `now: true` (Learn now) learns at once from whatever is new.
 */
export async function learnHandwritingStyle(db: PrismaClient, account: string, options: { now?: boolean; at?: Date } = {}): Promise<LearningResult> {
  const at = options.at ?? new Date();
  const user = await db.user.findUnique({ where: { id: account }, select: { handwritingAiAt: true, ownerId: true } });
  if (!user || user.ownerId) return { status: "off" };
  if (!user.handwritingAiAt) {
    await db.preference.deleteMany({ where: { userId: account, key: STYLE_LEARNING_STATE } });
    return { status: "off" };
  }
  const state = await loadState(db, account);
  const pages = await newPages(db, account, state.pages);
  const strokes = pages.reduce((sum, page) => sum + page.strokes, 0);
  if (!options.now) {
    const lastAt = state.last ? Date.parse(state.last.at) : 0;
    if (strokes < STYLE_LEARNING.minStrokes || at.getTime() - lastAt < STYLE_LEARNING.intervalDays * DAY) return { status: "nothing", strokes };
    if (!state.after) {
      const after = new Date(at.getTime() + STYLE_LEARNING.noticeHours * HOUR).toISOString();
      await db.$transaction(async (tx) => {
        await saveState(tx, account, { ...state, after });
        await tx.notification.create({
          data: {
            userId: account,
            kind: "style_learning",
            title: "Learning your handwriting tomorrow",
            body: `Tomorrow Ensemble learns from ${strokes} new strokes of your handwriting, reading some of it with your skill learning model, so what it writes for you keeps looking like yours. Turn off "Let Ensemble's AI read and learn my handwriting" to stop it.`,
            url: "/settings?tab=handwriting",
          },
        });
      });
      return { status: "noticed", after, strokes };
    }
    if (Date.parse(state.after) > at.getTime()) return { status: "waiting", after: state.after };
  }
  if (!pages.length) return { status: "nothing", strokes: 0 };

  // Read the newest pages first, up to the pass's bounds; pages left over wait for the next pass.
  const taken = pages.slice(0, STYLE_LEARNING.pagesMax);
  const budget = newReadBudget();
  const own: FreedrawElement[] = [];
  const read: Array<{ group: StrokeGroup; text: string }> = [];
  for (const page of taken) {
    const seen = state.pages[page.pageId] ?? -1;
    const fresh = new Set(
      (await db.drawingElement.findMany({ where: { pageId: page.pageId, createdBy: account, seq: { gt: seen }, isDeleted: false }, select: { elementId: true } })).map((row) => row.elementId),
    );
    const rows = await pageElements(db, page.pageId);
    const handwriting = handwritingStrokes(rows.map((row) => row.element));
    // Habits count every new stroke, marks on typed text included (a highlighter is mostly used on typed words).
    for (const stroke of strokesOf(rows.map((row) => row.element))) if (fresh.has(stroke.id) && own.length < STYLE_LEARNING.strokesMax) own.push(stroke);
    const authorOf = new Map(rows.map((row) => [row.element.id, row.author]));
    const groups = strokeGroups(handwriting, (stroke) => authorOf.get(stroke.id) ?? null);
    const consent = await consentOf(db, rows);
    const mineNow = (group: StrokeGroup) => group.author === account && group.strokes.some((stroke) => fresh.has(stroke.id));
    const readings = await readHandwriting(db, {
      space: page.space,
      account,
      documentId: page.documentId,
      pageId: page.pageId,
      groups,
      eligible: consent.group,
      readNew: true,
      wanted: mineNow,
      budget,
    });
    for (const group of groups) {
      const reading = readings.get(group.key);
      if (mineNow(group) && reading?.status === "read" && reading.text.trim()) read.push({ group, text: reading.text.trim() });
    }
  }

  const row = await db.drawingStyleProfile.findUnique({ where: { userId: account }, select: { version: true, profile: true } });
  const stored = row ? validateStyleProfile(row.profile) : null;
  const base = stored?.ok ? stored.profile : defaultStyleProfile();
  const result = learnFrom(base, state, own, read, at);
  const pagesRead = { ...state.pages, ...Object.fromEntries(taken.map((page) => [page.pageId, page.seq])) };
  const summary: LearningSummary = result?.summary ?? { at: at.toISOString(), strokes: own.length, read: read.length, words: [], habits: [] };

  // Saved with the account row held, as a Teach save is (routes/drawing-style.ts): turning the setting off waits
  // for this and then deletes what it wrote, and a save from the Teach page since this pass began wins.
  const saved = await db.$transaction(async (tx) => {
    const allowed = await tx.$queryRaw<unknown[]>`SELECT 1 FROM users WHERE id = ${account} AND handwriting_ai_at IS NOT NULL FOR SHARE`;
    if (!allowed.length) return "off" as const;
    if (result) {
      const glyphCount = Object.keys(result.profile.glyphs).length;
      const profile = result.profile as unknown as Prisma.InputJsonValue;
      if (row) {
        const { count } = await tx.drawingStyleProfile.updateMany({ where: { userId: account, version: row.version }, data: { profile, glyphCount, version: { increment: 1 } } });
        if (!count) return "stale" as const;
      } else {
        const created = await tx.drawingStyleProfile.createMany({ data: [{ userId: account, profile, glyphCount }], skipDuplicates: true });
        if (!created.count) return "stale" as const;
      }
    }
    await saveState(tx, account, { pages: pagesRead, learned: result?.learned ?? state.learned, last: summary });
    return "saved" as const;
  });
  if (saved === "off") return { status: "off" };
  if (saved === "stale") return { status: "stale" };
  // Read but too little to learn from: the notes count as read, and the pass says nothing was learned.
  return result ? { status: "learned", summary } : { status: "nothing", strokes: own.length };
}
