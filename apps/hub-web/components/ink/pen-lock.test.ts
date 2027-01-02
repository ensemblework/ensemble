import "../ui-test-dom";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PEN_LOCK_ATTR, PenLock, type PenLockTimers, isTextEntry } from "./pen-lock";

/** Timers the test runs by hand. */
function manualTimers(): PenLockTimers & { run(): void; pending(): number } {
  let queue: Array<{ run: () => void; id: number }> = [];
  let next = 1;
  return {
    set(run) {
      const id = next++;
      queue.push({ run, id });
      return id;
    },
    clear(handle) {
      queue = queue.filter((entry) => entry.id !== handle);
    },
    run() {
      const due = queue;
      queue = [];
      for (const entry of due) entry.run();
    },
    pending: () => queue.length,
  };
}

function box(element: Element, left: number, top: number, width: number, height: number) {
  element.getBoundingClientRect = () => ({ x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON: () => ({}) }) as DOMRect;
}

function page() {
  document.body.innerHTML = `
    <input id="far" />
    <input id="title" />
    <div id="surface">
      <div id="editor" contenteditable="true" tabindex="0"><p id="words">Words</p></div>
      <input id="label" />
      <textarea id="note"></textarea>
      <input id="kept" readonly />
      <input id="box" type="checkbox" />
      <div data-ink-chrome><input id="chrome" /></div>
    </div>
    <div id="outside" contenteditable="true" tabindex="0"></div>`;
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const surface = get("surface");
  box(surface, 0, 100, 800, 600);
  box(get("far"), 0, -400, 200, 30);
  box(get("title"), 0, 60, 400, 30);
  box(get("editor"), 0, 100, 800, 500);
  return { surface, get };
}

