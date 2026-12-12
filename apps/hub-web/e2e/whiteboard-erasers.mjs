/**
 * The whiteboard's erasers and desktop pointer on a running Hub: a pen stroke drawn with the mouse, the object and
 * pixel erasers offered beside Excalidraw's eraser button, the pixel eraser cutting the stroke in two (saved as the
 * erased stroke and two new pieces, one undo step, and seen by a second tab), shapes left alone, the pen's dot and
 * the erasers' circles as the canvas pointer on a desktop, and the tools' shortcut numbers hidden on a touch
 * screen. Screenshots in light and dark on a desktop, an iPad and a phone.
 *
 *   HUB_API=http://127.0.0.1:4000 HUB_WEB=http://localhost:3000 node apps/hub-web/e2e/whiteboard-erasers.mjs
 *
 * Accounts are made as in whiteboard.mjs (the `drawings` preview module through the operator script). Pictures go
 * to SHOTS (default /tmp/whiteboard-erasers-shots). Hand-run, like the other scripts here; not in CI.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { account, contextFor as signedIn, launch, openBoard, pickTool, stage, stroke } from "./whiteboard.mjs";

const SHOTS = process.env.SHOTS ?? "/tmp/whiteboard-erasers-shots";
mkdirSync(SHOTS, { recursive: true });

/** A signed-in context with room for a development server compiling the editor on its first visit. */
async function contextFor(browser, who, options) {
  const made = await signedIn(browser, who, options);
  made.context.setDefaultNavigationTimeout(240_000);
  made.context.setDefaultTimeout(60_000);
  return made;
}

/** Whether the page's styles hide the shortcut numbers on a touch screen (the rule itself, for a browser that does not emulate the media). */
const touchRule = (page) =>
  page.evaluate(() =>
    [...document.styleSheets].some((sheet) => {
      try {
        return [...sheet.cssRules].some((rule) => rule.conditionText?.includes("hover: none") && rule.cssText.includes("ToolIcon__keybinding") && rule.cssText.includes("display: none"));
      } catch {
        return false;
      }
    }),
  );

/** The board's live elements as the server has them. */
async function liveElements(who, boardId) {
  const { document } = await who.call(`/api/drawings/whiteboard/${boardId}`);
  const read = await who.call(`/api/drawings/whiteboard/${boardId}/pages/${document.pages[0].id}`);
  return read.elements.filter((element) => !element.isDeleted);
}

