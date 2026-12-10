/**
 * Learning how the person draws diagrams (docs/stylus-drawing-build.md D6), through the whole app on in-memory
 * PGlite: layout, edges, labels and shapes come from diagrams the person made themselves, never from ones an agent
 * made or wrote in, or made before authorship was recorded; a habit the person set stays theirs; colours are not
 * learned; the scheduled pass waits a week and for a changed diagram, Learn now runs at once; nothing without the
 * switch on and a handwriting profile to keep the habits on.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { defaultStyleProfile, newFreedraw, validateStyleProfile, type FreedrawElement, type StyleProfile } from "@ensemble/drawing";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const { documentForTarget, findTarget, writeElements, writeElementsTx } = await import("./store.js");
const { learnDiagramStyle, learnDrawingStyle, learningDue, learningView, STYLE_LEARNING, STYLE_LEARNING_STATE } = await import("./style-learning.js");
after(() => h.close());

const MODULES = "diagrams,drawings,skills";
const DAY = 86_400_000;

async function person({ consent = true, taught = true } = {}): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({
    where: { id: user.id },
    data: { onboardingCompletedAt: new Date(), emailVerifiedAt: new Date(), moduleSet: MODULES, handwritingAiAt: consent ? new Date() : null },
  });
  if (taught) await h.prisma.drawingStyleProfile.create({ data: { userId: user.id, profile: defaultStyleProfile() as object, glyphCount: 0 } });
  return user;
}

/** Diagram text with `shapes.length` blocks, one per shape, chained by edges. */
const source = (head: string, shapes: string[]) =>
  [head, ...shapes.map((shape, i) => `node n${i} "Block ${i}" shape ${shape}`), ...shapes.slice(1).map((_, i) => `edge n${i} > n${i + 1}`)].join("\n");

async function draw(user: Pick<HttpUser, "inject">, title: string, text: string): Promise<string> {
  const made = await user.inject({ method: "POST", url: "/api/diagrams", payload: { title, source: text } });
  assert.equal(made.statusCode, 201, made.body);
  return (made.json() as { diagram: { id: string } }).diagram.id;
}

async function profileOf(id: string): Promise<StyleProfile> {
  const row = await h.prisma.drawingStyleProfile.findUniqueOrThrow({ where: { userId: id } });
  const checked = validateStyleProfile(row.profile);
  assert.ok(checked.ok);
  return checked.profile;
}

let ids = 0;
/** A short stroke in block `node`, as a note written by hand on it (`agent`: written by an agent in the person's hand). */
const note = (node: string, agent = false) =>
  newFreedraw({
    id: `note${(ids += 1)}`,
    x: 10,
    y: 50,
    points: [[0, 0], [8, 4], [16, 0]],
    pressures: [0.4, 0.5, 0.4],
    strokeColor: "#1e1e1e",
    strokeWidth: 1,
    customData: { ensemble: { anchor: { kind: "node", id: node, w: 160, h: 60 }, ...(agent ? { by: "agent" as const } : {}) } },
  }) as FreedrawElement;

/** Notes on a diagram: the person's through the drawing routes' write, an agent's as Ensemble writes its own ink. */
async function writeNotes(space: string, diagram: string, elements: FreedrawElement[]) {
  const target = (await findTarget(h.prisma, space, "diagram", diagram, MODULES))!;
  const made = await documentForTarget(h.prisma, { space, account: space, target });
  const input = { space, account: space, pageId: made.pages[0]!.id, documentId: made.document.id, targetKind: target.kind };
  const agents = elements.filter((element) => element.customData?.ensemble?.by === "agent");
  const mine = elements.filter((element) => !agents.includes(element));
  if (mine.length) {
    const written = await writeElements(h.prisma, { ...input, elements: mine, refused: [] });
    assert.equal(written.accepted.length, mine.length, JSON.stringify(written.refused));
  }
  if (agents.length) {
    const done = await h.prisma.$transaction((tx) => writeElementsTx(tx, { ...input, elements: agents, agentInk: true }));
    await done.after(h.prisma);
    assert.equal(done.result.accepted.length, agents.length, JSON.stringify(done.result.refused));
  }
}

