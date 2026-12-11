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

/**
 * A diagram made through the route; its title in its block labels makes each one's content its own (the same
 * content, whatever its title, counts once).
 */
async function draw(user: Pick<HttpUser, "inject">, title: string, text: string): Promise<string> {
  const labelled = text.replaceAll('"Block ', `"${title} block `);
  const made = await user.inject({ method: "POST", url: "/api/diagrams", payload: { title, source: `title ${JSON.stringify(title)}\n${labelled}` } });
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

// ---------------------------------------------------------------- the review's round (#568)

test("only the account's own diagrams teach it: a member's in its space do not, nor do copies count again", async () => {
  const owner = await person();
  const member = await person();
  const joined = await owner.inject({ method: "POST", url: `/api/sharing/spaces/${owner.id}/members`, payload: { personId: member.id, role: "editor" } });
  assert.equal(joined.statusCode, 201, joined.body);
  const inOwners = { inject: (request: Parameters<typeof owner.inject>[0]) => h.app.inject({ ...request, headers: { cookie: `${member.cookie}; ensemble_space=${owner.id}` } }) };
  for (const title of ["M1", "M2", "M3"]) await draw(inOwners, title, source("direction left\ncurve elbow", ["hexagon", "hexagon", "hexagon"]));
  assert.equal((await learnDiagramStyle(h.prisma, owner.id, { now: true })).status, "nothing", "the member's diagrams are not the owner's");
  assert.equal((await profileOf(owner.id)).diagram.direction, "down");

  // One of the owner's own, and two copies of it, one renamed and moved about: one diagram's evidence, too little.
  const one = await draw(owner, "Own", source("direction right\ncurve curved", ["rounded", "rounded"]));
  const copies: string[] = [];
  for (let i = 0; i < 2; i += 1) {
    const copied = await owner.inject({ method: "POST", url: `/api/diagrams/${one}/duplicate` });
    assert.equal(copied.statusCode, 201, copied.body);
    copies.push((copied.json() as { diagram: { id: string } }).diagram.id);
  }
  const copy = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: copies[0]! } });
  const renamed = `${copy.source.replace(/^title .*$/m, 'title "Someone else\'s plan"')}\nlayout\n  n0 40 40 160 60\n  n1 300 40 160 60\n`;
  const moved = await owner.inject({ method: "PATCH", url: `/api/diagrams/${copy.id}`, payload: { title: "Someone else's plan", source: renamed, version: copy.version } });
  assert.equal(moved.statusCode, 200, moved.body);
  assert.equal((await learnDiagramStyle(h.prisma, owner.id, { now: true })).status, "nothing", "a diagram and its copies are one, renamed and moved or not");
  await draw(owner, "Other", source("direction right", ["rounded"]));
  await learnDiagramStyle(h.prisma, owner.id, { now: true });
  assert.equal((await profileOf(owner.id)).diagram.direction, "right", "two of the owner's own");
});

test("ink a key writes on a diagram is an agent's: it is marked so, and never makes the person's labels handwritten", async () => {
  const eda = await person();
  const key = await h.asToken(eda, "full");
  const one = await draw(eda, "One", source("direction down", ["rounded", "rounded"]));
  const two = await draw(eda, "Two", source("direction down", ["rounded", "rounded"]));
  for (const [id, nodes] of [[one, ["n0", "n1"]], [two, ["n0", "n1"]]] as const) {
    const opened = await key.inject({ method: "POST", url: `/api/drawings/diagram/${id}`, payload: {} });
    assert.ok(opened.statusCode < 300, opened.body);
    const page = (opened.json() as { document: { pages: Array<{ id: string }> } }).document.pages[0]!.id;
    const written = await key.inject({ method: "POST", url: `/api/drawings/diagram/${id}/pages/${page}/elements`, payload: { clientId: "key-client", elements: nodes.map((node) => note(node)) } });
    assert.equal(written.statusCode, 200, written.body);
    assert.equal((written.json() as { accepted: string[] }).accepted.length, nodes.length, written.body);
  }
  const stored = await h.prisma.drawingElement.findMany({ where: { userId: eda.id }, select: { data: true } });
  assert.ok(stored.length >= 4 && stored.every((row) => (row.data as { customData?: { ensemble?: { by?: string } } }).customData?.ensemble?.by === "agent"), "marked as an agent's");
  await learnDiagramStyle(h.prisma, eda.id, { now: true });
  assert.equal((await profileOf(eda.id)).diagram.labels, "typed", "four blocks in two diagrams, all by a key");
});

