import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { playwrightRevisions } from "../browser/chromium.js";
import type { FfmpegInfo } from "./ffmpeg.js";
import { zipSync } from "fflate";
import { INSTALL_WAIT_MS, pinnedFfmpeg, resetEncoderInstallForTests, videoEncoder, type EncoderLedgerEntry, type PinnedFfmpeg } from "./encoder.js";

const H264 = { path: "", source: "playwright", version: "6.0", h264: true, vp9: false, vp8: false, jpegFrames: true, scale: true, jpeg: true, png: true, x11grab: false } as unknown as FfmpegInfo;
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const GENUINE = Buffer.from("the ffmpeg binary Playwright publishes for build 1011");
const zipOf = (binary: Buffer) => Buffer.from(zipSync({ "ffmpeg-linux": new Uint8Array(binary), "COPYING.LGPLv2.1": new TextEncoder().encode("licence") }));
const ARCHIVE = zipOf(GENUINE);
const PIN: PinnedFfmpeg = { revision: 1011, archive: "ffmpeg-linux.zip", file: "ffmpeg-linux", archiveBytes: 2_376_500, archiveSha256: sha256(ARCHIVE), sha256: sha256(GENUINE) };
const FROM = "https://cdn.playwright.dev/dbazure/download/playwright/builds/ffmpeg/1011/ffmpeg-linux.zip";
const ESRP = "https://playwright.download.prss.microsoft.com/dbazure/download/playwright/builds/ffmpeg/1011/ffmpeg-linux.zip";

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

type Asked = { url: string; redirect: RequestInit["redirect"] };
type Answer = Buffer | { status: number; location?: string } | "hang";
/** Redirect bodies a test can see cancelled. */
const cancelled: string[] = [];

/** Playwright's mirrors, faked: each address answers as the test says (the archive, a status, a redirect, or never); every request is recorded. */
function mirrors(answers: Record<string, Answer | Answer[]>, asked: Asked[] = []): typeof fetch {
  const left = new Map(Object.entries(answers).map(([url, answer]) => [url, Array.isArray(answer) ? [...answer] : [answer]]));
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    asked.push({ url, redirect: init?.redirect });
    const queue = left.get(url);
    const answer = queue && (queue.length > 1 ? queue.shift()! : queue[0]!);
    if (!answer) throw new TypeError("fetch failed: ENOTFOUND");
    if (answer === "hang")
      return new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason ?? new DOMException("aborted", "AbortError"))));
    if (Buffer.isBuffer(answer)) return new Response(answer, { status: 200, headers: { "content-type": "application/zip", "content-length": String(answer.length) } });
    // A redirect comes with a small body, as servers send one; it is let go before the next hop.
    const body = answer.location ? new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode("Moved")), cancel: () => void cancelled.push(url) }) : null;
    return new Response(body, { status: answer.status, headers: answer.location ? { location: answer.location } : {} });
  }) as typeof fetch;
}

/** The first mirror as it is: a redirect to Microsoft's ESRP CDN, which serves the archive. */
const real = (archive: Buffer, asked?: Asked[]) => mirrors({ [FROM]: { status: 302, location: ESRP }, [ESRP]: archive }, asked);