/** Waits until the server's live elements pass `check`, and returns them. */
async function serverHas(who, boardId, check, what, timeout = 20_000) {
  const until = Date.now() + timeout;
  for (;;) {
    const elements = await liveElements(who, boardId);
    if (check(elements)) return elements;
    if (Date.now() > until) throw new Error(`timed out: ${what} (${elements.length} live: ${elements.map((element) => `${element.type}:${element.id}`).join(", ")})`);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

const canvasCursor = (page) => page.evaluate(() => getComputedStyle(document.querySelector(".excalidraw .excalidraw__canvas.interactive")).cursor);
const chooser = (page) => page.locator(".wb-eraser-choice");
const pixelEraser = async (page) => {
  await pickTool(page, "eraser");
  await chooser(page).waitFor();
  await page.getByRole("radio", { name: "Pixel eraser" }).click();
  await page.waitForSelector(".wb-canvas[data-pixel-eraser]");
};

async function main() {
  const browser = await launch();
  try {
    const pia = await account("Pia");
    const { whiteboard } = await pia.call("/api/whiteboards", { method: "POST", body: JSON.stringify({ title: "Erasers" }) });

    // A desktop: draw, then rub through the middle with the pixel eraser.
    const { context, blocked } = await contextFor(browser, pia, { theme: "light" });
    const page = await context.newPage();
    await openBoard(page, whiteboard.id);
    assert.equal(await page.evaluate(() => matchMedia("(hover: hover) and (pointer: fine)").matches), true, "a desktop pointer");
    const labels = await page.locator(".excalidraw .ToolIcon__keybinding").first().evaluate((node) => getComputedStyle(node).display);
    assert.notEqual(labels, "none", "the shortcut numbers show on a desktop");

    await pickTool(page, "freedraw");
    assert.match(await canvasCursor(page), /data:image\/svg\+xml/, "the pen shows its dot");
    await stroke(page, [[0.3, 0.5], [0.5, 0.5], [0.7, 0.5]], 20);
    const [original] = await serverHas(pia, whiteboard.id, (elements) => elements.length === 1, "the stroke is saved");

    // A second tab on the same board sees the cut once it is saved.
    const other = await context.newPage();
    await openBoard(other, whiteboard.id);

    await page.bringToFront();
    await pickTool(page, "eraser");
    await chooser(page).waitFor();
    assert.equal(await page.getByRole("radio", { name: "Object eraser" }).getAttribute("aria-checked"), "true", "Excalidraw's eraser is the object eraser");
    const objectCursor = await canvasCursor(page);
    assert.match(objectCursor, /data:image\/svg\+xml/, "the object eraser shows its circle");
    const hint = await page.locator(".excalidraw .HintViewer").boundingBox().catch(() => null);
    if (hint && hint.height > 0) {
      await page.waitForTimeout(200);
      const placed = await chooser(page).boundingBox();
      assert.ok(placed && placed.y >= hint.y + hint.height - 1, "the chooser keeps Excalidraw's eraser hint readable");
    }

    await page.getByRole("radio", { name: "Pixel eraser" }).click();
    await page.waitForSelector(".wb-canvas[data-pixel-eraser]");
    assert.equal(await page.getByRole("radio", { name: "Pixel eraser" }).getAttribute("aria-checked"), "true");
    assert.notEqual(await canvasCursor(page), objectCursor, "the pixel eraser's circle is its own");
    const highlighted = await page.locator('.excalidraw .ToolIcon input[data-testid="toolbar-eraser"] + .ToolIcon__icon').evaluate((node) => getComputedStyle(node).backgroundColor);
    assert.notEqual(highlighted, "rgba(0, 0, 0, 0)", "the eraser button shows the pixel eraser in hand");
    await stroke(page, [[0.5, 0.35], [0.5, 0.65]], 12);
    const cut = await serverHas(pia, whiteboard.id, (elements) => elements.length === 2, "two pieces left");
    // New elements: version 1, or 2 once Excalidraw has given them their z-order index beside the original.
    assert.ok(cut.every((element) => element.id !== original.id && element.type === "freedraw" && element.version <= 2), `the pieces are new strokes: ${JSON.stringify(cut.map(({ id, type, version }) => ({ id, type, version })))}`);
    const [left, right] = [...cut].sort((a, b) => a.x - b.x);
    assert.ok(left.x + left.width < right.x, "with a gap where the eraser passed");
    assert.equal(left.strokeColor, original.strokeColor);
    await other.waitForTimeout(1_500);
    await other.screenshot({ path: join(SHOTS, "desktop-light-second-tab.png") });

    // One undo step takes back the whole gesture; redo puts it back.
    await page.locator('.excalidraw [aria-label="Undo"]').first().click();
    await serverHas(pia, whiteboard.id, (elements) => elements.length === 1 && elements[0].id === original.id, "undo brings the stroke back whole");
    await page.locator('.excalidraw [aria-label="Redo"]').first().click();
    await serverHas(pia, whiteboard.id, (elements) => elements.length === 2 && !elements.some((element) => element.id === original.id), "redo cuts it again");

    // A shape is never cut.
    await pickTool(page, "rectangle");
    await stroke(page, [[0.2, 0.2], [0.3, 0.3]], 6);
    await serverHas(pia, whiteboard.id, (elements) => elements.length === 3, "the rectangle is saved");
    await pixelEraser(page);
    await stroke(page, [[0.18, 0.25], [0.32, 0.25]], 10);
    await page.waitForTimeout(1_500);
    assert.equal((await liveElements(pia, whiteboard.id)).length, 3, "the pixel eraser leaves shapes alone");

    // With the pixel eraser chosen, a pen's eraser end rubs with it whatever is in hand, and the pen stays in hand.
    // The DevTools protocol has no eraser button, so the pen's events are made in the page.
    await pickTool(page, "freedraw");
    await stroke(page, [[0.3, 0.8], [0.5, 0.8], [0.7, 0.8]], 20);
    await serverHas(pia, whiteboard.id, (elements) => elements.length === 4, "a second stroke is saved");
    const box = await stage(page);
    await page.evaluate(({ box }) => {
      const canvas = document.querySelector(".excalidraw__canvas.interactive");
      const at = (y) => ({ clientX: box.x + 0.5 * box.width, clientY: box.y + y * box.height });
      const base = { bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: "pen", isPrimary: true, pressure: 0.5 };
      canvas.dispatchEvent(new PointerEvent("pointerdown", { ...base, ...at(0.7), button: 5, buttons: 32 }));
      for (let i = 1; i <= 12; i += 1) window.dispatchEvent(new PointerEvent("pointermove", { ...base, ...at(0.7 + (0.2 * i) / 12), button: -1, buttons: 32 }));
      window.dispatchEvent(new PointerEvent("pointerup", { ...base, ...at(0.9), button: 5, buttons: 0, pressure: 0 }));
    }, { box });
    await serverHas(pia, whiteboard.id, (elements) => elements.filter((element) => element.type === "freedraw").length === 4, "the eraser end cut the second stroke in two");
    assert.equal(await page.locator('.excalidraw input[data-testid="toolbar-freedraw"]').isChecked(), true, "the pen is still in hand");
    assert.equal(await page.locator(".wb-canvas[data-pixel-eraser]").count(), 0);
    await page.close({ runBeforeUnload: true });
    await other.close({ runBeforeUnload: true });
    assert.deepEqual(blocked, [], "nothing but this computer was asked for");
    await context.close();

    // Light and dark on a desktop, with the pointer pictures beside (a screenshot does not show the pointer).
    for (const theme of ["light", "dark"]) {
      const { context: themed } = await contextFor(browser, pia, { theme });
      const shot = await themed.newPage();
      await openBoard(shot, whiteboard.id);
      const cursors = {};
      await pickTool(shot, "freedraw");
      cursors.pen = await canvasCursor(shot);
      await pickTool(shot, "eraser");
      await chooser(shot).waitFor();
      cursors.object = await canvasCursor(shot);
      await shot.screenshot({ path: join(SHOTS, `desktop-${theme}-object-eraser.png`) });
      await shot.getByRole("radio", { name: "Pixel eraser" }).click();
      cursors.pixel = await canvasCursor(shot);
      await shot.screenshot({ path: join(SHOTS, `desktop-${theme}-pixel-eraser.png`) });
      await shot.evaluate((all) => {
        const sheet = document.createElement("div");
        sheet.style.cssText = "position:fixed;left:24px;bottom:80px;z-index:99999;display:flex;gap:28px;align-items:center;padding:16px 20px;border-radius:10px;background:var(--raised);box-shadow:0 0 0 1px var(--line);font:12px var(--font-app);color:var(--ink)";
        for (const [name, value] of Object.entries(all)) {
          const url = /url\("(.+?)"\)/.exec(value)?.[1];
          const cell = document.createElement("div");
          cell.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:6px";
          const img = document.createElement("img");
          img.src = url;
          img.style.transform = "scale(2)";
          img.style.margin = "12px";
          const label = document.createElement("span");
          label.textContent = name;
          cell.append(img, label);
          sheet.append(cell);
        }
        document.body.append(sheet);
      }, cursors);
      await shot.waitForTimeout(300);
      await shot.screenshot({ path: join(SHOTS, `cursors-${theme}.png`) });
      await shot.close({ runBeforeUnload: true });
      await themed.close();
    }

    // Touch screens: no shortcut numbers, and the chooser under (iPad) or over (phone) the tool bar.
    for (const [device, viewport] of [["ipad", { width: 1024, height: 768 }], ["phone", { width: 390, height: 844 }]]) {
      for (const theme of ["light", "dark"]) {
        const { context: touch } = await contextFor(browser, pia, { theme, viewport, touch: true, scale: 2 });
        const shot = await touch.newPage();
        await openBoard(shot, whiteboard.id);
        assert.ok(await touchRule(shot), "the styles hide the shortcut numbers on a touch screen");
        if (await shot.evaluate(() => matchMedia("(hover: none), (pointer: coarse)").matches)) {
          const shown = await shot.locator(".excalidraw .ToolIcon__keybinding").evaluateAll((nodes) => nodes.filter((node) => getComputedStyle(node).display !== "none").length);
          assert.equal(shown, 0, `${device} ${theme}: no shortcut numbers on a touch screen`);
        } else {
          console.log(`${device}: this browser does not emulate a coarse pointer; checked the rule only`);
        }
        await shot.locator('.excalidraw label:has(input[data-testid="toolbar-eraser"])').first().tap();
        await chooser(shot).waitFor();
        await shot.getByRole("radio", { name: "Pixel eraser" }).tap();
        await shot.waitForSelector(".wb-canvas[data-pixel-eraser]");
        await shot.waitForTimeout(300);
        const box = await chooser(shot).boundingBox();
        const frame = await stage(shot);
        assert.ok(box && box.x >= frame.x - 1 && box.x + box.width <= frame.x + frame.width + 1, `${device}: the chooser stays on screen`);
        if (device === "phone") {
          const eraser = await shot.locator('.excalidraw label:has(input[data-testid="toolbar-eraser"])').first().boundingBox();
          assert.ok(eraser && box.x + box.width <= eraser.x + eraser.width + 1, "phone: the chooser ends at the eraser button, clear of the buttons on the right edge");
        }
        await shot.screenshot({ path: join(SHOTS, `${device}-${theme}-pixel-eraser.png`) });
        await shot.close({ runBeforeUnload: true });
        await touch.close();
      }
    }
    console.log(`whiteboard erasers ok; screenshots in ${SHOTS}`);
  } finally {
    await browser.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
