/**
 * A video encoder for a recording (browser_record, capture_video): one already here, else Playwright's ffmpeg,
 * installed on first use into Ensemble's data folder (no administrator rights, never a system package).
 *
 * An agent's call starts that download, so it is pinned. Ensemble fetches the archive itself from Playwright's own
 * HTTPS mirrors (`PLAYWRIGHT_MIRRORS`, in their order; no download-host override, each redirect checked to stay on
 * them), with a time limit per mirror and the next mirror when one fails: Playwright's installer timed out at 30 s
 * on every try on some computers where a plain fetch takes 2 s. The archive's SHA-256 must be the one below; the
 * binary is unpacked into a private staging folder that no encoder search looks in, its own SHA-256 checked, and
 * only then moved to `<data>/playwright/ffmpeg-<revision>` (with Playwright's marker). Otherwise it is deleted
 * unrun and the call says so. A platform or Playwright revision with no pinned checksum downloads nothing by
 * itself: the owner runs `ensemble capture setup`, which is unchanged (Playwright's installer as the owner runs it
 * by hand).
 *
 * The install runs in the background: a call waits at most INSTALL_WAIT_MS for it, then answers that the
 * encoder is on its way. A finished install is written to the ledger (what, from where, where it lives) and
 * told once, as one line in the result of the recording that first uses it. A failed install is not tried
 * again for ten minutes (per data folder), and a work with the internet off downloads nothing.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { playwrightRevisions } from "../browser/chromium.js";
import { ensembleDataHome, playwrightBrowsersDir } from "../browser/paths.js";
import { chooseVideoEncoder, findFfmpegs, type FfmpegInfo, type VideoChoice } from "./ffmpeg.js";

const RETRY_AFTER_MS = 10 * 60_000;
/** One mirror's whole download (the archive is about 2 MB; a plain fetch takes seconds). */
const DOWNLOAD_TIMEOUT_MS = 60_000;
/** How long a recording waits for an install before it answers that the encoder is on its way. */
export const INSTALL_WAIT_MS = 15_000;

export type PinnedFfmpeg = { revision: number; archive: string; file: string; archiveBytes: number; archiveSha256: string; sha256: string };

/**
 * Playwright's ffmpeg build 1011, the revision playwright-core 1.63 installs (its `browsers.json`), per
 * `<platform>-<arch>`. `archive` is what Playwright downloads from
 * https://cdn.playwright.dev/dbazure/download/playwright/builds/ffmpeg/1011/ (which redirects to
 * playwright.download.prss.microsoft.com); `sha256` is that of the binary in it, which is what the installer
 * leaves on disk; `archiveSha256` that of the archive itself. Fetched over HTTPS on 2026-11-30 from two of
 * Playwright's mirrors (the address above and https://cdn.playwright.dev/builds/ffmpeg/1011/), which served
 * identical archives.
 * Another revision (a playwright-core upgrade) installs nothing by itself until it is pinned here; encoder.test.ts fails until then.
 */
const FFMPEG_REVISION = 1011;
const FFMPEG_BUILDS: Record<string, Omit<PinnedFfmpeg, "revision">> = {
  "linux-x64": { archive: "ffmpeg-linux.zip", file: "ffmpeg-linux", archiveBytes: 2_376_500, archiveSha256: "ebc74fc5b94830176a3c2914ae96bd8bc7f6a91f4f33890230f84a172ee61ccc", sha256: "460d44f3416005662f528d4b92e7b94ace924e8a0288106d3803b73c56eaadc8" },
  "linux-arm64": { archive: "ffmpeg-linux-arm64.zip", file: "ffmpeg-linux", archiveBytes: 1_717_234, archiveSha256: "2628c03f05318ff812c8c9baaf207dea2ddf53e818c0dc936714b0fbe3afb009", sha256: "b662355fff37fa4a0c2a353b26b3255f16a5e7fd358d97231e5a5eedd511158c" },
  "darwin-x64": { archive: "ffmpeg-mac.zip", file: "ffmpeg-mac", archiveBytes: 1_353_430, archiveSha256: "17ed15a2fa60d3c74181befcb2bdf7c9bb288d19b2a3b9893b94b63f2ce260e4", sha256: "7e738714110ec96d4682c75324fbee3f20a3e19a5ef10caa2efefad483856d81" },
  "darwin-arm64": { archive: "ffmpeg-mac-arm64.zip", file: "ffmpeg-mac", archiveBytes: 1_097_141, archiveSha256: "7d77eb0d44b59acc4065faa2476c0df1a242cc904c346f820626818c953c5277", sha256: "662398c99429f5493ff0ff40cdcd97ea25132addcbdedafd0741389964147825" },
  "win32-x64": { archive: "ffmpeg-win64.zip", file: "ffmpeg-win64.exe", archiveBytes: 1_411_741, archiveSha256: "8d08827c019ad36e7b9d49d3648447d884534cb2acf200e71c715f6dd834cc50", sha256: "5b8f3f59ba61685828939ff3c833109748adbdea2fff4b4ae570c9fc0fc1ff4d" },
};