const pointerDown = (target: EventTarget, pointerType: string) => {
  const event = new window.MouseEvent("pointerdown", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  target.dispatchEvent(event);
};

test("Scribble's targets: text fields that are not read-only and editable content", () => {
  const { get } = page();
  assert.equal(isTextEntry(get("label")), true);
  assert.equal(isTextEntry(get("note")), true);
  assert.equal(isTextEntry(get("words")), true, "inside editable content");
  assert.equal(isTextEntry(get("kept")), false, "read-only");
  assert.equal(isTextEntry(get("box")), false, "a checkbox");
  get("editor").setAttribute("contenteditable", "false");
  assert.equal(isTextEntry(get("words")), false);
});

test("a hovering pen locks text without taking focus; it is unlocked a moment after the pen leaves", () => {
  const { surface, get } = page();
  const timers = manualTimers();
  const lock = new PenLock(document, 1000, timers);
  const remove = lock.add(surface);
  get<HTMLInputElement>("label").focus();
  lock.hold(surface, false);
  lock.releaseSoon();
  assert.equal(document.documentElement.hasAttribute(PEN_LOCK_ATTR), true, "editable content is read-only (ink.css)");
  assert.equal(document.activeElement, get("label"), "hover never takes focus");
  assert.equal(get<HTMLInputElement>("label").readOnly, false, "the field being typed in stays writable");
  assert.equal(get<HTMLTextAreaElement>("note").readOnly, true);
  assert.equal(get<HTMLInputElement>("chrome").readOnly, false, "the ink layer's own controls are left alone");
  assert.equal(get<HTMLInputElement>("far").readOnly, false, "fields outside the surface are left alone");

  // More hover keeps it; the grace runs from the last pen event.
  lock.hold(surface, false);
  lock.releaseSoon();
  assert.equal(timers.pending(), 1);
  timers.run();
  assert.equal(lock.held, false);
  assert.equal(get<HTMLTextAreaElement>("note").readOnly, false, "restored");
  assert.equal(get<HTMLInputElement>("kept").readOnly, true, "a field that was read-only stays so");
  remove();
});

test("on an iPad, pen contact takes focus from text on or near the surface and locks it", () => {
  const { surface, get } = page();
  const lock = new PenLock(document, 1000, manualTimers());
  lock.blurFocused = true;
  const remove = lock.add(surface);

  get("editor").focus();
  assert.equal(document.activeElement, get("editor"));
  lock.hold(surface, true);
  assert.notEqual(document.activeElement, get("editor"), "the page's editor is blurred: Scribble would write into a focused one");
  lock.release();

  get<HTMLInputElement>("label").focus();
  lock.hold(surface, true);
  assert.notEqual(document.activeElement, get("label"));
  assert.equal(get<HTMLInputElement>("label").readOnly, true, "a diagram label being edited is locked once blurred");
  lock.release();
  assert.equal(get<HTMLInputElement>("label").readOnly, false);

  get<HTMLInputElement>("title").focus();
  lock.hold(surface, true);
  assert.notEqual(document.activeElement, get("title"), "a field just above the surface is in reach of the strokes");
  lock.release();

  get<HTMLInputElement>("far").focus();
  lock.hold(surface, true);
  assert.equal(document.activeElement, get("far"), "a field far from the surface keeps focus");
  lock.release();

  get<HTMLInputElement>("chrome").focus();
  lock.hold(surface, true, true);
  assert.equal(document.activeElement, get("chrome"), "the ink layer's own field keeps focus");
  lock.release();
  remove();
});

test("a pen pressed on a control defers the blur: blurNear takes focus once it moves", () => {
  const { surface, get } = page();
  const lock = new PenLock(document, 1000, manualTimers());
  lock.blurFocused = true;
  const remove = lock.add(surface);
  get("editor").focus();
  lock.hold(surface, true, false);
  assert.equal(document.activeElement, get("editor"), "a tap's control may need the editor's selection");
  lock.blurNear(surface);
  assert.notEqual(document.activeElement, get("editor"));
  lock.release();
  remove();
});

test("away from an iPad, contact keeps focus: typing, a stroke, then ⌘Z twice still reaches the editor", () => {
  const { surface, get } = page();
  const lock = new PenLock(document, 1000, manualTimers());
  lock.blurFocused = false;
  get("editor").focus();
  lock.hold(surface, true);
  assert.equal(document.activeElement, get("editor"));
  assert.equal(lock.held, true, "unfocused text is still locked");
  lock.release();
});

test("a finger or mouse press, or a pen press outside every surface, unlocks at once", () => {
  const { surface, get } = page();
  const lock = new PenLock(document, 1000, manualTimers());
  const remove = lock.add(surface);

  lock.hold(surface, false);
  pointerDown(get("words"), "pen");
  assert.equal(lock.held, true, "the pen on the surface keeps it");
  pointerDown(get("words"), "touch");
  assert.equal(lock.held, false, "a finger tap places the caret");
  assert.equal(get<HTMLTextAreaElement>("note").readOnly, false);

  lock.hold(surface, false);
  pointerDown(get("outside"), "pen");
  assert.equal(lock.held, false, "a pen on the app's own controls or other text");

  lock.hold(surface, false);
  pointerDown(get("words"), "mouse");
  assert.equal(lock.held, false);

  lock.hold(surface, true);
  remove();
  assert.equal(lock.held, false, "a surface that goes while it holds the lock lets it go");
});

test("ink.css locks unfocused editable roots by the style Scribble reads", () => {
  const css = readFileSync(new URL("./ink.css", import.meta.url), "utf8");
  assert.match(css, /html\[data-ink-pen\] \[contenteditable\]:not\(\[contenteditable="false"\]\):not\(:focus\) \{\s*-webkit-user-modify: read-only;/);
});

test("on an iPad the lock is sticky: it stays after the pen lifts until a finger presses, and arming holds it before any pen", () => {
  const { surface, get } = page();
  const timers = manualTimers();
  const lock = new PenLock(document, 1000, timers);
  lock.blurFocused = true;
  lock.sticky = true;
  const remove = lock.add(surface);

  lock.hold(surface, true);
  lock.releaseSoon();
  assert.equal(timers.pending(), 0, "no grace timer: a pause between strokes (picking a colour) leaves text locked");
  assert.equal(lock.held, true);

  pointerDown(get("words"), "touch");
  assert.equal(lock.held, false, "a finger press lets it go, so a tap still places the caret");

  lock.arm(surface);
  assert.equal(lock.held, true, "a surface on a device that has seen a pen holds it before the pen lands");
  lock.release();

  // Away from an iPad, arming does nothing and the grace timer runs as before.
  lock.sticky = false;
  lock.arm(surface);
  assert.equal(lock.held, false);
  remove();
});

test("while text is locked, code that focuses it lets the lock go first", () => {
  const { surface, get } = page();
  const lock = new PenLock(document, 1000, manualTimers());
  lock.sticky = true;
  const remove = lock.add(surface);
  const original = window.HTMLElement.prototype.focus;

  lock.hold(surface, false);
  assert.notEqual(window.HTMLElement.prototype.focus, original, "focus is watched while held");
  get("editor").focus();
  assert.equal(lock.held, false, "focusing the editor lets the lock go");
  assert.equal(document.activeElement, get("editor"));
  assert.equal(window.HTMLElement.prototype.focus, original, "and the page's own focus is back");

  lock.hold(surface, false);
  get("chrome").focus();
  assert.equal(lock.held, true, "the layer's own controls keep it");
  lock.release();
  assert.equal(window.HTMLElement.prototype.focus, original);
  remove();
});
