import assert from "node:assert/strict";
import test from "node:test";
import { agentHref, codeGreeting, commandOf, compactCount, promptPeek, railBarWidth, elapsed, ensembleTool, folderKey, groupThreads, placeKey, sameFolder, linkedTasks, threadGrouping, projectContextLine, recordLinks, relativeIn, shortAgo, splitMentions, thought, threadTitle, toolKind, toolLine, toolOutput, toolPath, withMentions, workRows } from "./code-agent";
import type { CodeThread } from "./api";
import type { TraceEntry } from "./run-trace";

test("tool calls read as the same kinds whichever agent made them", () => {
  for (const name of ["Bash", "commandExecution", "execute"]) assert.equal(toolKind(name), "command");
  for (const name of ["Edit", "Write", "MultiEdit", "fileChange", "edit", "create"]) assert.equal(toolKind(name), "edit");
  for (const name of ["Read", "view", "read"]) assert.equal(toolKind(name), "read");
  for (const name of ["Grep", "Glob", "search"]) assert.equal(toolKind(name), "search");
  for (const name of ["WebSearch", "WebFetch", "fetch"]) assert.equal(toolKind(name), "web");
  assert.equal(toolKind("mcp__ensemble__ensemble_act"), "ensemble");
  assert.equal(toolKind("mcp__ensemble__ensemble_search"), "ensemble");
  assert.equal(toolKind("ensemble_app_call"), "apps");
  assert.equal(toolKind("mcp__ensemble__ask_person"), "ask");
  assert.equal(toolKind("TodoWrite"), "plan");
});

test("a tool call's file opens only when it is in the folder", () => {
  assert.equal(toolPath(JSON.stringify({ file_path: "/work/relay/src/export.ts" }), "/work/relay"), "src/export.ts");
  assert.equal(toolPath(JSON.stringify({ path: "./README.md" }), "/work/relay/"), "README.md");
  assert.equal(toolPath(JSON.stringify({ changes: [{ path: "/work/relay/a.ts" }] }), "/work/relay"), "a.ts");
  assert.equal(toolPath(JSON.stringify({ file_path: "/work/other/a.ts" }), "/work/relay"), null);
  assert.equal(toolPath(JSON.stringify({ file_path: "/work/relay-old/a.ts" }), "/work/relay"), null);
  assert.equal(relativeIn("/work/relay", "../secrets"), null);
  assert.equal(relativeIn("/work/relay", "~/notes.md"), null);
  // A finding's file is the agent's own text: no way out of the folder in either branch.
  for (const path of ["/home/u/repo/../../etc/passwd", "/home/u/repo/./../secret", "..\\..\\etc\\passwd", "src/..\\..\\x", "src/./../../x", "\\\\server\\share\\x", "C:evil\\x", "/home/u/repo"]) assert.equal(relativeIn("/home/u/repo", path), null, path);
  assert.equal(relativeIn("/home/u/repo", "./src/./lib//a.ts"), "src/lib/a.ts");
  assert.equal(relativeIn("/home/u/repo", "src\\lib\\a.ts"), "src/lib/a.ts");
  assert.equal(relativeIn("C:\\work\\repo", "C:\\work\\repo\\src\\a.ts"), "src/a.ts");
  assert.equal(relativeIn("C:\\work\\repo", "C:\\work\\repo-old\\a.ts"), null);
  assert.equal(toolPath("not json", "/work/relay"), null);
});

test("a turn's work log keeps tools, thinking and what it said on the way, not the answer it ends with", () => {
  const entry = (over: Partial<TraceEntry>): TraceEntry => ({ id: "e", index: 0, kind: "step", title: "", status: "done", reasoning: "", text: "", error: "", model: null, tokensIn: null, tokensOut: null, calls: [], startedAt: null, endedAt: null, ms: null, offset: null, width: null, ...over });
  const rows = workRows(
    [
      entry({ id: "t", kind: "thinking", text: "Look at the exporter first." }),
      entry({ id: "c", kind: "tools", title: "Edit", calls: [{ key: "c:1", name: "Edit", summary: "Edit src/export.ts", args: JSON.stringify({ file_path: "/work/relay/src/export.ts" }), output: "", ok: true, running: false, ms: 40 }] }),
      entry({ id: "m", kind: "message", text: "Now the tests." }),
      entry({ id: "r", kind: "result", text: "Done: the export keeps dates." }),
      entry({ id: "m2", kind: "message", text: "Done: the export keeps dates." }),
    ],
    "/work/relay",
    "Done: the export keeps dates.",
  );
  assert.deepEqual(rows.map((row) => row.type), ["thinking", "tool", "message"]);
  const tool = rows[1]!;
  assert.equal(tool.type === "tool" ? tool.path : null, "src/export.ts");
});

