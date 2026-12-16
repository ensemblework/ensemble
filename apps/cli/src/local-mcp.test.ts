import assert from "node:assert/strict";
import { test } from "node:test";
import { addedLines, localServerLines, parseMcpAdd, type LocalServerView } from "./local-mcp.js";

test("ensemble mcp add takes the name and options before -- and the command after it", () => {
  assert.deepEqual(parseMcpAdd(["Notes", "--id", "notes", "--cwd", "/tmp", "--env", "TOKEN=abc", "--", "npx", "-y", "notes-mcp"]), {
    name: "Notes",
    id: "notes",
    command: "npx",
    args: ["-y", "notes-mcp"],
    cwd: "/tmp",
    env: { TOKEN: "abc" },
  });
  // A bare --env NAME takes its value from this shell, so the secret is never typed on the command line.
  assert.deepEqual(parseMcpAdd(["Notes", "--env", "TOKEN", "--", "notes-mcp"], { TOKEN: "from-shell" }).env, { TOKEN: "from-shell" });
  assert.equal(parseMcpAdd(["Notes", "--", "notes-mcp"]).env, undefined);
});

test("ensemble mcp add says how to use it when something is missing or wrong", () => {
  assert.throws(() => parseMcpAdd(["Notes"]), /Usage: ensemble mcp add/);
  assert.throws(() => parseMcpAdd(["Notes", "--"]), /Usage/);
  assert.throws(() => parseMcpAdd(["--", "notes-mcp"]), /Usage/);
  assert.throws(() => parseMcpAdd(["Notes", "--id", "--", "x"]), /--id needs a value/);
  assert.throws(() => parseMcpAdd(["Notes", "--verbose", "--", "x"]), /Unknown option --verbose/);
  assert.throws(() => parseMcpAdd(["Notes", "--env", "1BAD=x", "--", "x"]), /not an environment variable's name/);
  assert.throws(() => parseMcpAdd(["Notes", "--env", "MISSING", "--", "x"], {}), /MISSING is not set in this shell/);
});

test("the local server list shows each server's state and how to fix one that did not start", () => {
  const ready: LocalServerView = { id: "notes", name: "Notes", command: "notes-mcp", args: ["--x"], env: [], status: "ready", tools: [{ name: "a", readOnly: true }, { name: "b", readOnly: false }], more: 3 };
  assert.deepEqual(localServerLines(ready), ["notes\tNotes\tready\t2 tools (+3 not reported)\tnotes-mcp --x"]);
  const broken: LocalServerView = { ...ready, status: "error", error: "Its command was not found on this computer.", tools: [], more: undefined };
  assert.deepEqual(localServerLines(broken), [
    "notes\tNotes\tnot working\tno tools\tnotes-mcp --x",
    "  Its command was not found on this computer. Fix it, then run ensemble mcp local refresh notes.",
  ]);
  assert.match(addedLines(ready)[0]!, /^Added Notes \(notes\) with 2 tools\.$/);
  assert.match(addedLines(broken)[0]!, /did not start: Its command was not found/);
});