test("with no handwriting saved, the daily pass does not queue diagram learning", async () => {
  const lin = await person({ taught: false });
  for (const title of ["One", "Two"]) await draw(lin, title, source("direction right", ["rounded"]));
  const later = new Date(Date.now() + DAY);
  await h.prisma.preference.create({ data: { userId: lin.id, key: STYLE_LEARNING_STATE, value: { pages: {}, learned: [], last: { at: later.toISOString(), strokes: 0, read: 0, words: [], habits: [] } }, source: "system" } });
  assert.equal(await learningDue(h.prisma, lin.id, later), false, "nothing to keep the habits on");
});

// ---------------------------------------------------------------- the follow-up round (#568)

test("what a diagram started from is not the person's: two blank diagrams with one block and two untouched templates teach nothing", async () => {
  const { DIAGRAM_TEMPLATES } = await import("@ensemble/block-diagrams");
  const ola = await person();
  for (const title of ["First", "Second"]) {
    const made = await ola.inject({ method: "POST", url: "/api/diagrams", payload: { title } });
    assert.equal(made.statusCode, 201, made.body);
    const row = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: (made.json() as { diagram: { id: string } }).diagram.id } });
    assert.equal(row.startedFrom, "starter");
    assert.doesNotMatch(row.source, /^direction /m, "the starter states no direction to learn");
    const added = await ola.inject({ method: "PATCH", url: `/api/diagrams/${row.id}`, payload: { source: `${row.source}node mine "${title} thing" shape rectangle\nedge next > mine\n`, version: row.version } });
    assert.equal(added.statusCode, 200, added.body);
  }
  for (const template of DIAGRAM_TEMPLATES.slice(0, 2)) {
    const made = await ola.inject({ method: "POST", url: "/api/diagrams", payload: { title: template.name, source: template.source } });
    assert.equal(made.statusCode, 201, made.body);
    assert.equal((await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: (made.json() as { diagram: { id: string } }).diagram.id } })).startedFrom, `template:${template.id}`);
  }
  assert.equal((await learnDiagramStyle(h.prisma, ola.id, { now: true })).status, "nothing");
  const profile = await profileOf(ola.id);
  assert.equal(profile.diagram.learned, undefined, JSON.stringify(profile.diagram));
  assert.deepEqual(profile.diagram, defaultStyleProfile().diagram);

  // Two templates the person built on: the template's own direction, curve and shapes are still not theirs.
  const architecture = DIAGRAM_TEMPLATES.find((template) => template.id === "architecture")!;
  for (const title of ["Shop", "Blog"]) {
    const made = await ola.inject({ method: "POST", url: "/api/diagrams", payload: { title, source: architecture.source } });
    const row = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: (made.json() as { diagram: { id: string } }).diagram.id } });
    const added = await ola.inject({ method: "PATCH", url: `/api/diagrams/${row.id}`, payload: { source: `${row.source}\nnode cache "${title} cache" shape cylinder\n`, version: row.version } });
    assert.equal(added.statusCode, 200, added.body);
  }
  assert.equal((await learnDiagramStyle(h.prisma, ola.id, { now: true })).status, "nothing", "right and elbow came with the template");

  // A Mermaid import's text is printed whole: its direction is stated by the import, its shapes are not counted.
  const mermaid = await ola.inject({ method: "POST", url: "/api/diagrams", payload: { title: "Imported", source: "graph LR\n  A((Start)) --> B{Ask}" } });
  assert.equal(mermaid.statusCode, 201, mermaid.body);
  assert.equal((await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: (mermaid.json() as { diagram: { id: string } }).diagram.id } })).startedFrom, "mermaid");
});

