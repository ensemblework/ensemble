import assert from "node:assert/strict";
import test from "node:test";
import type { FfmpegInfo } from "./ffmpeg.js";
import { resetEncoderInstallForTests, videoEncoder } from "./encoder.js";

const H264 = { path: "/data/playwright/ffmpeg-1011/ffmpeg-linux", source: "playwright", version: "6.0", h264: true, vp9: false, vp8: false, jpegFrames: true, scale: true, jpeg: true, png: true, x11grab: false } as unknown as FfmpegInfo;

test("no encoder: Ensemble installs its own once (no administrator rights) and records; a failed install says what the owner runs, and is not retried at once", async () => {
  resetEncoderInstallForTests();
  let installed = 0;
  let found: FfmpegInfo[] = [];
  const deps = {
    find: async () => found,
    install: async () => {
      installed += 1;
      found = [H264];
      return { code: 0, output: "ffmpeg downloaded" };
    },
  };
  const first = await videoEncoder({ dataHome: "/data", ...deps });
  assert.equal(first.choice?.codec, "h264");
  assert.equal(first.installed, true);
  const again = await videoEncoder({ dataHome: "/data", ...deps });
  assert.equal(again.installed, false, "already here: nothing installed twice");
  assert.equal(installed, 1);

  resetEncoderInstallForTests();
  let tries = 0;
  const failing = { find: async () => [] as FfmpegInfo[], install: async () => ((tries += 1), { code: 1, output: "Error: getaddrinfo ENOTFOUND playwright.azureedge.net" }) };
  const none = await videoEncoder({ dataHome: "/data", ...failing });
  assert.equal(none.choice, null);
  assert.match(none.message!, /No video encoder on this computer, and Ensemble could not install its own \(no administrator rights needed\): Error: getaddrinfo ENOTFOUND/);
  assert.match(none.message!, /`ensemble capture setup`/);
  assert.match(none.message!, /never with sudo or a system package/i);
  await videoEncoder({ dataHome: "/data", ...failing });
  assert.equal(tries, 1, "a failed install waits before it is tried again");
  // A work with the internet off downloads nothing.
  resetEncoderInstallForTests();
  const offline = await videoEncoder({ dataHome: "/data", offline: true, ...failing });
  assert.equal(tries, 1);
  assert.match(offline.message!, /`ensemble capture setup`/);
});