test("no encoder: Ensemble installs its own, checks its SHA-256 before it runs, records, and says so once in the result and in the ledger", async () => {
  resetEncoderInstallForTests();
  const dataHome = await home();
  const probes: string[] = [];
  const asked: Asked[] = [];
  const ledger: EncoderLedgerEntry[] = [];
  const deps = { find: finder(probes), download: real(ARCHIVE, asked), ledger: async (entry: EncoderLedgerEntry) => void ledger.push(entry), pin: PIN, waitMs: 5_000 };

  const first = await videoEncoder({ dataHome, ...deps });
  assert.equal(first.choice?.codec, "h264");
  assert.equal(first.installed, true);
  assert.match(first.note ?? "", /^Ensemble installed its video encoder/);
  assert.ok(first.note?.includes("Playwright's ffmpeg build 1011"));
  assert.ok(first.note?.includes(ESRP), "from where (after Playwright's own redirect)");
  // Fetched directly, redirect by redirect, from Playwright's HTTPS mirrors only: no installer runs.
  assert.deepEqual(asked.map((row) => [row.url, row.redirect]), [[FROM, "manual"], [ESRP, "manual"]]);
  assert.ok(first.note?.includes(join(dataHome, "playwright", "ffmpeg-1011")), "where it lives");
  assert.match(first.note ?? "", /SHA-256/);
  assert.doesNotMatch(first.note ?? "", /\n/, "one line");
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0]!.action, "capture.encoder_installed");
  assert.equal(ledger[0]!.payload.url, ESRP);
  assert.equal(ledger[0]!.payload.path, finalBinary(dataHome));
  assert.equal(ledger[0]!.payload.sha256, PIN.sha256);

  // Unpacked out of sight (the staging folder is gone), then moved where Ensemble looks, with Playwright's marker; the install folder is the owner's alone.
  assert.deepEqual(await readdir(join(dataHome, "playwright")), ["ffmpeg-1011"]);
  assert.deepEqual((await readdir(join(dataHome, "playwright", "ffmpeg-1011"))).sort(), ["INSTALLATION_COMPLETE", "ffmpeg-linux"]);
  assert.equal((await stat(finalBinary(dataHome))).mode & 0o111, 0o111, "it can run");
  assert.equal((await stat(join(dataHome, "playwright"))).mode & 0o777, 0o700);
  assert.deepEqual(probes, ["(none)", finalBinary(dataHome)], "nothing ran before it was checked");

  const again = await videoEncoder({ dataHome, ...deps });
  assert.equal(again.choice?.codec, "h264");
  assert.equal(again.installed, false, "told once");
  assert.equal(again.note, undefined);
  assert.equal(asked.length, 2, "nothing downloaded twice");
});

test("a downloaded encoder whose SHA-256 does not match is deleted without running, and the call and the ledger say so", async () => {
  resetEncoderInstallForTests();
  const dataHome = await home();
  const probes: string[] = [];
  const asked: Asked[] = [];
  const ledger: EncoderLedgerEntry[] = [];
  const other = zipOf(Buffer.from("something else"));
  const deps = { find: finder(probes), download: real(other, asked), ledger: async (entry: EncoderLedgerEntry) => void ledger.push(entry), pin: PIN, waitMs: 5_000 };

  const refused = await videoEncoder({ dataHome, ...deps });
  assert.equal(refused.choice, null);
  assert.match(refused.message ?? "", /SHA-256 did not match/);
  assert.match(refused.message ?? "", /deleted without running/);
  assert.match(refused.message ?? "", /never install ffmpeg another way/i);
  assert.deepEqual(probes, ["(none)"], "the binary never ran");
  const left = async () => (existsSync(join(dataHome, "playwright")) ? await readdir(join(dataHome, "playwright")) : []);
  assert.deepEqual(await left(), [], "nothing kept: a wrong archive is refused before it is unpacked");
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0]!.action, "capture.encoder_refused");
  assert.equal(ledger[0]!.payload.expected, PIN.archiveSha256);
  assert.equal(ledger[0]!.payload.got, sha256(other));

  // An archive with the right checksum but another binary inside cannot happen with real pins; the binary's own check still holds.
  resetEncoderInstallForTests();
  const mismatched = await videoEncoder({ dataHome, find: finder([]), download: real(other), ledger: async () => undefined, pin: { ...PIN, archiveSha256: sha256(other) }, waitMs: 5_000 });
  assert.match(mismatched.message ?? "", /SHA-256 did not match/);
  assert.deepEqual(await left(), [], "deleted, staging folder and all");

  resetEncoderInstallForTests();
  await videoEncoder({ dataHome, ...deps });
  const later = await videoEncoder({ dataHome, ...deps });
  assert.equal(asked.length, 4, "not downloaded again at once");
  assert.match(later.message ?? "", /SHA-256 did not match/);
});

