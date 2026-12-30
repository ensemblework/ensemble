/**
 * What an ordinary coding run needs beyond its folder, on every OS and for every agent: the
 * package and build caches in the home folder, and the hosts package managers and git reach.
 *
 * The sandbox is meant to be permissive: it keeps keys, sign-ins, Ensemble's own data, other
 * accounts and the system shut, and lets everyday work through. Without these folders `npm
 * install`, `pip install`, `cargo build`, `go build` or `gradle` fail writing their caches, and
 * the agent gives up (docs/24 §3, Developer folders).
 *
 * A folder is opened only when it exists and holds nothing protected (`holdsProtected`), so a
 * cache never becomes a way into keys or Ensemble's data.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * Cache and package folders under the home folder, by the names their tools use. Writable for a
 * run's commands. Nothing here runs at sign-in or holds a sign-in (`.npmrc`, `.cargo/credentials`,
 * `.gradle/gradle.properties` stay out: they are files beside these folders, not inside them).
 */
export const DEV_CACHE_HOME = [
  // JavaScript
  ".npm",
  ".pnpm-store",
  ".local/share/pnpm",
  ".yarn/berry",
  ".cache",
  ".bun/install/cache",
  ".deno",
  // Python
  ".pyenv/cache",
  ".conda/pkgs",
  // Rust
  ".cargo/registry",
  ".cargo/git",
  ".rustup/downloads",
  ".rustup/tmp",
  // Go
  "go/pkg/mod",
  // JVM
  ".gradle/caches",
  ".gradle/wrapper",
  ".gradle/daemon",
  ".gradle/native",
  ".m2/repository",
  ".ivy2/cache",
  ".sbt/boot",
  ".coursier",
  // .NET, Dart, Ruby, Apple, Terraform
  ".nuget/packages",
  ".pub-cache",
  ".gem",
  ".bundle/cache",
  ".cocoapods/repos",
  ".swiftpm",
  ".terraform.d/plugin-cache",
  // macOS: every tool's cache folder (pip, go-build, Homebrew, Playwright, node-gyp…)
  "Library/Caches",
  // Windows: the same caches under the local app-data folder
  "AppData/Local/npm-cache",
  "AppData/Local/pnpm",
  "AppData/Local/pnpm-cache",
  "AppData/Local/Yarn",
  "AppData/Local/pip",
  "AppData/Local/uv",
  "AppData/Local/go-build",
  "AppData/Local/NuGet",
  "AppData/Local/ms-playwright",
  "AppData/Roaming/npm-cache",
];

/** The cache folders that exist under `home`, absolute. `keep` drops any the caller must not open. */
export function devCacheFolders(home: string, keep: (path: string) => boolean = () => true, exists: (path: string) => boolean = existsSync): string[] {
  return DEV_CACHE_HOME.map((name) => join(home, name)).filter((path) => exists(path) && keep(path));
}

/**
 * Hosts a coding run's commands reach when the run has the internet on, for sandboxes that need
 * a list (Claude Code's network proxy accepts no bare `*`). Package registries, toolchain
 * downloads and the common git hosts. A host that is not here still goes through the agent's
 * own question, which Ensemble judges.
 */
export const DEV_NETWORK_HOSTS = [
  // git hosts
  "github.com",
  "*.github.com",
  "*.githubusercontent.com",
  "gitlab.com",
  "*.gitlab.com",
  "bitbucket.org",
  "*.bitbucket.org",
  "codeberg.org",
  // JavaScript
  "registry.npmjs.org",
  "*.npmjs.org",
  "*.npmjs.com",
  "registry.yarnpkg.com",
  "*.yarnpkg.com",
  "nodejs.org",
  "*.nodejs.org",
  "jsr.io",
  "*.jsr.io",
  "deno.land",
  "*.deno.land",
  "bun.sh",
  "*.bun.sh",
  "cdn.jsdelivr.net",
  "unpkg.com",
  "esm.sh",
  // Python
  "pypi.org",
  "*.pypi.org",
  "files.pythonhosted.org",
  "*.pythonhosted.org",
  "conda.anaconda.org",
  "repo.anaconda.com",
  "*.anaconda.org",
  "*.anaconda.com",
  "huggingface.co",
  "*.huggingface.co",
  "*.hf.co",
  // Rust
  "crates.io",
  "*.crates.io",
  "static.rust-lang.org",
  "*.rust-lang.org",
  // Go
  "proxy.golang.org",
  "sum.golang.org",
  "*.golang.org",
  "go.dev",
  "*.go.dev",
  "golang.org",
  // JVM
  "repo.maven.apache.org",
  "repo1.maven.org",
  "*.maven.org",
  "services.gradle.org",
  "plugins.gradle.org",
  "*.gradle.org",
  "dl.google.com",
  "maven.google.com",
  // .NET, Dart, Ruby, Apple
  "api.nuget.org",
  "*.nuget.org",
  "pub.dev",
  "*.pub.dev",
  "rubygems.org",
  "*.rubygems.org",
  "cdn.cocoapods.org",
  "*.cocoapods.org",
  // Browsers and engines that tests download
  "playwright.azureedge.net",
  "*.playwright.dev",
  "cdn.playwright.dev",
  "storage.googleapis.com",
  "binaries.prisma.sh",
  // Containers
  "registry-1.docker.io",
  "auth.docker.io",
  "production.cloudflare.docker.com",
  "ghcr.io",
  "*.ghcr.io",
];
