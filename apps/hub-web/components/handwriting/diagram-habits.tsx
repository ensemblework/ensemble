"use client";

import { useMutation } from "@tanstack/react-query";
import { defaultStyleProfile, type DiagramHabit, type DiagramHabits, type StyleProfile } from "@ensemble/drawing";
import { useToast } from "@/components/toast";
import { SectionCard, SettingRow } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { drawingStyleApi, type DrawingStyleView } from "@/lib/api-draw-style";

/**
 * How the person draws diagrams (docs/stylus-drawing-build.md D6): what "draw this like me" uses. Each habit is the
 * person's own once set here; until then a diagram keeps what its text says. Saved at once, over the version the page
 * holds, as a save of the handwriting is.
 */

const UNSET = "";

const CHOICES = {
  direction: [
    ["down", "Top to bottom"],
    ["right", "Left to right"],
    ["up", "Bottom to top"],
    ["left", "Right to left"],
  ],
  edge: [
    ["straight", "Straight"],
    ["curved", "Curved"],
    ["elbow", "Elbow"],
  ],
  labels: [
    ["typed", "Typed"],
    ["handwritten", "Handwritten"],
  ],
} as const;

type Settable = keyof typeof CHOICES;

const ROWS: Array<{ habit: Settable; title: string; description: string }> = [
  { habit: "direction", title: "Layout", description: "Which way your diagrams run." },
  { habit: "edge", title: "Edges", description: "How the lines between blocks bend." },
  { habit: "labels", title: "Labels", description: "Handwritten: Ensemble offers to add a diagram's notes in your handwriting after drawing it. The diagram's labels stay typed." },
];

export function DiagramHabitsCard({
  profile,
  version,
  allowed,
  onSaved,
}: {
  profile: StyleProfile | null;
  version: number;
  allowed: boolean;
  onSaved: (next: DrawingStyleView) => void;
}) {
  const toast = useToast();
  const habits = (profile ?? defaultStyleProfile()).diagram;
  const set = new Set<DiagramHabit>(habits.set ?? []);
  const save = useMutation({
    mutationFn: (next: DiagramHabits) => drawingStyleApi.save({ ...(profile ?? defaultStyleProfile()), diagram: next }, version),
    onSuccess: (next) => {
      onSaved(next);
      toast("Saved how you draw diagrams", { tone: "ok" });
    },
    onError: (error) => toast(error instanceof ApiError && error.status === 409 ? error.message : `Not saved. ${error.message}`, { tone: "error" }),
  });
  const choose = (habit: Settable, value: string) => {
    const nextSet = new Set(set);
    const next: DiagramHabits = { ...habits };
    if (value === UNSET) nextSet.delete(habit);
    else {
      nextSet.add(habit);
      (next as Record<Settable, string>)[habit] = value;
    }
    next.set = [...nextSet];
    save.mutate(next);
  };
  return (
    <SectionCard
      title="How you draw diagrams"
      description={
        allowed
          ? "When you ask for a diagram drawn like yours, Ensemble draws it this way. A habit you leave unset keeps what each diagram says."
          : "Turn on “Let Ensemble's AI read and learn my handwriting” above to set how you draw diagrams."
      }
    >
      <div className="hw-diagram-habits">
        {ROWS.map(({ habit, title, description }) => (
          <SettingRow key={habit} title={title} description={description}>
            <select
              className="field w-48"
              aria-label={`${title} of your diagrams`}
              value={set.has(habit) ? habits[habit] : UNSET}
              disabled={!allowed || save.isPending}
              onChange={(event) => choose(habit, event.target.value)}
            >
              <option value={UNSET}>As each diagram says</option>
              {CHOICES[habit].map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </SettingRow>
        ))}
      </div>
    </SectionCard>
  );
}
