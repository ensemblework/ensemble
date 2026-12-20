/** @jsxRuntime automatic */
/** @jsxImportSource react */
import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { Editor } from "@tiptap/core";
import { editorExtensions } from "./extensions";
import { hasHighlight, lastHighlight, selectionHighlight } from "./highlight";
import { SelectionBar, canHighlight } from "./selection-bar";
import { editorMenu } from "./editor-menu";
import { isRow, type MenuAction, type MenuSection } from "../context-menu/menu-store";

Object.defineProperty(globalThis, "self", { configurable: true, value: window });
Object.defineProperty(globalThis, "HTMLTableElement", { configurable: true, writable: true, value: window.HTMLTableElement });
(globalThis as { React?: typeof React }).React = React;

type Json = Record<string, unknown>;
const p = (...content: Json[]): Json => ({ type: "paragraph", content });
const t = (text: string, ...marks: Json[]): Json => (marks.length ? { type: "text", text, marks } : { type: "text", text });
const lit = (color: string): Json => ({ type: "highlight", attrs: { color } });

function make(...content: Json[]) {
  const editor = new Editor({ extensions: editorExtensions(() => [], ""), content: { type: "doc", content } });
  document.body.appendChild(editor.view.dom);
  return editor;
}
function done(editor: Editor) {
  editor.view.dom.remove();
  editor.destroy();
}
/** The marks on each run of text in the first paragraph, as `text: mark/color`. */
const runs = (editor: Editor) =>
  (editor.getJSON().content![0]!.content ?? []).map((node) => `${node.text}${node.marks?.length ? `: ${node.marks.map((mark) => `${mark.type}${mark.attrs?.color ? `/${mark.attrs.color}` : ""}`).join(" ")}` : ""}`);
const shortcut = (editor: Editor) =>
  editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, new KeyboardEvent("keydown", { key: "h", ctrlKey: true, shiftKey: true, cancelable: true })));
const actions = (sections: MenuSection[]) => sections.flatMap((section) => section.items.filter((entry): entry is MenuAction => !isRow(entry)));

test("a highlight stores the colour's name, draws as <mark>, and reads back from HTML", () => {
  const editor = make(p(t("Plant the beans today")));
  try {
    editor.chain().setTextSelection({ from: 7, to: 16 }).setHighlight("green").run();
    assert.deepEqual(runs(editor), ["Plant ", "the beans: highlight/green", " today"]);
    const mark = editor.view.dom.querySelector("mark");
    assert.equal(mark?.className, "page-highlight");
    assert.equal(mark?.getAttribute("data-color"), "green");
    assert.equal(selectionHighlight(editor), "green");
    editor.commands.setContent('<p><mark data-color="blue">one</mark> <mark>two</mark> <mark data-color="#ff0">three</mark></p>');
    assert.deepEqual(runs(editor), ["one: highlight/blue", " ", "two: highlight/yellow", " ", "three: highlight/yellow"]);
  } finally {
    done(editor);
  }
});

test("a new colour replaces the old one, Remove highlight takes it off, and other marks and links stay", () => {
  const editor = make(p(t("bold ", { type: "bold" }), t("linked", { type: "link", attrs: { href: "https://example.com/" } }), t(" plain")));
  try {
    editor.chain().setTextSelection({ from: 1, to: 12 }).setHighlight("yellow").run();
    editor.chain().setTextSelection({ from: 1, to: 12 }).setHighlight("pink").run();
    assert.deepEqual(runs(editor), ["bold : bold highlight/pink", "linked: link highlight/pink", " plain"]);
    assert.equal(editor.state.selection.from, 1, "the selection stays where it was");
    assert.equal(editor.state.selection.to, 12);
    editor.commands.unsetHighlight();
    assert.deepEqual(runs(editor), ["bold : bold", "linked: link", " plain"]);
    assert.equal(hasHighlight(editor), false);
  } finally {
    done(editor);
  }
});

test("Ctrl+Shift+H puts on the last colour picked and takes it off again; typing after a highlight is plain", () => {
  const editor = make(p(t("one two three")));
  try {
    editor.chain().setTextSelection({ from: 1, to: 4 }).setHighlight("blue").run();
    assert.equal(lastHighlight(), "blue");
    editor.commands.setTextSelection({ from: 5, to: 8 });
    assert.equal(shortcut(editor), true);
    assert.deepEqual(runs(editor), ["one: highlight/blue", " ", "two: highlight/blue", " three"]);
    shortcut(editor);
    assert.deepEqual(runs(editor), ["one: highlight/blue", " two three"]);
    editor.chain().setTextSelection(4).insertContent("!").run();
    assert.deepEqual(runs(editor).slice(0, 2), ["one: highlight/blue", "! two three"]);
  } finally {
    done(editor);
  }
});

test("typing ==words== highlights them in yellow", () => {
  const editor = make(p(t("Note ==this=")));
  try {
    editor.commands.setTextSelection(13);
    const handled = editor.view.someProp("handleTextInput", (handle) => handle(editor.view, 13, 13, "=", () => editor.state.tr.insertText("=", 13, 13)));
    assert.equal(handled, true);
    assert.deepEqual(runs(editor), ["Note ", "this: highlight/yellow"]);
  } finally {
    done(editor);
  }
});