test("only Playwright's own HTTPS mirrors are asked, whatever the environment says; a redirect elsewhere is not followed and a stalled mirror gives way to the next", async () => {
  resetEncoderInstallForTests();
  const overrides: Record<string, string> = { PLAYWRIGHT_DOWNLOAD_HOST: "http://evil.example", PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST: "http://evil.example", npm_config_playwright_download_host: "http://evil.example" };
  const saved = Object.fromEntries(Object.keys(overrides).map((key) => [key, process.env[key]]));
  Object.assign(process.env, overrides);
  try {
    const asked: Asked[] = [];
    const done = await videoEncoder({ dataHome: await home(), find: finder([]), download: real(ARCHIVE, asked), ledger: async () => undefined, pin: PIN, waitMs: 5_000 });
    assert.equal(done.installed, true);
    for (const row of asked) assert.match(row.url, /^https:\/\/(cdn\.playwright\.dev|playwright\.download\.prss\.microsoft\.com)\//, row.url);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  // A mirror that redirects off Playwright's hosts is not followed there; the next mirror answers.
  resetEncoderInstallForTests();
  const asked: Asked[] = [];
  const dataHome = await home();
  const ledger: EncoderLedgerEntry[] = [];
  const detour = await videoEncoder({ dataHome, find: finder([]), download: mirrors({ [FROM]: { status: 302, location: "http://evil.example/ffmpeg-linux.zip" }, [ESRP]: ARCHIVE }, asked), ledger: async (entry) => void ledger.push(entry), pin: PIN, waitMs: 5_000 });
  assert.equal(detour.installed, true);
  assert.deepEqual(asked.map((row) => row.url), [FROM, ESRP], "evil.example is never asked");
  assert.equal(ledger[0]!.payload.url, ESRP);

  // A mirror that never answers is given up on (its time limit), and the next one is asked.
  resetEncoderInstallForTests();
  const slow: Asked[] = [];
  const stalled = await videoEncoder({ dataHome: await home(), find: finder([]), download: mirrors({ [FROM]: "hang", [ESRP]: ARCHIVE }, slow), downloadTimeoutMs: 50, ledger: async () => undefined, pin: PIN, waitMs: 5_000 });
  assert.equal(stalled.installed, true);
  assert.deepEqual(slow.map((row) => row.url), [FROM, ESRP]);

  // None answers: the call says each mirror's failure and what the owner runs.
  resetEncoderInstallForTests();
  const none = await videoEncoder({ dataHome: await home(), find: finder([]), download: mirrors({ [FROM]: { status: 503 }, [ESRP]: { status: 404 } }), downloadTimeoutMs: 50, ledger: async () => undefined, pin: PIN, waitMs: 5_000 });
  assert.equal(none.choice, null);
  assert.match(none.message ?? "", /answered 503/);
  assert.match(none.message ?? "", /`ensemble capture setup`/);
});

test("a recording does not wait for the whole download: it answers at once that the encoder is on its way, and the next one records and says it was installed", async () => {
  resetEncoderInstallForTests();
  assert.ok(INSTALL_WAIT_MS > 0 && INSTALL_WAIT_MS < 20_000, "a short, bounded wait");
  const dataHome = await home();
  const asked: Asked[] = [];
  const ledger: EncoderLedgerEntry[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const served = real(ARCHIVE, asked);
  const deps = {
    find: finder([]),
    download: (async (input: string | URL | Request, init?: RequestInit) => {
      await gate;
      return served(input, init);
    }) as typeof fetch,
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
  assert.equal(asked.length, 2);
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
  const failing = {
    find: async () => [] as FfmpegInfo[],
    download: (async (input: string | URL | Request) => {
      if (String(input) === FROM) tries += 1;
      throw new TypeError("fetch failed: getaddrinfo ENOTFOUND cdn.playwright.dev");
    }) as typeof fetch,
    ledger: async () => undefined,
    pin: PIN,
    waitMs: 5_000,
  };
  const one = await home();
  const none = await videoEncoder({ dataHome: one, ...failing });
  assert.equal(none.choice, null);
  assert.match(none.message!, /No video encoder on this computer, and Ensemble could not install its own \(no administrator rights needed\): .*could not be reached/);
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
  const unpinned = await videoEncoder({ dataHome: await home(), find: async () => [], download: (async () => ((tries += 1), new Response(""))) as typeof fetch, ledger: async () => undefined, pin: null });
  assert.equal(tries, 0);
  assert.equal(unpinned.choice, null);
  assert.match(unpinned.message ?? "", /no checksum/);
  assert.match(unpinned.message ?? "", /`ensemble capture setup`/);
});

test("the pinned checksums are Playwright's ffmpeg build that the bundled playwright-core installs", () => {
  // A playwright-core upgrade with another ffmpeg revision fails here until the new build is pinned in encoder.ts.
  assert.equal(playwrightRevisions().ffmpeg, 1011);
  const archives: Record<string, string> = {
    "linux-x64": "ebc74fc5b94830176a3c2914ae96bd8bc7f6a91f4f33890230f84a172ee61ccc",
    "linux-arm64": "2628c03f05318ff812c8c9baaf207dea2ddf53e818c0dc936714b0fbe3afb009",
    "darwin-x64": "17ed15a2fa60d3c74181befcb2bdf7c9bb288d19b2a3b9893b94b63f2ce260e4",
    "darwin-arm64": "7d77eb0d44b59acc4065faa2476c0df1a242cc904c346f820626818c953c5277",
    "win32-x64": "8d08827c019ad36e7b9d49d3648447d884534cb2acf200e71c715f6dd834cc50",
  };
  for (const [key, sha] of Object.entries(archives)) {
    const [platform, arch] = key.split("-") as [string, string];
    assert.equal(pinnedFfmpeg(platform, arch, 1011)?.archiveSha256, sha, key);
  }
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

test("a redirect's body is let go before the next hop; a move that fails because a complete, checked build is already there is a success", async () => {
  resetEncoderInstallForTests();
  cancelled.length = 0;
  const done = await videoEncoder({ dataHome: await home(), find: finder([]), download: real(ARCHIVE), ledger: async () => undefined, pin: PIN, waitMs: 5_000 });
  assert.equal(done.installed, true);
  assert.deepEqual(cancelled, [FROM], "the redirect's body was cancelled");

  // Another install (a second process) finished first: the rename fails, but what is there is complete and checked.
  resetEncoderInstallForTests();
  const dataHome = await home();
  const other = async (from: string, to: string) => {
    await mkdir(to, { recursive: true });
    await writeFile(join(to, "ffmpeg-linux"), GENUINE, { mode: 0o755 });
    await writeFile(join(to, "INSTALLATION_COMPLETE"), "");
    throw Object.assign(new Error(`ENOTEMPTY: directory not empty, rename '${from}' -> '${to}'`), { code: "ENOTEMPTY" });
  };
  const raced = await videoEncoder({ dataHome, find: finder([]), download: real(ARCHIVE), move: other, ledger: async () => undefined, pin: PIN, waitMs: 5_000 });
  assert.equal(raced.choice?.codec, "h264", raced.message ?? "");
  // One that is not complete or not checked is not taken: the failure stands.
  resetEncoderInstallForTests();
  const broken = async (_from: string, to: string) => {
    await mkdir(to, { recursive: true });
    await writeFile(join(to, "ffmpeg-linux"), Buffer.from("half a binary"));
    throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
  };
  const failed = await videoEncoder({ dataHome: await home(), find: finder([]), download: real(ARCHIVE), move: broken, ledger: async () => undefined, pin: PIN, waitMs: 5_000 });
  assert.equal(failed.choice, null);
  assert.match(failed.message ?? "", /EBUSY/);
});