test("threads are named by their first line, and counts and times read short", () => {
  assert.equal(threadTitle("Hey, I want you to make a page for @task:Launch plan"), "Make page for Launch plan");
  assert.equal(compactCount(999), "999");
  assert.equal(compactCount(1234), "1.2k");
  assert.equal(elapsed(42_000), "42s");
  assert.equal(elapsed(185_000), "3m 05s");
  assert.equal(elapsed(3_720_000), "1h 02m");
});

test("mentions go to the agent as handles its Ensemble tools open, and come back as chips in the thread", () => {
  const task = { kind: "task" as const, id: "5f1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f", label: "Fix the export" };
  const diagram = { kind: "diagram" as const, id: "d1", label: "Services" };
  const sent = withMentions("Do @task:Fix the export, see @diagram:Services", [task, diagram, { kind: "date", id: "2026-11-20", label: "20 Nov" }]);
  assert.match(sent, /ensemble:\/\/task\/5f1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f/);
  assert.match(sent, /diagram id d1/);
  assert.doesNotMatch(sent, /20 Nov/);
  assert.deepEqual(splitMentions(sent), { text: "Do @task:Fix the export, see @diagram:Services", mentions: [task, diagram] });
  assert.equal(withMentions("Plain", []), "Plain");
  assert.deepEqual(linkedTasks([sent, withMentions("Again", [task])]), [{ id: task.id, label: "Fix the export" }]);
});

test("one folder spelled two ways on Windows is one folder in the sessions list", () => {
  assert.equal(folderKey("C:\\Users\\Ana\\relay"), "c:/users/ana/relay");
  assert.equal(folderKey("C:/Users/Ana/relay/"), "c:/users/ana/relay");
  assert.equal(folderKey("\\\\server\\share\\relay"), folderKey("//SERVER/share/relay"));
  assert.equal(folderKey("C:\\"), "c:/");
  assert.equal(folderKey("/work/Relay/"), "/work/Relay", "a macOS or Linux path keeps its case and its backslashes");
  assert.equal(folderKey("/"), "/");
  assert.ok(sameFolder("C:\\x", "c:/x/"));
  assert.ok(!sameFolder("/work/a", "/work/A"));
  assert.ok(sameFolder(null, undefined) && !sameFolder("C:/x", null));
  assert.equal(placeKey({ deviceId: "pc", folder: "C:\\x" }), placeKey({ deviceId: "pc", folder: "C:/x" }));
  const thread = (id: string, folder: string, updatedAt: string): CodeThread => ({ id, title: id, createdAt: updatedAt, updatedAt, turns: 1, last: null, place: { deviceId: null, deviceName: null, folder, workdir: null }, project: null });
  const repos = [{ path: "C:/Users/Ana/relay", name: "relay", branch: "main", at: null, kind: "folder" as const }];
  const groups = groupThreads([thread("a", "C:\\Users\\Ana\\relay", "2026-11-02T00:00:00Z"), thread("b", "c:\\users\\ana\\relay\\", "2026-11-01T00:00:00Z")], new Set(), { repos, current: "C:/Users/Ana/relay" });
  assert.deepEqual(groups.map((group) => [group.kind, group.label, group.branch, group.threads.map((row) => row.id)]), [["folder", "relay", "main", ["a", "b"]]]);
});

