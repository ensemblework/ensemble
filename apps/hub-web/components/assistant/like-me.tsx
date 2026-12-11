"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, PenLine } from "lucide-react";
import { hasModule } from "@ensemble/shared-types/modules";
import { api, type Me } from "@/lib/api";
import { useModuleOn } from "@/lib/use-module";
import { DRAWING_STYLE_QUERY, drawingStyleApi, type DrawingStyleView } from "@/lib/api-draw-style";
import { Popover } from "../ui";

/**
 * "Write this like me" and "Draw this like me" (docs/stylus-drawing-build.md D6): the person's way to ask for writing
 * in their own hand, or a diagram drawn the way they draw, besides saying so. It travels with one message (`asks`), and
 * the handwriting tools refuse without it or the person's own words for it.
 */
export type LikeMePick = "write" | "draw";

export const LIKE_ME_LABEL: Record<LikeMePick, string> = { write: "Write this like me", draw: "Draw this like me" };

const LIKE_ME_NOTE: Record<LikeMePick, string> = {
  write: "In your handwriting, for you to confirm",
  draw: "A diagram drawn the way you draw, for you to confirm",
};

/**
 * Which of the two the person can pick: writing needs their consent and a taught hand; drawing needs their consent, a
 * diagram habit set or learned, and diagrams on. Neither without the drawings module.
 */
export function useLikeMeChoices(): Record<LikeMePick, boolean> {
  // Nothing is read for it without the drawings module.
  const drawingsOn = useModuleOn("drawings");
  const me = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: 30_000, enabled: drawingsOn });
  const ready = Boolean(drawingsOn && hasModule(me.data?.modules ?? null, "drawings") && me.data?.user?.handwritingAi === true);
  const style = useQuery({ queryKey: DRAWING_STYLE_QUERY, queryFn: drawingStyleApi.get, enabled: ready, staleTime: 60_000 });
  return likeMeFrom(me.data, style.data);
}

function likeMeFrom(me: Me | undefined, style: DrawingStyleView | undefined): Record<LikeMePick, boolean> {
  const modules = me?.modules ?? null;
  const ready = hasModule(modules, "drawings") && me?.user?.handwritingAi === true;
  const habits = style?.profile?.diagram;
  return {
    write: ready && (style?.glyphCount ?? 0) > 0,
    draw: ready && hasModule(modules, "diagrams") && Boolean(habits && (habits.set?.length ?? 0) + (habits.learned?.length ?? 0) > 0),
  };
}

/** The same, from what the app has already loaded (the page editor's `@` menu reads it on each keystroke). */
export function likeMeIn(client: QueryClient | null): Record<LikeMePick, boolean> {
  if (!client) return { write: false, draw: false };
  return likeMeFrom(client.getQueryData<Me>(["me"]), client.getQueryData<DrawingStyleView>(DRAWING_STYLE_QUERY));
}

/** A request that starts with one of the two, as the `@` menu writes it ("@ensemble Write this like me: …"). */
export function likeMeFromPrompt(prompt: string): LikeMePick | undefined {
  const match = /^\s*(write|draw) this like me\b/i.exec(prompt);
  return match ? (match[1]!.toLowerCase() as LikeMePick) : undefined;
}

/** The composer's choice for the next message: typed as usual, or one of the two. Nothing shows when neither is ready. */
export function LikeMePicker({ value, onChange, choices }: { value: LikeMePick | null; onChange: (next: LikeMePick | null) => void; choices: Record<LikeMePick, boolean> }) {
  const offered = (Object.keys(LIKE_ME_LABEL) as LikeMePick[]).filter((pick) => choices[pick]);
  if (!offered.length) return null;
  const options: Array<{ pick: LikeMePick | null; label: string; note: string }> = [
    { pick: null, label: "As usual", note: "Typed, the way Ensemble always writes" },
    ...offered.map((pick) => ({ pick, label: LIKE_ME_LABEL[pick], note: LIKE_ME_NOTE[pick] })),
  ];
  return (
    <Popover
      width={300}
      trigger={(open, toggle) => (
        <button
          type="button"
          className="btn like-me-pick min-w-0 max-w-full"
          aria-label={`Write or draw like me: ${value ? LIKE_ME_LABEL[value] : "as usual"}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          data-picked={value ?? undefined}
          onClick={toggle}
        >
          <PenLine size={13} aria-hidden />
          <span className="truncate">{value ? LIKE_ME_LABEL[value] : "Like me"}</span>
          <ChevronDown size={13} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <div
          role="listbox"
          aria-label="Write or draw like me"
          className="space-y-1"
          onKeyDown={(event) => {
            const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]')];
            const index = items.indexOf(document.activeElement as HTMLButtonElement);
            const next = event.key === "ArrowDown" ? (index + 1) % items.length : event.key === "ArrowUp" ? (index + items.length - 1) % items.length : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : -1;
            if (next >= 0) {
              event.preventDefault();
              items[next]?.focus();
            }
          }}
        >
          {options.map((option) => (
            <button
              key={option.pick ?? "usual"}
              type="button"
              role="option"
              aria-selected={value === option.pick}
              // The list opens on what is picked now, so arrows move from it.
              autoFocus={value === option.pick}
              className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-[13px] text-ink hover:bg-hover"
              onClick={() => {
                onChange(option.pick);
                close();
              }}
            >
              <span>
                <strong className="font-medium">{option.label}</strong>
                <small className="mt-1 block text-muted">{option.note}</small>
              </span>
              {value === option.pick ? <Check size={14} aria-hidden /> : null}
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}
