import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { playwrightRevisions } from "../browser/chromium.js";
import type { FfmpegInfo } from "./ffmpeg.js";
import { INSTALL_WAIT_MS, pinnedFfmpeg, resetEncoderInstallForTests, videoEncoder, type EncoderLedgerEntry, type PinnedFfmpeg } from "./encoder.js";
import { runInstaller, withoutDownloadOverrides } from "./setup.js";

const H264 = { path: "", source: "playwright", version: "6.0", h264: true, vp9: false, vp8: false, jpegFrames: true, scale: true, jpeg: true, png: true, x11grab: false } as unknown as FfmpegInfo;
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const GENUINE = Buffer.from("the ffmpeg binary Playwright publishes for build 1011");
const PIN: PinnedFfmpeg = { revision: 1011, archive: "ffmpeg-linux.zip", file: "ffmpeg-linux", archiveBytes: 2_376_500, sha256: sha256(GENUINE) };
const FROM = "https://cdn.playwright.dev/dbazure/download/playwright/builds/ffmpeg/1011/ffmpeg-linux.zip";

const home = () => mkdtemp(join(tmpdir(), "ensemble-encoder-"));
const finalBinary = (dataHome: string) => join(dataHome, "playwright", "ffmpeg-1011", "ffmpeg-linux");

/** What a recording finds: an encoder only where Ensemble looks (`<data>/playwright/ffmpeg-1011`); each call is a run of what is there. */
function finder(probes: string[]) {
  return async (dataHome: string) => {
    const path = finalBinary(dataHome);
    probes.push(existsSync(path) ? path : "(none)");
    return existsSync(path) ? [{ ...H264, path }] : [];
  };
}

/** Playwright's installer as it leaves a build: the folder, its binary and its marker, under the browsers path it was given. */
function installer(content: Buffer, calls: Array<{ installDir: string; env: NodeJS.ProcessEnv }>, output = `Downloading FFmpeg (playwright ffmpeg v1011) from ${FROM}\nFFmpeg (playwright ffmpeg v1011) downloaded`) {
  return async (installDir: string, env: NodeJS.ProcessEnv) => {
    calls.push({ installDir, env });
    const build = join(installDir, "ffmpeg-1011");
    await mkdir(build, { recursive: true });
    await writeFile(join(build, "ffmpeg-linux"), content, { mode: 0o755 });
    await writeFile(join(build, "INSTALLATION_COMPLETE"), "");
    return { code: 0, output };
  };
}

test("no encoder: Ensemble installs its own, checks its SHA-256 before it runs, records, and says so once in the result and in the ledger", async () => {
  resetEncoderInstallForTests();
  const dataHome = await home();
  const probes: string[] = [];
  const calls: Array<{ installDir: string; env: NodeJS.ProcessEnv }> = [];
  const ledger: EncoderLedgerEntry[] = [];
  const deps = { find: finder(probes), install: installer(GENUINE, calls), ledger: async (entry: EncoderLedgerEntry) => void ledger.push(entry), pin: PIN, waitMs: 5_000 };

  const first = await videoEncoder({ dataHome, ...deps });
  assert.equal(first.choice?.codec, "h264");
  assert.equal(first.installed, true);
  assert.match(first.note ?? "", /^Ensemble installed its video encoder/);
  assert.ok(first.note?.includes("Playwright's ffmpeg build 1011"));
  assert.ok(first.note?.includes(FROM), "from where");
  assert.ok(first.note?.includes(join(dataHome, "playwright", "ffmpeg-1011")), "where it lives");
  assert.match(first.note ?? "", /SHA-256/);
  assert.doesNotMatch(first.note ?? "", /\n/, "one line");
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0]!.action, "capture.encoder_installed");
  assert.equal(ledger[0]!.payload.url, FROM);
  assert.equal(ledger[0]!.payload.path, finalBinary(dataHome));
  assert.equal(ledger[0]!.payload.sha256, PIN.sha256);

  // Unpacked out of sight, then moved where Ensemble looks; the install folder is the owner's alone.
  assert.notEqual(calls[0]!.installDir, join(dataHome, "playwright"));
  assert.deepEqual(await readdir(join(dataHome, "playwright")), ["ffmpeg-1011"]);
  assert.equal((await stat(join(dataHome, "playwright"))).mode & 0o777, 0o700);
  assert.deepEqual(probes, ["(none)", finalBinary(dataHome)], "nothing ran before it was checked");

  const again = await videoEncoder({ dataHome, ...deps });
  assert.equal(again.choice?.codec, "h264");
  assert.equal(again.installed, false, "told once");
  assert.equal(again.note, undefined);
  assert.equal(calls.length, 1, "nothing installed twice");
});