test("restoring an earlier version over a save that landed meanwhile is refused, not silently undone", async () => {
  const ivo = await person();
  const id = await draw(ivo, "Plan", source("direction right", ["rounded"]));
  const first = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id } });
  const saved = await ivo.inject({ method: "PATCH", url: `/api/diagrams/${id}`, payload: { source: `${first.source}\nnode b "Second" shape rounded`, version: first.version } });
  assert.equal(saved.statusCode, 200, saved.body);
  const { blockDiagram } = h.prisma;
  // Another save lands between the restore's read and its write.
  const original = blockDiagram.updateMany.bind(blockDiagram);
  let raced = false;
  const prisma = h.prisma as unknown as { $transaction: typeof h.prisma.$transaction };
  const transaction = prisma.$transaction.bind(h.prisma);
  prisma.$transaction = ((fn: unknown, ...rest: unknown[]) => {
    if (typeof fn === "function" && !raced) {
      raced = true;
      return (async () => {
        const now = await blockDiagram.findUniqueOrThrow({ where: { id } });
        await original({ where: { id }, data: { source: `${now.source}\nnode c "Third" shape rounded`, version: { increment: 1 } } });
        return (transaction as (...args: unknown[]) => unknown)(fn, ...rest);
      })();
    }
    return (transaction as (...args: unknown[]) => unknown)(fn, ...rest);
  }) as typeof h.prisma.$transaction;
  try {
    const restored = await ivo.inject({ method: "POST", url: `/api/diagrams/${id}/restore`, payload: { version: first.version } });
    assert.equal(restored.statusCode, 409, restored.body);
  } finally {
    prisma.$transaction = transaction as typeof h.prisma.$transaction;
  }
  const after = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id } });
  assert.match(after.source, /Third/, "the save that landed stays");
  const again = await ivo.inject({ method: "POST", url: `/api/diagrams/${id}/restore`, payload: { version: first.version } });
  assert.equal(again.statusCode, 200, again.body);
  assert.doesNotMatch((await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id } })).source, /Second|Third/);
});

test("a key redrawing, re-pressing, re-anchoring or bringing back the person's stroke makes it an agent's; a recolour marks it restyled; a move neither", async () => {
  // An erased stroke is stored as a bare tombstone, so what a key brings back cannot be told from other ink.
  const una = await person();
  const key = await h.asToken(una, "full");
  const id = await draw(una, "Notes", source("direction down", ["rounded", "rounded"]));
  const [drawn, anchored, moved, erased, undone] = [note("n0"), note("n0"), note("n1"), note("n1"), note("n1")];
  // What learning reads of a stroke besides its points: its pressures, whether they are real, its colour and width.
  const [pressed, simulated, recoloured, widened] = [note("n0"), note("n0"), note("n1"), note("n1")];
  await writeNotes(una.id, id, [drawn, anchored, moved, erased, undone, pressed, simulated, recoloured, widened]);
  const opened = await key.inject({ method: "POST", url: `/api/drawings/diagram/${id}`, payload: {} });
  const page = (opened.json() as { document: { pages: Array<{ id: string }> } }).document.pages[0]!.id;
  const send = async (who: Pick<HttpUser, "inject">, elements: FreedrawElement[]) => {
    const written = await who.inject({ method: "POST", url: `/api/drawings/diagram/${id}/pages/${page}/elements`, payload: { clientId: "client", elements } });
    assert.equal(written.statusCode, 200, written.body);
    assert.equal((written.json() as { accepted: string[] }).accepted.length, elements.length, written.body);
  };
  const next = (element: FreedrawElement, change: Partial<FreedrawElement>): FreedrawElement => ({ ...element, ...change, version: element.version + 1, versionNonce: element.versionNonce + 1 });
  // The person erases two of theirs.
  const gone = [next(erased, { isDeleted: true }), next(undone, { isDeleted: true })];
  await send(una, gone);
  await send(key, [
    next(drawn, { points: [[0, 0], [30, 30], [60, 0]] }),
    next(anchored, { customData: { ensemble: { anchor: { kind: "node", id: "n1", w: 160, h: 60 } } } }),
    next(moved, { x: 400, y: 300 }),
    next(gone[0]!, { isDeleted: false, points: [[0, 0], [5, 40]], pressures: [0.4, 0.5] }),
    next(gone[1]!, { isDeleted: false }),
    next(pressed, { pressures: [0.9, 0.9, 0.9] }),
    next(simulated, { simulatePressure: true }),
    next(recoloured, { strokeColor: "#e03131" }),
    next(widened, { strokeWidth: 4 }),
  ]);
  const rows = await h.prisma.drawingElement.findMany({ where: { userId: una.id }, select: { elementId: true, data: true } });
  const by = (element: FreedrawElement) => (rows.find((row) => row.elementId === element.id)!.data as { customData?: { ensemble?: { by?: string } } }).customData?.ensemble?.by ?? null;
  assert.equal(by(drawn), "agent", "new points");
  assert.equal(by(anchored), "agent", "moved to another block");
  assert.equal(by(erased), "agent", "brought back as other ink");
  assert.equal(by(undone), "agent", "brought back by a key, even unchanged");
  for (const [element, what] of [[pressed, "new pressures"], [simulated, "pressures made up"]] as const) assert.equal(by(element), "agent", what);
  // Another colour or width leaves it the person's hand, marked so its pen is not learned from.
  const restyledOf = (element: FreedrawElement) => (rows.find((row) => row.elementId === element.id)!.data as { customData?: { ensemble?: { restyled?: string } } }).customData?.ensemble?.restyled ?? null;
  for (const element of [recoloured, widened]) {
    assert.equal(by(element), null, "still the person's hand");
    assert.equal(restyledOf(element), "agent");
  }
  assert.equal(by(moved), null, "moved, still the person's hand");
  // Sent again without the mark, by the key or the person, the stroke stays an agent's.
  const stamped = await h.prisma.drawingElement.findFirstOrThrow({ where: { userId: una.id, elementId: drawn.id } });
  const unmarked = { ...(stamped.data as unknown as FreedrawElement), customData: { ensemble: { anchor: { kind: "node" as const, id: "n0", w: 160, h: 60 } } } };
  await send(key, [next(unmarked, { points: [[0, 0], [1, 1]], pressures: [0.4, 0.5] })]);
  const again = await h.prisma.drawingElement.findFirstOrThrow({ where: { userId: una.id, elementId: drawn.id } });
  assert.equal((again.data as { customData?: { ensemble?: { by?: string } } }).customData?.ensemble?.by, "agent");
  const theirs = await una.inject({ method: "POST", url: `/api/drawings/diagram/${id}/pages/${page}/elements`, payload: { clientId: "client", elements: [next(next(unmarked, { points: [[0, 0], [1, 1]], pressures: [0.4, 0.5] }), {})] } });
  assert.deepEqual((theirs.json() as { refused: Array<{ code: string }> }).refused.map((item) => item.code), ["custom_data"], theirs.body);
});

