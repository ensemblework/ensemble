# Ensemble CLI

`ensemble` is the command-line companion for Ensemble. It can connect editors to Ensemble over MCP and, when installed with the packaged sidecar, run tasks assigned to this computer.

## Install

Install from [ensemblework.com/download](https://ensemblework.com/download): Homebrew (`brew install ensemblework/tap/ensemble`), Scoop, the install scripts (`curl -fsSL https://ensemblework.com/install.sh | sh`, `irm https://ensemblework.com/install.ps1 | iex`), or the `.deb`/`.rpm` packages. winget and npm (`ensemblework`) are coming. The npm package covers login and MCP; runner commands need the full CLI with the bundled sidecar.

## Commands

```bash
ensemble login [--api URL] [--name NAME] [--mcp-only] [--no-browser]
ensemble logout
ensemble status [--json]
ensemble mcp
ensemble mcp setup [editor...] [--all] [--print] [--hosted]
ensemble mcp remove <editor>
ensemble mcp editors
ensemble mcp add <name> [--env NAME] -- <command> [args...]
ensemble mcp local [list|refresh <id>|remove <id>]
ensemble tools [list] | add-http <name> --url URL --description TEXT | add-script <name> --description TEXT -- <command> [args...] | remove <name>
ensemble runner [start] [--foreground] | stop | restart | status | logs [-f] | install | uninstall
ensemble folders [list] | add <path> [--label L] [--read-only] [--repo] | remove <label>
ensemble keys [list] | set <provider> | remove <provider>
ensemble search [status] | set brave | set searxng <address> | remove brave|searxng | test
ensemble awake [status] [--json] | on | off | lid on|off | mute on|off | max-hours <hours> | setup | sleep
ensemble doctor
ensemble update
ensemble version
```

`ensemble mcp` speaks stdio JSON-RPC; editors should not expect ordinary stdout logging from that command.

`tray/` is the tray helper (Rust) a runner shows in a desktop session; `scripts/build-cli-tray.mjs` builds it into the package's `sidecar/bin/` ([docs/26](../../docs/26_CLI.md#keep-the-computer-awake-while-ensemble-works)).

## License

[FSL-1.1-MIT](LICENSE.md): free to use, including at work, except to offer a competing product or service. Each release becomes MIT two years after publication.