test("a downloaded encoder whose SHA-256 does not match is deleted without running, and the call and the ledger say so", async () => {
  resetEncoderInstallForTests();
  const dataHome = await home();
  const probes: string[] = [];
  const calls: Array<{ installDir: string; env: NodeJS.ProcessEnv }> = [];
  const ledger: EncoderLedgerEntry[] = [];
  const deps = { find: finder(probes), install: installer(Buffer.from("something else"), calls), ledger: async (entry: EncoderLedgerEntry) => void ledger.push(entry), pin: PIN, waitMs: 5_000 };

  const refused = await videoEncoder({ dataHome, ...deps });
  assert.equal(refused.choice, null);
  assert.match(refused.message ?? "", /SHA-256 did not match/);
  assert.match(refused.message ?? "", /deleted without running/);
  assert.match(refused.message ?? "", /never install ffmpeg another way/i);
  assert.deepEqual(probes, ["(none)"], "the binary never ran");
  assert.deepEqual(await readdir(join(dataHome, "playwright")), [], "deleted, staging folder and all");
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0]!.action, "capture.encoder_refused");
  assert.equal(ledger[0]!.payload.expected, PIN.sha256);
  assert.equal(ledger[0]!.payload.got, sha256(Buffer.from("something else")));

  const later = await videoEncoder({ dataHome, ...deps });
  assert.equal(calls.length, 1, "not downloaded again at once");
  assert.match(later.message ?? "", /SHA-256 did not match/);
});

