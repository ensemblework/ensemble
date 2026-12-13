# 37 · Paused checks

No checks run in GitHub Actions. Pull requests run nothing, and pushes to `main` and `testing` deploy without typechecks, tests or builds first. No status check is required to merge into `main` or to move `production`. Run the local checks for the area you changed ([`AGENTS.md`](../AGENTS.md#commands)) before opening a pull request.

## What runs now

| Event | Workflow | What it does | Time |
| --- | --- | --- | --- |
| Push to `main` | `deploy.yml` | Moves `production`, waits for the API, then publishes the Hub and the landing page ([01 §8](01_TECH_STACK_AND_ENVIRONMENT.md#8-ci-and-deploys)) | The deploy only |
| Push to `testing` | `test-web.yml` | Moves `testing-live`, waits for the testing API, publishes the test web app (when something the Hub is built from changed), then the testing CLI ([36](36_WEB_TESTING.md)) | ~3 min to a live test site |
| `cli-v<version>` tag | `cli-release.yml` | Builds on six targets, each packaged CLI smoke-run (on Windows `install.ps1` too), `.deb`/`.rpm`, release, Homebrew and Scoop | ~18 min (the Windows on Arm build) |
| `desktop-v<version>` tag, a push to `desktop`, or by hand | `desktop.yml` | Builds and publishes the installers on six targets; no tests, but the Mac jobs check the app's code signature | ~22 min (the Intel Mac build) |
| Push to `main` | Cloudflare Workers Builds (Worker `ensemble-docs`, outside GitHub Actions) | Builds `apps/docs` and publishes `docs.ensemblework.com` ([40](40_PUBLIC_DOCUMENTATION.md#2-build-and-hosting)) | A few minutes |

The release workflows and `test-cli.yml` still smoke-run each CLI package they build before publishing it.

## What is not checked

Typechecks, the focused web and API regressions, the whole `hub-api` suite against Postgres and Redis, every package's tests, sandbox escapes on each OS, the CLI suite, the agent runtime's `pytest`, production builds of the Hub and the landing page, the brand, logo and icon checks, the route and test inventories, the generated prompt sections, the public docs build, and desktop control on Windows runners.

A type error or a regression can reach production. A Hub build error appears during deployment, after the API has moved. A sandbox or platform problem can first appear in a release build or during use.

## Bringing them back

The removed workflows are in Git at commit `f7e1d0839`: `.github/workflows/ci.yml` (the fast checks in four parallel parts, then *Typecheck and unit tests*), `.github/actions/fast-checks` (the steps they ran), `.github/workflows/full-checks.yml` (the slower suites, by hand) and `.github/workflows/desktop-windows-smoke.yml`.

1. **The workflows.** `git checkout f7e1d0839 -- .github/workflows/ci.yml .github/actions/fast-checks .github/workflows/full-checks.yml .github/workflows/desktop-windows-smoke.yml .github/workflows/deploy.yml .github/workflows/test-web.yml`. That also restores `deploy.yml` starting on a successful `ci` run of a push to `main`, and `test-web.yml`'s check jobs that `promote` waits for. Then re-apply what changed in those two files since, including `ref: ${{ github.sha }}` on `test-web.yml`'s `promote` checkout (without it, `origin/testing` is this commit and the newest-commit check always passes).
2. **Required again.** On `main`:

   ```bash
   gh api -X PUT repos/ensemblework/ensemble/branches/main/protection --input - <<'EOF'
   {"required_status_checks":{"strict":false,"checks":[{"context":"Typecheck and unit tests","app_id":15368}]},"enforce_admins":false,"required_pull_request_reviews":null,"restrictions":null}
   EOF
   ```

   On `production`: Settings → Rules → *production: forward only (deploy.yml moves it)* → *Require status checks to pass*, *Typecheck and unit tests* from GitHub Actions. A name that is required but no longer reported blocks every merge and every deploy, so change the workflows and the protections together.
