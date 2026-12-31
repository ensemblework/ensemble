/**
 * Ensemble Node's own files (its logos, doodles and marks in apps/node-web/public) for the Hub's native Nodes view,
 * served at `/node-assets/…` (apps/node-web/lib/config.ts `asset`, and the CSS rewrite in postcss-node-scope.cjs).
 * next.config.ts copies them each time it loads (a dev server, a build, the desktop export); the copy is not
 * committed. Run directly, it copies; `--check` fails when the copy is missing or stale.
 */
import { cpSync, existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = join(here, "../../node-web/public");
const target = join(here, "../public/node-assets");
const FOLDERS = ["brand", "connectors", "doodles", "providers"];

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]));
}

/** Node's files into public/node-assets, replacing what was there. */
export function copyNodeAssets() {
  rmSync(target, { recursive: true, force: true });
  for (const folder of FOLDERS) cpSync(join(source, folder), join(target, folder), { recursive: true });
}

const direct = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (direct && process.argv.includes("--check")) {
  const stale = FOLDERS.flatMap((folder) => files(join(source, folder))).filter((file) => {
    const copy = join(target, relative(source, file));
    return !existsSync(copy) || statSync(copy).size !== statSync(file).size;
  });
  if (stale.length) {
    console.error(`Node's files are not in public/node-assets (${stale.length}); run node scripts/node-assets.mjs.`);
    process.exit(1);
  }
} else if (direct) copyNodeAssets();
