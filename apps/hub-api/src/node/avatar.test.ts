/**
 * The looks a node can be saved with (node/templates.ts): the Node face picker, and the ids the face still draws.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { AVATAR_COLORS, AVATAR_EYES, AVATAR_SHAPES, NODE_TEMPLATES, NodeAvatarBody, NodeAvatarTool, paletteAvatar } from "./templates.js";

const gold = "#D7B56F";

test("every shape and every eye saves, including gumdrop, happy, sleepy and the older ids", () => {
  assert.deepEqual(AVATAR_SHAPES.slice(0, 9), ["orb", "square", "spark", "hex", "leaf", "compass", "pebble", "bloom", "gumdrop"]);
  assert.deepEqual(AVATAR_EYES.slice(0, 3), ["dot", "happy", "sleepy"]);
  for (const shape of AVATAR_SHAPES) {
    for (const eyes of AVATAR_EYES) {
      const look = { shape, color: gold, eyes };
      assert.deepEqual(NodeAvatarBody.parse(look), look, `${shape} ${eyes}`);
      assert.deepEqual(NodeAvatarTool.parse(look), look, `${shape} ${eyes}`);
    }
  }
  const mixed = { shape: "capsule", color: "#d7b56f", eyes: "soft" };
  assert.deepEqual(NodeAvatarBody.parse(mixed), mixed, "a hex already stored keeps its case");
  assert.equal(NodeAvatarTool.safeParse(mixed).success, false, "node_create takes a palette colour, in the palette's case");
});

test("a look outside the set is refused, and a palette colour is accepted by node_create", () => {
  assert.equal(NodeAvatarBody.safeParse({ shape: "triangle", color: gold, eyes: "dot" }).success, false);
  assert.equal(NodeAvatarBody.safeParse({ shape: "orb", color: gold, eyes: "sparkle" }).success, false);
  assert.equal(NodeAvatarBody.safeParse({ shape: "orb", color: "gold", eyes: "happy" }).success, false);
  assert.equal(NodeAvatarBody.safeParse({ shape: "orb", color: "#fff", eyes: "sleepy" }).success, false);
  assert.equal(NodeAvatarTool.safeParse({ shape: "gumdrop", color: "#112233", eyes: "sleepy" }).success, false);
  for (const color of AVATAR_COLORS) {
    assert.equal(NodeAvatarTool.safeParse({ shape: "gumdrop", color, eyes: "happy" }).success, true, color);
  }
});

test("template looks and palette picks are looks the routes accept", () => {
  for (const row of NODE_TEMPLATES) assert.equal(NodeAvatarBody.safeParse(row.avatar).success, true, row.id);
  for (let index = 0; index < 16; index += 1) assert.equal(NodeAvatarBody.safeParse(paletteAvatar(index)).success, true, String(index));
  assert.notDeepEqual(paletteAvatar(0), paletteAvatar(1));
});