test("habits come from the person's own diagrams only, and Learn now keeps them on the profile", async () => {
  const mira = await person();
  await draw(mira, "One", source("direction right\ncurve elbow", ["rounded", "rounded", "cylinder", "rounded"]));
  await draw(mira, "Two", source("direction right\ncurve elbow", ["rounded", "cylinder", "rounded", "diamond"]));
  await draw(mira, "Three", source("direction down\ncurve elbow", ["rounded", "cylinder"]));
  // Made by a key (an agent), made before authorship was recorded, and written in by the assistant: none counts.
  const key = await h.asToken(mira, "full");
  for (const title of ["A", "B", "C", "D"]) await draw(key, title, source("direction up\ncurve curved", ["circle", "circle", "circle"]));
  for (const title of ["Old 1", "Old 2", "Old 3", "Old 4"]) await h.prisma.blockDiagram.create({ data: { userId: mira.id, title, source: source("direction left", ["hexagon", "hexagon"]) } });

  const { handwriting, diagrams } = await learnDrawingStyle(h.prisma, mira.id, { now: true });
  assert.equal(handwriting.status, "nothing", "no notes to read");
  assert.equal(diagrams.status, "learned");
  const profile = await profileOf(mira.id);
  assert.equal(profile.diagram.direction, "right", "2 of the person's 3 run right");
  assert.equal(profile.diagram.edge, "elbow");
  assert.deepEqual(profile.diagram.shapes, ["rounded", "cylinder"]);
  assert.equal(profile.diagram.labels, "typed");
  assert.deepEqual(profile.diagram.learned?.sort(), ["direction", "edge", "labels", "shapes"]);
  assert.deepEqual(profile.diagram.colors, [], "colours are not learned");
  assert.deepEqual(profile.glyphs, defaultStyleProfile().glyphs, "the handwriting is left as it was");

  const view = await learningView(h.prisma, mira.id);
  assert.equal(view.diagrams?.read, 3);
  assert.deepEqual([...(view.diagrams?.changed ?? [])].sort(), ["direction", "edge", "labels", "shapes"]);
  const shown = await mira.inject({ method: "GET", url: "/api/drawings/style" });
  assert.equal((shown.json() as { learning: { diagrams: { read: number } } }).learning.diagrams.read, 3, "Settings › Handwriting has it");
});

test("a habit the person set stays theirs, and setting it since takes it from learning", async () => {
  const kai = await person();
  for (const title of ["One", "Two"]) await draw(kai, title, source("direction right\ncurve curved", ["rounded", "rounded"]));
  const base = await profileOf(kai.id);
  const mine = { ...base, diagram: { ...base.diagram, direction: "left" as const, set: ["direction" as const], learned: ["direction" as const] } };
  await h.prisma.drawingStyleProfile.update({ where: { userId: kai.id }, data: { profile: mine as object } });
  const result = await learnDiagramStyle(h.prisma, kai.id, { now: true });
  assert.equal(result.status, "learned");
  const profile = await profileOf(kai.id);
  assert.equal(profile.diagram.direction, "left", "set by the person");
  assert.equal(profile.diagram.edge, "curved");
  assert.ok(!profile.diagram.learned?.includes("direction"));
});

test("labels are handwritten once the person writes notes on blocks in two diagrams; an agent's ink in their hand is not theirs", async () => {
  const eda = await person();
  const one = await draw(eda, "One", source("direction down", ["rounded", "rounded"]));
  const two = await draw(eda, "Two", source("direction down", ["rounded", "rounded"]));
  await writeNotes(eda.id, one, [note("n0"), note("n1", true)]);
  await writeNotes(eda.id, two, [note("n0", true)]);
  await learnDiagramStyle(h.prisma, eda.id, { now: true });
  assert.equal((await profileOf(eda.id)).diagram.labels, "typed", "one block of the person's, two of an agent's");
  await writeNotes(eda.id, two, [note("n1"), note("n0")]);
  await learnDiagramStyle(h.prisma, eda.id, { now: true });
  assert.equal((await profileOf(eda.id)).diagram.labels, "handwritten");
});

test("the scheduled pass waits a week and for a changed diagram; nothing without the switch or a profile", async () => {
  const ana = await person();
  const id = await draw(ana, "One", source("direction right", ["rounded"]));
  await draw(ana, "Two", source("direction right", ["rounded"]));
  const now = new Date();
  assert.equal((await learnDiagramStyle(h.prisma, ana.id, { at: now })).status, "learned", "a first pass runs at once");
  const later = new Date(now.getTime() + (STYLE_LEARNING.intervalDays + 1) * DAY);
  const soon = new Date(now.getTime() + DAY);
  // Handwriting learning would queue an account that never learned; mark it learned so only diagrams decide.
  const state = await h.prisma.preference.findUniqueOrThrow({ where: { userId_key: { userId: ana.id, key: STYLE_LEARNING_STATE } } });
  await h.prisma.preference.update({ where: { userId_key: { userId: ana.id, key: STYLE_LEARNING_STATE } }, data: { value: { ...(state.value as object), last: { at: later.toISOString(), strokes: 0, read: 0, words: [], habits: [] } } } });
  assert.equal(await learningDue(h.prisma, ana.id, later), false, "a week on, with no diagram changed");
  assert.equal((await learnDiagramStyle(h.prisma, ana.id, { at: later })).status, "nothing");
  const row = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id } });
  await ana.inject({ method: "PATCH", url: `/api/diagrams/${id}`, payload: { source: `${row.source}\nnode z "More" shape rounded`, version: row.version } });
  assert.equal(await learningDue(h.prisma, ana.id, soon), false, "changed, but not a week since the last pass");
  assert.equal(await learningDue(h.prisma, ana.id, later), true);

  const off = await person({ consent: false });
  for (const title of ["One", "Two"]) await draw(off, title, source("direction right", ["rounded"]));
  assert.equal((await learnDrawingStyle(h.prisma, off.id, { now: true })).diagrams.status, "off");
  const untaught = await person({ taught: false });
  for (const title of ["One", "Two"]) await draw(untaught, title, source("direction right", ["rounded"]));
  assert.equal((await learnDiagramStyle(h.prisma, untaught.id, { now: true })).status, "nothing", "no profile to keep habits on");
  assert.equal(await h.prisma.drawingStyleProfile.count({ where: { userId: untaught.id } }), 0);
});