// ---------------------------------------------------------------- the accuracy round (#572 review)

test("Mermaid pasted into a blank diagram is where it starts: what the import brought teaches nothing", async () => {
  const { diagramEvidence } = await import("./diagram-habits.js");
  const mo = await person();
  const pasted = [
    "graph LR\n  A((Start)) --> B[(Store)]\n  B --> C{Check}\n  C --> D(Done)\n  D --> E((End))",
    "graph LR\n  P((Open)) --> Q[(Keep)]\n  Q --> R{Ask}\n  R --> S(Close)\n  S --> T((Stop))",
  ];
  const ids: string[] = [];
  for (const [index, text] of pasted.entries()) {
    const made = await mo.inject({ method: "POST", url: "/api/diagrams", payload: { title: `Blank ${index}` } });
    const row = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: (made.json() as { diagram: { id: string } }).diagram.id } });
    // The editor converts what was pasted and says so on the save that carries it.
    const saved = await mo.inject({ method: "PATCH", url: `/api/diagrams/${row.id}`, payload: { source: text, version: row.version, imported: "mermaid" } });
    assert.equal(saved.statusCode, 200, saved.body);
    const after = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(after.startedFrom, "mermaid");
    assert.equal(after.startedWith, after.source, "the imported text, as stored, is frozen as the start");
    ids.push(row.id);
  }
  assert.equal((await learnDiagramStyle(h.prisma, mo.id, { now: true })).status, "nothing", "circles, cylinders, diamonds, rounded blocks and right came with the import");
  assert.deepEqual((await profileOf(mo.id)).diagram, defaultStyleProfile().diagram);
  // What the person adds afterwards is theirs.
  const first = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: ids[0]! } });
  const added = await mo.inject({ method: "PATCH", url: `/api/diagrams/${first.id}`, payload: { source: `${first.source}node mine "Mine" shape hexagon\n`, version: first.version } });
  assert.equal(added.statusCode, 200, added.body);
  const evidence = await diagramEvidence(h.prisma, mo.id);
  const facts = evidence.diagrams[evidence.ids.indexOf(first.id)]!;
  assert.deepEqual(facts, { shapes: ["hexagon"], labels: 1 });
});

