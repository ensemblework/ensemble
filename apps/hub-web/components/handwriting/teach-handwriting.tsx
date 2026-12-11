"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eraser, Hand, MousePointer2, PenLine, Redo2, Undo2, X } from "lucide-react";
import { type RefObject, memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { type Glyph, type StyleProfile, ownGlyph, renderInkSpec, strokeSvgPath } from "@ensemble/drawing";
import { confirmAction } from "@/components/ask-dialog";
import { InkLayer, InkOverlay, useInk } from "@/components/ink";
import { useHubScheme } from "@/components/ink/context";
import type { InkElement } from "@/components/ink/element";
import type { InkMode } from "@/components/ink/input";
import { PEN_COLORS, PEN_WIDTHS, displayColor } from "@/components/ink/theme";
import { markUnsaved } from "@/components/settings/unsaved";
import { confirmHandwritingOff, handwritingOffNote } from "./consent";
import { DiagramHabitsCard } from "./diagram-habits";
import { useToast } from "@/components/toast";
import { SectionCard, SettingRow, SkeletonRows, Toggle, cx } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { DRAWING_STYLE_QUERY, type DrawingStyleView, type LearningView, drawingStyleApi } from "@/lib/api-draw-style";
import {
  GUIDE,
  PREVIEW_TEXT,
  TEACH_KEYS,
  TEACH_SECTIONS,
  type TeachSection,
  boxFrameId,
  boxFromGlyph,
  glyphsFromBoxes,
  missingCharacters,
  penStrokes,
  previewSpec,
  profileFromBoxes,
} from "./teach";
import "./handwriting.css";

/**
 * Settings › Handwriting: Teach my handwriting (docs/stylus-drawing-build.md D6). One bounded ink frame per box;
 * the boxes become the glyphs of the account's style profile, and the preview writes a sentence with them through
 * `renderInkSpec`, the same renderer an agent's ink spec goes through.
 */
export function HandwritingTab() {
  // While a learning pass runs, its outcome is fetched every few seconds.
  const query = useQuery({ queryKey: DRAWING_STYLE_QUERY, queryFn: drawingStyleApi.get, refetchInterval: (current) => (current.state.data?.learning?.running ? 1_500 : false) });
  // A new generation remounts the boxes from what is saved: after Discard, a delete, or a save made elsewhere.
  const [generation, setGeneration] = useState(0);
  const reload = useCallback(async () => {
    await query.refetch();
    setGeneration((n) => n + 1);
  }, [query]);
  if (query.isPending) return <SkeletonRows count={4} rowClassName="h-28" className="space-y-5" />;
  if (query.isError) {
    return (
      <SectionCard title="Teach my handwriting" description={`Your handwriting could not be loaded. ${query.error.message}`}>
        <button type="button" className="btn" onClick={() => void query.refetch()}>
          Try again
        </button>
      </SectionCard>
    );
  }
  return <Teach key={generation} view={query.data} onReload={reload} />;
}

/**
 * Pen first on a tablet (a finger scrolls); a mouse writes on a computer. The primary pointer decides, so a laptop
 * with a touch screen still writes with its mouse.
 */
function startingMode(): InkMode {
  if (typeof window === "undefined" || !window.matchMedia) return "pen";
  return window.matchMedia("(pointer: coarse)").matches ? "pen" : "draw";
}

/** The account's switch, as Settings › Account shows it (docs/stylus-drawing-build.md D6). */
const CONSENT_TITLE = "Let Ensemble's AI read and learn my handwriting";
const CONSENT_NOTE = "Needed to save your handwriting. Turning this off deletes the handwriting you taught and what was learned.";

/** What learning from notes does, and what it last did (`at` in the person's own date format). */
function learningNote(learning: LearningView | undefined, allowed: boolean): string {
  const how =
    "Each week, once you have written enough in your notes, Ensemble learns your pen, size and slant from them, and common words you write. Pictures of your handwriting from notes in your own spaces go to your skill learning model. It never replaces a letter or word you taught.";
  if (!allowed) return how;
  if (learning?.running) return `Learning from your notes now. ${how}`;
  if (learning?.after) {
    const after = new Date(learning.after);
    const when = after.getTime() <= Date.now() ? "on the next daily pass" : after.toDateString() === new Date().toDateString() ? "later today" : "tomorrow";
    return `Learning from your notes ${when}. ${how}`;
  }
  const day = (at: string) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const attempt = learning?.attempt;
  if (attempt?.status === "retry") return `On ${day(attempt.at)} your handwriting could not be read (${attempt.why ?? "no model answered"}); Ensemble tries again on the next daily pass. ${how}`;
  const last = learning?.last;
  if (attempt?.status === "nothing" && (!last || attempt.at > last.at)) return `Nothing new to learn from on ${day(attempt.at)}. ${how}`;
  if (!last) return how;
  const what = [...last.habits, ...(last.words.length ? [`${last.words.length === 1 ? "the word" : `${last.words.length} words:`} ${last.words.map((word) => `“${word}”`).join(", ")}`] : [])];
  return `Last learned ${day(last.at)}: ${what.join(", ")}. ${how}`;
}

type Boxes = ReadonlyMap<string, InkElement[]>;

/** The boxes the person taught, drawn from the profile. Words learned from notes are not drawn as if taught. */
function boxesFrom(profile: StyleProfile | null, learned: ReadonlySet<string>): Map<string, InkElement[]> {
  const boxes = new Map<string, InkElement[]>();
  if (!profile) return boxes;
  for (const section of TEACH_SECTIONS) {
    for (const key of section.keys) {
      if (learned.has(key)) continue;
      const glyph = ownGlyph(profile.glyphs, key);
      if (glyph) boxes.set(key, boxFromGlyph(glyph, section.box, profile.pen));
    }
  }
  return boxes;
}

function Teach({ view, onReload }: { view: DrawingStyleView; onReload: () => Promise<void> }) {
  const client = useQueryClient();
  const toast = useToast();
  // Saving needs the account's switch on; turning it off here deletes the handwriting, so it asks first.
  const me = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: 30_000 });
  const allowed = me.data?.user.handwritingAi === true;
  const consent = useMutation({
    mutationFn: ({ on }: { on: boolean; lost: { saved: boolean; unsaved: boolean } }) => api.updateMe({ handwritingAi: on }),
    onSuccess: async (result, { on, lost }) => {
      client.setQueryData<Awaited<ReturnType<typeof api.me>>>(["me"], (old) => (old ? { ...old, user: { ...old.user, ...result.user } } : old));
      if (!on) {
        toast(handwritingOffNote(lost), { tone: "ok" });
        await onReload();
      }
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const [mode, setMode] = useState<InkMode>(startingMode);
  // Keys learning from notes filled and the person has not taught: kept on save while their box stays empty.
  const learned = useMemo(() => new Set(view.learning?.learned ?? []), [view.learning?.learned]);
  const [boxes, setBoxes] = useState<Boxes>(() => boxesFrom(view.profile, learned));
  const [dirty, setDirty] = useState(false);
  const [version, setVersion] = useState(view.version);
  const [conflict, setConflict] = useState<string | null>(null);
  const cache = useRef(new WeakMap<readonly InkElement[], Glyph | null>());
  const glyphs = useMemo(() => glyphsFromBoxes(boxes, cache.current), [boxes]);
  const written = Object.keys(glyphs).length;
  const saved = view.profile !== null;

  // Off clears the boxes (the page reloads from what is left, which is nothing), so it asks when that loses letters.
  const switchConsent = async (on: boolean) => {
    const lost = { saved, unsaved: dirty && written > 0 };
    if (!on && !(await confirmHandwritingOff(lost))) return;
    consent.mutate({ on, lost });
  };

  useEffect(() => {
    markUnsaved("handwriting", dirty);
    return () => markUnsaved("handwriting", false);
  }, [dirty]);

  const onBoxChange = useCallback((key: string, changed: InkElement[]) => {
    setBoxes((current) => {
      const byId = new Map((current.get(key) ?? []).map((element) => [element.id, element]));
      for (const element of changed) byId.set(element.id, element);
      const next = new Map(current);
      next.set(key, [...byId.values()]);
      return next;
    });
    setDirty(true);
  }, []);

  const save = useMutation({
    mutationFn: () => drawingStyleApi.save(profileFromBoxes(view.profile, boxes, glyphs, learned), version),
    onSuccess: (next) => {
      client.setQueryData(DRAWING_STYLE_QUERY, { ...next, learning: next.learning ?? view.learning });
      setVersion(next.version);
      setDirty(false);
      setConflict(null);
      toast("Handwriting saved", { tone: "ok" });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) setConflict(error.message);
      else toast(`Handwriting not saved. ${error.message}`, { tone: "error" });
    },
  });

  const remove = useMutation({
    mutationFn: drawingStyleApi.remove,
    onSuccess: async () => {
      setDirty(false);
      toast("Handwriting deleted", { tone: "ok" });
      await onReload();
    },
    onError: (error) => toast(`Handwriting not deleted. ${error.message}`, { tone: "error" }),
  });

  // Learn now: what the person wrote in their notes since the last pass, in the background. It saves the profile,
  // so it waits for unsaved boxes to be saved or discarded; when it is done the page shows what it came to.
  const running = view.learning?.running === true;
  // When this page asked: an outcome from before then is not its own (a daily pass ran instead, or the pass failed).
  const asked = useRef<string | null>(null);
  const learn = useMutation({
    mutationFn: drawingStyleApi.learn,
    onSuccess: ({ startedAt, ...next }) => {
      asked.current = startedAt;
      client.setQueryData(DRAWING_STYLE_QUERY, next);
    },
    onError: (error) => toast(`Not learned. ${error.message}`, { tone: "error" }),
  });
  const wasRunning = useRef(running);
  const dirtyNow = useRef(dirty);
  dirtyNow.current = dirty;
  useEffect(() => {
    // Only a pass this page asked for is reported; a daily pass ending while the page is open just updates the row.
    if (wasRunning.current && !running && asked.current) {
      const attempt = view.learning?.attempt;
      const since = asked.current;
      asked.current = null;
      // The same pass also learns from the diagrams the person made: said with the notes' outcome.
      const fromDiagrams = view.learning?.diagrams;
      const diagrams = Boolean(fromDiagrams && fromDiagrams.at >= since && fromDiagrams.changed.length);
      if (!attempt || attempt.at < since) toast("Ensemble could not learn from your notes just now. Try again in a minute.", { tone: "error" });
      else if (attempt.status === "learned") toast(diagrams ? "Learned from your notes and your diagrams" : "Learned from your notes", { tone: "ok" });
      else if (attempt.status === "retry") toast(`Your handwriting could not be read: ${attempt.why ?? "no model answered"}`, { tone: "error" });
      else if (diagrams) toast("Learned how you draw diagrams. Nothing new in your notes yet.", { tone: "ok" });
      else toast("Nothing new to learn from yet. Write in your notes and try again.", { tone: "ok" });
      // Boxes being written in keep their ink; the next save is told the handwriting changed.
      if ((attempt?.status === "learned" || diagrams) && !dirtyNow.current) void onReload();
    }
    wasRunning.current = running;
  }, [running, view.learning?.attempt, view.learning?.diagrams, toast, onReload]);

  const askDelete = async () => {
    const yes = await confirmAction({
      title: "Delete your handwriting?",
      body: "Ensemble forgets the letters you taught it and writes typed text instead. Your drawings and notes stay as they are.",
      confirm: "Delete handwriting",
      danger: true,
    });
    if (yes) remove.mutate();
  };

  return (
    <InkLayer.Root mode={mode} onModeChange={setMode}>
      <div className="hw" data-handwriting>
        <SectionCard
          title="Teach my handwriting"
          description="Write each letter once in its box, with the pen you take notes with. Ensemble learns your hand from them, so writing it adds for you looks like yours. Your handwriting is yours alone, in every space."
          actions={
            <span className="hw-count">
              {written} of {TEACH_KEYS.length} written
            </span>
          }
        >
          <Preview base={view.profile} boxes={boxes} glyphs={glyphs} learned={learned} />
          <div className="hw-consent">
            <SettingRow title={CONSENT_TITLE} description={CONSENT_NOTE}>
              <Toggle label={CONSENT_TITLE} checked={allowed} disabled={!me.data || consent.isPending || save.isPending} onChange={(on) => void switchConsent(on)} />
            </SettingRow>
            <SettingRow title="Learn from my notes" description={learningNote(view.learning, allowed)}>
              <button
                type="button"
                className="btn"
                disabled={!allowed || dirty || running || learn.isPending || save.isPending || consent.isPending}
                title={!allowed ? "Turn on the switch above first" : dirty ? "Save or discard your changes first" : undefined}
                onClick={() => learn.mutate()}
              >
                {running || learn.isPending ? "Learning…" : "Learn now"}
              </button>
            </SettingRow>
          </div>
        </SectionCard>

        <div className="hw-sheet">
          <PenTray />
          <InkLayer.Surface className="hw-surface">
            {TEACH_SECTIONS.map((section) => (
              <SectionBoxes key={section.id} section={section} boxes={boxes} glyphs={glyphs} onChange={onBoxChange} />
            ))}
          </InkLayer.Surface>
        </div>

        <DiagramHabitsCard
          profile={view.profile}
          version={version}
          allowed={allowed}
          learning={view.learning?.diagrams}
          onSaved={(next) => {
            client.setQueryData(DRAWING_STYLE_QUERY, next);
            setVersion(next.version);
          }}
        />

        {saved ? (
          <SectionCard
            title="Delete my handwriting"
            description="Ensemble forgets your letters and writes typed text instead. Drawings and notes stay as they are."
            actions={
              <button type="button" className="btn btn-danger" disabled={remove.isPending} onClick={() => void askDelete()}>
                {remove.isPending ? "Deleting…" : "Delete handwriting"}
              </button>
            }
          />
        ) : null}

        {dirty || conflict ? (
          <div className="hw-savebar" role="region" aria-label="Save handwriting">
            <p className="hw-savebar-text" role={conflict ? "alert" : undefined}>
              {conflict ?? (!allowed ? "To save your handwriting, turn on “Let Ensemble's AI read and learn my handwriting” above." : written ? "Your handwriting has changes that are not saved." : "Every box is empty. Saving keeps no letters.")}
            </p>
            <div className="hw-savebar-actions">
              {conflict ? (
                <button type="button" className="btn" onClick={() => void onReload()}>
                  Load saved handwriting
                </button>
              ) : (
                <>
                  <button type="button" className="btn" disabled={save.isPending} onClick={() => void onReload()}>
                    Discard
                  </button>
                  <button type="button" className="btn-primary" disabled={!allowed || consent.isPending || save.isPending || (!written && !saved)} onClick={() => save.mutate()}>
                    {save.isPending ? "Saving…" : "Save handwriting"}
                  </button>
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </InkLayer.Root>
  );
}

// ---------------------------------------------------------------- preview

/** Room around the preview's writing, in CSS pixels. */
const PAPER_INSET = 16;

/**
 * The preview never changes its own size: its paper is a fixed height (CSS) and the writing scales down to fit,
 * and the untaught letters keep one reserved line. Anything that grew here while a person writes would move the
 * boxes under their pen between two strokes of a letter.
 */
function Preview({ base, boxes, glyphs, learned }: { base: StyleProfile | null; boxes: Boxes; glyphs: Record<string, Glyph>; learned: ReadonlySet<string> }) {
  const scheme = useHubScheme();
  const inputId = useId();
  const [text, setText] = useState(PREVIEW_TEXT);
  const paper = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const node = paper.current;
    if (!node) return;
    const measure = () => setSize({ width: Math.floor(node.clientWidth), height: Math.floor(node.clientHeight) });
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, []);
  const profile = useMemo(() => profileFromBoxes(base, boxes, glyphs, learned), [base, boxes, glyphs, learned]);
  const rendered = useMemo(() => {
    const spec = previewSpec(text, glyphs);
    const column = size.width - 2 * PAPER_INSET;
    if (!spec || column < 80 || size.height < 40) return null;
    // A fixed seed: the preview changes only when the letters or the words do.
    const out = renderInkSpec(spec, profile, { seed: 11, change: "preview", column, now: 0 });
    if (!out.elements.length) return null;
    const ink = (out.spaces[0]?.space ?? 0) * column;
    const scale = Math.min(1, (size.height - 8) / ink);
    // The writing space has 6 units of room of its own on each side; the rest of the inset is added here.
    const x = PAPER_INSET - 6 * scale + ((1 - scale) * column) / 2;
    const y = (size.height - ink * scale) / 2;
    const words = spec.items[0]?.kind === "write" ? spec.items[0].text.replace(/\n/g, " ") : "";
    return { elements: out.elements, words, transform: `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${scale.toFixed(3)})` };
  }, [glyphs, profile, size, text]);
  const taught = Object.keys(glyphs).length > 0;
  const missing = useMemo(() => (taught ? missingCharacters(text, glyphs) : []), [glyphs, taught, text]);

  return (
    <div className="hw-preview">
      <div
        ref={paper}
        className="hw-paper"
        data-preview={rendered ? "ink" : "empty"}
        role={rendered ? "img" : undefined}
        aria-label={rendered ? `Preview: “${rendered.words}” in your handwriting` : undefined}
      >
        {rendered ? (
          <InkOverlay elements={rendered.elements} transform={rendered.transform} scheme={scheme} />
        ) : (
          <p className="hw-paper-empty">{taught ? "Teach a few more letters and these words appear in your hand." : "Write a few letters below and this sentence appears in your hand."}</p>
        )}
      </div>
      <div className="hw-preview-foot">
        <label htmlFor={inputId} className="hw-preview-label">
          Try other words
        </label>
        <input id={inputId} className="field hw-preview-input" value={text} maxLength={160} onChange={(event) => setText(event.target.value)} spellCheck={false} />
        <p className="hw-missing">
          {missing.length ? (
            <>
              <span className="hw-missing-label">Not taught yet:</span>
              {missing.map((char) => (
                <kbd key={char}>{char}</kbd>
              ))}
            </>
          ) : taught ? (
            <span className="hw-missing-label">Every letter of these words is taught.</span>
          ) : null}
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the pen tray

const SAMPLE: Array<readonly [number, number]> = [
  [3, 13],
  [9, 8],
  [15, 11],
  [21, 6],
  [25, 8],
];

function WidthSample({ width, color }: { width: number; color: string }) {
  const d = useMemo(() => strokeSvgPath({ points: SAMPLE, pressures: [0.3, 0.55, 0.65, 0.55, 0.35], simulatePressure: false, strokeWidth: width }, true), [width]);
  return (
    <svg width="28" height="20" viewBox="0 0 28 20" aria-hidden="true">
      <path d={d} fill={color} />
    </svg>
  );
}

/** The pen's widths and colours: in the tray when it is wide, in the style menu's popover when it is not. */
function PenStyles() {
  const ink = useInk();
  const scheme = useHubScheme();
  const pen = ink.styles.pen;
  const pick = (patch: { width?: number; color?: string }) => {
    ink.setStyle("pen", patch);
    ink.setTool("pen");
  };
  return (
    <>
      <div className="hw-tray-group" role="radiogroup" aria-label="Pen width">
        {PEN_WIDTHS.map((choice) => (
          <button key={choice.width} type="button" role="radio" aria-checked={pen.width === choice.width} className="ink-btn ink-width" aria-label={`${choice.name} pen`} title={`${choice.name} pen`} onClick={() => pick({ width: choice.width })}>
            <WidthSample width={choice.width} color={displayColor(pen.color, scheme, false)} />
          </button>
        ))}
      </div>
      <span className="ink-sep" aria-hidden="true" />
      <div className="hw-tray-group" role="radiogroup" aria-label="Pen colour">
        {PEN_COLORS.map((swatch) => (
          <button key={swatch.color} type="button" role="radio" aria-checked={pen.color === swatch.color} className="ink-btn ink-swatch" aria-label={swatch.name} title={swatch.name} onClick={() => pick({ color: swatch.color })}>
            <span className="ink-dot" style={{ background: displayColor(swatch.color, scheme, false) }} />
          </button>
        ))}
      </div>
    </>
  );
}

function StyleMenu() {
  const ink = useInk();
  const scheme = useHubScheme();
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open]);
  return (
    <div
      ref={menu}
      className="hw-style-menu"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        // Escape closes the menu only; it does not also end Draw mode.
        event.stopPropagation();
        setOpen(false);
      }}
    >
      <button type="button" className="ink-btn" aria-haspopup="true" aria-expanded={open} aria-label="Pen width and colour" title="Pen width and colour" onClick={() => setOpen((value) => !value)}>
        <WidthSample width={ink.styles.pen.width} color={displayColor(ink.styles.pen.color, scheme, false)} />
      </button>
      {open ? (
        <div className="hw-popover" role="group" aria-label="Pen width and colour">
          <PenStyles />
        </div>
      ) : null}
    </div>
  );
}

/** Pen and eraser, the pen's width and colour (they become the profile's pen), undo and redo. */
/**
 * The floating assistant button stays put while the page scrolls under it. Before the tray sticks to the top (on a
 * phone, the first screen), the tray can pass under the button and the button would cover its right end, the
 * Finger switch. The button steps aside while they meet in the lower half of the screen; a button the person
 * parked near the top, where the stuck tray is, stays where they put it.
 */
function useLauncherAside(tray: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const root = document.documentElement;
    let frame = 0;
    let watched: HTMLElement | null = null;
    const moves = new MutationObserver(() => soon());
    const check = () => {
      frame = 0;
      const button = document.querySelector<HTMLElement>("body > .ask-launcher");
      if (button && button !== watched) {
        // It moves by its own style (a new measure, a drag) without the page scrolling.
        watched = button;
        moves.disconnect();
        moves.observe(button, { attributes: true, attributeFilter: ["style", "hidden", "data-dragging"] });
      }
      const bar = tray.current?.getBoundingClientRect();
      const spot = button && !button.hidden && button.dataset.dragging !== "1" ? button.getBoundingClientRect() : null;
      const meet = Boolean(bar && spot && spot.width > 0 && bar.top > window.innerHeight / 2 && bar.bottom > spot.top && bar.top < spot.bottom && bar.right > spot.left && bar.left < spot.right);
      root.toggleAttribute("data-launcher-aside", meet);
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    soon();
    window.addEventListener("scroll", soon, { capture: true, passive: true });
    window.addEventListener("resize", soon);
    // The button is added to the page after its first measure.
    const watch = new MutationObserver(soon);
    watch.observe(document.body, { childList: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", soon, { capture: true });
      window.removeEventListener("resize", soon);
      watch.disconnect();
      moves.disconnect();
      root.removeAttribute("data-launcher-aside");
    };
  }, [tray]);
}

function PenTray() {
  const ink = useInk();
  const tray = useRef<HTMLDivElement>(null);
  useLauncherAside(tray);
  // Before a pen is seen, Draw mode lets a mouse (a finger on a touch screen) write; after one, the finger switch.
  const coarse = useMemo(() => typeof window !== "undefined" && window.matchMedia?.("(any-pointer: coarse)").matches === true, []);
  const finger = ink.penSeen || coarse;
  const pressed = ink.penSeen ? ink.fingerDraws : ink.mode === "draw";
  const toggle = () => (ink.penSeen ? ink.setFingerDraws(!ink.fingerDraws) : ink.setMode(ink.mode === "draw" ? "pen" : "draw"));
  const what = ink.penSeen ? "Write with finger" : "Write with mouse or finger";
  return (
    <div ref={tray} className="hw-tray" role="toolbar" aria-label="Pen" data-ink-chrome>
      <div className="hw-tray-group" role="radiogroup" aria-label="Tool">
        <button type="button" role="radio" aria-checked={ink.tool !== "eraser"} className="ink-btn ink-tool" aria-label="Pen" title="Pen" onClick={() => ink.setTool("pen")}>
          <PenLine size={20} aria-hidden="true" />
        </button>
        <button type="button" role="radio" aria-checked={ink.tool === "eraser"} className="ink-btn ink-tool" aria-label="Eraser" title="Eraser" onClick={() => ink.setTool("eraser")}>
          <Eraser size={20} aria-hidden="true" />
        </button>
      </div>
      <span className="ink-sep" aria-hidden="true" />
      <div className="hw-tray-inline">
        <PenStyles />
      </div>
      <StyleMenu />
      <span className="ink-sep" aria-hidden="true" />
      <div className="hw-tray-group">
        <button type="button" className="ink-btn" aria-label="Undo" title="Undo" disabled={!ink.canUndo} onClick={ink.undo}>
          <Undo2 size={20} aria-hidden="true" />
        </button>
        <button type="button" className="ink-btn" aria-label="Redo" title="Redo" disabled={!ink.canRedo} onClick={ink.redo}>
          <Redo2 size={20} aria-hidden="true" />
        </button>
      </div>
      <button type="button" className="hw-mouse" aria-pressed={pressed} aria-label={what} title={what} onClick={toggle}>
        {finger ? <Hand size={18} aria-hidden="true" /> : <MousePointer2 size={18} aria-hidden="true" />}
        <span className="hw-mouse-label">{finger ? "Finger" : "Mouse"}</span>
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- boxes

function SectionBoxes({ section, boxes, glyphs, onChange }: { section: TeachSection; boxes: Boxes; glyphs: Record<string, Glyph>; onChange: (key: string, changed: InkElement[]) => void }) {
  const done = section.keys.filter((key) => glyphs[key]).length;
  const titleId = useId();
  return (
    <section className="hw-section" aria-labelledby={titleId} data-section={section.id}>
      <header className="hw-section-head">
        <h3 id={titleId} className="hw-section-title">
          {section.title}
        </h3>
        <span className={cx("hw-section-count", done === section.keys.length && "hw-section-count-done")}>
          {done} of {section.keys.length}
        </span>
        <p className="hw-section-hint">{section.hint}</p>
      </header>
      <div className={cx("hw-grid", section.box.width > section.box.height && "hw-grid-words")}>
        {section.keys.map((key) => (
          <Box key={key} char={key} box={section.box} elements={boxes.get(key) ?? EMPTY} onChange={onChange} />
        ))}
      </div>
    </section>
  );
}

const EMPTY: InkElement[] = [];

/** How a key is read out: "a", "capital A", "full stop". */
function spoken(key: string): string {
  const names: Record<string, string> = { ".": "full stop", ",": "comma", "?": "question mark", "!": "exclamation mark", "'": "apostrophe", '"': "quotation mark", "-": "hyphen", ":": "colon", ";": "semicolon", "(": "opening bracket", ")": "closing bracket", "/": "slash", "&": "ampersand" };
  if (names[key]) return names[key];
  if (key.length === 1 && key !== key.toLowerCase()) return `capital ${key}`;
  return key;
}

const Box = memo(function Box({ char, box, elements, onChange }: { char: string; box: { width: number; height: number }; elements: InkElement[]; onChange: (key: string, changed: InkElement[]) => void }) {
  const ink = useInk();
  const strokes = penStrokes(elements);
  const written = strokes.length > 0;
  const frameId = boxFrameId(char);
  const change = useCallback((changed: InkElement[]) => onChange(char, changed), [char, onChange]);
  return (
    <div className="hw-cell" data-written={written || undefined} data-key={char} role="group" aria-label={`${spoken(char)}${written ? ", written" : ""}`}>
      <div className="hw-cell-head">
        <span className="hw-key" aria-hidden="true">
          {char}
        </span>
        {written ? (
          <button type="button" className="hw-clear" aria-label={`Clear ${spoken(char)}`} title="Clear" onClick={() => ink.deleteElements(frameId, strokes.map((stroke) => stroke.id))}>
            <X size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <div className="hw-pad" style={{ aspectRatio: `${box.width} / ${box.height}` }}>
        <svg className="hw-guides" viewBox={`0 0 ${box.width} ${box.height}`} preserveAspectRatio="none" aria-hidden="true">
          <line className="hw-guide-faint" x1="0" x2={box.width} y1={GUIDE.ascender} y2={GUIDE.ascender} />
          <line className="hw-guide-x" x1="0" x2={box.width} y1={GUIDE.xHeight} y2={GUIDE.xHeight} />
          <line className="hw-guide-base" x1="0" x2={box.width} y1={GUIDE.baseline} y2={GUIDE.baseline} />
          <line className="hw-guide-faint" x1="0" x2={box.width} y1={GUIDE.descender} y2={GUIDE.descender} />
        </svg>
        <InkLayer.Frame id={frameId} elements={elements} onChange={change} size={box} />
      </div>
    </div>
  );
});
