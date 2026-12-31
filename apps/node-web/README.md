# Ensemble Node website (`apps/node-web`)

AI teammates that work on your own computer: talk to your nodes alone, in a crew, or in rooms with your people and their nodes. This is Node's website, `@ensemble-node/web`, moved here from `ensemblework/ensemble-node` (issue #492) so the Hub and Node build from one codebase. Node's backend is a module of Ensemble's API (`apps/hub-api/src/node`, [docs/35](../../docs/35_ENSEMBLE_NODE.md)).

The same code ships two ways:

- **Node's own site** (`node.ensemblework.com`, `node-test.ensemblework.com`): this app's `next build`.
- **Inside the Hub's Nodes tab, without a frame** (beta, off by default): the Hub mounts `native/node-app.tsx` in its own page. Settings › Nodes › *Show Node without a frame* turns it on for one browser; while it is off the tab frames Node's site as before ([docs/02, The Nodes tab](../../docs/02_MODULE_INTERACTION_HUB_UI.md#the-nodes-tab)).

## Quick start

```bash
pnpm install
pnpm --filter @ensemble-node/web dev     # http://localhost:3300, talks to Ensemble's API at http://localhost:4000
```

Run Ensemble locally with `ENSEMBLE_NODE_WEB_ORIGIN=http://localhost:3300` in its `.env`. Environment: `NEXT_PUBLIC_ENSEMBLE_API` and `NEXT_PUBLIC_ENSEMBLE_APP` (`.env.example`).

| Command | What |
| --- | --- |
| `pnpm --filter @ensemble-node/web dev` | Website on :3300 |
| `pnpm --filter @ensemble-node/web typecheck` | TypeScript |
| `pnpm --filter @ensemble-node/web test` | Unit tests (`lib/`, `native/`) |
| `pnpm --filter @ensemble-node/web build` | Production build |

## Rules for code here

The Hub compiles these files too, so:

- **Imports** use `@node/…`, never `@/…` (that is the Hub's own alias).
- **Links and navigation** come from `@node/lib/nav` (`Link`, `useRouter`, `usePathname`, `useSearchParams`, `useParams`), never from `next/link` or `next/navigation`: in the Hub they name Node's pages at the Hub's addresses (`/r/abc` is `/nodes/r/abc`).
- **The page and the document**: read Node's page with `here()` and change its query with `replaceHere()`; put the theme on `nodeRoot()` and popovers in `portalRoot()` (`lib/native.ts`), never on `document.documentElement`, `document.body` or `window.location` directly.
- **Files in `public/`** go through `asset()` (`lib/config.ts`); the Hub serves them at `/node-assets` (its `scripts/node-assets.mjs`).
- **Styles**: `app/globals.css` names its Tailwind config (`@config`), and the Hub scopes every rule of a file here under `#node-root` (its `postcss-node-scope.cjs`), keyframes included. A new page under `app/(app)` needs a route in `native/routes.ts` (a test checks).
- **The bridge** to the Hub (`lib/embed.ts`, contract v1) is the same in the frame and natively: `postMessage` there, direct calls here (`connectNativeHost` in `lib/embed-client.ts`).

`packages/node-document-viewers` holds the Hub's Word, PDF and PowerPoint viewers adapted to Node's tokens; `node scripts/sync-document-viewers.mjs` refreshes them from `apps/hub-web`. Node's brand files are `packages/brand` itself.

## Docs

Node's own guides moved with it, in [docs/](docs/README.md): overview, implementation guide, environment, structure, deployment and DNS, UI and capabilities. Where they name the `ensemble-node` repository's paths, read `apps/node-web/` here.