test("the sessions list: pinned, Ensemble projects, folders that have threads (and the window's own), then No folder", () => {
  const thread = (id: string, folder: string | null, updatedAt: string, project: { id: string; name: string } | null = null): CodeThread => ({ id, title: id, createdAt: updatedAt, updatedAt, turns: 1, last: null, place: { deviceId: null, deviceName: null, folder, workdir: null }, project });
  const billing = { id: "p-billing", name: "Billing" };
  const threads = [
    thread("a", "/work/relay", "2026-11-01T00:00:00Z"),
    thread("b", null, "2026-11-03T00:00:00Z"),
    thread("c", "/work/relay", "2026-11-02T00:00:00Z"),
    thread("d", "/work/site", "2026-10-01T00:00:00Z"),
    thread("e", "/work/docs", "2026-09-01T00:00:00Z"),
    // In a project on the same folder as a and c: under the project, never under relay.
    thread("f", "/work/relay", "2026-11-04T00:00:00Z", billing),
    thread("g", null, "2026-08-01T00:00:00Z", billing),
  ];
  const repos = [
    { path: "/work/relay", name: "relay", branch: "main", at: "2026-10-20T00:00:00Z", kind: "folder" as const },
    { path: "/work/fresh", name: "fresh", branch: "dev", at: "2026-11-05T00:00:00Z", kind: "folder" as const },
    { path: "/ws/runs/r1", name: "Run checkout", branch: "ensemble/r1", at: "2026-11-06T00:00:00Z", kind: "run" as const },
  ];
  const projects = [
    { id: "p-billing", name: "Billing", folder: "/work/relay", deviceId: null, at: "2026-07-01T00:00:00Z" },
    { id: "p-new", name: "Launch", folder: "/work/launch", deviceId: "other-computer", at: "2026-11-10T00:00:00Z" },
  ];
  const groups = groupThreads(threads, new Set(["d"]), { projects, repos, current: "/work/docs" });
  assert.deepEqual(
    groups.map((group) => [group.kind, group.label, group.threads.map((row) => row.id)]),
    [
      ["pinned", "Pinned", ["d"]],
      ["project", "Launch", []],
      ["project", "Billing", ["f", "g"]],
      ["folder", "docs", ["e"]],
      ["folder", "relay", ["c", "a"]],
      ["chats", "No folder", ["b"]],
    ],
  );
  assert.equal(groups.find((group) => group.label === "relay")?.branch, "main");
  assert.equal(groups.find((group) => group.label === "Billing")?.folder, "/work/relay");
  assert.equal(groups.find((group) => group.label === "Launch")?.folder, null, "a project's folder on another computer is not offered here");
  assert.equal(groups.some((group) => group.folder === "/work/fresh"), false, "a repository with no thread is not listed");
  assert.equal(groups.some((group) => group.folder === "/ws/runs/r1"), false, "a run checkout with no thread is not listed");
  // The window's folder shows with no thread yet; without it, it is gone.
  assert.deepEqual(groupThreads([], new Set(), { current: "/work/new" }).map((group) => [group.kind, group.label, group.threads.length]), [["folder", "new", 0]]);
  assert.deepEqual(groupThreads([], new Set(), {}), []);
  assert.equal(shortAgo("2026-11-01T00:00:00Z", Date.parse("2026-11-01T03:10:00Z")), "3h");
  assert.equal(shortAgo("2026-11-01T00:00:00Z", Date.parse("2026-11-03T00:00:00Z")), "2d");
});

test("Group by a task, meeting or deliverable: pinned first, a group per record by latest activity, the rest by project and folder", () => {
  const thread = (id: string, updatedAt: string, from: CodeThread["from"], folder: string | null = "/work/relay"): CodeThread => ({ id, title: id, createdAt: updatedAt, updatedAt, turns: 1, last: null, place: { deviceId: null, deviceName: null, folder, workdir: null }, project: null, from });
  const exportTask = { id: "t-export", title: "Fix the export" };
  const threads = [
    thread("a", "2026-11-01T00:00:00Z", { task: exportTask }),
    thread("b", "2026-11-05T00:00:00Z", { task: { id: "t-login", title: "Login bug" }, meeting: { id: "n-1", title: "Weekly sync", note: true } }),
    thread("c", "2026-11-03T00:00:00Z", { task: exportTask }),
    thread("d", "2026-11-04T00:00:00Z", {}),
    thread("e", "2026-11-06T00:00:00Z", { task: exportTask }),
  ];
  const shape = (groups: ReturnType<typeof groupThreads>) => groups.map((group) => [group.kind, group.label, group.threads.map((row) => row.id)]);
  assert.deepEqual(shape(groupThreads(threads, new Set(["e"]), { by: "task" })), [
    ["pinned", "Pinned", ["e"]],
    ["source", "Login bug", ["b"]],
    ["source", "Fix the export", ["c", "a"]],
    ["folder", "relay", ["d"]],
  ]);
  const meetings = groupThreads(threads, new Set(), { by: "meeting" });
  assert.deepEqual(shape(meetings), [
    ["source", "Weekly sync", ["b"]],
    ["folder", "relay", ["e", "d", "c", "a"]],
  ]);
  assert.deepEqual(meetings[0]?.source, { kind: "meeting", id: "n-1", note: true });
  assert.deepEqual(shape(groupThreads(threads, new Set(), { by: "deliverable" })), [["folder", "relay", ["e", "b", "d", "c", "a"]]], "with no deliverable, every thread goes by its folder");
  assert.deepEqual(shape(groupThreads(threads, new Set(), {})), shape(groupThreads(threads, new Set(), { by: "project" })));
  assert.equal(threadGrouping("meeting"), "meeting");
  assert.equal(threadGrouping("anything else"), "project", "a stored choice it does not know goes back to projects and folders");
});

