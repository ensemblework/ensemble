import { Extension, type CommandProps } from "@tiptap/core";
import { redo, undo } from "@tiptap/pm/history";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { StepResult, type Step } from "@tiptap/pm/transform";

/** prosemirror-history's own pieces, which it does not export: its plugin state and a branch of events. */
type Branch = { eventCount: number; popEvent(state: { tr: Transaction }, preserveItems: boolean): { remaining: Branch } | null };
type HistoryState = { done: Branch; undone: Branch };
type HistoryStateClass = new (done: Branch, undone: Branch, prevRanges: null, prevTime: number, prevComposition: number) => HistoryState;
/** prosemirror-history's plugin key: its state is `state["history$"]`, its meta `history$`. */
const HISTORY = "history$";

/**
 * Undo's (or Redo's) latest event taken off its branch without applying it: every step fails, so the document
 * stays as it is and the next Undo or Redo goes on from the event before. Null when there is none.
 */
export function dropEvent(state: EditorState, redoing: boolean): Transaction | null {
  const history = (state as unknown as Record<string, HistoryState | undefined>)[HISTORY];
  const branch = history && (redoing ? history.undone : history.done);
  if (!history || !branch?.eventCount) return null;
  const empty = state.tr;
  (empty as unknown as { maybeStep(step: Step): StepResult }).maybeStep = () => StepResult.fail("dropped");
  const preserve = state.plugins.some((plugin) => Boolean((plugin.spec as { historyPreserveItems?: boolean }).historyPreserveItems));
  const pop = branch.popEvent({ tr: empty }, preserve);
  if (!pop) return null;
  const State = history.constructor as HistoryStateClass;
  const next = new State(redoing ? history.done : pop.remaining, redoing ? pop.remaining : history.undone, null, 0, -1);
  return state.tr.setMeta(HISTORY, { redo: redoing, historyState: next });
}

/**
 * Undo and Redo that fail softly. prosemirror-history pairs a branch's items with rebased steps by count, so
 * after collaboration an event's step can land on the wrong node, and a step that should fail throws instead
 * ("NodeType.create can't construct text nodes" from an attribute step on a text node, "Position N out of
 * range"). Such an event is dropped: the press does nothing, and the next one goes on from the event before.
 * Runs on the view's own state, so nothing is dispatched until the event applies.
 */
export const SoftHistory = Extension.create({
  name: "softHistory",
  // After StarterKit's history (100): the later extension's `undo` and `redo` commands are the ones used,
  // by its keys (Mod-z, Shift-Mod-z, Mod-y) and by the Hub's own undo.
  priority: 20,
  addCommands() {
    const softly =
      (redoing: boolean) =>
      () =>
      ({ tr, view, dispatch }: CommandProps) => {
        const command = redoing ? redo : undo;
        if (!dispatch) return command(view.state);
        // This command dispatches for itself; the chain's own transaction would be out of date after it.
        tr.setMeta("preventDispatch", true);
        try {
          return command(view.state, view.dispatch);
        } catch {
          const drop = dropEvent(view.state, redoing);
          if (drop) view.dispatch(drop);
          return Boolean(drop);
        }
      };
    return { undo: softly(false), redo: softly(true) };
  },
});
