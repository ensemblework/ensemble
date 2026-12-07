import assert from "node:assert/strict";
import test from "node:test";
import { ensembleLink, handleLink, hubHref, meaningfulLabel, pairedNodeOrigin, recordAt, recordHref, recordId, type EnsembleLink, type LinkEnv, type LinkKind } from "./ensemble-links.js";

const ID = "3f2a9c1e-7b44-4d2a-9a51-0c8f5e6d7b10";
const HERE: LinkEnv = { origin: "https://app.ensemblework.com", nodeOrigin: "https://node.ensemblework.com" };
const LOCAL: LinkEnv = { origin: "http://localhost:3000", nodeOrigin: null };

test("a handle names a record by kind and opens it where the Hub writes it", () => {
  const cases: Array<[string, LinkKind, string]> = [
    [`ensemble://task/${ID}`, "task", `/tasks/${ID}`],
    [`ensemble://tasks/${ID}`, "task", `/tasks/${ID}`],
    [`ensemble://project/${ID}`, "project", `/projects/${ID}`],
    [`ensemble://page/${ID}`, "page", `/pages/${ID}`],
    [`ensemble://file/${ID}`, "file", `/files/${ID}`],
    [`ensemble://person/${ID}`, "people", `/context?tab=people&person=${ID}`],
    [`ensemble://people/${ID}`, "people", `/context?tab=people&person=${ID}`],
    [`ensemble://repo/${ID}`, "repo", `/context?tab=repos&repo=${ID}`],
    [`ensemble://deliverable/${ID}`, "deliverable", `/today?deliverable=${ID}`],
    [`ensemble://meeting/${ID}`, "meeting", `/meetings?session=${ID}`],
    [`ensemble://diagram/${ID}`, "diagram", `/diagrams/${ID}`],
    [`ensemble://plot/${ID}`, "plot", `/plots/${ID}`],
    [`ensemble://skill/${ID}`, "skill", `/skills?skill=${ID}`],
    [`ensemble://board/${ID}`, "board", `/board?board=${ID}`],
    [`ensemble://task/${ID.toUpperCase()}`, "task", `/tasks/${ID}`],
  ];
  for (const [handle, kind, href] of cases) {
    assert.deepEqual(ensembleLink(handle, HERE), { to: "record", kind, id: ID, href }, handle);
  }
  assert.deepEqual(handleLink(`ensemble://room/${ID}`), { to: "node", target: `/nodes/r/${ID}` });
  assert.equal(handleLink(`ensemble://widget/${ID}`), null, "an unknown kind is not guessed");
  assert.equal(handleLink(`ensemble://reminder/${ID}`), null, "a reminder has no page of its own");
  assert.equal(handleLink("ensemble://localhost/index.html"), null);
  assert.equal(handleLink("ensemble://task/"), null);
  assert.equal(handleLink("ensemble://task/1111"), null, "half an id, while a reply streams, is no link yet");
});

test("every record address the Hub writes reads back as the same record", () => {
  for (const kind of ["task", "project", "page", "file", "people", "repo", "deliverable", "skill", "diagram", "plot", "meeting", "board"] as const) {
    const href = recordHref(kind, ID)!;
    assert.deepEqual(recordAt(new URL(href, "https://hub.invalid")), { kind, id: ID }, href);
  }
  assert.deepEqual(recordAt(new URL(recordHref("meeting", ID, "note")!, "https://hub.invalid")), { kind: "meeting", id: ID, form: "note" });
  const tile = recordHref("plot", `${ID}/t-1`)!;
  assert.equal(tile, `/plots?space=${ID}&tile=t-1`);
  assert.deepEqual(recordAt(new URL(tile, "https://hub.invalid")), { kind: "plot", id: `${ID}/t-1` });
});

test("ids have the shapes Ensemble's records have; anything else is no id", () => {
  assert.equal(recordId("task", ID), ID);
  assert.equal(recordId("plot", `${ID}/tile_2`), `${ID}/tile_2`);
  for (const bad of ["", "new", "1111", `${ID}x`, `${ID}/x`, "..\\..\\entities", "x1?format=svg", "../../evil", `${ID}%2F`, " "]) {
    assert.equal(recordId("task", bad), null, bad);
  }
  for (const bad of [`${ID}/a/b`, `${ID}/../x`, `x/${ID}`, `${ID}/a?b`, `${ID}/${"x".repeat(41)}`]) {
    assert.equal(recordId("plot", bad), null, bad);
  }
});

