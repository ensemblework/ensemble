import assert from "node:assert/strict";
import test from "node:test";
import { appTrayShowing, desktopSession, noteTray, trayHelperPath, webAppAddress } from "./tray-helper.js";

test("a tray only where a desktop session is", () => {
  assert.deepEqual(desktopSession({ platform: "linux", env: { WAYLAND_DISPLAY: "wayland-0" } }), {});
  assert.equal(desktopSession({ platform: "linux", env: {}, userEnvironment: () => "HOME=/home/mira\nLANG=C\n" }), null, "a server has no display");
  assert.equal(desktopSession({ platform: "linux", env: {}, userEnvironment: () => { throw new Error("no systemd"); } }), null);
  // A login service started before the session takes the display systemd's user environment has now.
  assert.deepEqual(desktopSession({ platform: "linux", env: {}, userEnvironment: () => "WAYLAND_DISPLAY=wayland-0\nXDG_RUNTIME_DIR=/run/user/1000\nPATH=/usr/bin\n" }), {
    WAYLAND_DISPLAY: "wayland-0",
    XDG_RUNTIME_DIR: "/run/user/1000",
  });
  assert.deepEqual(desktopSession({ platform: "darwin", env: {}, managerName: () => "Aqua\n" }), {});
  assert.equal(desktopSession({ platform: "darwin", env: {}, managerName: () => "Background\n" }), null, "an SSH session on a Mac");
  assert.deepEqual(desktopSession({ platform: "win32", env: {} }), {});
  assert.equal(desktopSession({ platform: "freebsd", env: { DISPLAY: ":0" } }), null);
});

test("the helper beside the sidecar's Node, and where Open Ensemble goes", () => {
  assert.equal(trayHelperPath("/opt/ensemble/sidecar/node", "linux"), "/opt/ensemble/sidecar/bin/ensemble-tray");
  assert.match(trayHelperPath("C:\\ensemble\\sidecar\\node.exe", "win32"), /ensemble-tray\.exe$/);
  assert.equal(webAppAddress("/home/mira/.local/share/com.ensemblework.desktop"), "https://app.ensemblework.com/today");
  assert.equal(webAppAddress("/home/mira/.local/share/com.ensemblework.cli.testing"), "https://test.ensemblework.com/today");
});

test("the app's tray counts for a few seconds after it last read the runtime", () => {
  noteTray("cli");
  assert.equal(appTrayShowing(), false);
  noteTray("desktop");
  assert.equal(appTrayShowing(), true);
  assert.equal(appTrayShowing(Date.now() + 20_000), false);
});
