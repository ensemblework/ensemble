"use client";

import { useMutation } from "@tanstack/react-query";
import { defaultStyleProfile, type DiagramHabit, type DiagramHabits, type StyleProfile } from "@ensemble/drawing";
import { useToast } from "@/components/toast";
import { SectionCard, SettingRow } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { drawingStyleApi, type DiagramLearning, type DrawingStyleView } from "@/lib/api-draw-style";

/**
 * How the person draws diagrams (docs/stylus-drawing-build.md D6): what "draw this like me" uses. Each habit is the
 * person's own once set here; until then it is what Ensemble learned from diagrams they made themselves, or what each
 * diagram's text says. Setting a habit takes it from learning; choosing the first option again gives it back. Saved
 * at once, over the version the page holds, as a save of the handwriting is.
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

const labelOf = (habit: Settable, value: string) => CHOICES[habit].find(([choice]) => choice === value)?.[1] ?? value;

const HABIT_NAMES: Record<string, string> = { direction: "layout", edge: "edges", labels: "labels", shapes: "block shapes" };

/** When learning last read the person's diagrams, and what it found. */
function learnedNote(habits: DiagramHabits, last: DiagramLearning | null | undefined): string | null {
  if (!last) return null;
  const day = new Date(last.at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const shapes = (habits.learned ?? []).includes("shapes") && !(habits.set ?? []).includes("shapes") ? ` Blocks you draw most: ${habits.shapes.join(", ")}.` : "";
  if (!last.read) return `On ${day} Ensemble found no diagrams you made yourself to learn from.`;
  const changed = last.changed.map((habit) => HABIT_NAMES[habit] ?? habit);
  return `Learned ${day} from ${last.read} diagram${last.read === 1 ? "" : "s"} you made${changed.length ? `: ${changed.join(", ")}` : ", nothing new"}.${shapes}`;
}

const ROWS: Array<{ habit: Settable; title: string; description: string }> = [
  { habit: "direction", title: "Layout", description: "Which way your diagrams run." },
  { habit: "edge", title: "Edges", description: "How the lines between blocks bend." },
  { habit: "labels", title: "Labels", description: "Handwritten: Ensemble offers to add a diagram's notes in your handwriting after drawing it. The diagram's labels stay typed." },
];

export function DiagramHabitsCard({
  profile,
  version,
  allowed,
  learning,
  onSaved,
}: {
  profile: StyleProfile | null;
  version: number;
  allowed: boolean;
  learning?: DiagramLearning | null;
  onSaved: (next: DrawingStyleView) => void;
}) {
  const toast = useToast();
  const habits = (profile ?? defaultStyleProfile()).diagram;
  const set = new Set<DiagramHabit>(habits.set ?? []);
  const learned = new Set<DiagramHabit>((habits.learned ?? []).filter((habit) => !set.has(habit)));
  const note = allowed ? learnedNote(habits, learning) : null;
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
    // Set or given back, the habit is no longer learning's: the next pass learns it again if it is not set.
    next.learned = [...learned].filter((each) => each !== habit);
    save.mutate(next);
  };
  return (
    <SectionCard
      title="How you draw diagrams"
      description={
        allowed
          ? "When you ask for a diagram drawn like yours, Ensemble draws it this way. Once your handwriting is saved, it learns these each week from diagrams you make yourself, only from what you changed from the blank diagram, template or import you started with; a habit you set here stays as you set it."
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
              <option value={UNSET}>{learned.has(habit) ? `Learned: ${labelOf(habit, habits[habit])}` : "As each diagram says"}</option>
              {CHOICES[habit].map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </SettingRow>
        ))}
      </div>
      {note ? <p className="hw-diagram-learned">{note}</p> : null}
    </SectionCard>
  );
}
