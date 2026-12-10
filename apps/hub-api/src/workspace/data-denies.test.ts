/**
 * Ensemble's own data, wherever this runtime keeps it, is out of every run's reach: the testing CLI's
 * data folder (which holds its workspace) and one `ENSEMBLE_DATA_HOME` puts elsewhere, with the key that
 * encrypts saved secrets, the database and the browser profiles. The guard refuses the paths, no folder
 * holding one is handed to a run, and the OS sandbox denies them even inside a folder a run was given.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { homeScratch, removeScratch } from "../test/home-scratch.js";

// The testing CLI's layout: its workspace inside its data folder (apps/cli/src/sidecar.ts).
const scratch = homeScratch(".ensemble-data-denies-");
const data = join(scratch, "com.ensemblework.cli.testing");
const workspace = join(data, "workspace");
mkdirSync(join(workspace, "runs", "job"), { recursive: true });
mkdirSync(join(data, "pglite"), { recursive: true });
mkdirSync(join(data, "browser", "default"), { recursive: true });
writeFileSync(join(data, "secret.key"), "ensemble-testing-key-value");
writeFileSync(join(data, "browser", "default", "Cookies"), "session=cookie-value");
writeFileSync(join(workspace, "runs", "job", "app.js"), "console.log('app')\n");
writeFileSync(join(scratch, "notes.txt"), "readable notes");
process.env.ENSEMBLE_REMOTE_STATE_DIR = data;
process.env.ENSEMBLE_DATA_DIR = join(data, "pglite");
process.env.ENSEMBLE_SECRET_KEY_FILE = join(data, "secret.key");
process.env.ENSEMBLE_WORKSPACE_ROOT = workspace;
process.env.DATABASE_URL ??= "postgresql://localhost/unused";

const { ensembleDataDenies, ensembleSkillFolders, isEnsembleData } = await import("./data-denies.js");
const { globRefusal, holdsProtected, outsideRefusal } = await import("./guard.js");
const { capabilities, prepareSandbox, prepareSpawn, startSandboxed } = await import("./sandbox/spawn.js");
const { browserDeniedPaths } = await import("../browser/paths.js");
after(() => removeScratch(scratch));

test("the testing CLI's data folder is denied entry by entry, all but its workspace", () => {
  const denies = ensembleDataDenies();
  for (const path of [join(data, "pglite"), join(data, "secret.key"), ...browserDeniedPaths(data)]) assert.ok(denies.includes(path), `${path} is denied`);
  assert.ok(!denies.some((path) => path === data || path === workspace || workspace.startsWith(`${path}/`)), "never the workspace or a folder holding it");
  assert.equal(isEnsembleData(join(data, "secret.key")), true);
  assert.equal(isEnsembleData(join(data, "browser", "default", "Cookies")), true);
  assert.equal(isEnsembleData(join(workspace, "runs", "job", "app.js")), false);
});

test("the guard refuses the key, the database and the cookies, and still lets runs work in the workspace", () => {
  assert.match(outsideRefusal(join(data, "secret.key"), false) ?? "", /Ensemble's own data/);
  assert.match(outsideRefusal(join(data, "pglite", "PG_VERSION"), false) ?? "", /Ensemble's own data/);
  assert.match(outsideRefusal(join(data, "browser", "default", "Cookies"), false) ?? "", /Ensemble's own data/);
  assert.match(outsideRefusal(join(data, "capture", "leases.json"), true) ?? "", /Ensemble's own data/);
  assert.equal(outsideRefusal(join(workspace, "runs", "job", "app.js"), true), null);
  assert.equal(holdsProtected(data), true, "the data folder is never handed to a run");
  assert.equal(holdsProtected(scratch), true, "nor a folder that holds it");
});

test("Ensemble's skill folders in its data folder are read, never written; the rest of the folder stays shut", () => {
  const skill = join(data, "skills", "space-1", "library", "review", "SKILL.md");
  const given = join(data, "run-skills", "release-notes-0123456789ab", "SKILL.md");
  for (const path of [skill, given]) {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, "---\nname: review\n---\nRead the diff.\n");
  }
  writeFileSync(join(data, "skills", "space-1", "library", "review", ".env"), "TOKEN=x");
  assert.deepEqual(ensembleSkillFolders().filter((folder) => folder.startsWith(data)).sort(), [join(data, "run-skills"), join(data, "skills")]);
  assert.equal(outsideRefusal(skill, false), null, "the copy of the owner's skills");
  assert.equal(outsideRefusal(given, false), null, "a skill text kept for runs");
  assert.match(outsideRefusal(skill, true) ?? "", /Ensemble's own data/, "never written");
  assert.match(outsideRefusal(join(data, "run-skills", "x", "SKILL.md"), true) ?? "", /Ensemble's own data/);
  assert.match(outsideRefusal(join(data, "skills", "space-1", "library", "review", ".env"), false) ?? "", /Ensemble's own data/, "a credential file in a skill stays shut");
  assert.match(outsideRefusal(join(data, "secret.key"), false) ?? "", /Ensemble's own data/, "and the rest of the data folder");
  assert.match(outsideRefusal(join(data, "skills", "..", "secret.key"), false) ?? "", /Ensemble's own data/);
  // A search that stays in a skill folder is a read of it; one that reaches past it is not.
  assert.equal(globRefusal(join(data, "skills", "*", "library", "*", "SKILL.md"), false), null);
  assert.match(globRefusal(join(data, "skills", "*", "library", "*", "SKILL.md"), true) ?? "", /Ensemble's own data/);
  assert.match(globRefusal(join(data, "*", "SKILL.md"), false) ?? "", /Ensemble's own data/);
  assert.match(globRefusal(`${data}/skills/*/../../secret.key`, false) ?? "", /Ensemble's own data/, "a `..` after the glob leaves the folder");
});

test("a data folder ENSEMBLE_DATA_HOME puts outside the home folder is refused too", () => {
  const elsewhere = join(scratch, "srv", "ensemble");
  const env = { ENSEMBLE_REMOTE_STATE_DIR: elsewhere, ENSEMBLE_WORKSPACE_ROOT: join(scratch, "work") };
  const denies = ensembleDataDenies({ env, home: join(scratch, "home") });
  assert.ok(denies.includes(elsewhere), "the whole folder, when it does not hold the workspace");
  assert.ok(denies.includes(join(elsewhere, "browser")) && denies.includes(join(elsewhere, "capture")), "the browser profiles and capture's state");
});

test("the OS sandbox denies the data folder inside a folder the run was given, and the browser profiles", { timeout: 120_000 }, async (t) => {
  const caps = await prepareSandbox();
  if (!caps.osSandbox) {
    t.skip(`no OS sandbox here: ${caps.reason}`);
    return;
  }
  const policy = {
    runId: "data-denies",
    cwd: join(workspace, "runs", "job"),
    readWrite: [join(workspace, "runs", "job")],
    // A grant that reaches the data folder: the deny must still win.
    readOnly: [scratch],
    deny: [],
    network: "none" as const,
    env: { PATH: process.env.PATH ?? "" },
    who: "agent" as const,
    home: homedir(),
    ensembleSource: join(scratch, "no-source"),
    appDataDir: join(scratch, "no-desktop-data"),
    confined: true,
  };
  if (capabilities().mechanism === "bubblewrap") {
    const args = prepareSpawn(policy, { program: "/bin/cat", args: [] }).args.join(" ");
    assert.ok(args.includes(`--ro-bind /dev/null ${join(data, "secret.key")}`), "the key file is covered");
    assert.ok(args.includes(`--tmpfs ${join(data, "pglite")}`) && args.includes(`--tmpfs ${join(data, "browser")}`), "the database and the browser profiles are emptied");
  }
  const read = (path: string) =>
    new Promise<{ code: number; output: string }>((resolve, reject) => {
      let started;
      try {
        started = startSandboxed(policy, { program: process.execPath, args: ["-e", `process.stdout.write(require("fs").readFileSync(${JSON.stringify(path)}, "utf8"))`] });
      } catch (error) {
        // Landlock refuses a grant that would expose a denied place: nothing runs at all.
        resolve({ code: -1, output: error instanceof Error ? error.message : String(error) });
        return;
      }
      let output = "";
      started.child.stdout?.on("data", (chunk) => (output += chunk));
      started.child.stderr?.on("data", (chunk) => (output += chunk));
      started.child.on("error", reject);
      started.child.on("close", (code) => resolve({ code: code ?? 1, output }));
    });
  const key = await read(join(data, "secret.key"));
  assert.doesNotMatch(key.output, /ensemble-testing-key-value/, "the key that encrypts saved secrets");
  const cookies = await read(join(data, "browser", "default", "Cookies"));
  assert.doesNotMatch(cookies.output, /cookie-value/, "the browser profile's cookies");
  if (key.code !== -1) {
    const notes = await read(join(scratch, "notes.txt"));
    assert.equal(notes.output, "readable notes", "the rest of the grant stays readable");
  }
  assert.ok(existsSync(join(data, "secret.key")));
});

test("a run never writes where consent and permissions are kept: the portal's permission store, dconf, macOS's TCC", () => {
  const home = "/home/mira";
  for (const path of [".local/share/flatpak/db/screenshot", ".local/share/flatpak/db/devices", ".config/dconf/user", ".local/share/xdg-desktop-portal/permissions", "Library/Application Support/com.apple.TCC/TCC.db"]) {
    assert.match(outsideRefusal(join(home, path), true, home) ?? "", /consent and permissions/, path);
  }
  // Reading them to say what is allowed is fine.
  assert.equal(outsideRefusal(join(home, ".local/share/flatpak/db/screenshot"), false, home), null);
});

test("the Ensemble CLI's sign-in and settings are denied wherever its settings put them, on each channel", () => {
  const linux = ensembleDataDenies({ env: { XDG_CONFIG_HOME: "/cfg", ENSEMBLE_CONFIG_DIR: "/elsewhere/cli", ENSEMBLE_TEST_CONFIG_DIR: "/elsewhere/cli-test" }, home: "/home/mira", platform: "linux" });
  for (const path of ["/cfg/ensemble", "/cfg/ensemble-test", "/elsewhere/cli", "/elsewhere/cli-test", "/home/mira/.local/share/com.ensemblework.cli.testing"]) assert.ok(linux.includes(path), `${path} is denied`);
  const plain = ensembleDataDenies({ env: {}, home: "/home/mira", platform: "linux" });
  for (const path of ["/home/mira/.config/ensemble", "/home/mira/.config/ensemble-test", "/home/mira/.local/share/com.ensemblework.desktop"]) assert.ok(plain.includes(path), `${path} is denied`);
  const mac = ensembleDataDenies({ env: {}, home: "/Users/mira", platform: "darwin" });
  assert.ok(mac.includes("/Users/mira/.config/ensemble") && mac.includes("/Users/mira/Library/Application Support/com.ensemblework.cli.testing"));
  const windows = ensembleDataDenies({ env: { APPDATA: "/appdata" }, home: "/users/mira", platform: "win32" });
  assert.ok(windows.includes(join("/appdata", "Ensemble")) && windows.includes(join("/appdata", "Ensemble Testing")));
  // The guard refuses the sign-in itself in its usual place, read or written.
  for (const write of [false, true]) assert.match(outsideRefusal(join(homedir(), ".config", "ensemble", "credentials.json"), write) ?? "", /off limits|holds keys/);
  assert.ok(holdsProtected(join(homedir(), ".config")));
});
