import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { adminPromptArgs, parseBattery, parseClamshell, parseMuted, parseSleepDisabled, parseThermalState, sudoersRule, sudoersSetupScript } from "./darwin.js";
import { gnomeInhibitArgs, inhibitArgs, linuxBattery, linuxHot, parseLogindBools, parsePactlSinks, parseWpctlSinks } from "./linux.js";
import { guardRunValue, lidActionArgs, parseActiveScheme, parseLidAction, WINDOWS_HELPER } from "./windows.js";
import { GUARD_SCRIPT, guardNames, guardPlist, guardUnits } from "./guard.js";
import { AwakeFiles } from "./journal.js";

test("macOS: the sudoers rule allows exactly the two pmset commands for one user", () => {
  const rule = sudoersRule("mira");
  const grants = rule.split("\n").filter((line) => line && !line.startsWith("#"));
  assert.deepEqual(grants, ["mira ALL=(root) NOPASSWD: /usr/bin/pmset -a disablesleep 1", "mira ALL=(root) NOPASSWD: /usr/bin/pmset -a disablesleep 0"]);
  assert.throws(() => sudoersRule("mira ALL=(ALL) ALL"));
  assert.throws(() => sudoersRule("../root"));
  const script = sudoersSetupScript("mira");
  assert.match(script, /visudo -cf "\$tmp"/);
  assert.match(script, /install -m 0440 -o root -g wheel "\$tmp" \/etc\/sudoers\.d\/ensemble-awake/);
  const [, prompt] = adminPromptArgs("mira");
  assert.match(prompt!, /^do shell script ".*" with prompt ".*" with administrator privileges$/s);
  assert.doesNotMatch(prompt!.slice("do shell script \"".length, prompt!.indexOf("\" with prompt")), /(?<!\\)"/, "every quote inside the AppleScript string is escaped");
});

test("macOS: reads pmset, ioreg, battery, heat and sound", () => {
  assert.equal(parseSleepDisabled("System-wide power settings:\n SleepDisabled\t\t1\nCurrently in use:\n standby              1\n"), true);
  assert.equal(parseSleepDisabled(" SleepDisabled\t\t0\n"), false);
  assert.equal(parseSleepDisabled("Currently in use:\n sleep 1\n"), null);
  assert.equal(parseClamshell('    | |   "AppleClamshellState" = Yes\n    | |   "AppleClamshellCausesSleep" = No\n'), true);
  assert.equal(parseClamshell('"AppleClamshellState" = No'), false);
  assert.equal(parseClamshell(""), null);
  assert.deepEqual(parseBattery("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=4653155)\t18%; discharging; 1:12 remaining present: true\n"), { percent: 18, onBattery: true });
  assert.deepEqual(parseBattery("Now drawing from 'AC Power'\n -InternalBattery-0 (id=4653155)\t100%; charged; 0:00 remaining present: true\n"), { percent: 100, onBattery: false });
  assert.deepEqual(parseBattery("Now drawing from 'AC Power'\n"), { percent: null, onBattery: false });
  assert.equal(parseThermalState("0\n"), false);
  assert.equal(parseThermalState("1"), false);
  assert.equal(parseThermalState("2"), true);
  assert.equal(parseThermalState("3"), true);
  assert.equal(parseThermalState("nope"), null);
  assert.equal(parseMuted("true\n"), true);
  assert.equal(parseMuted("false"), false);
  assert.equal(parseMuted("missing value"), null);
});

test("Linux: two inhibitors, each ending with the runtime: idle sleep, and the lid on its own", () => {
  assert.deepEqual(inhibitArgs({ what: "sleep:idle", pid: 42 }).slice(0, 1), ["--what=sleep:idle"]);
  assert.deepEqual(inhibitArgs({ what: "handle-lid-switch", pid: 42 }).slice(0, 1), ["--what=handle-lid-switch"]);
  assert.deepEqual(inhibitArgs({ what: "handle-lid-switch", pid: 42 }).slice(-4), ["tail", "--pid=42", "-f", "/dev/null"]);
  assert.ok(inhibitArgs({ what: "sleep:idle", pid: 1 }).includes("--mode=block"));
  assert.deepEqual(gnomeInhibitArgs(7).slice(-4), ["tail", "--pid=7", "-f", "/dev/null"]);
  assert.deepEqual(parseLogindBools("b true\nb false\n"), [true, false]);
  assert.deepEqual(parseLogindBools("Failed to get property"), [null]);
});

test("Linux: battery from power_supply", () => {
  assert.deepEqual(linuxBattery([{ type: "Battery", capacity: 15, status: "Discharging" }, { type: "Mains", online: 0 }]), { percent: 15, onBattery: true });
  assert.deepEqual(linuxBattery([{ type: "Battery", capacity: 15, status: "Charging" }, { type: "Mains", online: 1 }]), { percent: 15, onBattery: false });
  assert.deepEqual(linuxBattery([{ type: "Battery", capacity: 80, status: "Not charging" }]), { percent: 80, onBattery: false });
  assert.deepEqual(linuxBattery([{ type: "Battery", capacity: 50, status: "Discharging", scope: "Device" }]), { percent: null, onBattery: null }, "a mouse's battery is not the computer's");
  assert.deepEqual(linuxBattery([{ type: "USB", online: 1 }]), { percent: null, onBattery: false });
});

test("Linux: too hot by the zones' own trip points or a hot processor", () => {
  const zone = (type: string, milli: number, trips: Array<[string, number]> = []) => ({ type, milli, trips: trips.map(([t, m]) => ({ type: t, milli: m })) });
  assert.equal(linuxHot([zone("acpitz", 30_000, [["hot", 80_000]]), zone("x86_pkg_temp", 73_000, [["passive", -274_000]])]), false);
  assert.equal(linuxHot([zone("acpitz", 81_000, [["hot", 80_000]])]), true);
  assert.equal(linuxHot([zone("pch_cannonlake", 106_000, [["critical", 120_000]])]), true);
  assert.equal(linuxHot([zone("x86_pkg_temp", 96_000)]), true);
  assert.equal(linuxHot([zone("iwlwifi_1", 96_000)]), false, "only processor zones count without trip points");
  assert.equal(linuxHot([zone("acpitz", 0)]), null);
  assert.equal(linuxHot([]), null);
});

test("Linux: outputs from pactl and wpctl", () => {
  assert.deepEqual(parsePactlSinks("55\talsa_output.pci-0000_00_1f.3.analog-stereo\tPipeWire\ts32le 2ch 48000Hz\tSUSPENDED\n60\tbluez_output.AA_BB.1\tPipeWire\ts16le 2ch 48000Hz\tRUNNING\n"), [
    "alsa_output.pci-0000_00_1f.3.analog-stereo",
    "bluez_output.AA_BB.1",
  ]);
  const status = `PipeWire 'pipewire-0' [1.0.5, mira@laptop, cookie:1]
 └─ Clients:
        33. pipewire                            [1.0.5, mira@laptop, pid:1]

Audio
 ├─ Devices:
 │      48. Built-in Audio                      [alsa]
 │
 ├─ Sinks:
 │  *   55. Built-in Audio Analog Stereo        [vol: 0.51]
 │      61. USB Headset                         [vol: 0.30 MUTED]
 │
 ├─ Sources:
 │      56. Built-in Audio Analog Stereo        [vol: 1.00]
 │
 └─ Streams:

Video
 ├─ Devices:
 ├─ Sinks:
 │      70. Not audio                           [vol: 1.00]
`;
  assert.deepEqual(parseWpctlSinks(status), [
    { id: "55", name: "Built-in Audio Analog Stereo", muted: false },
    { id: "61", name: "USB Headset", muted: true },
  ]);
});

test("Windows: power plan lid action, read and written", () => {
  assert.equal(parseActiveScheme("Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)\r\n"), "381b4222-f694-41f0-9685-ff5bb260df2e");
  const query = `Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)
  Subgroup GUID: 4f971e89-eebd-4455-a8de-9e59040e7347  (Power buttons and lid)
    Power Setting GUID: 5ca83367-6e45-459f-a27b-476b1d01c936  (Lid close action)
      Possible Setting Index: 000
      Possible Setting Friendly Name: Do nothing
      Possible Setting Index: 001
      Possible Setting Friendly Name: Sleep
    Current AC Power Setting Index: 0x00000000\r
    Current DC Power Setting Index: 0x00000001\r
`;
  assert.deepEqual(parseLidAction(query), { ac: 0, dc: 1 });
  assert.deepEqual(parseLidAction(query.replace("Current AC Power Setting Index", "Index du paramètre d'alimentation CA actuel")), { ac: 0, dc: 1 }, "labels are translated");
  assert.equal(parseLidAction("nothing"), null);
  assert.deepEqual(lidActionArgs("abc", { ac: 0, dc: 0 }), [
    ["/setacvalueindex", "abc", "SUB_BUTTONS", "LIDACTION", "0"],
    ["/setdcvalueindex", "abc", "SUB_BUTTONS", "LIDACTION", "0"],
    ["/setactive", "SCHEME_CURRENT"],
  ]);
  assert.equal(
    guardRunValue("C:\\Users\\Mira\\AppData\\Roaming\\com.ensemblework.desktop\\awake\\helper.ps1"),
    'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "C:\\Users\\Mira\\AppData\\Roaming\\com.ensemblework.desktop\\awake\\helper.ps1" -Guard',
  );
  assert.match(WINDOWS_HELPER, /SetThreadExecutionState\(0x80000000u \| 0x00000001u\)/);
  assert.match(WINDOWS_HELPER, /BA3E0F4D-B817-4094-A2D1-D56379E6A0F3/, "the lid switch notification");
  assert.doesNotMatch(WINDOWS_HELPER.slice(WINDOWS_HELPER.indexOf("@'"), WINDOWS_HELPER.indexOf("'@")), /\$"/, "C# 5: no interpolated strings");
});

test("guard: names, plist and units", () => {
  assert.deepEqual(guardNames("/home/mira/.local/share/com.ensemblework.desktop/awake"), { label: "com.ensemblework.awake-guard", unit: "ensemble-awake-guard", task: "Ensemble Keep Awake Guard" });
  assert.equal(guardNames("/x/com.ensemblework.cli.testing/awake").label, "com.ensemblework.awake-guard.testing");
  const plist = guardPlist({ label: "com.ensemblework.awake-guard", script: "/Users/mira/Library/Application Support/com.ensemblework.desktop/awake/guard.sh" });
  assert.match(plist, /<key>StartInterval<\/key>\n  <integer>60<\/integer>/);
  assert.match(plist, /<string>\/Users\/mira\/Library\/Application Support\/com\.ensemblework\.desktop\/awake\/guard\.sh<\/string>/);
  const units = guardUnits({ unit: "ensemble-awake-guard", script: "/home/mira/data dir/awake/guard.sh" });
  assert.match(units.service, /ExecStart=\/bin\/sh "\/home\/mira\/data dir\/awake\/guard\.sh"/);
  assert.match(guardUnits({ unit: "u", script: "/home/mira/100%/$HOME/guard.sh" }).service, /ExecStart=\/bin\/sh \/home\/mira\/100%%\/\$\$HOME\/guard\.sh$/m, "% and $ are systemd's own");
  assert.match(units.timer, /OnUnitActiveSec=1min/);
});

test("guard script: restores only once the lease has lapsed, then forgets the hold", { skip: process.platform === "win32" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ensemble-awake-guard-"));
  try {
    writeFileSync(join(dir, "guard.sh"), GUARD_SCRIPT, { mode: 0o700 });
    const files = new AwakeFiles(dir);
    // Nothing recorded: nothing happens.
    execFileSync("/bin/sh", [join(dir, "guard.sh")]);
    await files.record({ disableSleep: true }, () => `#!/bin/sh\necho restored > "${join(dir, "marker")}"\n`);
    await files.renewLease(Date.now());
    execFileSync("/bin/sh", [join(dir, "guard.sh")]);
    assert.equal(existsSync(join(dir, "marker")), false, "a live lease is left alone");
    writeFileSync(join(dir, "lease"), `until=${Math.floor(Date.now() / 1000) - 5}\npid=1\n`);
    execFileSync("/bin/sh", [join(dir, "guard.sh")]);
    assert.equal(readFileSync(join(dir, "marker"), "utf8").trim(), "restored");
    for (const name of ["restore.sh", "lease", "journal.json"]) assert.equal(existsSync(join(dir, name)), false, `${name} removed`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("journal: records merge, unreadable ones are set aside", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ensemble-awake-journal-"));
  try {
    const files = new AwakeFiles(dir);
    await files.record({ disableSleep: true }, () => null, 10);
    const next = await files.record({ muted: { by: "pactl", outputs: [{ id: "a", name: "a" }] } }, () => null, 10);
    assert.equal(next.disableSleep, true);
    assert.equal(next.muted?.outputs.length, 1);
    const cleared = await files.record({ muted: undefined }, () => null, 10);
    assert.equal("muted" in JSON.parse(readFileSync(files.journalPath, "utf8")), false);
    assert.equal(cleared.disableSleep, true);
    writeFileSync(files.journalPath, "{not json");
    assert.equal(await files.readJournal(), "unreadable");
    assert.equal(existsSync(files.journalPath), false, "set aside for a person to look at");
    // A change recorded after that says an earlier record was lost.
    writeFileSync(files.journalPath, "{not json either");
    assert.equal((await files.record({ disableSleep: true }, () => null, 10)).unknown, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
