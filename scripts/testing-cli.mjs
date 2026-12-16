import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const TEST_CLI_RELEASE = "https://github.com/ensemblework/ensemble/releases/download/cli-testing-latest";
export function testingInstallers() {
  let sh = readFileSync(join(root, "apps/landing/public/install.sh"), "utf8");
  const selection = sh.indexOf("version_from_env=");
  const end = sh.indexOf("target=$(detect_target)", selection);
  if (selection < 0 || end < 0) throw new Error("Production shell installer selection changed; review the testing renderer.");
  sh = sh.slice(0, selection) + `version=\${ENSEMBLE_TEST_VERSION:-}
base=${TEST_CLI_RELEASE}
if [ -z "$version" ]; then
  version=$(fetch_stdout "$base/channel.json" | sed -n 's/.*"version": *"\\([^"]*\\)".*/\\1/p' | head -1)
fi
case "$version" in *-testing.*) ;; *) fail "Expected a testing CLI version, not a production release" ;; esac
tag=cli-testing-latest
` + sh.slice(end);
  sh = sh.replaceAll("ensemble-cli", "ensemble-test-cli")
    .replaceAll("ENSEMBLE_INSTALL_DIR", "ENSEMBLE_TEST_INSTALL_DIR")
    .replaceAll("ENSEMBLE_DOWNLOAD_BASE", "ENSEMBLE_TEST_DOWNLOAD_BASE")
    .replaceAll("ENSEMBLE_VERSION", "ENSEMBLE_TEST_VERSION")
    .replaceAll("$payload/ensemble", "$payload/ensemble-test")
    .replaceAll("$version_dir/ensemble", "$version_dir/ensemble-test")
    .replaceAll("/bin/ensemble", "/bin/ensemble-test")
    .replaceAll("/.ensemble.$$", "/.ensemble-test.$$")
    .replaceAll("ensemble login", "ensemble-test login")
    .replaceAll("Ensemble CLI", "Ensemble Testing CLI");

  let ps1 = readFileSync(join(root, "apps/landing/public/install.ps1"), "utf8");
  const selectStart = ps1.indexOf("$Pinned =");
  const selectEnd = ps1.indexOf("$Version = $Selected.Version", selectStart);
  if (selectStart < 0 || selectEnd < 0) throw new Error("Production Windows installer selection changed; review the testing renderer.");
  ps1 = ps1.slice(0, selectStart) + `$TestBase = "${TEST_CLI_RELEASE}"
$TestVersion = $env:ENSEMBLE_TEST_VERSION
if (-not $TestVersion) { $TestVersion = (Invoke-RestMethod -UseBasicParsing -Uri "$TestBase/channel.json").version }
if ($TestVersion -notmatch '^\\d+\\.\\d+\\.\\d+-testing\\.\\d+$') { Fail "Expected a testing CLI version" }
$Selected = @{ Version = $TestVersion; Tag = "cli-testing-latest" }
` + ps1.slice(selectEnd);
  ps1 = ps1.replaceAll("ensemble-cli", "ensemble-test-cli")
    .replaceAll("ENSEMBLE_INSTALL_DIR", "ENSEMBLE_TEST_INSTALL_DIR")
    .replaceAll("ENSEMBLE_DOWNLOAD_BASE", "ENSEMBLE_TEST_DOWNLOAD_BASE")
    .replaceAll("ENSEMBLE_VERSION", "ENSEMBLE_TEST_VERSION")
    .replaceAll("Programs\\Ensemble", "Programs\\Ensemble Testing")
    .replaceAll('"ensemble"', '"ensemble-test"')
    .replaceAll("bin\\ensemble.exe", "bin\\ensemble-test.exe")
    .replaceAll("ensemble login", "ensemble-test login")
    .replaceAll("Ensemble CLI", "Ensemble Testing CLI");
  return { sh, ps1 };
}

// GitHub refuses uploads past 1,000 assets on one release, and every testing build adds one archive per target.
export const KEEP_TESTING_BUILDS = 10;
const ARCHIVE = /^ensemble-test-cli-(\d+\.\d+\.\d+-testing\.(\d+))-[a-z0-9]+-[a-z0-9]+\.(?:tar\.gz|zip)$/;

/** The versioned archive's version and build number, or null for any other asset. */
export function testingArchive(name) {
  const match = ARCHIVE.exec(name);
  return match ? { version: match[1], build: Number(match[2]) } : null;
}

/**
 * Which archives on `cli-testing-latest` to delete: all but the newest `keep` builds. The build that is
 * being published is always kept, and so is the one before it, which the previous channel.json names
 * and an updater may still be downloading. Installers, checksums and the manifest are never touched.
 */
export function testingPrunePlan(assets, { current, keep = KEEP_TESTING_BUILDS }) {
  if (!testingArchive(`ensemble-test-cli-${current}-linux-x64.tar.gz`)) throw new Error(`Not a testing CLI version: ${current}`);
  if (!Number.isInteger(keep) || keep < 2) throw new Error("Keep at least two testing builds: the new one and the one before it.");
  const builds = new Map();
  for (const asset of assets) {
    const archive = testingArchive(asset.name);
    if (archive) builds.set(archive.version, archive.build);
  }
  builds.set(current, testingArchive(`ensemble-test-cli-${current}-linux-x64.tar.gz`).build);
  const newest = [...builds].sort((a, b) => b[1] - a[1]).map(([version]) => version);
  const kept = new Set([current, ...newest.filter((version) => version !== current).slice(0, keep - 1)]);
  const remove = assets.filter((asset) => {
    const archive = testingArchive(asset.name);
    return archive !== null && !kept.has(archive.version);
  });
  return { keep: newest.filter((version) => kept.has(version)), remove };
}

/** Checksum lines for the kept builds' archives and for anything that is not a testing archive. */
export function keptChecksums(text, keep) {
  const kept = new Set(keep);
  return text.split("\n").filter((line) => {
    const name = line.trim().split(/\s+\*?/)[1];
    if (!name) return false;
    const archive = testingArchive(name);
    return archive === null || kept.has(archive.version);
  }).join("\n") + "\n";
}

function option(args, name) {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args[at + 1];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === "prune") {
    // node scripts/testing-cli.mjs prune <assets.jsonl> --current <version> [--keep N] [--sums SHA256SUMS.txt]
    // Reads one {"id","name"} per line (the release's assets), trims the checksums file in place and
    // prints the ids of the archives to delete, one per line.
    const [, list] = args;
    const current = option(args, "--current");
    if (!list || !current) throw new Error("Usage: node scripts/testing-cli.mjs prune <assets.jsonl> --current <version> [--keep N] [--sums FILE]");
    const assets = readFileSync(list, "utf8").split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
    const keep = option(args, "--keep") === undefined ? KEEP_TESTING_BUILDS : Number(option(args, "--keep"));
    const plan = testingPrunePlan(assets, { current, keep });
    const sums = option(args, "--sums");
    if (sums) writeFileSync(sums, keptChecksums(readFileSync(sums, "utf8"), plan.keep));
    console.error(`Keeping ${plan.keep.length} testing builds; deleting ${plan.remove.length} older archives.`);
    for (const asset of plan.remove) console.log(asset.id);
  } else {
    const out = args[0];
    if (!out) throw new Error("Usage: node scripts/testing-cli.mjs <output-directory>");
    mkdirSync(out, { recursive: true });
    const { sh, ps1 } = testingInstallers();
    writeFileSync(join(out, "install.sh"), sh, { mode: 0o755 });
    writeFileSync(join(out, "install.ps1"), ps1);
  }
}
