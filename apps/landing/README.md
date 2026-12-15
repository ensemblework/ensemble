# Landing site (`@ensemble/landing`)

The public site at ensemblework.com: home page, topic pages, `/download`, `/privacy`, `/terms`, robots and sitemap. It is a Next.js static export and makes no API calls.

## Run

```bash
pnpm --filter @ensemble/landing dev        # http://localhost:3100
pnpm --filter @ensemble/landing build      # prebuild writes the release version first
pnpm --filter @ensemble/landing typecheck
```

## Layout

| Path | What it holds |
| --- | --- |
| `app/` | Routes: `page.tsx` and `home.css` (home), topic pages, `download/`, `privacy/`, `terms/`, `robots.ts`, `sitemap.ts`, Open Graph image |
| `components/home/` | Sections of the home page |
| `components/` | Shared pieces: site chrome, install tabs, desktop downloads, copy button, JSON-LD |
| `lib/download.ts` | Download links for each OS and the CLI install commands |
| `lib/topics.ts`, `metadata.ts`, `schema.ts`, `site.ts` | Topic page content, page metadata and structured data |
| `public/` | Static files, including the CLI install scripts (`install.sh`, `install.ps1`) |

Copy follows the writing rules in [AGENTS.md](../../AGENTS.md#how-to-write-docs-here) and the UI rules (no em dashes in visible text). Deploys go through `.github/workflows/deploy.yml` (target `landing`); never deploy by hand.
