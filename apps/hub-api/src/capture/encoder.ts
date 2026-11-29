/**
 * A video encoder for a recording (browser_record, capture_video): one already here, else Playwright's ffmpeg,
 * installed on first use into Ensemble's data folder exactly as `ensemble capture setup` does (no administrator
 * rights, never a system package). A failed install is not tried again for ten minutes, and a work with the
 * internet off downloads nothing; the message then says what the owner runs.
 */
import { playwrightBrowsersDir, ensembleDataHome } from "../browser/paths.js";
import { chooseVideoEncoder, findFfmpegs, type FfmpegInfo, type VideoChoice } from "./ffmpeg.js";
import { runInstaller } from "./setup.js";

const RETRY_AFTER_MS = 10 * 60_000;
const INSTALL_TIMEOUT_MS = 4 * 60_000;

let installing: Promise<{ code: number | null; output: string }> | null = null;
let failedAt = 0;
let failure = "";

export function resetEncoderInstallForTests(): void {
  installing = null;
  failedAt = 0;
  failure = "";
}

type Deps = {
  find?: (dataHome: string) => Promise<FfmpegInfo[]>;
  install?: (installDir: string) => Promise<{ code: number | null; output: string }>;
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

/** The encoder to record with, installing Ensemble's own when there is none; `message` says why there is none. */
export async function videoEncoder(options: { dataHome?: string; offline?: boolean } & Deps = {}): Promise<{ choice: VideoChoice | null; installed: boolean; message?: string }> {
  const dataHome = options.dataHome ?? ensembleDataHome();
  const find = options.find ?? ((home: string) => findFfmpegs({ dataHome: home, refresh: true }));
  const here = chooseVideoEncoder(await (options.find ? find(dataHome) : findFfmpegs({ dataHome })));
  if (here) return { choice: here, installed: false };
  if (options.offline) return { choice: null, installed: false, message: `No video encoder on this computer, and this work has the internet off, so Ensemble cannot fetch its own. ${SETUP}` };
  if (failedAt && Date.now() - failedAt < RETRY_AFTER_MS) return { choice: null, installed: false, message: `No video encoder on this computer, and Ensemble could not install its own (no administrator rights needed): ${failure} ${SETUP}` };
  const install = options.install ?? ((installDir: string) => runInstaller(["ffmpeg"], { installDir, timeoutMs: INSTALL_TIMEOUT_MS }));
  installing ??= install(playwrightBrowsersDir(dataHome)).finally(() => {
    installing = null;
  });
  const run = await installing;
  const choice = chooseVideoEncoder(await find(dataHome));
  if (choice) return { choice, installed: true };
  failedAt = Date.now();
  failure = run.code === 0 ? "it installed but does not encode video here." : lastLine(run.output) || `the download failed${run.code === null ? "" : ` (exit ${run.code})`}.`;
  return { choice: null, installed: false, message: `No video encoder on this computer, and Ensemble could not install its own (no administrator rights needed): ${failure} ${SETUP}` };
}