test("a download-host override is never used: the installer runs without it, and a build named from anywhere but Playwright's HTTPS address is deleted", async () => {
  resetEncoderInstallForTests();
  const overrides: Record<string, string> = {
    PLAYWRIGHT_DOWNLOAD_HOST: "http://evil.example",
    PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST: "http://evil.example",
    npm_config_playwright_download_host: "http://evil.example",
    npm_package_config_playwright_download_host: "http://evil.example",
    PW_TEST_CDN_THAT_SHOULD_WORK: "http://evil.example",
    PLAYWRIGHT_HOST_PLATFORM_OVERRIDE: "ubuntu22.04-x64",
    NODE_TLS_REJECT_UNAUTHORIZED: "0",
  };
  const saved = Object.fromEntries(Object.keys(overrides).map((key) => [key, process.env[key]]));
  Object.assign(process.env, overrides);
  try {
    const dataHome = await home();
    const calls: Array<{ installDir: string; env: NodeJS.ProcessEnv }> = [];
    await videoEncoder({ dataHome, find: finder([]), install: installer(GENUINE, calls), ledger: async () => undefined, pin: PIN, waitMs: 5_000 });
    assert.equal(calls.length, 1);
    for (const key of Object.keys(overrides)) assert.equal(calls[0]!.env[key], undefined, `${key} is not passed to the installer`);
    assert.equal(calls[0]!.env.PATH, process.env.PATH, "the rest of the environment is kept");
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  // Playwright's own installer, given the cleaned environment, names only its HTTPS addresses.
  const dryRun = await runInstaller(["ffmpeg"], { installDir: await home(), dryRun: true, env: withoutDownloadOverrides({ ...process.env, PLAYWRIGHT_DOWNLOAD_HOST: "http://evil.example" }) });
  assert.equal(dryRun.code, 0, dryRun.output);
  assert.match(dryRun.output, /Download url:\s+https:\/\/cdn\.playwright\.dev\//);
  assert.doesNotMatch(dryRun.output, /evil\.example|http:\/\//);

  // Should an installer ever fetch from elsewhere, what it left is deleted, even with the right checksum.
  resetEncoderInstallForTests();
  const dataHome = await home();
  const probes: string[] = [];
  const plain = await videoEncoder({ dataHome, find: finder(probes), install: installer(GENUINE, [], "Downloading FFmpeg (playwright ffmpeg v1011) from http://evil.example/builds/ffmpeg/1011/ffmpeg-linux.zip"), ledger: async () => undefined, pin: PIN, waitMs: 5_000 });
  assert.equal(plain.choice, null);
  assert.match(plain.message ?? "", /not Playwright's own address over HTTPS/);
  assert.deepEqual(probes, ["(none)"]);
  assert.deepEqual(await readdir(join(dataHome, "playwright")), []);
});

test("a recording does not wait for the whole download: it answers at once that the encoder is on its way, and the next one records and says it was installed", async () => {
  resetEncoderInstallForTests();
  assert.ok(INSTALL_WAIT_MS > 0 && INSTALL_WAIT_MS < 20_000, "a short, bounded wait");
  const dataHome = await home();
  const calls: Array<{ installDir: string; env: NodeJS.ProcessEnv }> = [];
  const ledger: EncoderLedgerEntry[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const slow = installer(GENUINE, calls);
  const deps = {
    find: finder([]),
    install: async (installDir: string, env: NodeJS.ProcessEnv) => {
      await gate;
      return slow(installDir, env);
    },
    ledger: async (entry: EncoderLedgerEntry) => void ledger.push(entry),
    pin: PIN,
    waitMs: 30,
  };

  const started = Date.now();
  const first = await videoEncoder({ dataHome, ...deps });
  assert.ok(Date.now() - started < 2_000);
  assert.equal(first.choice, null);
  assert.equal(first.message, "Ensemble is installing its video encoder (about 2 MB); try the recording again in a minute.");
  const second = await videoEncoder({ dataHome, ...deps });
  assert.equal(second.message, first.message, "one install at a time");

  release();
  for (let i = 0; i < 200 && !ledger.length; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls.length, 1);
  const third = await videoEncoder({ dataHome, ...deps });
  assert.equal(third.choice?.codec, "h264");
  assert.equal(third.installed, true);
  assert.match(third.note ?? "", /^Ensemble installed its video encoder/);
  const fourth = await videoEncoder({ dataHome, ...deps });
  assert.equal(fourth.note, undefined);
});

test("a failed install says what the owner runs and waits ten minutes before it is tried again, for that data folder only; the internet off downloads nothing", async () => {
  resetEncoderInstallForTests();
  let tries = 0;
  const failing = { find: async () => [] as FfmpegInfo[], install: async () => ((tries += 1), { code: 1, output: "Error: getaddrinfo ENOTFOUND cdn.playwright.dev" }), ledger: async () => undefined, pin: PIN, waitMs: 5_000 };
  const one = await home();
  const none = await videoEncoder({ dataHome: one, ...failing });
  assert.equal(none.choice, null);
  assert.match(none.message!, /No video encoder on this computer, and Ensemble could not install its own \(no administrator rights needed\): Error: getaddrinfo ENOTFOUND/);
  assert.match(none.message!, /`ensemble capture setup`/);
  assert.match(none.message!, /never with sudo or a system package/i);
  await videoEncoder({ dataHome: one, ...failing });
  assert.equal(tries, 1, "a failed install waits before it is tried again");

  const other = await home();
  await videoEncoder({ dataHome: other, ...failing });
  assert.equal(tries, 2, "another data folder has its own memory");
  await videoEncoder({ dataHome: one, ...failing });
  assert.equal(tries, 2);

  resetEncoderInstallForTests();
  const offline = await videoEncoder({ dataHome: one, offline: true, ...failing });
  assert.equal(tries, 2);
  assert.match(offline.message!, /`ensemble capture setup`/);
});

test("a platform or Playwright revision without a pinned checksum installs nothing by itself", async () => {
  resetEncoderInstallForTests();
  let tries = 0;
  const unpinned = await videoEncoder({ dataHome: await home(), find: async () => [], install: async () => ((tries += 1), { code: 0, output: "" }), ledger: async () => undefined, pin: null });
  assert.equal(tries, 0);
  assert.equal(unpinned.choice, null);
  assert.match(unpinned.message ?? "", /no checksum/);
  assert.match(unpinned.message ?? "", /`ensemble capture setup`/);
});

test("the pinned checksums are Playwright's ffmpeg build that the bundled playwright-core installs", () => {
  // A playwright-core upgrade with another ffmpeg revision fails here until the new build is pinned in encoder.ts.
  assert.equal(playwrightRevisions().ffmpeg, 1011);
  const expected: Record<string, [string, string]> = {
    "linux-x64": ["ffmpeg-linux", "460d44f3416005662f528d4b92e7b94ace924e8a0288106d3803b73c56eaadc8"],
    "linux-arm64": ["ffmpeg-linux", "b662355fff37fa4a0c2a353b26b3255f16a5e7fd358d97231e5a5eedd511158c"],
    "darwin-x64": ["ffmpeg-mac", "7e738714110ec96d4682c75324fbee3f20a3e19a5ef10caa2efefad483856d81"],
    "darwin-arm64": ["ffmpeg-mac", "662398c99429f5493ff0ff40cdcd97ea25132addcbdedafd0741389964147825"],
    "win32-x64": ["ffmpeg-win64.exe", "5b8f3f59ba61685828939ff3c833109748adbdea2fff4b4ae570c9fc0fc1ff4d"],
  };
  for (const [key, [file, sha]] of Object.entries(expected)) {
    const [platform, arch] = key.split("-") as [string, string];
    const pin = pinnedFfmpeg(platform, arch, 1011);
    assert.equal(pin?.file, file, key);
    assert.equal(pin?.sha256, sha, key);
  }
  assert.equal(pinnedFfmpeg("win32", "arm64", 1011), null);
  assert.equal(pinnedFfmpeg("linux", "x64", 1012), null);
});