/** The build Ensemble may install by itself on this computer, or null when none is pinned. */
export function pinnedFfmpeg(platform: string = process.platform, arch: string = process.arch, revision: number = playwrightRevisions().ffmpeg): PinnedFfmpeg | null {
  if (revision !== FFMPEG_REVISION) return null;
  const build = FFMPEG_BUILDS[`${platform}-${arch}`];
  return build ? { revision, ...build } : null;
}

/** Playwright's own download hosts, and its mirrors in its order (playwright-core's `PLAYWRIGHT_CDN_MIRRORS`). */
const PLAYWRIGHT_HOSTS = new Set(["cdn.playwright.dev", "playwright.download.prss.microsoft.com"]);
const PLAYWRIGHT_MIRRORS = ["https://cdn.playwright.dev/dbazure/download/playwright", "https://playwright.download.prss.microsoft.com/dbazure/download/playwright", "https://cdn.playwright.dev"];
const mirrorAddresses = (pin: PinnedFfmpeg) => PLAYWRIGHT_MIRRORS.map((mirror) => `${mirror}/builds/ffmpeg/${pin.revision}/${pin.archive}`);
const megabytes = (pin: PinnedFfmpeg) => `about ${Math.max(1, Math.round(pin.archiveBytes / 1_000_000))} MB`;

export type EncoderLedgerEntry = { action: "capture.encoder_installed" | "capture.encoder_refused"; payload: Record<string, string | number> };
export type EncoderResult = { choice: VideoChoice | null; installed: boolean; note?: string; message?: string };
type Outcome = { ok: true; choice: VideoChoice } | { ok: false; message: string };
type Folder = { installing: Promise<Outcome> | null; failedAt: number; failure: string; note: string | null };

/** Per data folder: the install under way, the last failure, and the line not yet told. */
const folders = new Map<string, Folder>();

export function resetEncoderInstallForTests(): void {
  folders.clear();
}

function folderFor(dataHome: string): Folder {
  let folder = folders.get(dataHome);
  if (!folder) folders.set(dataHome, (folder = { installing: null, failedAt: 0, failure: "", note: null }));
  return folder;
}

type Deps = {
  find?: (dataHome: string) => Promise<FfmpegInfo[]>;
  /** How the archive is fetched (tests fake Playwright's mirrors). */
  download?: typeof fetch;
  /** How the checked build is moved into place (tests stand in for another install finishing first). */
  move?: (from: string, to: string) => Promise<void>;
  downloadTimeoutMs?: number;
  ledger?: (entry: EncoderLedgerEntry) => Promise<void>;
  /** The pinned build; null for a computer with none. */
  pin?: PinnedFfmpeg | null;
  waitMs?: number;
};

const lastLine = (text: string) =>
  (
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("at "))
      .pop() ?? ""
  ).slice(0, 200);

const SETUP = "The owner runs `ensemble capture setup` on this computer once (no administrator rights), then the recording works; never with sudo or a system package.";
const CANNOT = "No video encoder on this computer, and Ensemble could not install its own (no administrator rights needed):";