test("only real text takes a highlight: not code, not an empty selection", () => {
  const editor = make(p(t("plain")), p(t("inline", { type: "code" })), { type: "codeBlock", content: [t("const a = 1")] });
  try {
    editor.commands.setTextSelection({ from: 1, to: 6 });
    assert.equal(canHighlight(editor), true);
    editor.commands.setTextSelection(3);
    assert.equal(canHighlight(editor), false);
    editor.commands.setTextSelection({ from: 8, to: 14 });
    assert.equal(canHighlight(editor), false, "inline code");
    editor.commands.setTextSelection({ from: 16, to: 21 });
    assert.equal(canHighlight(editor), false, "a code block");
  } finally {
    done(editor);
  }
});

test("the right-click menu on picked text has Highlight with the four colours, and Remove highlight once there is one", async () => {
  const editor = make(p(t("Plant the beans")));
  try {
    editor.commands.setTextSelection({ from: 1, to: 6 });
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 });
    Object.defineProperty(event, "target", { value: editor.view.dom.querySelector("p") });
    const base = { title: () => "Notes", commentable: false, pickedByClick: false, openMention: () => undefined, navigate: () => undefined, toast: () => undefined };
    const item = () => actions(editorMenu(editor as never, event, { ...base, editable: true })!.sections).find((entry) => entry.id === "highlight");
    const colours = async () => actions((await item()!.submenu!()).sections!);
    assert.equal(item()?.label, "Highlight");
    assert.deepEqual((await colours()).map((entry) => entry.label), ["Yellow", "Green", "Blue", "Pink"]);
    (await colours()).find((entry) => entry.label === "Pink")!.run!();
    assert.deepEqual(runs(editor), ["Plant: highlight/pink", " the beans"]);
    const after = await colours();
    assert.equal(after.find((entry) => entry.label === "Pink")?.checked, true);
    assert.equal(after.at(-1)?.label, "Remove highlight");
    assert.equal(after.at(-1)?.hint, "Ctrl+Shift+H");
    after.at(-1)!.run!();
    assert.deepEqual(runs(editor), ["Plant the beans"]);
    assert.equal(actions(editorMenu(editor as never, event, { ...base, editable: false })!.sections).some((entry) => entry.id === "highlight"), false, "a page you cannot edit has no Highlight");
  } finally {
    done(editor);
  }
});

test("the selection bar shows over picked text: colours, Remove highlight and Comment, each reachable from the keyboard", async () => {
  const editor = make(p(t("Plant the beans")));
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<SelectionBar editor={editor as never} comment />));
    assert.equal(document.querySelector(".selection-bar"), null, "nothing is picked yet");
    // The test DOM cannot focus an editable element; the bar only asks the editor whether it has focus.
    Object.defineProperty(editor, "isFocused", { configurable: true, get: () => true });
    await act(async () => void editor.commands.setTextSelection({ from: 1, to: 6 }));
    const bar = document.querySelector<HTMLElement>(".selection-bar");
    assert.ok(bar, "the bar shows once text is picked");
    assert.equal(bar.getAttribute("role"), "toolbar");
    const labels = () => Array.from(bar.querySelectorAll("button")).map((button) => button.getAttribute("aria-label"));
    assert.deepEqual(labels(), ["Highlight yellow", "Highlight green", "Highlight blue", "Highlight pink", "Comment on the selected text"]);
    const press = (label: string) => act(async () => void bar.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click());
    await press("Highlight green");
    assert.deepEqual(runs(editor), ["Plant: highlight/green", " the beans"]);
    assert.equal(bar.querySelector('[aria-label="Highlight green"]')?.getAttribute("aria-pressed"), "true");
    assert.ok(labels().includes("Remove highlight"));
    // Alt+F10 moves focus into the bar, arrows move along it, Escape goes back to the text.
    await act(async () => void editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", altKey: true, bubbles: true, cancelable: true })));
    assert.equal(document.activeElement?.getAttribute("aria-label"), "Highlight yellow");
    await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })));
    assert.equal(document.activeElement?.getAttribute("aria-label"), "Highlight green");
    await press("Remove highlight");
    assert.deepEqual(runs(editor), ["Plant the beans"]);
    await act(async () => void editor.commands.setTextSelection(3));
    assert.equal(document.querySelector(".selection-bar"), null, "an empty selection has no bar");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    done(editor);
  }
});

test("picked code gets the bar with Comment alone; without comments there is no bar", async () => {
  const editor = make({ type: "codeBlock", content: [t("const a = 1")] });
  Object.defineProperty(editor, "isFocused", { configurable: true, get: () => true });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<SelectionBar editor={editor as never} comment />));
    await act(async () => void editor.commands.setTextSelection({ from: 1, to: 6 }));
    const labels = Array.from(document.querySelectorAll(".selection-bar button")).map((button) => button.getAttribute("aria-label"));
    assert.deepEqual(labels, ["Comment on the selected text"]);
    assert.equal(document.querySelector(".selection-bar-divider"), null);
    await act(async () => root.render(<SelectionBar editor={editor as never} comment={false} />));
    await act(async () => void editor.commands.setTextSelection({ from: 2, to: 6 }));
    assert.equal(document.querySelector(".selection-bar"), null);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    done(editor);
  }
});
