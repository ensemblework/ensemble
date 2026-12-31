import { test } from "node:test";
import assert from "node:assert/strict";
import { bubblewrapMask, landlockGrants, landrunMask, maskedLaunch, maskedPaths } from "./read-mask.js";

/** A small Linux tree: folders are the keys, files are listed under their folder. */
function tree(entries: Record<string, string[]>, links: Record<string, string> = {}) {
  const all = new Set<string>(["/"]);
  for (const [folder, names] of Object.entries(entries)) {
    all.add(folder);
    for (const name of names) all.add(`${folder === "/" ? "" : folder}/${name}`);
  }
  return {
    exists: (path: string) => all.has(path) || path in links,
    isDirectory: (path: string) => path in entries,
    list: (path: string) => entries[path] ?? [],
    real: (path: string) => links[path] ?? path,
  };
}

const fs = tree({
  "/": ["usr", "etc", "home", "tmp", "proc"],
  "/home": ["ann"],
  "/home/ann": [".ssh", ".aws", ".codex", ".config", ".npmrc", "work", ".bashrc"],
  "/home/ann/.ssh": ["id_rsa"],
  "/home/ann/.aws": ["credentials"],
  "/home/ann/.codex": ["auth.json", "config.toml"],
  "/home/ann/.config": ["gh", "cursor", "google-chrome"],
  "/home/ann/.config/gh": ["hosts.yml"],
  "/home/ann/.config/google-chrome": [],
  "/home/ann/work": [],
});

test("the agent's own sign-in stays open to it alone; every other key, sign-in and Ensemble's data is closed", () => {
  const codex = maskedPaths("codex", { home: "/home/ann", denies: ["/home/ann/.local/share/ensemble"], fs });
  assert.ok(codex.includes("/home/ann/.ssh") && codex.includes("/home/ann/.aws") && codex.includes("/home/ann/.npmrc"));
  assert.ok(codex.includes("/home/ann/.config/gh") && codex.includes("/home/ann/.config/google-chrome"));
  assert.ok(!codex.includes("/home/ann/.codex/auth.json"), "Codex reads its own sign-in");
  const copilot = maskedPaths("copilot", { home: "/home/ann", denies: [], fs });
  assert.ok(copilot.includes("/home/ann/.codex/auth.json"), "another agent's sign-in is closed");
  assert.ok(!copilot.includes("/home/ann/.config/gh"), "Copilot signs in with the GitHub CLI's account");
  // Places that do not exist are left out; a place holding the run's folder is never closed.
  assert.ok(!codex.some((path) => path.endsWith(".kube")));
  assert.deepEqual(maskedPaths("cursor", { home: "/home/ann", denies: ["/home/ann"], keep: ["/home/ann/work"], fs }).includes("/home/ann"), false);
});

test("bubblewrap mounts the system back as it is and covers each closed place, folder or file", () => {
  const { program, args } = bubblewrapMask("/usr/bin/bwrap", ["/home/ann/.npmrc", "/home/ann/.ssh"], "/usr/bin/codex", ["app-server"], fs);
  assert.equal(program, "/usr/bin/bwrap");
  assert.deepEqual(args.slice(0, 4), ["--dev-bind", "/", "/", "--die-with-parent"]);
  assert.ok(!args.includes("--new-session"), "the agent stays in Ensemble's process group, so stopping the run stops it");
  assert.ok(!args.includes("--unshare-net"), "the network is the agent's own sandbox's to cut");
  assert.deepEqual(args.slice(4, 9), ["--ro-bind", "/dev/null", "/home/ann/.npmrc", "--tmpfs", "/home/ann/.ssh"]);
  assert.deepEqual(args.slice(-3), ["--", "/usr/bin/codex", "app-server"]);
});

test("Landlock grants everything but the closed places, walking down to each one", () => {
  const grants = landlockGrants(["/home/ann/.ssh", "/home/ann/.config/gh"], fs);
  for (const open of ["/usr", "/etc", "/tmp", "/proc", "/home/ann/.aws", "/home/ann/.codex", "/home/ann/work", "/home/ann/.bashrc", "/home/ann/.config/cursor"]) {
    assert.ok(grants.includes(open), `${open} is granted`);
  }
  for (const closed of ["/home", "/home/ann", "/home/ann/.ssh", "/home/ann/.config", "/home/ann/.config/gh"]) assert.ok(!grants.includes(closed), `${closed} is not granted whole`);
  // A link to a folder that holds a closed place is not granted: its target is walked where it really is.
  const linked = tree({ "/": ["home", "var"], "/var": ["home"], "/var/home": ["ann"], "/var/home/ann": [".ssh", "work"] }, { "/home": "/var/home" });
  const through = landlockGrants(["/var/home/ann/.ssh"], linked);
  assert.ok(!through.includes("/home"));
  assert.ok(through.includes("/var/home/ann/work"));
  const { args } = landrunMask("/opt/landrun", ["/home/ann/.ssh"], "/usr/bin/agent", ["acp"], { PATH: "/usr/bin", GONE: undefined }, fs);
  assert.ok(args.includes("--unrestricted-network"));
  assert.deepEqual(args.slice(-5), ["--env", "PATH", "--", "/usr/bin/agent", "acp"]);
});

test("the read-deny applies on Linux with the run's sandbox on only, and steps aside where no wrapper works", () => {
  const input = { engine: "codex" as const, program: "/usr/bin/codex", args: ["app-server"], env: {}, keep: ["/home/ann/work"] };
  const options = { home: "/home/ann", denies: [], fs, probe: false, backend: { backend: "bubblewrap" as const, bwrap: "/usr/bin/bwrap" } };
  assert.equal(maskedLaunch({ ...input, sandboxed: false }, { ...options, platform: "linux" }).masked, false);
  assert.equal(maskedLaunch({ ...input, sandboxed: true }, { ...options, platform: "darwin" }).program, "/usr/bin/codex");
  assert.equal(maskedLaunch({ ...input, sandboxed: true }, { ...options, platform: "win32" }).masked, false);
  const masked = maskedLaunch({ ...input, sandboxed: true }, { ...options, platform: "linux" });
  assert.equal(masked.masked, true);
  assert.equal(masked.program, "/usr/bin/bwrap");
  const none = maskedLaunch({ ...input, sandboxed: true }, { ...options, platform: "linux", backend: { backend: "none", reason: "no sandbox" } });
  assert.deepEqual([none.masked, none.program, none.why], [false, "/usr/bin/codex", "no sandbox"]);
});
