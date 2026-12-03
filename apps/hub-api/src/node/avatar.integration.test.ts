/**
 * Creating and updating a node stores the look it was given and reads it back
 * (POST and PATCH /api/node/nodes, node_create).
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { LightMyRequestResponse } from "fastify";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
after(() => h.close());

const json = (response: LightMyRequestResponse) => response.json() as { node: { id: string; avatar: unknown }; nodes: Array<{ id: string; avatar: unknown }>; error?: string };

async function person(): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
  return user;
}

test("a node saves and reads back a face-picker look and an older one", async () => {
  const { NewNode, makeNode } = await import("./helpers.js");
  const ana = await person();
  const post = (name: string, avatar: Record<string, string>) => ana.inject({ method: "POST", url: "/api/node/nodes", payload: { name, avatar } });

  const fresh = { shape: "gumdrop", color: "#E8A3B5", eyes: "happy" };
  const created = await post("Gumdrop", fresh);
  assert.equal(created.statusCode, 201, created.body);
  const id = json(created).node.id;
  assert.deepEqual(json(created).node.avatar, fresh);

  const sleepy = { shape: "gumdrop", color: "#7FB3D5", eyes: "sleepy" };
  const patched = await ana.inject({ method: "PATCH", url: `/api/node/nodes/${id}`, payload: { avatar: sleepy } });
  assert.equal(patched.statusCode, 200, patched.body);
  assert.deepEqual(json(patched).node.avatar, sleepy);
  const listed = json(await ana.inject({ method: "GET", url: "/api/node/nodes" })).nodes;
  assert.deepEqual(listed.find((row) => row.id === id)?.avatar, sleepy);

  const legacy = { shape: "puff", color: "#d7b56f", eyes: "wide" };
  const kept = await post("Puff", legacy);
  assert.equal(kept.statusCode, 201, kept.body);
  assert.deepEqual(json(kept).node.avatar, legacy, "an older shape, eye and hex case come back unchanged");
  const older = { shape: "capsule", color: "#81B29A", eyes: "line" };
  const recast = await ana.inject({ method: "PATCH", url: `/api/node/nodes/${json(kept).node.id}`, payload: { avatar: older } });
  assert.equal(recast.statusCode, 200, recast.body);
  assert.deepEqual(json(recast).node.avatar, older);
  const starred = { shape: "bloom", color: "#B39DDB", eyes: "star" };
  const star = await ana.inject({ method: "PATCH", url: `/api/node/nodes/${json(kept).node.id}`, payload: { avatar: starred } });
  assert.deepEqual(json(star).node.avatar, starred);
  const soft = { shape: "leaf", color: "#F2CC8F", eyes: "soft" };
  const softened = await ana.inject({ method: "PATCH", url: `/api/node/nodes/${json(kept).node.id}`, payload: { avatar: soft } });
  assert.deepEqual(json(softened).node.avatar, soft);

  assert.equal((await post("Nope", { shape: "triangle", color: "#D7B56F", eyes: "dot" })).statusCode, 400);
  assert.equal((await post("Nope", { shape: "orb", color: "#D7B56F", eyes: "sparkle" })).statusCode, 400);
  assert.equal((await post("Nope", { shape: "orb", color: "gold", eyes: "happy" })).statusCode, 400);

  const input = NewNode.parse({ name: "Scout", role: "researcher", charter: "Watch releases.", avatar: { shape: "gumdrop", color: "#5FB4A2", eyes: "sleepy" } });
  const made = await makeNode(h.prisma, { userId: ana.id, provider: null, model: null }, input);
  assert.deepEqual(made.avatar, input.avatar);
  const oldInput = NewNode.parse({ name: "Old look", role: "researcher", charter: "Keep the saved look.", avatar: { shape: "capsule", color: "#F2CC8F", eyes: "soft" } });
  const old = await makeNode(h.prisma, { userId: ana.id, provider: null, model: null }, oldInput);
  assert.deepEqual(old.avatar, oldInput.avatar);
  const reads = json(await ana.inject({ method: "GET", url: "/api/node/nodes" })).nodes;
  assert.deepEqual(reads.find((row) => row.id === made.id)?.avatar, input.avatar);
  assert.deepEqual(reads.find((row) => row.id === old.id)?.avatar, oldInput.avatar);
});
