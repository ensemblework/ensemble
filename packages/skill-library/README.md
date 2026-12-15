# `@ensemble/skill-library`

Finding, reading, checking and importing agent skills (`SKILL.md` folders): the curated catalog, GitHub and skills.sh imports, licence checks, the risk flags shown before adding a skill, and ranking. Used by `hub-api`, `hub-web` and the CLI. Product guide: [docs/04_MODULE_SKILL_FORGE.md](../../docs/04_MODULE_SKILL_FORGE.md).

## Layout

| Path | What it does |
| --- | --- |
| `src/catalog.json`, `catalog.ts` | The curated catalog of reviewed skills and role templates, each pinned to a commit |
| `src/input.ts`, `github.ts`, `import.ts`, `upstream.ts` | Turning a link, `owner/repo` or command into files, and checking for updates |
| `src/skill-md.ts`, `yaml.ts`, `discover.ts` | Reading `SKILL.md` front matter and finding skills in a tree |
| `src/flags.ts`, `license.ts` | What a skill asks of an agent, and its licence |
| `src/rank.ts`, `find.ts` | Ranking and search |
| `src/local/` | Skills on disk (exported as `./local`) |
| `src/fixtures/`, `fixtures.ts` | Recorded GitHub responses for tests (`scripts/record-fixtures.mjs`) |

## Catalog

```bash
pnpm --filter @ensemble/skill-library catalog:build   # refresh src/catalog.json; reviewed pins stay put
pnpm --filter @ensemble/skill-library catalog:check   # fail if the file is out of date
```

The script's header lists its flags (`--refresh` moves pins, `--installs` refreshes install counts). Review a skill's text before moving its pin.

## Test

```bash
pnpm --filter @ensemble/skill-library test
pnpm --filter @ensemble/skill-library typecheck
```