test("an edited copy counts only what changed in the copy, never its original's choices again", async () => {
  const { diagramEvidence } = await import("./diagram-habits.js");
  const cy = await person();
  const own = await draw(cy, "Own", source("direction right\ncurve curved", ["rounded", "rounded", "rounded"]));
  for (let i = 0; i < 2; i += 1) {
    const copied = await cy.inject({ method: "POST", url: `/api/diagrams/${own}/duplicate` });
    const copy = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: (copied.json() as { diagram: { id: string } }).diagram.id } });
    const original = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: own } });
    assert.equal(copy.startedWith, original.source, "a copy starts from its original's text as it was");
    const edited = await cy.inject({ method: "PATCH", url: `/api/diagrams/${copy.id}`, payload: { source: `${copy.source}\nnode extra${i} "Extra ${i}"\n`, version: copy.version } });
    assert.equal(edited.statusCode, 200, edited.body);
  }
  const evidence = await diagramEvidence(h.prisma, cy.id);
  assert.equal(evidence.ids.length, 3, "three diagrams, each its own content");
  assert.equal(evidence.diagrams.filter((facts) => facts.direction === "right").length, 1, "right is the original's choice, counted once");
  assert.equal((await learnDiagramStyle(h.prisma, cy.id, { now: true })).status, "nothing");
});

test("restoring past a Mermaid import brings back given text, and it still teaches nothing", async () => {
  const { DIAGRAM_TEMPLATES } = await import("@ensemble/block-diagrams");
  const { diagramEvidence } = await import("./diagram-habits.js");
  const rae = await person();
  const architecture = DIAGRAM_TEMPLATES.find((template) => template.id === "architecture")!;
  for (const title of ["Shop", "Blog"]) {
    const made = await rae.inject({ method: "POST", url: "/api/diagrams", payload: { title, source: architecture.source } });
    const id = (made.json() as { diagram: { id: string } }).diagram.id;
    const first = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id } });
    const imported = await rae.inject({ method: "PATCH", url: `/api/diagrams/${id}`, payload: { source: "graph TD\n  A((Go)) --> B{Ask}", version: first.version, imported: "mermaid" } });
    assert.equal(imported.statusCode, 200, imported.body);
    const after = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id } });
    assert.equal(after.startedBefore, architecture.source, "the template's start is kept beside the import's");
    // Back to the template, and one block of the person's own.
    const restored = await rae.inject({ method: "POST", url: `/api/diagrams/${id}/restore`, payload: { version: first.version } });
    assert.equal(restored.statusCode, 200, restored.body);
    const back = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id } });
    const added = await rae.inject({ method: "PATCH", url: `/api/diagrams/${id}`, payload: { source: `${back.source}\nnode cache "${title} cache" shape cylinder\n`, version: back.version } });
    assert.equal(added.statusCode, 200, added.body);
  }
  const evidence = await diagramEvidence(h.prisma, rae.id);
  for (const facts of evidence.diagrams) assert.deepEqual(facts, { shapes: ["cylinder"], labels: 1 }, "the template's right, elbow and shapes are still not the person's");
  assert.equal((await learnDiagramStyle(h.prisma, rae.id, { now: true })).status, "nothing");
});

test("an edited copy whose original is gone is read against the original's own start", async () => {
  const { diagramEvidence } = await import("./diagram-habits.js");
  const ty = await person();
  const own = await draw(ty, "Own", source("direction right\ncurve curved", ["rounded", "rounded", "rounded"]));
  const copied = await ty.inject({ method: "POST", url: `/api/diagrams/${own}/duplicate` });
  const copy = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: (copied.json() as { diagram: { id: string } }).diagram.id } });
  assert.equal(copy.copiedFrom, own);
  const edited = await ty.inject({ method: "PATCH", url: `/api/diagrams/${copy.id}`, payload: { source: `${copy.source}\nnode extra "Extra"\n`, version: copy.version } });
  assert.equal(edited.statusCode, 200, edited.body);
  const copyFacts = async () => {
    const evidence = await diagramEvidence(h.prisma, ty.id);
    return evidence.diagrams[evidence.ids.indexOf(copy.id)]!;
  };
  assert.equal((await copyFacts()).direction, undefined, "the original is read: only the copy's change counts");
  assert.equal((await ty.inject({ method: "DELETE", url: `/api/diagrams/${own}` })).statusCode < 300, true);
  const facts = await copyFacts();
  assert.equal(facts.direction, "right", "the original gone, its choices count once, through the copy");
  assert.deepEqual(facts.shapes, ["rounded", "rounded", "rounded"]);
});
