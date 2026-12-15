# Public docs site (`@ensemble/docs`)

Builds docs.ensemblework.com from the Markdown in `docs/`. Full guide: [docs/40_PUBLIC_DOCUMENTATION.md](../../docs/40_PUBLIC_DOCUMENTATION.md).

## Run

```bash
pnpm --filter @ensemble/docs build   # writes apps/docs/out
pnpm --filter @ensemble/docs test    # reads apps/docs/out, so build first
```

`scripts/build.mjs` publishes every **git-tracked** `docs/**/*.md` (it uses `git ls-files`). A new guide does not appear until you `git add` it. Each guide is split into focused topic pages. Sections under implementation headings such as "In the code", "Routes" or "Tests" stay out of the public build (`INTERNAL_HEADING` in `src/publication.mjs`), so put paths and implementation detail there. Everything else in `docs/` is public, so keep operator values and runbooks in `private/`.

## Layout

| Path | What it holds |
| --- | --- |
| `scripts/build.mjs` | Reads `docs/`, renders pages, writes `out/` |
| `src/publication.mjs` | Which guides and sections are published, and their order and parents |
| `src/render.mjs` | Markdown to HTML |
| `src/search.js`, `site-search.js` | Search index and the search box (also exported as `@ensemble/docs/search`, used by the docs helper in `apps/hub-api/src/bridge/docs.ts`) |
| `src/site.js`, `site.css`, `theme.js`, `helper*.js` | The site's own scripts and styles |
| `test/` | `docs.test.mjs` (the built site) and `reader.test.mjs` |
