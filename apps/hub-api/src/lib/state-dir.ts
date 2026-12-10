/**
 * The folder this runtime keeps its state in on the computer (remote/store.ts `stateDir`): the CLI and the
 * desktop app set it (`ENSEMBLE_REMOTE_STATE_DIR`, or the folder of `ENSEMBLE_DATA_DIR`); a runtime started
 * without either keeps it in `.ensemble-remote` where it runs. No imports, so the guard can read it too.
 */
import { dirname, join } from "node:path";

export function stateDirOf(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): string {
  const explicit = env.ENSEMBLE_REMOTE_STATE_DIR?.trim();
  if (explicit) return explicit;
  const data = env.ENSEMBLE_DATA_DIR?.trim();
  return data ? dirname(data) : join(cwd, ".ensemble-remote");
}
