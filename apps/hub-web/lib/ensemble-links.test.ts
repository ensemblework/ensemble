import assert from "node:assert/strict";
import test from "node:test";
import { ensembleLink, handleLink, meaningfulLabel, recordAt, recordHref, type LinkEnv, type LinkKind } from "./ensemble-links.js";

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
  ];
  for (const [handle, kind, href] of cases) {
    assert.deepEqual(ensembleLink(handle, HERE), { to: "record", kind, id: ID, href }, handle);
  }
  assert.deepEqual(handleLink(`ensemble://room/${ID}`), { to: "node", target: `/nodes/r/${ID}` });
  assert.equal(handleLink(`ensemble://widget/${ID}`), null, "an unknown kind is not guessed");
  assert.equal(handleLink(`ensemble://reminder/${ID}`), null, "a reminder has no page of its own");
  assert.equal(handleLink("ensemble://localhost/index.html"), null);
  assert.equal(handleLink("ensemble://task/"), null);
});

test("every record address the Hub writes reads back as the same record", () => {
  for (const kind of ["task", "project", "page", "file", "people", "repo", "deliverable", "skill", "diagram", "plot", "meeting", "board"] as const) {
    const href = recordHref(kind, ID, "Mira Chen")!;
    assert.deepEqual(recordAt(new URL(href, "https://hub.invalid")), { kind, id: ID }, href);
  }
});

test("this Hub's addresses, relative or on its own origin, open in place", () => {
  assert.deepEqual(ensembleLink(`/tasks/${ID}`, HERE), { to: "record", kind: "task", id: ID, href: `/tasks/${ID}` });
  assert.deepEqual(ensembleLink(`https://app.ensemblework.com/pages/${ID}#comment-1`, HERE), { to: "record", kind: "page", id: ID, href: `/pages/${ID}#comment-1` });
  assert.deepEqual(ensembleLink(`http://localhost:3000/projects/${ID}`, LOCAL), { to: "record", kind: "project", id: ID, href: `/projects/${ID}` });
  assert.deepEqual(ensembleLink(`/meetings?note=${ID}`, HERE), { to: "record", kind: "meeting", id: ID, href: `/meetings?note=${ID}` });
  assert.deepEqual(ensembleLink(`/today?peek=${ID}&kind=page`, HERE), { to: "record", kind: "page", id: ID, href: `/today?peek=${ID}&kind=page` });
  assert.deepEqual(ensembleLink(`/plots?space=${ID}&tile=t1`, HERE), { to: "record", kind: "plot", id: `${ID}/t1`, href: `/plots?space=${ID}&tile=t1` });
  assert.deepEqual(ensembleLink("/context?tab=people&search=Mira%20Chen", HERE), { to: "record", kind: "people", id: null, label: "Mira Chen", href: "/context?tab=people&search=Mira%20Chen" });
  assert.deepEqual(ensembleLink("https://app.ensemblework.com/settings?tab=connections", HERE), { to: "page", href: "/settings?tab=connections", pathname: "/settings" });
  assert.deepEqual(ensembleLink("/tasks", HERE), { to: "page", href: "/tasks", pathname: "/tasks" });
  assert.equal(ensembleLink("/pages/new", HERE)?.to, "page", "a word after /pages/ is a screen, not a record");
  assert.deepEqual(ensembleLink(`/nodes/r/${ID}#m-1`, HERE), { to: "node", target: `/nodes/r/${ID}#m-1` });
  // Sign-in, public links and unknown pages stay ordinary links.
  assert.equal(ensembleLink("https://app.ensemblework.com/login", HERE), null);
  assert.equal(ensembleLink("/p/launch-plan", HERE), null);
  assert.equal(ensembleLink("//evil.example/tasks/1", HERE), null);
  assert.equal(ensembleLink(`https://user:pw@app.ensemblework.com/tasks/${ID}`, HERE), null);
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

test("this environment's Node site opens through the Nodes tab", () => {
  assert.deepEqual(ensembleLink(`https://node.ensemblework.com/r/${ID}#m-2`, HERE), { to: "node", target: `https://node.ensemblework.com/r/${ID}#m-2` });
});

test("a link's own words name the record unless they only repeat the address, an id or the kind", () => {
  assert.equal(meaningfulLabel("Draft brief", `/tasks/${ID}`), true);
  assert.equal(meaningfulLabel("@Draft brief", `/tasks/${ID}`), true);
  for (const label of [null, "", "here", "Link", "open it", ID, `ensemble://task/${ID}`, `/tasks/${ID}`, "https://app.ensemblework.com/tasks/x"]) {
    assert.equal(meaningfulLabel(label, `/tasks/${ID}`), false, String(label));
  }
  assert.equal(meaningfulLabel("Task", `/tasks/${ID}`, ["task", "Task"]), false);
});