async function writeLedger(entry: EncoderLedgerEntry): Promise<void> {
  // Loaded when needed: recordings run where no database is open (tests, the browser broker alone).
  const [{ appendLedger }, { env }] = await Promise.all([import("../lib/ledger.js"), import("../config.js")]);
  await appendLedger({ userId: env.ENSEMBLE_DEV_USER_ID, actor: "system", action: entry.action, payload: entry.payload });
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

function isPlaywrightAddress(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && PLAYWRIGHT_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

/** The body, or null past `limit` bytes (a mirror never serves more than the pinned archive). */
async function bodyWithin(response: Response, limit: number): Promise<Uint8Array | null> {
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The pinned archive from the first of Playwright's mirrors that serves it, following redirects only on Playwright's HTTPS hosts. */
async function downloadArchive(pin: PinnedFfmpeg, fetchImpl: typeof fetch, timeoutMs: number): Promise<{ bytes: Uint8Array; url: string } | { failures: string[] }> {
  const failures: string[] = [];
  for (const start of mirrorAddresses(pin)) {
    const signal = AbortSignal.timeout(timeoutMs);
    let url = start;
    try {
      for (let hop = 0; ; hop += 1) {
        const response = await fetchImpl(url, { redirect: "manual", signal, headers: { "User-Agent": "Ensemble capture setup" } });
        if (response.status >= 300 && response.status < 400) {
          // A redirect's own body is not read: let it go before the next hop, so its connection is not held.
          await response.body?.cancel().catch(() => undefined);
          const next = response.headers.get("location");
          const to = next ? new URL(next, url).toString() : "";
          if (!to || hop >= 4 || !isPlaywrightAddress(to)) throw new Error(`${new URL(url).hostname} redirected to ${to ? new URL(to).host || to : "nowhere"}, which is not Playwright's own address over HTTPS`);
          url = to;
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw new Error(`${new URL(url).hostname} answered ${response.status}`);
        }
        const bytes = await bodyWithin(response, pin.archiveBytes + 1_000_000);
        if (!bytes) throw new Error(`${new URL(url).hostname} sent more than the archive's size`);
        return { bytes, url };
      }
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      failures.push(name === "TimeoutError" || name === "AbortError" ? `${new URL(start).hostname} did not answer within ${Math.round(timeoutMs / 1000)} s` : error instanceof Error && /fetch failed|ENOTFOUND|ECONN|EAI_AGAIN|network/i.test(error.message) ? `${new URL(start).hostname} could not be reached` : lastLine(error instanceof Error ? error.message : String(error)));
    }
  }
  return { failures };
}

/** Downloads the pinned build out of sight, checks it, and only then puts it where Ensemble looks for encoders. Never throws. */
/** Whether `dir` holds a finished build of this pin: Playwright's marker and a binary with the pinned SHA-256. */
async function completeBuild(dir: string, pin: PinnedFfmpeg): Promise<boolean> {
  try {
    await stat(join(dir, "INSTALLATION_COMPLETE"));
    return (await sha256Of(join(dir, pin.file))) === pin.sha256;
  } catch {
    return false;
  }
}

async function installChecked(dataHome: string, pin: PinnedFfmpeg, deps: Required<Pick<Deps, "find" | "download" | "ledger" | "downloadTimeoutMs" | "move">>, folder: Folder): Promise<Outcome> {
  const installDir = playwrightBrowsersDir(dataHome);
  const what = `Playwright's ffmpeg build ${pin.revision}`;
  let staging: string | null = null;
  try {
    const got = await downloadArchive(pin, deps.download, deps.downloadTimeoutMs);
    if ("failures" in got) return { ok: false, message: `${CANNOT} the download failed (${got.failures.join("; ")}). ${SETUP}` };
    const { url, bytes } = got;
    const refuse = async (why: string, payload: Record<string, string | number>) => {
      await deps.ledger({ action: "capture.encoder_refused", payload: { what, url, reason: why, ...payload } }).catch(() => undefined);
      return { ok: false as const, message: `No video encoder on this computer. Ensemble downloaded its own (${what} from ${url}), but ${why}, so it was deleted without running. Tell the owner; never install ffmpeg another way (no sudo, no system package).` };
    };
    const archiveSha = createHash("sha256").update(bytes).digest("hex");
    if (archiveSha !== pin.archiveSha256) return await refuse(`the archive's SHA-256 did not match ${what}'s`, { expected: pin.archiveSha256, got: archiveSha });
    let binary: Uint8Array | undefined;
    try {
      binary = unzipSync(bytes, { filter: (file) => file.name === pin.file })[pin.file];
    } catch {
      binary = undefined;
    }
    if (!binary) return await refuse(`the archive has no ${pin.file}`, {});
    await mkdir(installDir, { recursive: true, mode: 0o700 });
    // findFfmpegs looks only at `<data>/playwright/ffmpeg-<revision>`, never in here: nothing runs it before it is checked.
    staging = await mkdtemp(join(installDir, ".encoder-"));
    const build = join(staging, `ffmpeg-${pin.revision}`);
    await mkdir(build, { recursive: true, mode: 0o700 });
    await writeFile(join(build, pin.file), binary, { mode: 0o700 });
    const sha = await sha256Of(join(build, pin.file));
    if (sha !== pin.sha256) return await refuse(`its SHA-256 did not match ${what}'s`, { expected: pin.sha256, got: sha });
    await chmod(join(build, pin.file), 0o755);
    // Playwright's own marker: a build without it is one its installer did not finish, and is not looked at.
    await writeFile(join(build, "INSTALLATION_COMPLETE"), "");
    const target = join(installDir, `ffmpeg-${pin.revision}`);
    try {
      await rm(target, { recursive: true, force: true });
      await deps.move(build, target);
    } catch (error) {
      // Another install (a second Ensemble process) put a finished, checked build there first: that one is used.
      if (!(await completeBuild(target, pin))) throw error;
    }
    const path = join(target, pin.file);
    const choice = chooseVideoEncoder(await deps.find(dataHome));
    if (!choice) return { ok: false, message: `${CANNOT} it installed but does not encode video here. ${SETUP}` };
    await deps.ledger({ action: "capture.encoder_installed", payload: { what, url, sha256: sha, bytes: binary.length, path } }).catch(() => undefined);
    folder.note = `Ensemble installed its video encoder for this: ${what} (${megabytes(pin)}) from ${url}, SHA-256 checked, kept in ${target}.`;
    return { ok: true, choice };
  } catch (error) {
    return { ok: false, message: `${CANNOT} ${error instanceof Error ? lastLine(error.message) : String(error)} ${SETUP}` };
  } finally {
    if (staging) await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** The promise's value, or null when it takes longer than `ms`. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    void promise.then((value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

/** The line about an install not yet told, told once. */
function told(folder: Folder, choice: VideoChoice): EncoderResult {
  const note = folder.note;
  folder.note = null;
  return note ? { choice, installed: true, note } : { choice, installed: false };
}

/** The encoder to record with, installing Ensemble's own when there is none; `message` says why there is none. */
export async function videoEncoder(options: { dataHome?: string; offline?: boolean } & Deps = {}): Promise<EncoderResult> {
  const dataHome = options.dataHome ?? ensembleDataHome();
  const find = options.find ?? ((home: string) => findFfmpegs({ dataHome: home, refresh: true }));
  const folder = folderFor(dataHome);
  const here = chooseVideoEncoder(await (options.find ? find(dataHome) : findFfmpegs({ dataHome })));
  if (here) return told(folder, here);
  if (options.offline) return { choice: null, installed: false, message: `No video encoder on this computer, and this work has the internet off, so Ensemble cannot fetch its own. ${SETUP}` };
  const pin = options.pin === undefined ? pinnedFfmpeg() : options.pin;
  let installing = folder.installing;
  if (!installing) {
    if (folder.failedAt && Date.now() - folder.failedAt < RETRY_AFTER_MS) return { choice: null, installed: false, message: folder.failure };
    if (!pin) return { choice: null, installed: false, message: `No video encoder on this computer, and Ensemble has no checksum for its own on this computer (${process.platform} ${process.arch}, Playwright's ffmpeg build ${playwrightRevisions().ffmpeg}), so it downloads nothing by itself. ${SETUP}` };
    installing = folder.installing = installChecked(dataHome, pin, { find, download: options.download ?? fetch, downloadTimeoutMs: options.downloadTimeoutMs ?? DOWNLOAD_TIMEOUT_MS, move: options.move ?? rename, ledger: options.ledger ?? writeLedger }, folder)
      .then((outcome) => {
        if (outcome.ok) folder.failedAt = 0;
        else {
          folder.failedAt = Date.now();
          folder.failure = outcome.message;
        }
        return outcome;
      })
      .finally(() => {
        folder.installing = null;
      });
  }
  const outcome = await within(installing, options.waitMs ?? INSTALL_WAIT_MS);
  if (!outcome) return { choice: null, installed: false, message: `Ensemble is installing its video encoder (${pin ? megabytes(pin) : "a few MB"}); try the recording again in a minute.` };
  if (!outcome.ok) return { choice: null, installed: false, message: outcome.message };
  return told(folder, outcome.choice);
}