test("a new thread greets the person by first name, one line a day", () => {
  const day = new Date(2026, 10, 29, 9);
  const line = codeGreeting("Mira Chen", day);
  assert.match(line, /, Mira[?.]$/);
  assert.doesNotMatch(line, /Chen/);
  assert.equal(codeGreeting("Mira Chen", new Date(2026, 10, 29, 22)), line, "the same all day");
  assert.notEqual(codeGreeting("Mira Chen", new Date(2026, 10, 30, 9)), line, "another the next day");
  assert.doesNotMatch(codeGreeting(null, day), /,/, "no name, no comma");
  assert.doesNotMatch(codeGreeting("  ", day), /, [?.]/);
});

test("the history rail peeks at each message's first words and draws longer messages as longer bars", () => {
  assert.equal(promptPeek("  Fix the invoice totals  \n\nthey round each line"), "Fix the invoice totals");
  assert.equal(promptPeek("```ts\nconst a = 1;\n```\nExplain this"), "Explain this", "pasted code is not the peek");
  assert.equal(promptPeek("- first point\n- second"), "first point");
  const long = promptPeek("This is going to be slightly big task with a lot of asks, but lets start with a couple of ground rules first, we are working on the ensemble repo", 60);
  assert.ok(long.length <= 61 && long.endsWith("…") && !long.includes(" …"), long);
  assert.equal(promptPeek(withMentions("Do @task:Fix the export", [{ kind: "task", id: "5f1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f", label: "Fix the export" }])), "Do @task:Fix the export");
  assert.equal(railBarWidth(1), 6);
  assert.ok(railBarWidth(7) < railBarWidth(40) && railBarWidth(40) < railBarWidth(400) && railBarWidth(400) <= 30);
  assert.equal(railBarWidth(100_000), 30);
});

test("a thread opens where it works: its folder in the editor's window, or Code's home with no folder", () => {
  assert.equal(agentHref({ deviceId: "dev", folder: "/work/relay" }, { thread: "t1" }), "/code/review?device=dev&repo=%2Fwork%2Frelay&view=agent&thread=t1");
  assert.equal(agentHref({ deviceId: null, folder: null }, { thread: "new" }), "/code?view=agent&thread=new");
  assert.equal(agentHref({ deviceId: null, folder: "/work/relay" }, { thread: "new", project: "p1" }), "/code/review?repo=%2Fwork%2Frelay&view=agent&thread=new&project=p1");
  assert.equal(agentHref({ deviceId: null, folder: "/work/relay" }, { view: "editor", file: "src/a.ts" }), "/code/review?repo=%2Fwork%2Frelay&view=editor&file=src%2Fa.ts");
  assert.equal(agentHref({ deviceId: null, folder: "/work/relay" }, { view: "editor", file: "src/a.ts", line: 42 }), "/code/review?repo=%2Fwork%2Frelay&view=editor&file=src%2Fa.ts&line=42");
});

