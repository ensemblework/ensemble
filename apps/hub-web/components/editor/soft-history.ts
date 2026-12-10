import { Extension, type CommandProps } from "@tiptap/core";
import { redo, undo } from "@tiptap/pm/history";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { StepMap } from "@tiptap/pm/transform";

/** prosemirror-history's own pieces, which it does not export: its plugin state, a branch of events and its items. */
type Item = { map: StepMap; step?: unknown; selection?: unknown };
type ItemClass = new (map: StepMap) => Item;
type Items = { length: number; get(index: number): Item; slice(from: number, to?: number): Items; append(items: Item[]): Items; forEach(f: (item: Item) => void, from: number, to: number): void };
type Branch = { items: Items; eventCount: number };
type BranchClass = new (items: Items, eventCount: number) => Branch;
type HistoryState = { done: Branch; undone: Branch };
type HistoryStateClass = new (done: Branch, undone: Branch, prevRanges: null, prevTime: number, prevComposition: number) => HistoryState;
/** prosemirror-history's plugin key: its state is `state["history$"]`, its meta `history$`. */
const HISTORY = "history$";

/**
 * Undo's (or Redo's) latest event taken off its branch without applying it. Null when there is none.
 */
export function dropEvent(state: EditorState, redoing: boolean): Transaction | null {
  const history = (state as unknown as Record<string, HistoryState | undefined>)[HISTORY];
  const branch = history && (redoing ? history.undone : history.done);
  if (!history || !branch?.eventCount) return null;
  const { items } = branch;
  let start = items.length - 1;
  while (start >= 0 && !items.get(start).selection) start -= 1;
  if (start < 0) return null;
  const Item = items.get(start).constructor as ItemClass;
  const kept: Item[] = [];
  // With collaboration (historyPreserveItems, always on a page) the event's steps stay as maps, as a collaborator's
  // change does: the change is in the document and the events before it map through it. Without it a stale
  // event's change is not there as recorded, so its steps go with their maps.
  const preserve = state.plugins.some((plugin) => Boolean((plugin.spec as { historyPreserveItems?: boolean }).historyPreserveItems));
  items.forEach((item) => {
    if (!item.step) kept.push(item);
    else if (preserve) kept.push(new Item(item.map));
  }, start, items.length);
  const remaining = new (branch.constructor as BranchClass)(items.slice(0, start).append(kept), branch.eventCount - 1);
  const State = history.constructor as HistoryStateClass;
  const next = new State(redoing ? history.done : remaining, redoing ? remaining : history.undone, null, 0, -1);
  return state.tr.setMeta(HISTORY, { redo: redoing, historyState: next });
}

/**
 * Undo or Redo that fails softly. prosemirror-history pairs a branch's items with rebased steps by count, so
 * after collaboration an event's step can land on the wrong node, and a step that should fail throws instead
 * ("NodeType.create can't construct text nodes" from an attribute step on a text node, "Position N out of
 * range"). Such an event is dropped: nothing happens, and the next press goes on from the event before. Runs
 * on the view's own state, so nothing is dispatched until the event applies.
 */
export function softly(redoing: boolean, state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const command = redoing ? redo : undo;
  if (!dispatch) return command(state);
  try {
    return command(state, dispatch);
  } catch {
    const drop = dropEvent(state, redoing);
    if (drop) dispatch(drop);
    return Boolean(drop);
  }
}

/**
 * The `undo` and `redo` commands, softly. After StarterKit's history (100), so these are the ones its keys
 * (Mod-z, Shift-Mod-z, Mod-y) and the Hub's own undo use.
 */
export const SoftHistory = Extension.create({
  name: "softHistory",
  priority: 20,
  addCommands() {
    const command =
      (redoing: boolean) =>
      () =>
      ({ tr, view, dispatch }: CommandProps) => {
        if (!dispatch) return softly(redoing, view.state);
        // This command dispatches for itself; the chain's own transaction would be out of date after it.
        tr.setMeta("preventDispatch", true);
        return softly(redoing, view.state, view.dispatch);
      };
    return { undo: command(false), redo: command(true) };
  },
});

/**
 * The browser's own Undo and Redo (`beforeinput` historyUndo and historyRedo: Edit ▸ Undo, the desktop app's
 * menu, an iPad keyboard's Undo key), softly too. Before StarterKit's history, whose plugin takes them otherwise.
 */
export const SoftHistoryInput = Extension.create({
  name: "softHistoryInput",
  priority: 1100,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("softHistoryInput"),
        props: {
          handleDOMEvents: {
            beforeinput(view, event) {
              const type = (event as InputEvent).inputType;
              if ((type !== "historyUndo" && type !== "historyRedo") || !view.editable) return false;
              event.preventDefault();
              return softly(type === "historyRedo", view.state, view.dispatch);
            },
          },
        },
      }),
    ];
  },
});