test("this Hub's addresses, relative or on its own origin, open the record they name", () => {
  assert.deepEqual(ensembleLink(`/tasks/${ID}`, HERE), { to: "record", kind: "task", id: ID, href: `/tasks/${ID}` });
  assert.deepEqual(ensembleLink(`https://app.ensemblework.com/pages/${ID}#comment-1`, HERE), { to: "record", kind: "page", id: ID, href: `/pages/${ID}` });
  assert.deepEqual(ensembleLink(`http://localhost:3000/projects/${ID}`, LOCAL), { to: "record", kind: "project", id: ID, href: `/projects/${ID}` });
  assert.deepEqual(ensembleLink(`/meetings?note=${ID}`, HERE), { to: "record", kind: "meeting", id: ID, form: "note", href: `/meetings?note=${ID}` }, "notes stay notes");
  assert.deepEqual(ensembleLink(`/meetings?session=${ID}`, HERE), { to: "record", kind: "meeting", id: ID, href: `/meetings?session=${ID}` });
  for (const path of [`/tasks/${ID}/`, `/projects/${ID}/`, `/pages/${ID}/`, `/files/${ID}/`]) {
    assert.equal(hrefOf(ensembleLink(path, HERE)), path.slice(0, -1), `${path}: a trailing slash is the same record`);
  }
  assert.deepEqual(ensembleLink(`/today?peek=${ID}&kind=page`, HERE), { to: "record", kind: "page", id: ID, href: `/pages/${ID}` }, "a peek opens the record's own page");
  assert.deepEqual(ensembleLink(`/plots?space=${ID}&tile=t1`, HERE), { to: "record", kind: "plot", id: `${ID}/t1`, href: `/plots?space=${ID}&tile=t1` });
  assert.deepEqual(ensembleLink("/context?tab=people&search=Mira%20Chen", HERE), { to: "record", kind: "people", id: null, label: "Mira Chen", href: "/context?tab=people&search=Mira%20Chen" });
  assert.deepEqual(ensembleLink("https://app.ensemblework.com/settings?tab=connections", HERE), { to: "page", href: "/settings?tab=connections", pathname: "/settings" });
  assert.deepEqual(ensembleLink("/tasks", HERE), { to: "page", href: "/tasks", pathname: "/tasks" });
  for (const path of ["/pages/new", "/tasks/abc123", "/projects/123", `/tasks/${ID}x`, `/tasks/${ID}/edit`, "/files/a1/b2"]) {
    assert.equal(ensembleLink(path, HERE), null, `${path}: no record's id, so an ordinary link and not an "Ensemble · Tasks" chip`);
  }
  assert.deepEqual(ensembleLink(`/nodes/r/${ID}#m-1`, HERE), { to: "node", target: `/nodes/r/${ID}#m-1` });
  // Sign-in, public links and unknown pages stay ordinary links.
  assert.equal(ensembleLink("https://app.ensemblework.com/login", HERE), null);
  assert.equal(ensembleLink("/p/launch-plan", HERE), null);
  assert.equal(ensembleLink(`https://user:pw@app.ensemblework.com/tasks/${ID}`, HERE), null);
});

test("a peek counts only on a Hub screen (the side peek opens over any of them) and the chip opens the record it shows", () => {
  assert.deepEqual(ensembleLink(`/settings?tab=tokens&peek=${ID}`, HERE), { to: "record", kind: "task", id: ID, href: `/tasks/${ID}` }, "shows the task, opens the task");
  assert.equal(ensembleLink(`/login?peek=${ID}`, HERE), null);
  assert.deepEqual(ensembleLink(`/today?openSpace=${ID}`, HERE), { to: "page", href: "/today", pathname: "/today" }, "never switches space");
  assert.equal(ensembleLink(`/tasks/${ID}/x?peek=${ID}`, HERE), null);
  assert.equal(ensembleLink(`/p/slug?peek=${ID}`, HERE), null);
});

/** Every in-app href a link can carry, for the open-redirect checks. */
function hrefOf(link: EnsembleLink | null): string | null {
  if (!link) return null;
  if (link.to === "record" || link.to === "page") return link.href;
  if (link.to === "node") return link.target.startsWith("/") ? link.target : null;
  return null;
}