test("tool calls read as what they did: commands with their reason, Ensemble's tools by name, outputs without JSON", () => {
  const bash = toolLine("bash", JSON.stringify({ command: "git status --short && ls -la", description: "Inspect repository and working tree" }), "bash");
  assert.deepEqual(bash, { label: "Inspect repository and working tree", detail: "git status --short && ls -la", ensemble: false });
  assert.equal(commandOf(JSON.stringify({ command: ["bash", "-lc", "npm test"] }))?.command, "bash -lc npm test");
  assert.equal(commandOf(JSON.stringify({ command: "/bin/bash -lc 'npm test'" }))?.command, "npm test");
  assert.equal(toolLine("ensemble-report_result", "{}", "").label, "Reported the result");
  assert.equal(toolLine("mcp__ensemble__ensemble_act", JSON.stringify({ action: "hub_create_page", input: { title: "BFS" } }), "").label, "Made a page");
  assert.equal(toolLine("ensemble-ensemble_act", JSON.stringify({ action: "hub_create_page", input: { title: "BFS" } }), "").detail, "BFS");
  assert.equal(toolLine("apply_patch", "{}", "").label, "Edited files");
  assert.equal(ensembleTool("bash"), null);

  const output = toolOutput(JSON.stringify({ content: "total 12\ndrwx .git\n<shellId: 0 completed with exit code 0>", detailedContent: "same", contents: [{ type: "shell_exit", exitCode: 0 }] }));
  assert.deepEqual(output, { text: "total 12\ndrwx .git", exitCode: 0 });
  assert.deepEqual(toolOutput("plain text"), { text: "plain text", exitCode: null });
  assert.deepEqual(toolOutput(JSON.stringify({ stdout: "", stderr: "boom", exit_code: 2 })), { text: "boom", exitCode: 2 });

  assert.deepEqual(thought("**Checking the tests**\n\nThey run with node."), { title: "Checking the tests", body: "They run with node." });
  assert.equal(thought("plain line").title, "plain line");
  assert.equal(thought("**Making a sample&nbsp;json**").title, "Making a sample json");
});

test("a reply's links to Ensemble records become cards, once each, with their names", () => {
  const id = "3f0c2a9e-1b2c-4d5e-8f90-123456789abc";
  const links = recordLinks(`Created [BFS-in-Cpp.docx](/files/${id}) and saved it. See /files/${id} and [the plan](/pages/${id.replace("3f", "4f")}), ensemble://task/${id.replace("3f", "5f")}. Not [GitHub](https://github.com/a/b/pull/12) or /pages/new.`);
  assert.deepEqual(links.map((row) => [row.kind, row.label]), [["file", "BFS-in-Cpp.docx"], ["page", "the plan"], ["task", null]]);
  assert.equal(links[0]!.href, `/files/${id}`);
  // Another site's path, or another Ensemble environment's address, is not a record of this Hub.
  assert.deepEqual(recordLinks(`See https://example.com/tasks/${id} and [prod](https://app.ensemblework.com/pages/${id}).`), []);
  // A card opens the address rebuilt from the record's kind and id, as a chip in text does, never the address as written.
  const rebuilt = recordLinks(`Open /tasks/${id.toUpperCase()}/?peek=x#top, /tasks/abc12345 and [notes](/meetings?note=${id.replace("3f", "6f")}).`);
  assert.deepEqual(rebuilt.map((row) => [row.kind, row.id, row.href]), [
    ["meeting", id.replace("3f", "6f"), `/meetings?note=${id.replace("3f", "6f")}`],
    ["task", id, `/tasks/${id}`],
  ]);
});

test("a message's mentions of pages and meeting notes go as handles, and what the server attached stays out of the thread", () => {
  const sent = withMentions("Summarize @page:Plan", [{ kind: "page", id: "p1", label: "Plan" }, { kind: "meeting", id: "m1", label: "Standup" }]);
  assert.match(sent, /ensemble:\/\/page\/p1/);
  assert.match(sent, /ensemble:\/\/meeting\/m1/);
  const back = splitMentions(`${sent}\n\n(Attached from Ensemble: the records it mentions.\n### Page: Plan (ensemble://page/p1)\n@Other [task] ensemble://task/zz\n)`);
  assert.equal(back.text, "Summarize @page:Plan");
  assert.deepEqual(back.mentions.map((row) => row.id), ["p1", "m1"]);
});

test("projectContextLine says what the agent was told of its thread's project, leaving out kinds it got none of", () => {
  assert.equal(projectContextLine({ tasks: 4, meetings: 1, pages: 2, done: 1 }), "4 open tasks · 1 meeting · 2 pages and files · 1 done lately");
  assert.equal(projectContextLine({ tasks: 1, meetings: 0, pages: 1, done: 0 }), "1 open task · 1 page or file");
  assert.equal(projectContextLine({ tasks: 0, meetings: 0, pages: 0, done: 0 }), "");
});
