import assert from "node:assert/strict";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { expandHome } from "./guard.js";

test("a leading tilde expands to the home directory on either separator", () => {
  const home = homedir();
  assert.equal(expandHome("~"), home);
  assert.equal(expandHome("~/ensemble-workspace"), join(home, "ensemble-workspace"));
  assert.equal(expandHome("~\\ensemble-workspace"), join(home, "ensemble-workspace"));
  assert.equal(expandHome("~/fieldnote/relay"), join(home, "fieldnote", "relay"));
  assert.equal(expandHome("~\\fieldnote\\relay"), join(home, "fieldnote", "relay"));
});

test("paths without a leading tilde stay as written", () => {
  assert.equal(expandHome("/tmp/ensemble-workspace"), "/tmp/ensemble-workspace");
  assert.equal(expandHome("C:\\work\\ensemble"), "C:\\work\\ensemble");
  assert.equal(expandHome("~user/ensemble-workspace"), "~user/ensemble-workspace");
  assert.equal(expandHome("ensemble-workspace"), "ensemble-workspace");
});

test("a shell word's home forms expand as the shell expands them, and a path keeps its `..` for the links before it", async () => {
  const { expandWord } = await import("./shell-parse.js");
  const { shellPath } = await import("./guard.js");
  const home = "/home/mira";
  const me = userInfo().username;
  assert.equal(expandWord("$HOME/.bashrc", home), "/home/mira/.bashrc");
  assert.equal(expandWord("/proc/self/root$HOME/.bashrc", home), "/proc/self/root/home/mira/.bashrc", "anywhere in the word");
  assert.equal(expandWord("/x${HOME}/y", home), "/x/home/mira/y");
  assert.equal(expandWord("$HOMEDIR/x", home), "$HOMEDIR/x", "another variable stays");
  assert.equal(expandWord(`~${me}/.bashrc`, home), "/home/mira/.bashrc", "this account by name");
  assert.equal(expandWord("~someone/notes", home), "/home/someone/notes", "another account's home folder");
  assert.equal(expandWord("~+/src", home, "/w/run"), "/w/run/src");
  assert.equal(expandWord("$PWD/../x", home, "/w/run"), "/w/run/../x");
  assert.equal(expandWord("~-/x", home, "/w/run"), "~-/x", "the folder before is not known");
  assert.equal(shellPath("/w/run", "src/../a.ts", home), "/w/run/src/../a.ts");
  assert.equal(shellPath("/w/run", "~/.bashrc", home), "/home/mira/.bashrc");
  assert.equal(shellPath("/w/run", "/proc/self/cwd/src/b.ts", home), "/w/run/src/b.ts");
  assert.equal(shellPath("/w/run", "/proc/self/root$HOME/.bashrc", home), "/home/mira/.bashrc");
  assert.equal(shellPath("/w/run", "//proc//self/root//etc/hosts", home), "//etc/hosts");
});