test("no address makes a chip that leaves this Hub's origin (open redirect)", () => {
  const hostile = [
    `/x/..//evil.com/?peek=${ID}`,
    "/tasks/..//evil.com?peek=1",
    "/a/../\\evil.com?peek=1",
    `https://app.ensemblework.com//evil.com/?peek=${ID}&kind=page`,
    `https://app.ensemblework.com/x/..//evil.com/?peek=${ID}`,
    "/%2F%2Fevil.com",
    "/%2f%2fevil.com/tasks",
    `/tasks/%2F%2Fevil.com`,
    "/tasks/%5C%5Cevil.com",
    "/tasks/%2e%2e%2F%2Fevil.com",
    "/%5Cevil.com",
    "/\t/evil.com",
    "/\n/evil.com",
    `/tasks/\t${ID}`,
    "/./",
    "/.//evil.com",
    `/.//evil.com/?peek=${ID}`,
    "\\\\evil.com",
    "/\\\\evil.com",
    "//evil.com",
    `/nodes/..//evil.com`,
    `/nodes//evil.com`,
    `/nodes/r/..%2F..%2F%2Fevil.com`,
    `/context?tab=people&search=%2F%2Fevil.com`,
    `ensemble://task/..%2F..%2F%2Fevil.com`,
    "ensemble://skill/..%5C..%5Centities",
    "ensemble://diagram/x1%3Fformat%3Dsvg",
    `ensemble://room/..%2F%2Fevil.com`,
    `ensemble://plot/${ID}%2F..%2F..%2Fevil`,
  ];
  for (const input of hostile) {
    for (const env of [HERE, LOCAL]) {
      const link = ensembleLink(input, env);
      const href = hrefOf(link);
      if (href === null) {
        assert.ok(!link || link.to === "elsewhere" || link.to === "node", `${JSON.stringify(input)}: ${JSON.stringify(link)}`);
        continue;
      }
      assert.ok(!href.startsWith("//") && !href.startsWith("/\\"), `${JSON.stringify(input)} → ${href}`);
      assert.equal(new URL(href, "https://hub.example").origin, "https://hub.example", `${JSON.stringify(input)} → ${href}`);
      assert.equal(hubHref(href), href, `${JSON.stringify(input)} → ${href}`);
    }
  }
  // What the reviewer's inputs give now: nothing, or a Hub screen.
  assert.equal(ensembleLink(`/x/..//evil.com/?peek=${ID}`, HERE), null);
  assert.equal(ensembleLink(`https://app.ensemblework.com//evil.com/?peek=${ID}&kind=page`, HERE), null);
  assert.equal(ensembleLink("/a/../\\evil.com?peek=1", HERE), null);
  assert.equal(hrefOf(ensembleLink(`/context?tab=people&search=%2F%2Fevil.com`, HERE)), "/context?tab=people&search=%2F%2Fevil.com", "a name is a query value, never a path");
});

test("hubHref accepts only one path on this origin", () => {
  for (const ok of ["/tasks/x", "/context?tab=people&person=x", "/nodes/r/x#m-1", "/settings?tab=a%2Fb"]) assert.equal(hubHref(ok), ok);
  for (const bad of ["//evil.com", "/\\evil.com", "/x/..//evil.com", "/.//evil.com", "/\tx", "https://evil.com", "evil.com", "", null, "/a b"]) assert.equal(hubHref(bad), null, String(bad));
});

test("another environment's link opens there and is never rewritten to this one", () => {
  assert.deepEqual(ensembleLink(`https://app.ensemblework.com/tasks/${ID}`, LOCAL), { to: "elsewhere", url: `https://app.ensemblework.com/tasks/${ID}`, host: "app.ensemblework.com", kind: "task" });
  assert.deepEqual(ensembleLink(`https://test.ensemblework.com/today`, HERE), { to: "elsewhere", url: "https://test.ensemblework.com/today", host: "test.ensemblework.com", kind: null });
  assert.deepEqual(ensembleLink(`https://node-test.ensemblework.com/r/${ID}`, HERE), { to: "elsewhere", url: `https://node-test.ensemblework.com/r/${ID}`, host: "node-test.ensemblework.com", kind: "room" });
  // Before the page runs in a browser, nothing absolute counts as this Hub.
  assert.equal(ensembleLink(`https://app.ensemblework.com/tasks/${ID}`, { origin: null, nodeOrigin: null })?.to, "elsewhere");
  assert.equal(ensembleLink("https://example.com/tasks/1", HERE), null, "any other site is an ordinary link");
  assert.equal(ensembleLink("javascript:alert(1)", HERE), null);
});

test("this environment's Node site opens through the Nodes tab, known with or without the Nodes shelf", () => {
  assert.deepEqual(ensembleLink(`https://node.ensemblework.com/r/${ID}#m-2`, HERE), { to: "node", target: `https://node.ensemblework.com/r/${ID}#m-2` });
  // A space shared with you and the desktop app have no shelf: Ensemble's hosted Hubs know their own Node.
  assert.equal(pairedNodeOrigin("https://app.ensemblework.com"), "https://node.ensemblework.com");
  assert.equal(pairedNodeOrigin("https://test.ensemblework.com"), "https://node-test.ensemblework.com");
  assert.equal(pairedNodeOrigin("http://localhost:3000"), null);
  assert.deepEqual(ensembleLink(`https://node.ensemblework.com/r/${ID}`, { origin: "https://app.ensemblework.com", nodeOrigin: null }), { to: "node", target: `https://node.ensemblework.com/r/${ID}` });
  assert.equal(ensembleLink(`https://node.ensemblework.com/r/${ID}`, { origin: "https://test.ensemblework.com", nodeOrigin: null })?.to, "elsewhere");
  assert.equal(ensembleLink("https://node.ensemblework.com//evil.com", HERE), null);
});

test("a link's own words name the record unless they only repeat the address, an id or the kind", () => {
  assert.equal(meaningfulLabel("Draft brief", `/tasks/${ID}`), true);
  assert.equal(meaningfulLabel("@Draft brief", `/tasks/${ID}`), true);
  for (const label of [null, "", "here", "Link", "open it", ID, `ensemble://task/${ID}`, `/tasks/${ID}`, "https://app.ensemblework.com/tasks/x"]) {
    assert.equal(meaningfulLabel(label, `/tasks/${ID}`), false, String(label));
  }
  assert.equal(meaningfulLabel("Task", `/tasks/${ID}`, ["task", "Task"]), false);
});
